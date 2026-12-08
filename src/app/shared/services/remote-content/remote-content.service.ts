import { Injectable, Injector } from "@angular/core";
import { App } from "@capacitor/app";
import * as Sentry from "@sentry/angular";
import {
  getRemoteContentBundleFileName,
  getRemoteContentManifestFileName,
  IRemoteContentManifest,
} from "data-models";
import { _wait } from "shared/src/utils/async-utils";
import { AsyncServiceBase } from "../asyncService.base";
import { AppDataService } from "../data/app-data.service";
import { DeploymentService } from "../deployment/deployment.service";
import { NetworkService } from "../network/network.service";
import { SystemVariableService } from "../system-variable/system-variable.service";
import { IRemoteAssetProvider } from "../remote-asset/providers/base.remote-asset";
import { getRemoteAssetProvider } from "../remote-asset/providers";
import { TemplateActionRegistry } from "../../components/template/services/instance/template-action.registry";
import {
  IRemoteContentState,
  IStoredContentPackVersion,
  RemoteContentStoreService,
} from "./remote-content-store.service";
import {
  getRemoteContentSkipReason,
  isRemoteContentBundle,
  isRemoteContentManifest,
  REMOTE_CONTENT_CHECK_INTERVAL_MS,
  REMOTE_CONTENT_DOWNLOAD_RETRY_BASE_DELAY_MS,
  REMOTE_CONTENT_DOWNLOAD_RETRY_LIMIT,
  REMOTE_CONTENT_STARTUP_TIMEOUT_MS,
  sha256Hex,
  toContentOverlay,
} from "./remote-content.utils";

type IPackVersionRef = { pack: string; version: string };

/**
 * Remote content packs: flows published to storage and applied over the bundled sheets.
 *
 * At startup, init activates any pending pack versions and registers the active ones. It only
 * reads local storage, and services that read globals or translation strings wait for it. New
 * versions are then downloaded in the background and stored as pending, to apply on the next
 * launch.
 */
@Injectable({ providedIn: "root" })
export class RemoteContentService extends AsyncServiceBase {
  /** Packs applied over bundled content in this session */
  public readonly activePacks: IPackVersionRef[] = [];

