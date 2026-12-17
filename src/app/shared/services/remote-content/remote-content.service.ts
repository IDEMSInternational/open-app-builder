import { Injectable } from "@angular/core";
import { IRemoteContentBundle } from "data-models";
import { _wait } from "shared/src/utils/async-utils";
import { AsyncServiceBase } from "../asyncService.base";
import { AppDataService } from "../data/app-data.service";
import { DeploymentService } from "../deployment/deployment.service";
import {
  IRemoteContentState,
  IStoredContentPackVersion,
  RemoteContentStoreService,
} from "./remote-content-store.service";
import {
  filterSupportedFlowTypes,
  getRemoteContentSkipReason,
  isRemoteContentBundle,
  REMOTE_CONTENT_STARTUP_TIMEOUT_MS,
} from "./remote-content.utils";

/**
 * Applies downloaded remote content packs over the bundled sheets at startup.
 *
 * Init only reads local storage. Services that read globals or translation strings wait for it,
 * so that pack content is registered before anything is read.
 */
@Injectable({ providedIn: "root" })
export class RemoteContentService extends AsyncServiceBase {
  /** Packs applied over bundled content in this session */
  public readonly activePacks: { pack: string; version: string }[] = [];

  constructor(
    private appDataService: AppDataService,
    private deploymentService: DeploymentService,
    private store: RemoteContentStoreService
  ) {
    super("RemoteContent");
    this.registerInitFunction(this.initialise);
  }

  private async initialise() {
    const packNames = this.deploymentService.config.remote_content?._packs || [];
    if (packNames.length === 0) return;
    const startup = { timedOut: false };
    let applied = false;
    const applyPacks = this.applyStoredPacks(packNames, startup)
      .catch((error) => console.error("[REMOTE CONTENT] Failed to apply stored packs", error))
      .finally(() => (applied = true));
    const timeout = _wait(REMOTE_CONTENT_STARTUP_TIMEOUT_MS).then(() => {
      if (applied) return;
      startup.timedOut = true;
      console.error("[REMOTE CONTENT] Timed out applying stored packs, using bundled content");
    });
    await Promise.race([applyPacks, timeout]);
  }

  /**
   * Activate any pending pack versions that this app can use, then register each pack's active
   * version. Every pack is read before any is registered, and nothing is registered or stored if
   * startup has timed out by then, so a launch applies all packs or none. Versions replaced or
   * found unusable are deleted once the new state is stored. A pack whose active version could
   * not be read is left as stored, and so is everything if the state could not be read.
   */
  private async applyStoredPacks(packNames: string[], startup: { timedOut: boolean }) {
    const state = await this.store.readState();
    const obsolete: { pack: string; version: string }[] = [];
    const usable: { bundle: IRemoteContentBundle; version: string }[] = [];
    let stateChanged = false;
    for (const pack of packNames) {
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
      void this.storeState(state, obsolete);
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
  private async storeState(
    state: IRemoteContentState,
    obsolete: { pack: string; version: string }[]
  ) {
    try {
      await this.store.writeState(state);
      for (const { pack, version } of obsolete) {
        await this.store.deleteVersion(pack, version);
      }
    } catch (error) {
      console.error("[REMOTE CONTENT] Failed to store pack state", error);
    }
  }
}
