import { inject, Injectable, NgZone } from "@angular/core";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { firstValueFrom } from "rxjs";
import { DynamicDataService } from "src/app/shared/services/dynamic-data/dynamic-data.service";
import {
  applyYoutubeProgressUpdate,
  createYoutubeProgressRow,
  IYoutubeProgressRow,
  IYoutubeProgressUpdate,
  YOUTUBE_PROGRESS_DATA_LIST,
} from "./youtube-progress";

/** Most frequent write of a row while its video plays */
export const YOUTUBE_PROGRESS_WRITE_INTERVAL_MS = 5000;

/**
 * Keeps the `_video_progress` data list up to date for youtube players with a `progress_id`.
 *
 * A row is read once when a player starts using it and kept in memory until no player uses it,
 * so that players sharing an id (e.g. a player rebuilt by a `data_items` loop) add to the same
 * totals. All reads and writes of a row run in order through one queue per id, as
 * `DynamicDataService.update` can apply two concurrent writes in the wrong order.
 */
@Injectable({ providedIn: "root" })
export class YoutubeProgressService {
  private dynamicDataService = inject(DynamicDataService);
  private ngZone = inject(NgZone);

  private rows = new Map<string, IYoutubeProgressRow>();
  private users = new Map<string, number>();
  private queues = new Map<string, Promise<void>>();
  private unsaved = new Set<string>();
  private writeTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor() {
    // Save progress before the app may be closed
    if (Capacitor.isNativePlatform()) {
      void App.addListener("pause", () => this.saveAll());
    }
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.saveAll();
    });
  }

  /** Call when a player starts using a row; `release` it when done */
  public use(id: string) {
    this.users.set(id, (this.users.get(id) || 0) + 1);
  }

  /** Save the row, and forget it once no player uses it, so a later visit reads it again */
  public release(id: string) {
    const remaining = (this.users.get(id) || 1) - 1;
    if (remaining > 0) this.users.set(id, remaining);
    else this.users.delete(id);
    return this.enqueue(id, async () => {
      await this.write(id);
      if (!this.users.has(id)) this.rows.delete(id);
    });
  }

  /**
   * Record a change. It is written to the data list straight away with `save`, otherwise within
   * `YOUTUBE_PROGRESS_WRITE_INTERVAL_MS`
   */
  public record(id: string, update: IYoutubeProgressUpdate, options: { save?: boolean } = {}) {
    return this.enqueue(id, async () => {
      const row = this.rows.get(id) || (await this.read(id));
      this.rows.set(id, applyYoutubeProgressUpdate(row, update));
      this.unsaved.add(id);
      if (options.save) await this.write(id);
      else this.scheduleWrite(id);
    });
  }

  /** Write every row with unsaved changes */
  public saveAll() {
    return Promise.all([...this.unsaved].map((id) => this.enqueue(id, () => this.write(id))));
  }

  private async read(id: string) {
    const [row] = await firstValueFrom(
      this.dynamicDataService.query$<IYoutubeProgressRow>("data_list", YOUTUBE_PROGRESS_DATA_LIST, {
        selector: { id },
      })
    );
    // Keep only the progress columns (not database metadata), filling in any missing ones
    const progressRow = createYoutubeProgressRow(id);
    for (const column of Object.keys(progressRow)) {
      if (row?.[column] !== undefined) progressRow[column] = row[column];
    }
    return progressRow;
  }

  private scheduleWrite(id: string) {
    if (this.writeTimers.has(id)) return;
    const timer = this.ngZone.runOutsideAngular(() =>
      setTimeout(() => {
        this.writeTimers.delete(id);
        void this.enqueue(id, () => this.write(id));
      }, YOUTUBE_PROGRESS_WRITE_INTERVAL_MS)
    );
    this.writeTimers.set(id, timer);
  }

  private async write(id: string) {
    clearTimeout(this.writeTimers.get(id));
    this.writeTimers.delete(id);
    const row = this.rows.get(id);
    if (!row || !this.unsaved.has(id)) return;
    this.unsaved.delete(id);
    await this.dynamicDataService.update<IYoutubeProgressRow>(
      "data_list",
      YOUTUBE_PROGRESS_DATA_LIST,
      id,
      row,
      { upsert: true }
    );
  }

  /** Run a task after all earlier tasks for the same id, whether they succeeded or not */
  private enqueue(id: string, task: () => Promise<void>) {
    const previous = this.queues.get(id) || Promise.resolve();
    const next = previous.then(task).catch((error) => {
      console.error("[Youtube] Failed to save progress", id, error);
    });
    this.queues.set(id, next);
    // Drop the queue once it is empty
    void next.then(() => {
      if (this.queues.get(id) === next) this.queues.delete(id);
    });
    return next;
  }
}
