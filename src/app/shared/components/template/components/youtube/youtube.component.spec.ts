import { ComponentFixture, fakeAsync, TestBed, tick, waitForAsync } from "@angular/core/testing";
import { IonicModule } from "@ionic/angular";

import { YOUTUBE_LOAD_TIMEOUT_MS, YoutubeComponent } from "./youtube.component";
import { TemplateTranslateService } from "../../services/template-translate.service";
import { MockTemplateTranslateService } from "../../services/template-translate.service.spec";
import { FlowTypes } from "packages/data-models";
import { NetworkService } from "src/app/shared/services/network/network.service";
import { YoutubeProgressService } from "./youtube-progress.service";
import { IYoutubePlayerHandlers, YoutubePlayerState } from "./youtube-player";

const MOCK_ROW: FlowTypes.TemplateRow = {
  _nested_name: "",
  name: "",
  type: "youtube",
  value: "https://www.youtube.com/watch?v=YE7VzlLtp-4",
};

describe("YoutubeComponent", () => {
  let component: YoutubeComponent;
  let fixture: ComponentFixture<YoutubeComponent>;
  let progress: jasmine.SpyObj<YoutubeProgressService>;
  let offline: boolean;
  let playerHandlers: IYoutubePlayerHandlers;
  let disconnect: jasmine.Spy;
  let connectPlayer: jasmine.Spy;

  beforeEach(waitForAsync(async () => {
    progress = jasmine.createSpyObj<YoutubeProgressService>("YoutubeProgressService", [
      "use",
      "release",
      "record",
    ]);
    progress.record.and.resolveTo();
    progress.release.and.resolveTo();
    offline = false;
    disconnect = jasmine.createSpy("disconnect");
    // Replace the connection to the player, which would load the YouTube IFrame Player API
    connectPlayer = spyOn(YoutubeComponent.prototype as any, "connectPlayer").and.callFake(
      (_iframe: HTMLIFrameElement, handlers: IYoutubePlayerHandlers) => {
        playerHandlers = handlers;
        return { disconnect };
      }
    );
    TestBed.configureTestingModule({
      declarations: [YoutubeComponent],
      imports: [IonicModule.forRoot()],
      providers: [
        { provide: TemplateTranslateService, useValue: new MockTemplateTranslateService() },
        { provide: YoutubeProgressService, useValue: progress },
        { provide: NetworkService, useValue: { isOffline: () => offline } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(YoutubeComponent);
    fixture.componentRef.setInput("row", MOCK_ROW);
    await fixture.whenStable();
    component = fixture.componentInstance;
  }));

  async function render(parameter_list: FlowTypes.TemplateRow["parameter_list"]) {
    fixture.componentRef.setInput("row", { ...MOCK_ROW, parameter_list });
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement.querySelector(".youtube-container") as HTMLElement;
  }

  const iframeSrc = () => fixture.nativeElement.querySelector("iframe").src as string;

  it("should create", () => {
    expect(component).toBeTruthy();
  });

  describe("orientation", () => {
    it("defaults to landscape", async () => {
      const container = await render({});
      expect(component.params().orientation).toEqual("landscape");
      expect(container.getAttribute("data-orientation")).toEqual("landscape");
    });

    it("uses portrait when authored", async () => {
      const container = await render({ orientation: "portrait" });
      expect(component.params().orientation).toEqual("portrait");
      expect(container.getAttribute("data-orientation")).toEqual("portrait");
    });

    it("falls back to landscape for an invalid value", async () => {
      const container = await render({ orientation: "vertical" });
      expect(component.params().orientation).toEqual("landscape");
      expect(container.getAttribute("data-orientation")).toEqual("landscape");
    });
  });

  describe("progress tracking", () => {
    const VIDEO_ID = "YE7VzlLtp-4";
    const SNAPSHOT = { currentTime: 0, duration: 100, playbackRate: 1 };

    it("enables the player api only with a progress_id", async () => {
      await render({});
      expect(iframeSrc()).not.toContain("enablejsapi=1");

      await render({ progress_id: "p1" });
      expect(iframeSrc()).toContain("enablejsapi=1");
    });

    it("does not track a player without a progress_id", async () => {
      await render({});

      expect(connectPlayer).not.toHaveBeenCalled();
      expect(progress.use).not.toHaveBeenCalled();
    });

    it("records the player as shown once per page", async () => {
      component.parentContainerComponentRef = {} as any;
      await render({ progress_id: "p1" });
      // Recreates the iframe, so tracking starts again
      await render({ progress_id: "p1", allow_fullscreen: "false" });

      expect(connectPlayer).toHaveBeenCalledTimes(2);
      expect(disconnect).toHaveBeenCalledTimes(1);
      const shownRecords = progress.record.calls
        .allArgs()
        .filter(([, update]) => update.shown === true);
      expect(shownRecords).toEqual([["p1", { video_id: VIDEO_ID, shown: true }, { save: true }]]);
    });

    it("saves player state changes straight away", async () => {
      await render({ progress_id: "p1" });
      playerHandlers.onStateChange(YoutubePlayerState.PLAYING, SNAPSHOT);

      expect(progress.record).toHaveBeenCalledWith(
        "p1",
        jasmine.objectContaining({ video_id: VIDEO_ID, played_at: jasmine.any(String) }),
        { save: true }
      );
    });

    it("records an error when offline", async () => {
      offline = true;
      await render({ progress_id: "p1" });

      expect(progress.record).toHaveBeenCalledWith(
        "p1",
        { video_id: VIDEO_ID, error: "offline" },
        { save: true }
      );
    });

    it("records a timeout when the player does not load", fakeAsync(() => {
      fixture.componentRef.setInput("row", { ...MOCK_ROW, parameter_list: { progress_id: "p1" } });
      fixture.detectChanges();
      tick(YOUTUBE_LOAD_TIMEOUT_MS);

      expect(progress.record).toHaveBeenCalledWith(
        "p1",
        { video_id: VIDEO_ID, error: "timeout" },
        { save: true }
      );
      fixture.destroy();
    }));

    it("records no timeout once the player is ready", fakeAsync(() => {
      fixture.componentRef.setInput("row", { ...MOCK_ROW, parameter_list: { progress_id: "p1" } });
      fixture.detectChanges();
      playerHandlers.onReady(SNAPSHOT);
      tick(YOUTUBE_LOAD_TIMEOUT_MS);

      const errors = progress.record.calls.allArgs().filter(([, update]) => update.error);
      expect(errors).toEqual([]);
      fixture.destroy();
    }));

    it("records a YouTube error code once", async () => {
      await render({ progress_id: "p1" });
      playerHandlers.onError(150);
      playerHandlers.onError(150);

      const errors = progress.record.calls.allArgs().filter(([, update]) => update.error);
      expect(errors).toEqual([["p1", { video_id: VIDEO_ID, error: "150" }, { save: true }]]);
    });

    it("releases the row when removed", async () => {
      await render({ progress_id: "p1" });
      expect(progress.use).toHaveBeenCalledWith("p1");

      fixture.destroy();
      expect(disconnect).toHaveBeenCalled();
      expect(progress.release).toHaveBeenCalledWith("p1");
    });
  });
});
