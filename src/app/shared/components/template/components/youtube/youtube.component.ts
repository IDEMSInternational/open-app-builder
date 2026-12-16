import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  NgZone,
  untracked,
  viewChild,
} from "@angular/core";
import { defineAuthorParameterSchema, TemplateBaseComponentWithParams } from "../base";
import { DomSanitizer } from "@angular/platform-browser";
import { TemplateTranslateService } from "../../services/template-translate.service";
import { Capacitor } from "@capacitor/core";
import { NetworkService } from "src/app/shared/services/network/network.service";
import { getYoutubeEmbedUrl, getYoutubeVideoId, YOUTUBE_IFRAME_PROXY_URL } from "./youtube.utils";
import {
  connectYoutubePlayer,
  connectYoutubeProxyPlayer,
  IYoutubePlayerConnection,
  IYoutubePlayerHandlers,
} from "./youtube-player";
import { YoutubePlaybackTracker } from "./youtube-progress";
import { YoutubeProgressService } from "./youtube-progress.service";

const AuthorSchema = defineAuthorParameterSchema((coerce) => ({
  allow_fullscreen: coerce.boolean(true),
  /** Player shape: `landscape` (16:9) or `portrait` (9:16, for vertical videos) */
  orientation: coerce.allowedValues(["landscape", "portrait"], "landscape"),
  /** Keep this player's progress in the `_video_progress` data list, in the row with this id */
  progress_id: coerce.custom((v) => (v === undefined || v === null ? "" : String(v).trim()), ""),
}));

/** Time a tracked player may take to load before it is recorded as an error */
export const YOUTUBE_LOAD_TIMEOUT_MS = 20000;

/** Progress ids already counted as shown, per page (template container) */
const shownOnPage = new WeakMap<object, Set<string>>();

@Component({
  selector: "youtube",
  templateUrl: "./youtube.component.html",
  styleUrls: ["./youtube.component.scss"],
  standalone: false,
})
export class YoutubeComponent extends TemplateBaseComponentWithParams(AuthorSchema) {
  private domSanitizer = inject(DomSanitizer);
  private templateTranslateService = inject(TemplateTranslateService);
  private networkService = inject(NetworkService);
  private progressService = inject(YoutubeProgressService);
  private ngZone = inject(NgZone);

  private iframeRef = viewChild<ElementRef<HTMLIFrameElement>>("player");

  public showFullScreenButton = computed(() => this.params().allowFullscreen);

  public progressId = computed(() => this.params().progressId);

  private videoId = computed(() => getYoutubeVideoId(this.value()));

  /** Specify whether to use iframe proxy site (fix protocol issue on ios) */
  private useProxyIframe = Capacitor.getPlatform() === "ios";

  public iframeSrc = computed(() => {
    const value = this.value();
    const embedUrl = getYoutubeEmbedUrl(value, {
      allowFullscreen: this.showFullScreenButton(),
      languageCode: this.templateTranslateService.app_language_code,
      useProxy: this.useProxyIframe,
      playerApi: this.progressId()
        ? { origin: this.useProxyIframe ? undefined : window.location.origin }
        : undefined,
    });
    if (!embedUrl) {
      console.error("[Youtube] Invalid value:", value);
      return undefined;
    }
    // Sanitize response for use in component
    return this.domSanitizer.bypassSecurityTrustResourceUrl(embedUrl);
  });

  constructor() {
    super();
    effect((onCleanup) => {
      const iframe = this.iframeRef()?.nativeElement;
      const progressId = this.progressId();
      const videoId = this.videoId();
      if (!iframe || !progressId || !videoId) return;
      const stopTracking = untracked(() => this.trackProgress(iframe, progressId, videoId));
      onCleanup(stopTracking);
    });
  }

  /** Record the player's progress in its `_video_progress` row. Returns a function to stop */
  private trackProgress(iframe: HTMLIFrameElement, id: string, video_id: string) {
    const progress = this.progressService;
    const tracker = new YoutubePlaybackTracker();
    progress.use(id);

    if (this.isFirstShownOnPage(id)) {
      void progress.record(id, { video_id, shown: true }, { save: true });
    }

    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    let failed = false;
    const recordError = (reason: string) => {
      clearTimeout(loadTimer);
      if (failed) return;
      failed = true;
      void progress.record(id, { video_id, error: reason }, { save: true });
    };
    if (this.networkService.isOffline()) {
      recordError("offline");
    } else {
      loadTimer = this.ngZone.runOutsideAngular(() =>
        setTimeout(() => recordError("timeout"), YOUTUBE_LOAD_TIMEOUT_MS)
      );
    }

    const handlers: IYoutubePlayerHandlers = {
      onReady: ({ duration }) => {
        clearTimeout(loadTimer);
        void progress.record(id, { video_id, duration });
      },
      onStateChange: (state, snapshot) => {
        clearTimeout(loadTimer);
        const update = tracker.stateChange(state, snapshot);
        void progress.record(id, { video_id, ...update }, { save: true });
      },
      onTime: (snapshot) => {
        void progress.record(id, { video_id, ...tracker.tick(snapshot) });
      },
      onError: (code) => recordError(String(code)),
    };
    // Player events and timers need no change detection
    const connection = this.ngZone.runOutsideAngular(() => this.connectPlayer(iframe, handlers));

    return () => {
      clearTimeout(loadTimer);
      connection.disconnect();
      void progress.release(id);
    };
  }

  protected connectPlayer(
    iframe: HTMLIFrameElement,
    handlers: IYoutubePlayerHandlers
  ): IYoutubePlayerConnection {
    if (this.useProxyIframe) {
      const proxyOrigin = new URL(YOUTUBE_IFRAME_PROXY_URL).origin;
      return connectYoutubeProxyPlayer(iframe, proxyOrigin, handlers);
    }
    return connectYoutubePlayer(iframe, handlers);
  }

  /** Count a progress id as shown once per page, as a `data_items` loop rebuilds its players */
  private isFirstShownOnPage(id: string) {
    const page = this.parentContainerComponentRef ?? this.parent;
    if (!page) return true;
    const shownIds = shownOnPage.get(page) || new Set<string>();
    shownOnPage.set(page, shownIds);
    if (shownIds.has(id)) return false;
    shownIds.add(id);
    return true;
  }
}
