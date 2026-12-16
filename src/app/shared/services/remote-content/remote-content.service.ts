import { Injectable } from "@angular/core";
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
   * Activate any pending pack versions, then register each pack's active version that this app
   * can use. Versions replaced or found invalid are deleted once the new state is stored.
   */
  private async applyStoredPacks(packNames: string[], startup: { timedOut: boolean }) {
    const state = await this.store.readState();
    const obsolete: { pack: string; version: string }[] = [];
    let stateChanged = false;
    for (const pack of packNames) {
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
      this.appDataService.registerRemoteContentPack(
        filterSupportedFlowTypes(bundle),
        active.version
      );
      this.activePacks.push({ pack, version: active.version });
      console.log(`[REMOTE CONTENT] Applied ${pack} ${active.version}`);
    }
    if (stateChanged) {
      // Not awaited: startup only needs the packs registered
      void this.storeState(state, obsolete);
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
