import { IYoutubePlayerSnapshot, YoutubePlayerState } from "./youtube-player";

/** Data list that keeps one row per tracked player (`progress_id`), created by the app */
export const YOUTUBE_PROGRESS_DATA_LIST = "_video_progress";

/** A row of the `_video_progress` data list. Times in seconds, dates as ISO strings */
export interface IYoutubeProgressRow {
  id: string;
  /** Video id of the latest video shown with this progress id */
  video_id: string;
  duration: number;
  /** Where the player is, or last stopped */
  position: number;
  /** Furthest point reached */
  max_position: number;
  /** Time actually played: skipping ahead adds nothing, watching a part again adds it again */
  watched_seconds: number;
  /** Presses of play, including resuming after a pause */
  play_count: number;
  first_played_at: string;
  last_played_at: string;
  /** Page visits on which the player was shown */
  shown_count: number;
  error_count: number;
  /** `offline`, `timeout` or a YouTube error code */
  last_error: string;
}

/** A change to record in a progress row */
export interface IYoutubeProgressUpdate {
  video_id?: string;
  duration?: number;
  /** Sets `position` and raises `max_position` */
  position?: number;
  /** Seconds to add to `watched_seconds` */
  watched?: number;
  /** Time a play started: adds to `play_count` and sets the played dates */
  played_at?: string;
  /** The player was shown: adds to `shown_count` */
  shown?: boolean;
  /** Reason the player failed to load or play: adds to `error_count` */
  error?: string;
}

export function createYoutubeProgressRow(id: string): IYoutubeProgressRow {
  return {
    id,
    video_id: "",
    duration: 0,
    position: 0,
    max_position: 0,
    watched_seconds: 0,
    play_count: 0,
    first_played_at: "",
    last_played_at: "",
    shown_count: 0,
    error_count: 0,
    last_error: "",
  };
}

/** Seconds are stored to one decimal place */
const roundSeconds = (seconds: number) => Math.round(seconds * 10) / 10;

export function applyYoutubeProgressUpdate(
  row: IYoutubeProgressRow,
  update: IYoutubeProgressUpdate
): IYoutubeProgressRow {
  const next = { ...row };
  if (update.video_id) next.video_id = update.video_id;
  if (update.duration > 0) next.duration = roundSeconds(update.duration);
  if (update.position >= 0) {
    next.position = roundSeconds(update.position);
    next.max_position = Math.max(next.max_position || 0, next.position);
  }
  if (update.watched > 0) {
    next.watched_seconds = roundSeconds((next.watched_seconds || 0) + update.watched);
  }
  if (update.played_at) {
    next.play_count = (next.play_count || 0) + 1;
    next.first_played_at ||= update.played_at;
    next.last_played_at = update.played_at;
  }
  if (update.shown) next.shown_count = (next.shown_count || 0) + 1;
  if (update.error) {
    next.error_count = (next.error_count || 0) + 1;
    next.last_error = update.error;
  }
  return next;
}

/** Extra seconds of video allowed between two readings before the jump counts as a seek */
const SEEK_TOLERANCE_SECONDS = 1;

/** While playing, the IFrame API's `getCurrentTime` adds up to 1 s estimated since the player last reported */
const ESTIMATED_SECONDS = 1;

/**
 * Follows one player's events and works out what to record: plays started, the position, and
 * the time actually watched since the last reading
 */
export class YoutubePlaybackTracker {
  private playing = false;
  /** Video time and clock time (ms) of the last reading while playing */
  private last: { time: number; at: number } | undefined;

  constructor(private now: () => number = () => Date.now()) {}

  public stateChange(
    state: YoutubePlayerState,
    snapshot: IYoutubePlayerSnapshot
  ): IYoutubeProgressUpdate {
    // A video loading reports position 0, which would hide where it was last stopped
    if (state === YoutubePlayerState.UNSTARTED || state === YoutubePlayerState.CUED) {
      this.playing = false;
      this.last = undefined;
      return {};
    }
    const update = this.measure(snapshot);
    if (state === YoutubePlayerState.PLAYING) {
      // Buffering, e.g. after a seek, keeps the play going: only a press of play starts one
      if (!this.playing) update.played_at = new Date(this.now()).toISOString();
      this.playing = true;
    } else if (state !== YoutubePlayerState.BUFFERING) {
      this.playing = false;
    }
    this.setLast(snapshot);
    return update;
  }

  /** A reading taken while playing */
  public tick(snapshot: IYoutubePlayerSnapshot): IYoutubeProgressUpdate {
    const update = this.measure(snapshot);
    this.setLast(snapshot);
    return update;
  }

  private measure({ currentTime, duration, playbackRate }: IYoutubePlayerSnapshot) {
    const update: IYoutubeProgressUpdate = { position: currentTime };
    if (duration > 0) update.duration = duration;
    if (this.playing && this.last) {
      const watched = currentTime - this.last.time;
      const elapsed = (this.now() - this.last.at) / 1000;
      const maxWatched = elapsed * Math.max(playbackRate || 1, 1) + SEEK_TOLERANCE_SECONDS;
      // Going back, or further than playback could have gone, is a seek
      if (watched > 0 && watched <= maxWatched) update.watched = watched;
    }
    return update;
  }

  private setLast({ currentTime }: IYoutubePlayerSnapshot) {
    if (!this.playing) {
      this.last = undefined;
      return;
    }
    // After a stall the estimate can be ahead of the next reading: measure on from the furthest
    // reading, so that stretch isn't counted twice
    const back = this.last ? this.last.time - currentTime : 0;
    const time = back > 0 && back <= ESTIMATED_SECONDS ? this.last.time : currentTime;
    this.last = { time, at: this.now() };
  }
}
