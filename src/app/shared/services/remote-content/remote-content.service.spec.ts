import { Injector } from "@angular/core";
import { fakeAsync, flush, flushMicrotasks, tick } from "@angular/core/testing";
import {
  FlowTypes,
  IDeploymentRuntimeConfig,
  IRemoteContentBundle,
  IRemoteContentManifest,
} from "data-models";
import { TemplateActionRegistry } from "../../components/template/services/instance/template-action.registry";
import { AppDataService } from "../data/app-data.service";
import { DeploymentService } from "../deployment/deployment.service";
import { NetworkService } from "../network/network.service";
import {
  IRemoteAssetDownloadOptions,
  IRemoteAssetProvider,
} from "../remote-asset/providers/base.remote-asset";
import { SystemVariableService } from "../system-variable/system-variable.service";
import { IRemoteContentState, RemoteContentStoreService } from "./remote-content-store.service";
import { RemoteContentService } from "./remote-content.service";
import { REMOTE_CONTENT_STARTUP_TIMEOUT_MS, sha256Hex } from "./remote-content.utils";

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
  public async writeBundle(pack: string, version: string, text: string) {
    this.operations.push(`writeBundle ${pack}/${version}`);
    this.bundles[`${pack}/${version}`] = JSON.parse(text);
  }
  public async deleteVersion(pack: string, version: string) {
    this.operations.push(`delete ${pack}/${version}`);
    delete this.bundles[`${pack}/${version}`];
  }
  public async deleteAll() {
    this.operations.push("deleteAll");
    this.state = { packs: {} };
    this.bundles = {};
  }
}

/** Serves files from memory, recording each request */
class MockRemoteAssetProvider implements Partial<IRemoteAssetProvider> {
  public requests: { path: string; noCache?: boolean }[] = [];
  constructor(public files: Record<string, string> = {}) {}
  public async downloadFileAsText(path: string, options?: IRemoteAssetDownloadOptions) {
    this.requests.push({ path, noCache: options?.noCache });
    return this.files[path] ?? null;
  }
}

