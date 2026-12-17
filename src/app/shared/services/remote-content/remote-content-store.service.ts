import { Injectable } from "@angular/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { DeploymentService } from "../deployment/deployment.service";
import {
  isMissingFileError,
  isPlainObject,
  REMOTE_CONTENT_STORAGE_FOLDER,
} from "./remote-content.utils";

/** A stored version of a content pack */
export interface IStoredContentPackVersion {
  version: string;
  content_version: string;
  min_app_version?: string;
  stored_at: string;
}

/** Which stored version of each pack is applied, and which applies from the next launch */
export interface IRemoteContentState {
  packs: {
    [pack: string]: { active?: IStoredContentPackVersion; pending?: IStoredContentPackVersion };
  };
  /**
   * Last time every pack's manifest was checked, and the app and content version that checked.
   * `failed` if a pack could not be checked, which is retried sooner
   */
  checked?: { at: string; app_version: string; content_version: string; failed?: boolean };
}

/**
 * Stores downloaded content packs with Capacitor Filesystem, in the app's data directory on native
 * and IndexedDB on web. Layout, within the deployment folder:
 * ```
 * remote_content/state.json
 * remote_content/{pack}/{version}/bundle.json
 * ```
 */
@Injectable({ providedIn: "root" })
export class RemoteContentStoreService {
  constructor(private deploymentService: DeploymentService) {}

  private get baseFolder() {
    return `${this.deploymentService.config.name}/${REMOTE_CONTENT_STORAGE_FOLDER}`;
  }

  /**
   * Read the stored state, or an empty state if none is stored or the stored file is not valid.
   * Throws if the file could not be read, so that callers don't replace a state they haven't seen.
   */
  public async readState(): Promise<IRemoteContentState> {
    const text = await this.readText("state.json");
    if (text === null) return { packs: {} };
    let state: unknown;
    try {
      state = JSON.parse(text);
    } catch {
      state = undefined;
    }
    if (isPlainObject(state) && isPlainObject(state.packs)) return state as IRemoteContentState;
    // Can't be read on a later attempt either, so it is replaced by the next state stored
    console.error("[REMOTE CONTENT] Stored state is not valid, starting from an empty state");
    return { packs: {} };
  }

  public async writeState(state: IRemoteContentState) {
    await this.writeText("state.json", JSON.stringify(state));
  }

  /**
   * Read a stored bundle as parsed json, or null if missing or not valid json.
   * Throws if the file could not be read.
   */
  public async readBundle(pack: string, version: string): Promise<unknown> {
    const text = await this.readText(this.getBundlePath(pack, version));
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (error) {
      console.error(`[REMOTE CONTENT] Stored bundle ${pack} ${version} is not valid json`, error);
      return null;
    }
  }

  public async writeBundle(pack: string, version: string, text: string) {
    await this.writeText(this.getBundlePath(pack, version), text);
  }

  /** Delete every stored pack and the state. Throws if stored files could not be deleted */
  public async deleteAll() {
    const folder = { path: this.baseFolder, directory: Directory.Data };
    try {
      await Filesystem.stat(folder);
    } catch (error) {
      if (isMissingFileError(error)) return;
      throw error;
    }
    await Filesystem.rmdir({ ...folder, recursive: true });
  }

  /** Delete a stored version of a pack. Failures are logged, not thrown */
  public async deleteVersion(pack: string, version: string) {
    try {
      await Filesystem.rmdir({
        path: `${this.baseFolder}/${pack}/${version}`,
        directory: Directory.Data,
        recursive: true,
      });
    } catch (error) {
      console.warn(`[REMOTE CONTENT] Could not delete ${pack} ${version}`, error);
    }
  }

  private getBundlePath(pack: string, version: string) {
    return `${pack}/${version}/bundle.json`;
  }

  /** Read a text file, or null if it does not exist */
  private async readText(path: string): Promise<string | null> {
    try {
      const { data } = await Filesystem.readFile({
        path: `${this.baseFolder}/${path}`,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      return typeof data === "string" ? data : await data.text();
    } catch (error) {
      if (isMissingFileError(error)) return null;
      throw error;
    }
  }

  private async writeText(path: string, data: string) {
    await Filesystem.writeFile({
      path: `${this.baseFolder}/${path}`,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
      data,
      recursive: true,
    });
  }
}
