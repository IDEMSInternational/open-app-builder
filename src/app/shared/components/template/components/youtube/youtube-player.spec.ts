import {
  connectYoutubePlayer,
  connectYoutubeProxyPlayer,
  IYoutubePlayerHandlers,
  YoutubePlayerState,
} from "./youtube-player";

const HANDLER_NAMES: (keyof IYoutubePlayerHandlers)[] = [
  "onReady",
  "onStateChange",
  "onTime",
  "onError",
];

describe("connectYoutubeProxyPlayer", () => {
  const PROXY_ORIGIN = "https://idemsinternational.github.io";
  let iframe: HTMLIFrameElement;
  let handlers: jasmine.SpyObj<IYoutubePlayerHandlers>;

  beforeEach(() => {
    iframe = document.createElement("iframe");
    document.body.appendChild(iframe);
    handlers = jasmine.createSpyObj("handlers", HANDLER_NAMES);
  });

  afterEach(() => iframe.remove());

  const post = (data: any, options: { origin?: string; source?: Window } = {}) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        data,
        origin: options.origin ?? PROXY_ORIGIN,
        source: options.source ?? iframe.contentWindow,
      })
    );

  it("passes on proxy messages from its own iframe", () => {
    const connection = connectYoutubeProxyPlayer(iframe, PROXY_ORIGIN, handlers);
    const snapshot = { currentTime: 5, duration: 60, playbackRate: 1 };
    post({ type: "oab-youtube-proxy", event: "ready", ...snapshot });
    post({ type: "oab-youtube-proxy", event: "stateChange", state: 1, ...snapshot });
    post({ type: "oab-youtube-proxy", event: "time", ...snapshot });
    post({ type: "oab-youtube-proxy", event: "error", code: 150 });

    expect(handlers.onReady).toHaveBeenCalledWith(snapshot);
    expect(handlers.onStateChange).toHaveBeenCalledWith(YoutubePlayerState.PLAYING, snapshot);
    expect(handlers.onTime).toHaveBeenCalledWith(snapshot);
    expect(handlers.onError).toHaveBeenCalledWith(150);
    connection.disconnect();
  });

  it("ignores other messages, origins and windows", () => {
    const connection = connectYoutubeProxyPlayer(iframe, PROXY_ORIGIN, handlers);
    post({ event: "ready" });
    post({ type: "oab-youtube-proxy", event: "ready" }, { origin: "https://example.com" });
    post({ type: "oab-youtube-proxy", event: "ready" }, { source: window });

    expect(handlers.onReady).not.toHaveBeenCalled();
    connection.disconnect();
  });

  it("stops passing on messages once disconnected", () => {
    connectYoutubeProxyPlayer(iframe, PROXY_ORIGIN, handlers).disconnect();
    post({ type: "oab-youtube-proxy", event: "ready" });

    expect(handlers.onReady).not.toHaveBeenCalled();
  });
});

describe("connectYoutubePlayer", () => {
  let events: { onReady: () => void; onStateChange: (e: { data: number }) => void };
  let handlers: jasmine.SpyObj<IYoutubePlayerHandlers>;
  let currentTime: number;

  beforeEach(() => {
    currentTime = 0;
    // Stand-in for the IFrame Player API, which is then not loaded
    (window as any).YT = {
      Player: class {
        constructor(_element: HTMLIFrameElement, options: { events: typeof events }) {
          events = options.events;
        }
        getCurrentTime = () => currentTime;
        getDuration = () => 60;
        getPlaybackRate = () => 1;
      },
    };
    handlers = jasmine.createSpyObj("handlers", HANDLER_NAMES);
    jasmine.clock().install();
  });

  afterEach(() => {
    jasmine.clock().uninstall();
    delete (window as any).YT;
  });

  /** The player is created once the (already loaded) API resolves */
  const connect = async () => {
    const connection = connectYoutubePlayer(document.createElement("iframe"), handlers);
    await Promise.resolve();
    return connection;
  };

  it("reports the time every second while playing", async () => {
    const connection = await connect();
    events.onReady();
    events.onStateChange({ data: YoutubePlayerState.PLAYING });
    currentTime = 1;
    jasmine.clock().tick(1000);
    events.onStateChange({ data: YoutubePlayerState.PAUSED });
    jasmine.clock().tick(5000);

    expect(handlers.onReady).toHaveBeenCalledWith({
      currentTime: 0,
      duration: 60,
      playbackRate: 1,
    });
    expect(handlers.onTime).toHaveBeenCalledOnceWith({
      currentTime: 1,
      duration: 60,
      playbackRate: 1,
    });
    expect(handlers.onStateChange).toHaveBeenCalledTimes(2);
    connection.disconnect();
  });

  it("stops reporting once disconnected", async () => {
    const connection = await connect();
    events.onStateChange({ data: YoutubePlayerState.PLAYING });
    connection.disconnect();
    jasmine.clock().tick(5000);
    events.onStateChange({ data: YoutubePlayerState.PAUSED });

    expect(handlers.onTime).not.toHaveBeenCalled();
    expect(handlers.onStateChange).toHaveBeenCalledTimes(1);
  });
});
