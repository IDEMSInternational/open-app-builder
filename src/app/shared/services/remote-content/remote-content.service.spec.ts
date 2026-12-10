import { fakeAsync, flush, flushMicrotasks, tick } from "@angular/core/testing";
import { IDeploymentRuntimeConfig, IRemoteContentBundle } from "data-models";
import { AppDataService } from "../data/app-data.service";
import { DeploymentService } from "../deployment/deployment.service";
import { IRemoteContentState, RemoteContentStoreService } from "./remote-content-store.service";
import { RemoteContentService } from "./remote-content.service";
import { REMOTE_CONTENT_STARTUP_TIMEOUT_MS } from "./remote-content.utils";

const bundle = (pack: string, content_version = "1.0.0"): IRemoteContentBundle => ({
  pack,
  content_version,
  contents: {
    global: { [`${pack}_globals`]: { flow_name: `${pack}_globals`, flow_type: "global" } },
  },
  sheets: {
    global: {
      [`${pack}_globals`]: { flow_name: `${pack}_globals`, flow_type: "global", rows: [] },
    },
  },
  translations: {},
});

const stored = (version: string, content_version = "1.0.0") => ({
  version,
  content_version,
  stored_at: "2026-12-08T00:00:00.000Z",
});

/** In-memory store, with files keyed `{pack}/{version}`. Records reads and writes in order */
class MockRemoteContentStore implements Partial<RemoteContentStoreService> {
  public operations: string[] = [];
  constructor(
    public state: IRemoteContentState,
    public bundles: Record<string, unknown> = {}
  ) {}
  public async readState() {
    this.operations.push("readState");
    return JSON.parse(JSON.stringify(this.state));
  }
  public async writeState(state: IRemoteContentState) {
    this.operations.push("writeState");
    this.state = state;
  }
  public async readBundle(pack: string, version: string) {
    return this.bundles[`${pack}/${version}`] ?? null;
  }
  public async deleteVersion(pack: string, version: string) {
    this.operations.push(`delete ${pack}/${version}`);
    delete this.bundles[`${pack}/${version}`];
  }
}

const config = (overrides: Partial<IDeploymentRuntimeConfig> = {}) =>
  ({
    _app_builder_version: "0.27.0",
    _content_version: "1.0.0",
    remote_content: { provider: "firebase", folderName: "remote_content", _packs: ["pack_1"] },
    ...overrides,
  }) as IDeploymentRuntimeConfig;

/**
 * yarn ng test --include src/app/shared/services/remote-content/remote-content.service.spec.ts
 */
describe("RemoteContentService", () => {
  let appData: jasmine.SpyObj<AppDataService>;

  beforeEach(() => {
    appData = jasmine.createSpyObj<AppDataService>("AppDataService", ["registerContentOverlay"]);
  });

  const createService = (store: MockRemoteContentStore, deploymentConfig = config()) =>
    new RemoteContentService(
      appData,
      { config: deploymentConfig } as DeploymentService,
      store as unknown as RemoteContentStoreService
    );

  /** Wait for state writes and deletes, which run after init */
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  it("does nothing when remote content is not configured", async () => {
    const store = new MockRemoteContentStore({ packs: {} });
    const service = createService(store, config({ remote_content: undefined }));
    await service.ready();
    expect(store.operations).toEqual([]);
    expect(appData.registerContentOverlay).not.toHaveBeenCalled();
  });

  it("applies the active version of a stored pack", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1") } } },
      { "pack_1/v1": bundle("pack_1") }
    );
    const service = createService(store);
    await service.ready();
    expect(appData.registerContentOverlay).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ pack: "pack_1", version: "v1" })
    );
    expect(service.activePacks).toEqual([{ pack: "pack_1", version: "v1" }]);
    await settle();
    expect(store.operations).toEqual(["readState"]);
  });

  it("ignores stored packs that are not in the deployment's pack list", async () => {
    const store = new MockRemoteContentStore(
      { packs: { old_pack: { active: stored("v1") } } },
      { "old_pack/v1": bundle("old_pack") }
    );
    await createService(store).ready();
    expect(appData.registerContentOverlay).not.toHaveBeenCalled();
  });

  it("activates a pending version, then deletes the version it replaces", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1"), pending: stored("v2") } } },
      { "pack_1/v1": bundle("pack_1"), "pack_1/v2": bundle("pack_1") }
    );
    await createService(store).ready();
    expect(appData.registerContentOverlay).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ version: "v2" })
    );
    await settle();
    expect(store.state.packs.pack_1).toEqual({ active: stored("v2") });
    expect(store.operations).toEqual(["readState", "writeState", "delete pack_1/v1"]);
  });

  it("keeps the active version when the pending one is invalid", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1"), pending: stored("v2") } } },
      { "pack_1/v1": bundle("pack_1"), "pack_1/v2": { pack: "pack_1" } }
    );
    await createService(store).ready();
    expect(appData.registerContentOverlay).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ version: "v1" })
    );
    await settle();
    expect(store.state.packs.pack_1).toEqual({ active: stored("v1") });
    expect(store.operations).toEqual(["readState", "writeState", "delete pack_1/v2"]);
  });

  it("removes an active version whose bundle is missing", async () => {
    const store = new MockRemoteContentStore({ packs: { pack_1: { active: stored("v1") } } });
    await createService(store).ready();
    expect(appData.registerContentOverlay).not.toHaveBeenCalled();
    await settle();
    expect(store.state.packs.pack_1).toEqual({});
  });

  it("does not apply a pack built from content older than the bundled content", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1", "1.0.0") } } },
      { "pack_1/v1": bundle("pack_1", "1.0.0") }
    );
    await createService(store, config({ _content_version: "1.1.0" })).ready();
    expect(appData.registerContentOverlay).not.toHaveBeenCalled();
  });

  it("does not apply a pack that requires a newer app", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1") } } },
      { "pack_1/v1": { ...bundle("pack_1"), min_app_version: "0.28.0" } }
    );
    await createService(store).ready();
    expect(appData.registerContentOverlay).not.toHaveBeenCalled();
  });

  it("uses bundled content if stored packs take too long to read", fakeAsync(() => {
    let resolveState: (state: IRemoteContentState) => void;
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1") } } },
      { "pack_1/v1": bundle("pack_1") }
    );
    spyOn(store, "readState").and.returnValue(new Promise((resolve) => (resolveState = resolve)));
    const service = createService(store);
    let ready = false;
    service.ready().then(() => (ready = true));
    tick(REMOTE_CONTENT_STARTUP_TIMEOUT_MS);
    flushMicrotasks();
    expect(ready).toBeTrue();

    resolveState(JSON.parse(JSON.stringify(store.state)));
    flushMicrotasks();
    expect(appData.registerContentOverlay).not.toHaveBeenCalled();
    flush();
  }));

  it("does not report a timeout when stored packs are applied in time", fakeAsync(() => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1") } } },
      { "pack_1/v1": bundle("pack_1") }
    );
    const service = createService(store);
    spyOn(console, "error");
    service.ready();
    tick(REMOTE_CONTENT_STARTUP_TIMEOUT_MS);
    flush();
    expect(service.activePacks).toEqual([{ pack: "pack_1", version: "v1" }]);
    expect(console.error).not.toHaveBeenCalled();
  }));
});
