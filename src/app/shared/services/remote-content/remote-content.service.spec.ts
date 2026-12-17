import { Injector, NgZone, signal, WritableSignal } from "@angular/core";
import { fakeAsync, flush, flushMicrotasks, TestBed, tick } from "@angular/core/testing";
import {
  FlowTypes,
  IDeploymentRuntimeConfig,
  IRemoteContentBundle,
  IRemoteContentManifest,
} from "data-models";
import { TemplateActionRegistry } from "../../components/template/services/instance/template-action.registry";
import { TemplateLifecycleService } from "../../components/template/services/template-lifecycle.service";
import { TemplateContainerComponent } from "../../components/template/template-container.component";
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

/** A check of every pack made just now, by default by the app in `config()` */
const checkedNow = (overrides: Partial<IRemoteContentState["checked"]> = {}) => ({
  at: new Date().toISOString(),
  app_version: "0.27.0",
  content_version: "1.0.0",
  ...overrides,
});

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
  let systemVariables: Record<string, string>;
  let actionHandlers: Record<string, (action: FlowTypes.TemplateRowAction) => Promise<unknown>>;
  let front: WritableSignal<TemplateContainerComponent | undefined>;
  let containers: WritableSignal<TemplateContainerComponent[]>;

  beforeEach(() => {
    appData = jasmine.createSpyObj<AppDataService>("AppDataService", ["registerRemoteContentPack"]);
    systemVariables = {};
    actionHandlers = {};
    front = signal(undefined);
    containers = signal([]);
  });

  /**
   * Offline unless a provider is given, so startup tests only see startup reads and writes, plus
   * the update check reading the stored state to show any pending update
   */
  const createService = (
    store: MockRemoteContentStore,
    deploymentConfig = config(),
    provider?: MockRemoteAssetProvider
  ) => {
    const service = TestBed.runInInjectionContext(
      () =>
        new RemoteContentService(
          appData,
          { config: deploymentConfig } as DeploymentService,
          store as unknown as RemoteContentStoreService,
          { isOffline: () => !provider } as unknown as NetworkService,
          {
            get: (name: string) => systemVariables[name] ?? null,
            set: (name: string, value: string) => (systemVariables[name] = value),
          } as unknown as SystemVariableService,
          {
            register: (handlers: typeof actionHandlers) => Object.assign(actionHandlers, handlers),
          } as unknown as TemplateActionRegistry,
          { front, containers } as unknown as TemplateLifecycleService,
          TestBed.inject(NgZone),
          TestBed.inject(Injector)
        )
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
    expect(store.operations).toEqual(["readState", "readState"]);
  });

  it("deletes stored packs that are not in the deployment's pack list", async () => {
    const store = new MockRemoteContentStore(
      { packs: { old_pack: { active: stored("v1"), pending: stored("v2") } } },
      { "old_pack/v1": bundle("old_pack"), "old_pack/v2": bundle("old_pack") }
    );
    await createService(store).ready();
    expect(appData.registerRemoteContentPack).not.toHaveBeenCalled();
    await settle();
    expect(store.state.packs).toEqual({});
    expect(store.operations).toEqual([
      "readState",
      "writeState",
      "delete old_pack/v1",
      "delete old_pack/v2",
      "readState",
    ]);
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
    expect(store.operations).toEqual(["readState", "writeState", "delete pack_1/v1", "readState"]);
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
    expect(store.operations).toEqual(["readState", "writeState", "delete pack_1/v2", "readState"]);
  });

  const unusablePending = {
    "needs a newer app": { ...bundle("pack_1"), min_app_version: "0.28.0" },
    "is built from older content than the bundled content": bundle("pack_1", "0.9.0"),
  };
  for (const [reason, pendingBundle] of Object.entries(unusablePending)) {
    it(`keeps the active version when the pending one ${reason}`, async () => {
      const store = new MockRemoteContentStore(
        { packs: { pack_1: { active: stored("v1"), pending: stored("v2") } } },
        { "pack_1/v1": bundle("pack_1"), "pack_1/v2": pendingBundle }
      );
      await createService(store).ready();
      expect(appData.registerRemoteContentPack).toHaveBeenCalledOnceWith(jasmine.anything(), "v1");
      await settle();
      expect(store.state.packs.pack_1).toEqual({ active: stored("v1") });
      expect(store.operations).toEqual([
        "readState",
        "writeState",
        "delete pack_1/v2",
        "readState",
      ]);
      expect(store.bundles["pack_1/v1"]).toEqual(bundle("pack_1"));
    });
  }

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
    expect(store.operations).toEqual(["readState", "readState"]);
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
    expect(store.operations).toEqual(["readState", "readState"]);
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
    expect(store.operations).toEqual(["readState", "readState"]);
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

  it("uses bundled content and leaves the stored state if stored packs take too long to read", fakeAsync(() => {
    let resolveState: (state: IRemoteContentState) => void;
    const packState = { active: stored("v1"), pending: stored("v2") };
    const store = new MockRemoteContentStore(
      { packs: { pack_1: packState } },
      { "pack_1/v1": bundle("pack_1"), "pack_1/v2": bundle("pack_1") }
    );
    spyOn(store, "readState").and.returnValue(new Promise((resolve) => (resolveState = resolve)));
    const service = createService(store);
    let ready = false;
    service.ready().then(() => (ready = true));
    tick(REMOTE_CONTENT_STARTUP_TIMEOUT_MS);
    flushMicrotasks();
    expect(ready).toBeTrue();

    resolveState(JSON.parse(JSON.stringify(store.state)));
    flush();
    expect(appData.registerRemoteContentPack).not.toHaveBeenCalled();
    expect(store.operations).toEqual([]);
    expect(store.state.packs.pack_1).toEqual(packState);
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
    expect(store.operations).toEqual(["readState", "readState"]);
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
        { path: `pack_1/pack_1.sheets.${version}.json`, noCache: true },
      ]);
      expect(store.state.packs.pack_1.pending).toEqual(
        jasmine.objectContaining({ version, content_version: "1.0.1" })
      );
      expect(store.state.checked).toEqual(checkedNow({ at: jasmine.any(String) as any }));
      expect(store.bundles[`pack_1/${version}`]).toEqual(bundle("pack_1", "1.0.1"));
      expect(appData.registerRemoteContentPack).not.toHaveBeenCalled();
      expect(systemVariables.CONTENT_PACK_UPDATE_PENDING).toEqual("true");
    });

    it("retries a bundle that does not match its published version, then records a failed check", fakeAsync(() => {
      const { version, files } = publish(bundle("pack_1"));
      const bundlePath = `pack_1/pack_1.sheets.${version}.json`;
      files[bundlePath] = JSON.stringify(bundle("pack_1", "1.0.1"));
      const store = new MockRemoteContentStore({ packs: {} });
      const provider = new MockRemoteAssetProvider(files);
      createService(store, config(), provider).ready();
      flush();
      expect(provider.requests.filter(({ path }) => path === bundlePath).length).toEqual(3);
      expect(store.bundles).toEqual({});
      expect(store.state.packs.pack_1).toEqual({});
      expect(store.state.checked).toEqual(
        checkedNow({ at: jasmine.any(String) as any, failed: true })
      );
      expect(systemVariables.CONTENT_PACK_UPDATE_PENDING).toEqual("false");
    }));

    it("downloads a bundle that matches its version on a retry", fakeAsync(() => {
      const { version, files } = publish(bundle("pack_1"));
      const bundlePath = `pack_1/pack_1.sheets.${version}.json`;
      const provider = new MockRemoteAssetProvider(files);
      const truncated = files[bundlePath].slice(0, 20);
      spyOn(provider, "downloadFileAsText").and.callFake(async (path, options) => {
        const bundleRequests = provider.requests.filter((request) => request.path === bundlePath);
        provider.requests.push({ path, noCache: options?.noCache });
        return path === bundlePath && bundleRequests.length === 0 ? truncated : files[path];
      });
      const store = new MockRemoteContentStore({ packs: {} });
      createService(store, config(), provider).ready();
      flush();
      expect(store.state.packs.pack_1.pending.version).toEqual(version);
      expect(store.state.checked).toBeDefined();
    }));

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

    it("does not store a bundle that needs a newer app when its manifest does not say so", async () => {
      const { files } = publish(
        { ...bundle("pack_1"), min_app_version: "0.28.0" },
        { min_app_version: undefined }
      );
      const provider = new MockRemoteAssetProvider(files);
      const store = new MockRemoteContentStore({ packs: {} });
      await createService(store, config(), provider).ready();
      await settle();
      expect(provider.requests.length).toEqual(2);
      expect(store.bundles).toEqual({});
      expect(store.state.packs.pack_1).toEqual({});
      expect(store.state.checked).toBeDefined();
    });

    it("checks at most hourly, unless a download is requested", async () => {
      const { version, files } = publish(bundle("pack_1"));
      const provider = new MockRemoteAssetProvider(files);
      const store = new MockRemoteContentStore({ packs: {}, checked: checkedNow() });
      await createService(store, config(), provider).ready();
      await settle();
      expect(provider.requests).toEqual([]);

      await triggerAction("download");
      expect(store.state.packs.pack_1.pending.version).toEqual(version);
    });

    const otherVersions = {
      "app-builder": { app_version: "0.26.0" },
      content: { content_version: "0.9.0" },
    };
    for (const [name, checkedBy] of Object.entries(otherVersions)) {
      it(`checks again within the hour once the ${name} version has changed`, async () => {
        const { version, files } = publish(bundle("pack_1"));
        const provider = new MockRemoteAssetProvider(files);
        const store = new MockRemoteContentStore({ packs: {}, checked: checkedNow(checkedBy) });
        await createService(store, config(), provider).ready();
        await settle();
        expect(store.state.packs.pack_1.pending.version).toEqual(version);
        expect(store.state.checked).toEqual(checkedNow({ at: jasmine.any(String) as any }));
      });
    }

    it("checks when the last check's time is in the future", async () => {
      const provider = new MockRemoteAssetProvider(publish(bundle("pack_1")).files);
      const inAnHour = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const store = new MockRemoteContentStore({
        packs: {},
        checked: checkedNow({ at: inAnHour }),
      });
      await createService(store, config(), provider).ready();
      await settle();
      expect(provider.requests.length).toEqual(2);
    });

    it("checks again 5 minutes after a failed check", async () => {
      const provider = new MockRemoteAssetProvider(publish(bundle("pack_1")).files);
      const minutesAgo = (minutes: number) =>
        new Date(Date.now() - minutes * 60 * 1000).toISOString();
      const store = new MockRemoteContentStore({
        packs: {},
        checked: checkedNow({ at: minutesAgo(4), failed: true }),
      });
      const service = createService(store, config(), provider);
      await service.ready();
      await settle();
      expect(provider.requests).toEqual([]);

      store.state.checked.at = minutesAgo(6);
      await service.checkForUpdates();
      expect(provider.requests.length).toEqual(2);
      expect(store.state.checked).toEqual(checkedNow({ at: jasmine.any(String) as any }));
    });

    it("downloads and stores nothing if the stored state can't be read", async () => {
      const provider = new MockRemoteAssetProvider(publish(bundle("pack_1")).files);
      const store = new MockRemoteContentStore({ packs: {} });
      store.stateReadError = new Error("read failed");
      spyOn(console, "error");
      await createService(store, config(), provider).ready();
      await settle();
      expect(provider.requests).toEqual([]);
      expect(store.operations).toEqual(["readState", "readState"]);
    });

    const earlyStops = { offline: false, "checked within the hour": true };
    for (const [reason, online] of Object.entries(earlyStops)) {
      it(`shows a stored pending version when the check stops early (${reason})`, async () => {
        // A pending version startup could not read is left for the next launch
        const store = new MockRemoteContentStore(
          {
            packs: {
              pack_1: { active: stored("v1"), pending: stored("v2") },
              pack_2: { pending: { ...stored("v2"), min_app_version: "0.28.0" } },
            },
            checked: checkedNow(),
          },
          {
            "pack_1/v1": bundle("pack_1"),
            "pack_1/v2": new Error("read failed"),
            "pack_2/v2": new Error("read failed"),
          }
        );
        spyOn(console, "error");
        const provider = online ? new MockRemoteAssetProvider() : undefined;
        await createService(store, twoPacksConfig(), provider).ready();
        await settle();
        expect(systemVariables.CONTENT_PACK_UPDATE_PENDING).toEqual("true");
        expect(provider?.requests ?? []).toEqual([]);
      });
    }

    it("does not show a stored pending version this app can't use as an update", async () => {
      const store = new MockRemoteContentStore(
        {
          packs: { pack_1: { pending: { ...stored("v2"), min_app_version: "0.28.0" } } },
          checked: checkedNow(),
        },
        { "pack_1/v2": new Error("read failed") }
      );
      spyOn(console, "error");
      await createService(store).ready();
      await settle();
      expect(systemVariables.CONTENT_PACK_UPDATE_PENDING).toEqual("false");
    });

    it("does not check while offline", async () => {
      const store = new MockRemoteContentStore({ packs: {} });
      const service = createService(store);
      await service.ready();
      await service.checkForUpdates({ force: true });
      expect(store.operations).not.toContain("writeState");
    });

    it("ignores a download request for a pack this app does not have", async () => {
      const provider = new MockRemoteAssetProvider();
      const store = new MockRemoteContentStore({ packs: {}, checked: checkedNow() });
      await createService(store, config(), provider).ready();
      await triggerAction("download", "other_pack");
      expect(provider.requests).toEqual([]);
    });

    it("deletes downloaded packs on reset", async () => {
      const { files } = publish(bundle("pack_1", "1.0.1"));
      const store = new MockRemoteContentStore(
        { packs: { pack_1: { active: stored("v1") } } },
        { "pack_1/v1": bundle("pack_1") }
      );
      await createService(store, config(), new MockRemoteAssetProvider(files)).ready();
      await settle();
      expect(systemVariables.CONTENT_PACK_UPDATE_PENDING).toEqual("true");

      await triggerAction("reset");
      expect(store.operations).toContain("deleteAll");
      expect(store.bundles).toEqual({});
      expect(systemVariables.CONTENT_PACK_UPDATE_PENDING).toEqual("false");
    });

    it("keeps the update pending if downloaded packs could not be deleted", async () => {
      const { files } = publish(bundle("pack_1", "1.0.1"));
      const store = new MockRemoteContentStore({ packs: {} });
      await createService(store, config(), new MockRemoteAssetProvider(files)).ready();
      await settle();
      spyOn(store, "deleteAll").and.rejectWith(new Error("Permission denied"));
      spyOn(console, "error");
      await triggerAction("reset");
      expect(console.error).toHaveBeenCalledWith(
        "[REMOTE CONTENT] Failed to delete downloaded packs",
        jasmine.any(Error)
      );
      expect(systemVariables.CONTENT_PACK_UPDATE_PENDING).toEqual("true");
    });
  });

  describe("open templates", () => {
    let container: jasmine.SpyObj<TemplateContainerComponent>;
    let stack: jasmine.SpyObj<TemplateContainerComponent>;
    /** Open a template in front, above any already open */
    const show = (template: TemplateContainerComponent) => {
      containers.update((open) => [...open, template]);
      front.set(template);
    };

    beforeEach(() => {
      [container, stack] = ["page", "stack"].map((name) =>
        jasmine.createSpyObj<TemplateContainerComponent>(name, {
          waitForRerender: Promise.resolve(false),
          forceRerender: Promise.resolve(),
        })
      );
    });

    it("are reprocessed when a download makes an update pending", async () => {
      show(container);
      const { files } = publish(bundle("pack_1", "1.0.1"));
      const store = new MockRemoteContentStore({ packs: {} });
      await createService(store, config(), new MockRemoteAssetProvider(files)).ready();
      await settle();
      TestBed.tick();
      await settle();
      expect(container.forceRerender).toHaveBeenCalledOnceWith(false);
    });

    it("are reprocessed once rendered, when the download finishes during their first render", async () => {
      containers.set([container]);
      const { files } = publish(bundle("pack_1", "1.0.1"));
      const store = new MockRemoteContentStore({ packs: {} });
      await createService(store, config(), new MockRemoteAssetProvider(files)).ready();
      await settle();
      TestBed.tick();
      front.set(container);
      TestBed.tick();
      await settle();
      expect(container.forceRerender).toHaveBeenCalledOnceWith(false);
    });

    it("are reprocessed after a reprocess already in progress", async () => {
      const order: string[] = [];
      container.waitForRerender.and.callFake(async () => !!order.push("wait"));
      container.forceRerender.and.callFake(async () => void order.push("reprocess"));
      show(container);
      const { files } = publish(bundle("pack_1", "1.0.1"));
      const store = new MockRemoteContentStore({ packs: {} });
      await createService(store, config(), new MockRemoteAssetProvider(files)).ready();
      await settle();
      TestBed.tick();
      await settle();
      expect(order).toEqual(["wait", "reprocess"]);
    });

    it("are reprocessed when next in front, e.g. a page under a nav stack", async () => {
      show(container);
      show(stack);
      const { files } = publish(bundle("pack_1", "1.0.1"));
      const store = new MockRemoteContentStore({ packs: {} });
      await createService(store, config(), new MockRemoteAssetProvider(files)).ready();
      await settle();
      TestBed.tick();
      await settle();
      expect(stack.forceRerender).toHaveBeenCalledOnceWith(false);
      expect(container.forceRerender).not.toHaveBeenCalled();
      containers.set([container]);
      front.set(container);
      TestBed.tick();
      await settle();
      expect(container.forceRerender).toHaveBeenCalledOnceWith(false);
      front.set(undefined);
      TestBed.tick();
      front.set(container);
      TestBed.tick();
      await settle();
      expect(container.forceRerender).toHaveBeenCalledTimes(1);
    });

    it("opened after the update-pending field changed are not reprocessed", async () => {
      const { files } = publish(bundle("pack_1", "1.0.1"));
      const store = new MockRemoteContentStore({ packs: {} });
      await createService(store, config(), new MockRemoteAssetProvider(files)).ready();
      await settle();
      TestBed.tick();
      show(container);
      TestBed.tick();
      await settle();
      expect(systemVariables.CONTENT_PACK_UPDATE_PENDING).toEqual("true");
      expect(container.forceRerender).not.toHaveBeenCalled();
    });

    it("are not reprocessed when the update-pending field does not change", async () => {
      show(container);
      const v1 = publish(bundle("pack_1"));
      const store = new MockRemoteContentStore(
        { packs: { pack_1: { active: stored(v1.version) } } },
        { [`pack_1/${v1.version}`]: bundle("pack_1") }
      );
      await createService(store, config(), new MockRemoteAssetProvider(v1.files)).ready();
      await settle();
      TestBed.tick();
      expect(store.state.checked).toBeDefined();
      expect(container.forceRerender).not.toHaveBeenCalled();
    });
  });
});
