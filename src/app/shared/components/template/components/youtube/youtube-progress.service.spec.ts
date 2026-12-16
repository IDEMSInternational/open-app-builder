import { fakeAsync, flushMicrotasks, TestBed, tick } from "@angular/core/testing";
import { of } from "rxjs";
import { DynamicDataService } from "src/app/shared/services/dynamic-data/dynamic-data.service";
import { createYoutubeProgressRow, IYoutubeProgressRow } from "./youtube-progress";
import {
  YOUTUBE_PROGRESS_WRITE_INTERVAL_MS,
  YoutubeProgressService,
} from "./youtube-progress.service";

/** Stores rows in memory and lists every write */
class FakeDynamicDataService {
  public rows = new Map<string, IYoutubeProgressRow>();
  public writes: IYoutubeProgressRow[] = [];
  public writeDelayMs = 0;

  public query$(_flow_type: string, _flow_name: string, query: { selector: { id: string } }) {
    const row = this.rows.get(query.selector.id);
    return of(row ? [{ ...row }] : []);
  }

  public async update(_flow_type: string, _flow_name: string, id: string, data: any) {
    const delay = this.writeDelayMs;
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    this.writes.push({ ...data });
    this.rows.set(id, { ...this.rows.get(id), ...data });
  }
}

const ID = "module_1-page_1";

describe("YoutubeProgressService", () => {
  let service: YoutubeProgressService;
  let data: FakeDynamicDataService;

  beforeEach(() => {
    data = new FakeDynamicDataService();
    TestBed.configureTestingModule({
      providers: [{ provide: DynamicDataService, useValue: data }],
    });
    service = TestBed.inject(YoutubeProgressService);
  });

  it("creates a row with every column", async () => {
    await service.record(ID, { video_id: "abc", shown: true }, { save: true });

    expect(data.writes).toEqual([
      { ...createYoutubeProgressRow(ID), video_id: "abc", shown_count: 1 },
    ]);
  });

  it("adds to a stored row", async () => {
    data.rows.set(ID, { ...createYoutubeProgressRow(ID), play_count: 2, max_position: 50 });

    await service.record(
      ID,
      { played_at: "2026-12-16T10:00:00.000Z", position: 10 },
      { save: true }
    );

    expect(data.writes[0]).toEqual(
      jasmine.objectContaining({ play_count: 3, position: 10, max_position: 50 })
    );
  });

  it("writes only the progress columns of a stored row", async () => {
    const stored = { ...createYoutubeProgressRow(ID), row_index: 3, APP_META: {} };
    data.rows.set(ID, stored as IYoutubeProgressRow);

    await service.record(ID, { position: 10 }, { save: true });

    expect(Object.keys(data.writes[0]).sort()).toEqual(
      Object.keys(createYoutubeProgressRow(ID)).sort()
    );
  });

  it("writes unsaved changes once within the write interval", fakeAsync(() => {
    service.record(ID, { position: 1 });
    service.record(ID, { position: 2 });
    flushMicrotasks();
    expect(data.writes.length).toBe(0);

    tick(YOUTUBE_PROGRESS_WRITE_INTERVAL_MS);
    flushMicrotasks();
    expect(data.writes.length).toBe(1);
    expect(data.writes[0].position).toBe(2);
  }));

  it("writes in the order changes were recorded, even when writes are slow", fakeAsync(() => {
    data.writeDelayMs = 100;
    service.record(ID, { position: 1 }, { save: true });
    service.record(ID, { position: 2 }, { save: true });
    tick(200);

    expect(data.writes.map((row) => row.position)).toEqual([1, 2]);
    expect(data.rows.get(ID).position).toBe(2);
  }));

  it("keeps a row in use in memory, and reads it again once released", async () => {
    service.use(ID);
    await service.record(ID, { played_at: "2026-12-16T10:00:00.000Z" }, { save: true });
    // A change made elsewhere is not seen while the row is in use
    data.rows.set(ID, { ...data.rows.get(ID), play_count: 10 });
    await service.record(ID, { played_at: "2026-12-16T10:01:00.000Z" }, { save: true });
    expect(data.writes[1].play_count).toBe(2);

    await service.release(ID);
    data.rows.set(ID, { ...data.rows.get(ID), play_count: 10 });
    await service.record(ID, { played_at: "2026-12-16T10:02:00.000Z" }, { save: true });
    expect(data.writes[2].play_count).toBe(11);
  });

  it("saves unsaved changes when released", async () => {
    service.use(ID);
    await service.record(ID, { position: 30 });
    expect(data.writes.length).toBe(0);

    await service.release(ID);
    expect(data.writes.length).toBe(1);
    expect(data.writes[0].position).toBe(30);
  });

  it("saves unsaved changes when the app is hidden", async () => {
    await service.record(ID, { position: 30 });
    spyOnProperty(document, "visibilityState").and.returnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await service.saveAll();

    expect(data.writes.length).toBe(1);
  });
});
