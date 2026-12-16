/**
 * Player states reported by the YouTube IFrame Player API
 * https://developers.google.com/youtube/iframe_api_reference#Playback_status
 */
export enum YoutubePlayerState {
  UNSTARTED = -1,
  ENDED = 0,
  PLAYING = 1,
  PAUSED = 2,
  BUFFERING = 3,
  CUED = 5,
}

/** Playback figures read from the player */
export interface IYoutubePlayerSnapshot {
  /** Seconds */
  currentTime: number;
  /** Seconds, 0 until the video's metadata has loaded */
  duration: number;
  playbackRate: number;
}

export interface IYoutubePlayerHandlers {
  onReady: (snapshot: IYoutubePlayerSnapshot) => void;
  onStateChange: (state: YoutubePlayerState, snapshot: IYoutubePlayerSnapshot) => void;
  /** Called about every second while the video plays */
  onTime: (snapshot: IYoutubePlayerSnapshot) => void;
  /** YouTube error code, e.g. 100 (video not found) or 150 (embedding not allowed) */
  onError: (code: number) => void;
}

export interface IYoutubePlayerConnection {
  disconnect: () => void;
}

/**
 * Message the iframe proxy page posts to the app for each player event (see `iframe-proxy.html`).
 * The proxy reads the player itself because on iOS the YouTube iframe is nested inside it.
 */
export interface IYoutubeProxyMessage extends Partial<IYoutubePlayerSnapshot> {
  type: "oab-youtube-proxy";
  event: "ready" | "stateChange" | "time" | "error";
  state?: YoutubePlayerState;
  code?: number;
}

const IFRAME_API_URL = "https://www.youtube.com/iframe_api";
const TIME_INTERVAL_MS = 1000;

/** Minimal typing of the parts of the IFrame Player API used here */
interface IYTPlayer {
  getCurrentTime(): number;
  getDuration(): number;
  getPlaybackRate(): number;
}
interface IYTNamespace {
  Player: new (
    element: HTMLIFrameElement,
    options: {
      events: {
        onReady: () => void;
        onStateChange: (event: { data: YoutubePlayerState }) => void;
        onError: (event: { data: number }) => void;
      };
    }
  ) => IYTPlayer;
}
type IWindowWithYT = Window & { YT?: IYTNamespace; onYouTubeIframeAPIReady?: () => void };

let iframeApiPromise: Promise<IYTNamespace> | undefined;

/** Load the IFrame Player API script once */
function loadIframeApi() {
  const win = window as IWindowWithYT;
  if (win.YT?.Player) return Promise.resolve(win.YT);
  if (!iframeApiPromise) {
    iframeApiPromise = new Promise<IYTNamespace>((resolve, reject) => {
      const previousCallback = win.onYouTubeIframeAPIReady;
      win.onYouTubeIframeAPIReady = () => {
        previousCallback?.();
        resolve(win.YT);
      };
      const script = document.createElement("script");
      script.src = IFRAME_API_URL;
      script.onerror = () => {
        // Allow a later player to try again, e.g. once back online
        iframeApiPromise = undefined;
        script.remove();
        reject(new Error("[Youtube] Failed to load the IFrame Player API"));
      };
      document.head.appendChild(script);
    });
  }
  return iframeApiPromise;
}

/**
 * Follow a player embedded directly in the app. The iframe's src must include `enablejsapi=1`
 * and the app's origin (see `getYoutubeEmbedUrl`).
 */
export function connectYoutubePlayer(
  iframe: HTMLIFrameElement,
  handlers: IYoutubePlayerHandlers
): IYoutubePlayerConnection {
  let connected = true;
  let timer: ReturnType<typeof setInterval> | undefined;
  const stopTimer = () => clearInterval(timer);

  loadIframeApi()
    .then((YT) => {
      if (!connected) return;
      let player: IYTPlayer | undefined;
      const snapshot = (): IYoutubePlayerSnapshot => ({
        currentTime: player?.getCurrentTime?.() || 0,
        duration: player?.getDuration?.() || 0,
        playbackRate: player?.getPlaybackRate?.() || 1,
      });
      // The player is not destroyed on disconnect, as that would remove the iframe Angular renders
      player = new YT.Player(iframe, {
        events: {
          onReady: () => connected && handlers.onReady(snapshot()),
          onStateChange: ({ data: state }) => {
            if (!connected) return;
            stopTimer();
            if (state === YoutubePlayerState.PLAYING) {
              timer = setInterval(() => connected && handlers.onTime(snapshot()), TIME_INTERVAL_MS);
            }
            handlers.onStateChange(state, snapshot());
          },
          onError: ({ data: code }) => connected && handlers.onError(code),
        },
      });
    })
    // No ready or error event follows, so a load timeout reports it
    .catch((error) => console.error(error));

  return {
    disconnect: () => {
      connected = false;
      stopTimer();
    },
  };
}

/** Follow a player embedded through the iframe proxy page, which relays its events */
export function connectYoutubeProxyPlayer(
  iframe: HTMLIFrameElement,
  proxyOrigin: string,
  handlers: IYoutubePlayerHandlers
): IYoutubePlayerConnection {
  const listener = (event: MessageEvent) => {
    if (event.source !== iframe.contentWindow || event.origin !== proxyOrigin) return;
    const message = event.data as IYoutubeProxyMessage;
    if (message?.type !== "oab-youtube-proxy") return;
    const snapshot: IYoutubePlayerSnapshot = {
      currentTime: Number(message.currentTime) || 0,
      duration: Number(message.duration) || 0,
      playbackRate: Number(message.playbackRate) || 1,
    };
    switch (message.event) {
      case "ready":
        return handlers.onReady(snapshot);
      case "stateChange":
        return handlers.onStateChange(message.state, snapshot);
      case "time":
        return handlers.onTime(snapshot);
      case "error":
        return handlers.onError(message.code);
    }
  };
  window.addEventListener("message", listener);
  return { disconnect: () => window.removeEventListener("message", listener) };
}
