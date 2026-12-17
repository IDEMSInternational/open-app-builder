import { effect, Injectable, Injector, NgZone, signal, untracked } from "@angular/core";
import { App } from "@capacitor/app";
import * as Sentry from "@sentry/angular";
import {
  getRemoteContentBundleFileName,
  getRemoteContentManifestFileName,
  IRemoteContentBundle,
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
import { TemplateLifecycleService } from "../../components/template/services/template-lifecycle.service";
import type { TemplateContainerComponent } from "../../components/template/template-container.component";
import {
  IRemoteContentState,
  IStoredContentPackVersion,
  RemoteContentStoreService,
} from "./remote-content-store.service";
import {
  filterSupportedFlowTypes,
  getRemoteContentSkipReason,
  isRemoteContentBundle,
  isRemoteContentManifest,
  REMOTE_CONTENT_CHECK_INTERVAL_MS,
  REMOTE_CONTENT_RETRY_INTERVAL_MS,
  REMOTE_CONTENT_DOWNLOAD_RETRY_BASE_DELAY_MS,
  REMOTE_CONTENT_DOWNLOAD_RETRY_LIMIT,
  REMOTE_CONTENT_STARTUP_TIMEOUT_MS,
  sha256Hex,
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
  /** Templates open when the update-pending field changed, reprocessed when next in front */
  private staleTemplates = new WeakSet<TemplateContainerComponent>();
  private staleChanged = signal(0);

  constructor(
    private appDataService: AppDataService,
    private deploymentService: DeploymentService,
    private store: RemoteContentStoreService,
    private networkService: NetworkService,
    private systemVariableService: SystemVariableService,
    private templateActionRegistry: TemplateActionRegistry,
    private templateLifecycleService: TemplateLifecycleService,
    private ngZone: NgZone,
    private injector: Injector
  ) {
    super("RemoteContent");
    this.registerInitFunction(this.initialise);
    // `front` is unset until a template has rendered in front, so this also waits for that
    effect(() => {
      this.staleChanged();
      const front = this.templateLifecycleService.front();
      if (!front || !this.staleTemplates.delete(front)) return;
      untracked(() =>
        this.reprocess(front).catch((error) =>
          console.error("[REMOTE CONTENT] Failed to reprocess template", error)
        )
      );
    });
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
      // Capacitor listeners can run outside the Angular zone
      if (isActive) this.ngZone.run(() => void this.checkForUpdates());
    });
  }

  /**
   * Check every pack (or just the one named) for a new version, downloading and storing any found
   * to apply on the next launch. Automatic checks run at most hourly, or every 5 minutes after one
   * that failed; `force` skips that limit.
   */
  public checkForUpdates(options: { force?: boolean; pack?: string } = {}) {
    return this.enqueue(() => this.runUpdateCheck(options)).catch((error) =>
      console.error("[REMOTE CONTENT] Update check failed", error)
    );
  }

  /** Delete all downloaded packs. The app uses its bundled content from the next launch */
  public reset() {
    return this.enqueue(async () => {
      try {
        await this.store.deleteAll();
      } catch (error) {
        console.error("[REMOTE CONTENT] Failed to delete downloaded packs", error);
        return;
      }
      this.setUpdatePending(false);
      console.log("[REMOTE CONTENT] Deleted downloaded packs");
    });
  }

  /************************************************************************************
   *  Startup
   ************************************************************************************/

  /**
   * Activate any pending pack versions that this app can use, then register each pack's active
   * version. Every pack is read before any is registered, and nothing is registered or stored if
   * startup has timed out by then (the update check then owns the state), so a launch applies all
   * packs or none. Versions replaced, unusable or of packs no longer configured are deleted once
   * the new state is stored. A pack whose active version could not be read is left as stored, and
   * so is everything if the state could not be read.
   */
  private async applyStoredPacks(startup: { timedOut: boolean }) {
    const state = await this.store.readState();
    const obsolete: IPackVersionRef[] = [];
    const usable: { bundle: IRemoteContentBundle; version: string }[] = [];
    let stateChanged = false;
    for (const [pack, { active, pending }] of Object.entries(state.packs)) {
      if (this.packNames.includes(pack)) continue;
      for (const version of new Set([active?.version, pending?.version])) {
        if (version) obsolete.push({ pack, version });
      }
      delete state.packs[pack];
      stateChanged = true;
    }
    for (const pack of this.packNames) {
      if (!state.packs[pack]) continue;
      try {
        const loaded = await this.loadStoredPack(pack, { ...state.packs[pack] });
        state.packs[pack] = loaded.packState;
        obsolete.push(...loaded.obsolete.map((version) => ({ pack, version })));
        stateChanged ||= loaded.changed;
        if (loaded.bundle) usable.push({ bundle: loaded.bundle, version: loaded.version });
      } catch (error) {
        console.error(`[REMOTE CONTENT] Could not read stored ${pack}`, error);
      }
    }
    if (startup.timedOut) return;
    for (const { bundle, version } of usable) {
      this.appDataService.registerRemoteContentPack(filterSupportedFlowTypes(bundle), version);
      this.activePacks.push({ pack: bundle.pack, version });
      console.log(`[REMOTE CONTENT] Applied ${bundle.pack} ${version}`);
    }
    if (stateChanged) {
      // Not awaited: startup only needs the packs registered
      void this.enqueue(() => this.storeState(state, obsolete));
    }
  }

  /**
   * Activate a pack's pending version if this app can use it, and read the bundle to apply.
   * Updates `packState` in place. A pending version that can't be read is kept for the next
   * launch. Throws if the active version could not be read.
   */
  private async loadStoredPack(pack: string, packState: IRemoteContentState["packs"][string]) {
    const obsolete: string[] = [];
    let changed = false;
    let bundle: unknown;
    const { pending } = packState;
    const pendingRead = pending && (await this.readPendingBundle(pack, pending.version));
    if (pending && pendingRead) {
      const pendingBundle = pendingRead.bundle;
      const valid = isRemoteContentBundle(pendingBundle, pack);
      const skipReason = valid ? this.getSkipReason(pendingBundle) : undefined;
      if (valid && !skipReason) {
        const { active } = packState;
        if (active && active.version !== pending.version) obsolete.push(active.version);
        packState.active = pending;
        bundle = pendingBundle;
      } else {
        if (skipReason) {
          console.warn(`[REMOTE CONTENT] Not activating ${pack} ${pending.version}: ${skipReason}`);
        } else {
          console.error(
            `[REMOTE CONTENT] Pending ${pack} ${pending.version} is missing or invalid`
          );
        }
        if (pending.version !== packState.active?.version) obsolete.push(pending.version);
      }
      delete packState.pending;
      changed = true;
    }
    const { active } = packState;
    if (!active) return { packState, obsolete, changed };
    bundle ??= await this.store.readBundle(pack, active.version);
    if (!isRemoteContentBundle(bundle, pack)) {
      console.error(`[REMOTE CONTENT] Stored ${pack} ${active.version} is missing or invalid`);
      obsolete.push(active.version);
      delete packState.active;
      return { packState, obsolete, changed: true };
    }
    const skipReason = this.getSkipReason(bundle);
    if (skipReason) {
      console.warn(`[REMOTE CONTENT] Not applying ${pack}: ${skipReason}`);
      return { packState, obsolete, changed };
    }
    return { packState, obsolete, changed, bundle, version: active.version };
  }

  /** Read a pending version's bundle, or undefined if its file could not be read */
  private async readPendingBundle(pack: string, version: string) {
    try {
      return { bundle: await this.store.readBundle(pack, version) };
    } catch (error) {
      console.error(`[REMOTE CONTENT] Could not read pending ${pack} ${version}`, error);
      return undefined;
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
    const state = await this.store.readState();
    // Reflects stored versions even if the check stops here, e.g. after a startup timeout
    this.setUpdatePending(this.hasUsablePending(state));
    if (this.networkService.isOffline()) return;
    if (!force && this.checkedRecently(state)) return;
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
    if (!pack) {
      const { _app_builder_version, _content_version } = this.deploymentService.config;
      state.checked = {
        at: new Date().toISOString(),
        app_version: _app_builder_version,
        content_version: _content_version,
        ...(!allChecked && { failed: true }),
      };
    }
    await this.storeState(state, obsolete);
    this.setUpdatePending(this.hasUsablePending(state));
  }

  /** Whether a stored pending version will be applied at the next launch */
  private hasUsablePending(state: IRemoteContentState) {
    return this.packNames.some((name) => {
      const { pending } = state.packs[name] || {};
      return !!pending && !this.getSkipReason(pending);
    });
  }

  /**
   * Whether every pack was checked within the interval (shorter after a failed check), by this app
   * and content version
   */
  private checkedRecently({ checked }: IRemoteContentState) {
    const { _app_builder_version, _content_version } = this.deploymentService.config;
    if (
      checked?.app_version !== _app_builder_version ||
      checked?.content_version !== _content_version
    ) {
      return false;
    }
    // A time in the future (e.g. a clock since corrected) or an invalid one doesn't count
    const elapsed = Date.now() - new Date(checked.at).getTime();
    const interval = checked.failed
      ? REMOTE_CONTENT_RETRY_INTERVAL_MS
      : REMOTE_CONTENT_CHECK_INTERVAL_MS;
    return elapsed >= 0 && elapsed < interval;
  }

  /**
   * Download a pack's published version if it differs from the one stored, and store it as
   * pending. Updates `state` and `obsolete` in place.
   * @returns false unless the published version was stored or deliberately left alone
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
    const manifestSkipReason = this.getSkipReason(manifest);
    if (manifestSkipReason) {
      console.warn(`[REMOTE CONTENT] Not downloading ${pack}: ${manifestSkipReason}`);
      return true;
    }
    const downloaded = await this.downloadBundle(pack, version, provider);
    if (!downloaded) return false;
    const { text, bundle } = downloaded;
    const skipReason = this.getSkipReason(bundle);
    if (skipReason) {
      console.warn(`[REMOTE CONTENT] Not storing ${pack}: ${skipReason}`);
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

  /** Fetch a pack version's bundle, retrying until it matches its version and is a valid bundle */
  private async downloadBundle(pack: string, version: string, provider: IRemoteAssetProvider) {
    const bundlePath = `${pack}/${getRemoteContentBundleFileName(pack, version)}`;
    const downloaded = await this.withRetry(`bundle ${pack}`, async () => {
      // Not cached, so a retry doesn't get a failed response again
      const text = await provider.downloadFileAsText(bundlePath, { noCache: true });
      if (!text) return null;
      if (sha256Hex(text) !== version) {
        throw new Error(`${bundlePath} does not match its version`);
      }
      const bundle = JSON.parse(text);
      if (!isRemoteContentBundle(bundle, pack)) {
        throw new Error(`${bundlePath} is not a content pack bundle`);
      }
      return { text, bundle };
    });
    if (!downloaded) console.error(`[REMOTE CONTENT] Could not download ${bundlePath}`);
    return downloaded;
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

  private setUpdatePending(pending: boolean) {
    const value = `${pending}`;
    if (this.systemVariableService.get("CONTENT_PACK_UPDATE_PENDING") === value) return;
    this.systemVariableService.set("CONTENT_PACK_UPDATE_PENDING", value);
    for (const container of this.templateLifecycleService.containers()) {
      this.staleTemplates.add(container);
    }
    this.staleChanged.update((count) => count + 1);
  }

  /** Reprocess a template's rows, so conditions on the update-pending field are evaluated again */
  private async reprocess(container: TemplateContainerComponent) {
    // A reprocess in progress may have read the field before it changed, so reprocess after it
    await container.waitForRerender();
    await container.forceRerender(false);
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
