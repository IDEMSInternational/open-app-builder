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

/**
 * In-memory store, with files keyed `{pack}/{version}`; an Error as a file fails its read, and
 * `stateReadError` fails reading the state. Records reads and writes in order
 */
class MockRemoteContentStore implements Partial<RemoteContentStoreService> {
  public operations: string[] = [];
  public stateReadError?: Error;
  constructor(
    public state: IRemoteContentState,
    public bundles: Record<string, unknown> = {}
  ) {}
  public async readState() {
    this.operations.push("readState");
    if (this.stateReadError) throw this.stateReadError;
    return JSON.parse(JSON.stringify(this.state));
  }
  public async writeState(state: IRemoteContentState) {
    this.operations.push("writeState");
    this.state = state;
  }
  public async readBundle(pack: string, version: string) {
    const file = this.bundles[`${pack}/${version}`];
    if (file instanceof Error) throw file;
    return file ?? null;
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

const twoPacksConfig = () =>
  config({
    remote_content: {
      provider: "firebase",
      folderName: "remote_content",
      _packs: ["pack_1", "pack_2"],
    },
  });

/**
 * yarn ng test --include src/app/shared/services/remote-content/remote-content.service.spec.ts
 */
describe("RemoteContentService", () => {
  let appData: jasmine.SpyObj<AppDataService>;

  beforeEach(() => {
    appData = jasmine.createSpyObj<AppDataService>("AppDataService", ["registerRemoteContentPack"]);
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
    expect(appData.registerRemoteContentPack).not.toHaveBeenCalled();
  });

  it("applies the active version of a stored pack", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1") } } },
      { "pack_1/v1": bundle("pack_1") }
    );
    const service = createService(store);
    await service.ready();
    expect(appData.registerRemoteContentPack).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ pack: "pack_1" }),
      "v1"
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
    expect(appData.registerRemoteContentPack).not.toHaveBeenCalled();
  });

  it("activates a pending version, then deletes the version it replaces", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1"), pending: stored("v2") } } },
      { "pack_1/v1": bundle("pack_1"), "pack_1/v2": bundle("pack_1") }
    );
    await createService(store).ready();
    expect(appData.registerRemoteContentPack).toHaveBeenCalledOnceWith(jasmine.anything(), "v2");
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
    expect(appData.registerRemoteContentPack).toHaveBeenCalledOnceWith(jasmine.anything(), "v1");
    await settle();
    expect(store.state.packs.pack_1).toEqual({ active: stored("v1") });
    expect(store.operations).toEqual(["readState", "writeState", "delete pack_1/v2"]);
  });

  it("keeps the active version when the pending one can't be used by this app", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1"), pending: stored("v2") } } },
      {
        "pack_1/v1": bundle("pack_1"),
        "pack_1/v2": { ...bundle("pack_1"), min_app_version: "0.28.0" },
      }
    );
    await createService(store).ready();
    expect(appData.registerRemoteContentPack).toHaveBeenCalledOnceWith(jasmine.anything(), "v1");
    await settle();
    expect(store.state.packs.pack_1).toEqual({ active: stored("v1") });
    expect(store.operations).toEqual(["readState", "writeState", "delete pack_1/v2"]);
  });

  it("applies the active version and keeps a pending one that can't be read", async () => {
    const state: IRemoteContentState = {
      packs: { pack_1: { active: stored("v1"), pending: stored("v2") } },
    };
    const store = new MockRemoteContentStore(state, {
      "pack_1/v1": bundle("pack_1"),
      "pack_1/v2": new Error("read failed"),
    });
    spyOn(console, "error");
    await createService(store).ready();
    expect(appData.registerRemoteContentPack).toHaveBeenCalledOnceWith(jasmine.anything(), "v1");
    await settle();
    expect(store.state).toEqual(state);
    expect(store.operations).toEqual(["readState"]);
  });

  it("leaves a pack as stored if its active version can't be read, and applies the others", async () => {
    const state: IRemoteContentState = {
      packs: {
        pack_1: { active: stored("v1") },
        pack_2: { active: stored("v1") },
      },
    };
    const store = new MockRemoteContentStore(state, {
      "pack_1/v1": new Error("read failed"),
      "pack_2/v1": bundle("pack_2"),
    });
    spyOn(console, "error");
    await createService(store, twoPacksConfig()).ready();
    expect(appData.registerRemoteContentPack).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ pack: "pack_2" }),
      "v1"
    );
    await settle();
    expect(store.operations).toEqual(["readState"]);
  });

  it("applies and stores nothing if the stored state can't be read", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1") } } },
      {
        "pack_1/v1": bundle("pack_1"),
      }
    );
    store.stateReadError = new Error("read failed");
    spyOn(console, "error");
    await createService(store).ready();
    expect(appData.registerRemoteContentPack).not.toHaveBeenCalled();
    await settle();
    expect(store.operations).toEqual(["readState"]);
  });

  it("removes an active version whose bundle is missing", async () => {
    const store = new MockRemoteContentStore({ packs: { pack_1: { active: stored("v1") } } });
    await createService(store).ready();
    expect(appData.registerRemoteContentPack).not.toHaveBeenCalled();
    await settle();
    expect(store.state.packs.pack_1).toEqual({});
  });

  it("does not apply a pack built from content older than the bundled content", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1", "1.0.0") } } },
      { "pack_1/v1": bundle("pack_1", "1.0.0") }
    );
    await createService(store, config({ _content_version: "1.1.0" })).ready();
    expect(appData.registerRemoteContentPack).not.toHaveBeenCalled();
  });

  it("does not apply a pack that requires a newer app", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("v1") } } },
      { "pack_1/v1": { ...bundle("pack_1"), min_app_version: "0.28.0" } }
    );
    await createService(store).ready();
    expect(appData.registerRemoteContentPack).not.toHaveBeenCalled();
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
    expect(appData.registerRemoteContentPack).not.toHaveBeenCalled();
    flush();
  }));

  it("applies no packs and stores nothing if the timeout passes while reading them", fakeAsync(() => {
    const store = new MockRemoteContentStore(
      {
        packs: {
          pack_1: { active: stored("v1"), pending: stored("v2") },
          pack_2: { active: stored("v1") },
        },
      },
      { "pack_1/v1": bundle("pack_1"), "pack_1/v2": bundle("pack_1") }
    );
    let resolvePack2: (bundle: unknown) => void;
    const readBundle = store.readBundle.bind(store);
    spyOn(store, "readBundle").and.callFake((pack: string, version: string) =>
      pack === "pack_2"
        ? new Promise((resolve) => (resolvePack2 = resolve))
        : readBundle(pack, version)
    );
    spyOn(console, "error");
    const service = createService(store, twoPacksConfig());
    service.ready();
    tick(REMOTE_CONTENT_STARTUP_TIMEOUT_MS);
    expect(store.readBundle).toHaveBeenCalledWith("pack_1", "v2");

    resolvePack2(bundle("pack_2"));
    flush();
    expect(appData.registerRemoteContentPack).not.toHaveBeenCalled();
    expect(service.activePacks).toEqual([]);
    expect(store.operations).toEqual(["readState"]);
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