  private packNames: string[] = [];
  private provider?: IRemoteAssetProvider;
  /** Serialises work that reads and writes the stored state */
  private storeQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private appDataService: AppDataService,
    private deploymentService: DeploymentService,
    private store: RemoteContentStoreService,
    private networkService: NetworkService,
    private systemVariableService: SystemVariableService,
    private templateActionRegistry: TemplateActionRegistry,
    private injector: Injector
  ) {
    super("RemoteContent");
    this.registerInitFunction(this.initialise);
  }

  private async initialise() {
    this.registerTemplateActionHandlers();
    this.packNames = this.deploymentService.config.remote_content?._packs || [];
    if (this.packNames.length === 0) return;
    const startup = { timedOut: false };
    let applied = false;
    const applyPacks = this.applyStoredPacks(startup)
      .catch((error) => console.error("[REMOTE CONTENT] Failed to apply stored packs", error))
      .finally(() => (applied = true));
    const timeout = _wait(REMOTE_CONTENT_STARTUP_TIMEOUT_MS).then(() => {
      if (applied) return;
      startup.timedOut = true;
      console.error("[REMOTE CONTENT] Timed out applying stored packs, using bundled content");
    });
    await Promise.race([applyPacks, timeout]);
    this.recordActivePacks();

    // Not awaited: downloads must not delay startup
    void this.checkForUpdates();
    App.addListener("appStateChange", ({ isActive }) => {
      if (isActive) void this.checkForUpdates();
    });
  }

  /**
   * Check every pack (or just the one named) for a new version, downloading and storing any found
   * to apply on the next launch. Automatic checks run at most hourly; `force` skips that limit.
   */
  public checkForUpdates(options: { force?: boolean; pack?: string } = {}) {
    return this.enqueue(() => this.runUpdateCheck(options)).catch((error) =>
      console.error("[REMOTE CONTENT] Update check failed", error)
    );
  }

  /** Delete all downloaded packs. The app uses its bundled content from the next launch */
  public reset() {
    return this.enqueue(async () => {
      await this.store.deleteAll();
      this.systemVariableService.set("CONTENT_PACK_UPDATE_PENDING", "false");
      console.log("[REMOTE CONTENT] Deleted downloaded packs");
    });
  }

  /************************************************************************************
   *  Startup
   ************************************************************************************/

  /**
   * Activate any pending pack versions, then register each pack's active version that this app
   * can use. Versions replaced or found invalid are deleted once the new state is stored.
   */
  private async applyStoredPacks(startup: { timedOut: boolean }) {
    const state = await this.store.readState();
    const obsolete: IPackVersionRef[] = [];
    let stateChanged = false;
    for (const pack of this.packNames) {
      const packState = state.packs[pack];
      if (!packState) continue;
      let bundle: unknown;
      if (packState.pending) {
        const { pending, active } = packState;
        const pendingBundle = await this.store.readBundle(pack, pending.version);
        if (isRemoteContentBundle(pendingBundle, pack)) {
          if (active && active.version !== pending.version) {
            obsolete.push({ pack, version: active.version });
          }
          packState.active = pending;
          bundle = pendingBundle;
        } else {
          console.error(`[REMOTE CONTENT] Pending ${pack} ${pending.version} is invalid`);
          if (pending.version !== active?.version) {
            obsolete.push({ pack, version: pending.version });
          }
        }
        delete packState.pending;
        stateChanged = true;
      }
      const { active } = packState;
      if (!active) continue;
      bundle ??= await this.store.readBundle(pack, active.version);
      if (!isRemoteContentBundle(bundle, pack)) {
        console.error(`[REMOTE CONTENT] Stored ${pack} ${active.version} is invalid`);
        obsolete.push({ pack, version: active.version });
        delete packState.active;
        stateChanged = true;
        continue;
      }
      const skipReason = this.getSkipReason(bundle);
      if (skipReason) {
        console.warn(`[REMOTE CONTENT] Not applying ${pack}: ${skipReason}`);
        continue;
      }
      if (startup.timedOut) continue;
      this.appDataService.registerContentOverlay(toContentOverlay(bundle, active.version));
      this.activePacks.push({ pack, version: active.version });
      console.log(`[REMOTE CONTENT] Applied ${pack} ${active.version}`);
    }
    if (stateChanged) {
      // Not awaited: startup only needs the packs registered
      void this.enqueue(() => this.storeState(state, obsolete));
    }
  }

  /** Expose the applied pack versions for authoring, server sync and error reports */
  private recordActivePacks() {
    const versions = this.activePacks
      .map(({ pack, version }) => `${pack}@${version.slice(0, 12)}`)
      .join(",");
    this.systemVariableService.set("REMOTE_CONTENT_VERSION", versions);
    this.systemVariableService.set("CONTENT_PACK_UPDATE_PENDING", "false");
    if (versions) Sentry.setTag("remote_content", versions);
  }

  /************************************************************************************
   *  Updates
   ************************************************************************************/

  private async runUpdateCheck({ force = false, pack }: { force?: boolean; pack?: string }) {
    if (this.packNames.length === 0) return;
    if (pack && !this.packNames.includes(pack)) {
      console.error(`[REMOTE CONTENT] "${pack}" is not one of this app's content packs`);
      return;
    }
    if (this.networkService.isOffline()) return;
    const state = await this.store.readState();
    const checkedAt = state.checked_at ? new Date(state.checked_at).getTime() : 0;
    if (!force && Date.now() - checkedAt < REMOTE_CONTENT_CHECK_INTERVAL_MS) return;
    const provider = await this.getProvider();
    if (!provider) return;

    const obsolete: IPackVersionRef[] = [];
    let allChecked = true;
    for (const packName of pack ? [pack] : this.packNames) {
      try {
        const checked = await this.updatePack(packName, state, provider, obsolete);
        allChecked &&= checked;
      } catch (error) {
        allChecked = false;
        console.error(`[REMOTE CONTENT] Failed to update ${packName}`, error);
      }
    }
    if (allChecked && !pack) state.checked_at = new Date().toISOString();
    await this.storeState(state, obsolete);
    const updatePending = Object.values(state.packs).some((packState) => !!packState.pending);
    this.systemVariableService.set("CONTENT_PACK_UPDATE_PENDING", `${updatePending}`);
  }

  /**
   * Download a pack's published version if it differs from the one stored, and store it as
   * pending. Updates `state` and `obsolete` in place.
   * @returns false if the published version could not be checked
   */
  private async updatePack(
    pack: string,
    state: IRemoteContentState,
    provider: IRemoteAssetProvider,
    obsolete: IPackVersionRef[]
  ) {
    const manifest = await this.downloadManifest(pack, provider);
    if (!manifest) return false;
    const packState = (state.packs[pack] ??= {});
    const { active, pending } = packState;
    const { version } = manifest;
    if (version === pending?.version) return true;
    if (version === active?.version) {
      // Published version rolled back to the active one
      if (pending) {
        obsolete.push({ pack, version: pending.version });
        delete packState.pending;
      }
      return true;
    }
    const skipReason = this.getSkipReason(manifest);
    if (skipReason) {
      console.warn(`[REMOTE CONTENT] Not downloading ${pack}: ${skipReason}`);
      return true;
    }
    const bundlePath = `${pack}/${getRemoteContentBundleFileName(pack, version)}`;
    const text = await this.withRetry(`bundle ${pack}`, () =>
      provider.downloadFileAsText(bundlePath)
    );
    if (!text) {
      console.error(`[REMOTE CONTENT] Could not download ${bundlePath}`);
      return true;
    }
    if (sha256Hex(text) !== version) {
      console.error(`[REMOTE CONTENT] ${bundlePath} does not match its version`);
      return true;
    }
    const bundle = JSON.parse(text);
    if (!isRemoteContentBundle(bundle, pack)) {
      console.error(`[REMOTE CONTENT] ${bundlePath} is not a content pack bundle`);
      return true;
    }
    await this.store.writeBundle(pack, version, text);
    if (pending && pending.version !== active?.version) {
      obsolete.push({ pack, version: pending.version });
    }
    packState.pending = {
      version,
      content_version: bundle.content_version,
      min_app_version: bundle.min_app_version,
      stored_at: new Date().toISOString(),
    };
    console.log(`[REMOTE CONTENT] Downloaded ${pack} ${version}, applies on next launch`);
    return true;
  }

  /** Fetch a pack's manifest, bypassing caches so a new version is seen as soon as published */
  private async downloadManifest(pack: string, provider: IRemoteAssetProvider) {
    const manifestPath = `${pack}/${getRemoteContentManifestFileName(pack)}`;
    const manifest = await this.withRetry(`manifest ${pack}`, async () => {
      const text = await provider.downloadFileAsText(manifestPath, { noCache: true });
      if (!text) return null;
      const parsed = JSON.parse(text);
      if (!isRemoteContentManifest(parsed, pack)) {
        throw new Error(`${manifestPath} is not a content pack manifest`);
      }
      return parsed as IRemoteContentManifest;
    });
    if (!manifest) console.error(`[REMOTE CONTENT] Could not download ${manifestPath}`);
    return manifest;
  }

  /** Retry a download that failed or returned nothing, unless the device is offline */
  private async withRetry<T>(label: string, download: () => Promise<T | null>) {
    for (let attempt = 0; attempt <= REMOTE_CONTENT_DOWNLOAD_RETRY_LIMIT; attempt++) {
      if (attempt > 0)
        await _wait(REMOTE_CONTENT_DOWNLOAD_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
      if (this.networkService.isOffline()) return null;
      try {
        const result = await download();
        if (result) return result;
      } catch (error) {
        console.warn(`[REMOTE CONTENT] Error downloading ${label}`, error);
      }
    }
    return null;
  }

  private async getProvider() {
    if (!this.provider) {
      const { provider, bucketName, folderName } = this.deploymentService.config.remote_content;
      try {
        const remoteProvider = getRemoteAssetProvider(provider);
        await remoteProvider.initialise(this.injector, { bucketName, folderName });
        this.provider = remoteProvider;
      } catch (error) {
        console.error("[REMOTE CONTENT] Could not initialise provider", error);
      }
    }
    return this.provider;
  }

  /************************************************************************************
   *  Utils
   ************************************************************************************/

  private getSkipReason(
    pack: Pick<IStoredContentPackVersion, "content_version" | "min_app_version">
  ) {
    const { _app_builder_version, _content_version } = this.deploymentService.config;
    return getRemoteContentSkipReason(pack, {
      appVersion: _app_builder_version,
      contentVersion: _content_version,
    });
  }

  /** Write the state before deleting files, so stored state never points at a deleted version */
  private async storeState(state: IRemoteContentState, obsolete: IPackVersionRef[]) {
    try {
      await this.store.writeState(state);
      for (const { pack, version } of obsolete) {
        await this.store.deleteVersion(pack, version);
      }
    } catch (error) {
      console.error("[REMOTE CONTENT] Failed to store pack state", error);
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.storeQueue.then(task);
    this.storeQueue = result.catch(() => undefined);
    return result;
  }

  private registerTemplateActionHandlers() {
    this.templateActionRegistry.register({
      content_pack: async ({ args }) => {
        const [actionId, pack] = args;
        if (this.packNames.length === 0) {
          console.error(
            "[REMOTE CONTENT] content_pack actions need remote_content and a remote sheets folder in the deployment config"
          );
          return;
        }
        switch (actionId) {
          case "download":
            return this.checkForUpdates({ force: true, pack });
          case "reset":
            return this.reset();
          default:
            console.error(`[REMOTE CONTENT] Unknown action "content_pack: ${actionId}"`);
        }
      },
    });
  }
}
