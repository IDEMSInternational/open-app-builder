import { IYoutubePlayerSnapshot, YoutubePlayerState } from "./youtube-player";
import {
  applyYoutubeProgressUpdate,
  createYoutubeProgressRow,
  YoutubePlaybackTracker,
} from "./youtube-progress";

const { BUFFERING, CUED, ENDED, PAUSED, PLAYING, UNSTARTED } = YoutubePlayerState;

describe("applyYoutubeProgressUpdate", () => {
  const row = createYoutubeProgressRow("module_1-page_1");

  it("raises max_position but sets position to the latest value", () => {
    let next = applyYoutubeProgressUpdate(row, { position: 40 });
    next = applyYoutubeProgressUpdate(next, { position: 12.34 });

    expect(next.position).toBe(12.3);
    expect(next.max_position).toBe(40);
  });

  it("adds watched seconds, rounded to one decimal place", () => {
    let next = applyYoutubeProgressUpdate(row, { watched: 1.04 });
    next = applyYoutubeProgressUpdate(next, { watched: 0.98 });

    expect(next.watched_seconds).toBe(2);
  });

  it("counts plays, keeping the first play date", () => {
    let next = applyYoutubeProgressUpdate(row, { played_at: "2026-12-16T10:00:00.000Z" });
    next = applyYoutubeProgressUpdate(next, { played_at: "2026-12-17T09:00:00.000Z" });

    expect(next.play_count).toBe(2);
    expect(next.first_played_at).toBe("2026-12-16T10:00:00.000Z");
    expect(next.last_played_at).toBe("2026-12-17T09:00:00.000Z");
  });

  it("counts shows and errors", () => {
    let next = applyYoutubeProgressUpdate(row, { shown: true, video_id: "abc" });
    next = applyYoutubeProgressUpdate(next, { error: "offline" });
    next = applyYoutubeProgressUpdate(next, { error: "150" });

    expect(next.shown_count).toBe(1);
    expect(next.video_id).toBe("abc");
    expect(next.error_count).toBe(2);
    expect(next.last_error).toBe("150");
  });

  it("ignores a duration of 0 and leaves other fields unchanged", () => {
    const stored = { ...row, duration: 60, position: 30, max_position: 30 };

    expect(applyYoutubeProgressUpdate(stored, { duration: 0 })).toEqual(stored);
  });
});

describe("YoutubePlaybackTracker", () => {
  let clockMs: number;
  let tracker: YoutubePlaybackTracker;
  const at = (currentTime: number, playbackRate = 1): IYoutubePlayerSnapshot => ({
    currentTime,
    duration: 100,
    playbackRate,
  });
  const wait = (seconds: number) => (clockMs += seconds * 1000);

  beforeEach(() => {
    clockMs = Date.parse("2026-12-16T10:00:00.000Z");
    tracker = new YoutubePlaybackTracker(() => clockMs);
  });

  it("records a play with its time when playing starts", () => {
    expect(tracker.stateChange(PLAYING, at(0))).toEqual({
      position: 0,
      duration: 100,
      played_at: "2026-12-16T10:00:00.000Z",
    });
  });

  it("adds the time played between readings", () => {
    tracker.stateChange(PLAYING, at(0));
    wait(1);
    expect(tracker.tick(at(1)).watched).toBe(1);
    wait(1);
    expect(tracker.stateChange(PAUSED, at(2))).toEqual({ position: 2, duration: 100, watched: 1 });
  });

  it("counts a resume after a pause as a new play", () => {
    tracker.stateChange(PLAYING, at(0));
    wait(5);
    tracker.stateChange(PAUSED, at(5));
    wait(60);

    const update = tracker.stateChange(PLAYING, at(5));
    expect(update.played_at).toBeDefined();
    expect(update.watched).toBeUndefined();
  });

  it("does not count buffering as a new play or as time watched", () => {
    tracker.stateChange(PLAYING, at(0));
    wait(1);
    tracker.stateChange(BUFFERING, at(1));
    wait(10);

    const update = tracker.stateChange(PLAYING, at(1));
    expect(update.played_at).toBeUndefined();
    expect(update.watched).toBeUndefined();
  });

  it("does not count skipping ahead or going back as time watched", () => {
    tracker.stateChange(PLAYING, at(0));
    wait(1);
    expect(tracker.tick(at(50)).watched).toBeUndefined();
    wait(1);
    expect(tracker.tick(at(51)).watched).toBe(1);
    wait(1);
    expect(tracker.tick(at(10)).watched).toBeUndefined();
    expect(tracker.tick(at(10)).position).toBe(10);
  });

  it("does not count again a reading that goes back after the player's estimate ran ahead", () => {
    tracker.stateChange(PLAYING, at(10));
    wait(1);
    tracker.tick(at(10.9));
    wait(1);
    expect(tracker.tick(at(10.2)).watched).toBeUndefined();
    wait(1);
    expect(tracker.tick(at(11.2)).watched).toBeCloseTo(0.3);
  });

  it("allows for faster playback", () => {
    tracker.stateChange(PLAYING, at(0, 2));
    wait(1);
    expect(tracker.tick(at(2, 2)).watched).toBe(2);
  });

  it("records the end of the video", () => {
    tracker.stateChange(PLAYING, at(99));
    wait(1);
    expect(tracker.stateChange(ENDED, at(100))).toEqual({
      position: 100,
      duration: 100,
      watched: 1,
    });
  });

  it("records nothing when a video loads, so the last stopped position is kept", () => {
    expect(tracker.stateChange(UNSTARTED, at(0))).toEqual({});
    expect(tracker.stateChange(CUED, at(0))).toEqual({});
  });
});