/** Files for a published pack version: its manifest and bundle */
const publish = (
  published: IRemoteContentBundle,
  manifestOverrides: Partial<IRemoteContentManifest> = {}
) => {
  const text = JSON.stringify(published);
  const version = sha256Hex(text);
  const manifest: IRemoteContentManifest = {
    pack: published.pack,
    version,
    size_kb: 0.1,
    content_version: published.content_version,
    min_app_version: published.min_app_version,
    app_builder_version: "0.27.0",
    ...manifestOverrides,
  };
  const { pack } = published;
  return {
    version,
    files: {
      [`${pack}/${pack}.content.json`]: JSON.stringify(manifest),
      [`${pack}/${pack}.sheets.${version}.json`]: text,
    },
  };
};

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
  let systemVariables: Record<string, string>;
  let actionHandlers: Record<string, (action: FlowTypes.TemplateRowAction) => Promise<unknown>>;

  beforeEach(() => {
    appData = jasmine.createSpyObj<AppDataService>("AppDataService", ["registerContentOverlay"]);
    systemVariables = {};
    actionHandlers = {};
  });

  /** Offline unless a provider is given, so startup tests only see startup reads and writes */
  const createService = (
    store: MockRemoteContentStore,
    deploymentConfig = config(),
    provider?: MockRemoteAssetProvider
  ) => {
    const service = new RemoteContentService(
      appData,
      { config: deploymentConfig } as DeploymentService,
      store as unknown as RemoteContentStoreService,
      { isOffline: () => !provider } as unknown as NetworkService,
      {
        set: (name: string, value: string) => (systemVariables[name] = value),
      } as unknown as SystemVariableService,
      {
        register: (handlers: typeof actionHandlers) => Object.assign(actionHandlers, handlers),
      } as unknown as TemplateActionRegistry,
      {} as Injector
    );
    // Stands in for the provider set up from the deployment config
    Object.assign(service, { provider });
    return service;
  };

  const triggerAction = (...args: string[]) =>
    actionHandlers.content_pack({ trigger: "click", action_id: "content_pack", args });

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
  it("records the applied versions for authoring", async () => {
    const store = new MockRemoteContentStore(
      { packs: { pack_1: { active: stored("0123456789abcdef") } } },
      { "pack_1/0123456789abcdef": bundle("pack_1") }
    );
    await createService(store).ready();
    expect(systemVariables).toEqual({
      REMOTE_CONTENT_VERSION: "pack_1@0123456789ab",
      CONTENT_PACK_UPDATE_PENDING: "false",
    });
  });

  describe("updates", () => {
    it("downloads a new published version to apply on the next launch", async () => {
      const { version, files } = publish(bundle("pack_1", "1.0.1"));
      const provider = new MockRemoteAssetProvider(files);
      const store = new MockRemoteContentStore({ packs: {} });
      await createService(store, config(), provider).ready();
      await settle();
      expect(provider.requests).toEqual([
        { path: "pack_1/pack_1.content.json", noCache: true },
        { path: `pack_1/pack_1.sheets.${version}.json`, noCache: undefined },
      ]);
      expect(store.state.packs.pack_1.pending).toEqual(
        jasmine.objectContaining({ version, content_version: "1.0.1" })
      );
      expect(store.state.checked_at).toBeDefined();
      expect(store.bundles[`pack_1/${version}`]).toEqual(bundle("pack_1", "1.0.1"));
      expect(appData.registerContentOverlay).not.toHaveBeenCalled();
      expect(systemVariables.CONTENT_PACK_UPDATE_PENDING).toEqual("true");
    });

    it("rejects a bundle that does not match its published version", async () => {
      const { version, files } = publish(bundle("pack_1"));
      files[`pack_1/pack_1.sheets.${version}.json`] = JSON.stringify(bundle("pack_1", "1.0.1"));
      const store = new MockRemoteContentStore({ packs: {} });
      const provider = new MockRemoteAssetProvider(files);
      await createService(store, config(), provider).ready();
      await settle();
      expect(store.bundles).toEqual({});
      expect(store.state.packs.pack_1).toEqual({});
      expect(systemVariables.CONTENT_PACK_UPDATE_PENDING).toEqual("false");
    });

    it("drops a pending version when the published version is rolled back", async () => {
      const v1 = publish(bundle("pack_1"));
      const v2 = publish(bundle("pack_1", "1.0.1"));
      const provider = new MockRemoteAssetProvider(v2.files);
      const store = new MockRemoteContentStore(
        { packs: { pack_1: { active: stored(v1.version) } } },
        { [`pack_1/${v1.version}`]: bundle("pack_1") }
      );
      await createService(store, config(), provider).ready();
      await settle();
      expect(store.state.packs.pack_1.pending.version).toEqual(v2.version);

      provider.files = v1.files;
      await triggerAction("download");
      expect(store.state.packs.pack_1).toEqual({ active: stored(v1.version) });
      expect(store.operations).toContain(`delete pack_1/${v2.version}`);
      expect(systemVariables.CONTENT_PACK_UPDATE_PENDING).toEqual("false");
    });

    it("does not download a version that needs a newer app", async () => {
      const { files } = publish({ ...bundle("pack_1"), min_app_version: "0.28.0" });
      const provider = new MockRemoteAssetProvider(files);
      const store = new MockRemoteContentStore({ packs: {} });
      await createService(store, config(), provider).ready();
      await settle();
      expect(provider.requests.map(({ path }) => path)).toEqual(["pack_1/pack_1.content.json"]);
      expect(store.bundles).toEqual({});
    });

    it("checks at most hourly, unless a download is requested", async () => {
      const { version, files } = publish(bundle("pack_1"));
      const provider = new MockRemoteAssetProvider(files);
      const store = new MockRemoteContentStore({
        packs: {},
        checked_at: new Date().toISOString(),
      });
      await createService(store, config(), provider).ready();
      await settle();
      expect(provider.requests).toEqual([]);

      await triggerAction("download");
      expect(store.state.packs.pack_1.pending.version).toEqual(version);
    });

    it("does not check while offline", async () => {
      const store = new MockRemoteContentStore({ packs: {} });
      const service = createService(store);
      await service.ready();
      await service.checkForUpdates({ force: true });
      expect(store.operations).toEqual(["readState"]);
    });

    it("ignores a download request for a pack this app does not have", async () => {
      const provider = new MockRemoteAssetProvider();
      const store = new MockRemoteContentStore({ packs: {}, checked_at: new Date().toISOString() });
      await createService(store, config(), provider).ready();
      await triggerAction("download", "other_pack");
      expect(provider.requests).toEqual([]);
    });

    it("deletes downloaded packs on reset", async () => {
      const store = new MockRemoteContentStore(
        { packs: { pack_1: { active: stored("v1") } } },
        { "pack_1/v1": bundle("pack_1") }
      );
      await createService(store).ready();
      await triggerAction("reset");
      expect(store.operations).toContain("deleteAll");
      expect(store.bundles).toEqual({});
    });
  });
});
