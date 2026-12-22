import { Injectable } from "@angular/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { CommunityDevice } from "@capacitor-community/device";
import { FileOpener } from "@capacitor-community/file-opener";
import { Capacitor } from "@capacitor/core";
import write_blob from "capacitor-blob-writer";
import { saveAs } from "file-saver";
import { SyncServiceBase } from "../syncService.base";
import { TemplateActionRegistry } from "../../components/template/services/instance/template-action.registry";
import { TemplateAssetService } from "../../components/template/services/template-asset.service";
import { ErrorHandlerService } from "../error-handler/error-handler.service";
import { DeploymentService } from "../deployment/deployment.service";
import { basenameFromExternalUrl, isExternalHttpUrl } from "shared/src/utils/string-utils";

/** Result of statting a file previously written via `FileManagerService.saveFile` */
export interface ISavedFileInfo {
  exists: boolean;
  sizeBytes?: number;
}

/** Location of the folder `FileManagerService.saveFile` writes to, for the current app container */
export interface ILocalAssetPathConfig {
  /** `file://` uri of the save folder, resolved against the container the app is running in *now* */
  baseUri: string;
  /** Deployment name, i.e. the folder segment `saveFile` inserts before every target path */
  deploymentName: string;
}

@Injectable({
  providedIn: "root",
})
export class FileManagerService extends SyncServiceBase {
  cacheName: string;

  constructor(
    private errorHandler: ErrorHandlerService,
    private templateActionRegistry: TemplateActionRegistry,
    private templateAssetService: TemplateAssetService,
    private deploymentService: DeploymentService
  ) {
    super("FileManager");
    this.initialise();
  }

  private initialise() {
    this.cacheName = this.deploymentService.config.name;
    this.registerTemplateActionHandlers();
  }

  private registerTemplateActionHandlers() {
    this.templateActionRegistry.register({
      // Native: save file to Documents folder in external device storage and open;
      // Web: download file
      save_to_device: async ({ args, params = {} }) => {
        const pathOrUrl = args[0];
        const { open = true, subfolder = "", filename = undefined } = params;
        if (isExternalHttpUrl(pathOrUrl)) {
          await this.downloadAssetFromExternalUrl({ url: pathOrUrl, open, subfolder, filename });
        } else {
          await this.downloadTemplateAsset({ relativePath: pathOrUrl, open });
        }
      },
      // Native: save file to app's internal cache on device and open it externally to the app
      // (file is not permanently saved and is not accessible through external storage);
      // Web: open file in new tab, or download if not viewable in browser
      open_external: async ({ args }) => {
        await this.openTemplateAsset(args[0]);
      },
    });
  }

  /**
   * Download a file from an absolute http(s) URL (e.g. cloud storage). Uses fetch + the same native
   * write path as other saves; not for bundled template assets.
   * Assumes CORS-enabled endpoint.
   * @param options.url The URL of the file to download
   * @param options.open If true, then the file will be opened after download on native devices. Default: true
   * @param options.subfolder The subdirectory to save the file to (native only). Default: ""
   * @param options.filename The filename for saved file (native only). Default: generated from URL
   */
  private async downloadAssetFromExternalUrl(options: {
    url: string;
    open?: boolean;
    subfolder?: string;
    filename?: string;
  }): Promise<void> {
    const { url, open = true, subfolder = "" } = options;
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to download file (${response.status})`);
      }
      const blob = await response.blob();
      const fileName = options.filename || basenameFromExternalUrl(url) || "download";
      if (Capacitor.isNativePlatform()) {
        const { localFilepath } = await this.saveFileForUser({
          data: blob,
          targetPath: fileName,
          directory: "Documents",
          subdirectory: subfolder,
        });
        if (open) FileOpener.open({ filePath: localFilepath, openWithDefault: false });
      } else {
        saveAs(blob, fileName);
      }
    } catch (err) {
      this.errorHandler.handleError(err);
    }
  }

  /**
   * Save an asset file to device storage, to be accessible to the user.
   * On native devices, save file to native storage and optionally trigger prompt to open with native apps.
   * On web, prompt standard browser download.
   * @param options.relativePath The relative path to an asset, in standard authoring syntax
   * @param options.open If true, then the file will be opened after download on native devices. Default: true
   */
  private async downloadTemplateAsset(options: {
    relativePath: string;
    open?: boolean;
    directory?: keyof typeof Directory;
    subdirectory?: string;
  }) {
    const {
      relativePath,
      open = true,
      // To save to user's general Download folder, requires saving to to the "ExternalStorage" directory, with subdirectory "Download".
      //However this requires additional permissions on Android versions <= 10, which are considered "dangerous"
      directory = "Documents",
      subdirectory,
    } = options;
    await this.templateAssetService.ready();
    const blob = (await this.templateAssetService.fetchAsset(relativePath, "blob")) as Blob;
    try {
      if (Capacitor.isNativePlatform()) {
        const { localFilepath } = await this.saveFileForUser({
          data: blob,
          targetPath: relativePath,
          directory,
          subdirectory,
        });
        if (open) FileOpener.open({ filePath: localFilepath, openWithDefault: false });
      } else {
        const filename = relativePath.split("/").pop();
        saveAs(blob, filename);
      }
    } catch (err) {
      this.errorHandler.handleError(err);
    }
  }

  /**
   * Save a file the user can open. Saving to Documents needs a storage permission on Android 10 and
   * below, which the user may deny: the file is then saved to Cache, so it can still be opened.
   */
  private async saveFileForUser(options: Parameters<FileManagerService["saveFile"]>[0]) {
    try {
      return await this.saveFile(options);
    } catch (error) {
      if (options.directory !== "Documents") throw error;
      console.warn("[FILE MANAGER] Could not save to Documents, saving to Cache instead", error);
      return this.saveFile({ ...options, directory: "Cache" });
    }
  }

  /**
   * Open an asset file externally.
   * On native devices, download the file to external storage and prompt to open with native apps.
   * On web, open the asset file in a new browser tab (or prompt download if non-viewable)
   * @param relativePath
   */
  private async openTemplateAsset(relativePath: string) {
    if (Capacitor.isNativePlatform()) {
      // Save to "Cache" directory, which may be deleted in cases of low memory. See https://capacitorjs.com/docs/apis/filesystem#directory
      this.downloadTemplateAsset({
        relativePath,
        open: true,
        directory: "Cache",
        subdirectory: "",
      });
    } else {
      await this.templateAssetService.ready();
      const fileUrl = this.templateAssetService.getTranslatedAssetPath(relativePath);
      window.open(fileUrl, "_blank");
    }
  }

  /**
   * Save a file to the local filesystem (native only), for internal use by the app.
   * @param options.directory the name of the directory in which to save the file.
   * E.g. the permenent "Data" directory (default) or the temporary "Cache" (see https://capacitorjs.com/docs/apis/filesystem#directory)
   * @param options.subdirectory Additional folder path to be added between "directory" and target path. The app deployment name is always added.
   * @returns the local filesystem path to the saved file, in both "file://*" format and usable src
   * format. NB the returned `src` is an absolute path and is only safe for immediate, in-session use
   * - never persist it, see `getLocalAssetPathConfig`.
   */
  public async saveFile(options: {
    data: Blob;
    targetPath: string;
    directory?: keyof typeof Directory;
    subdirectory?: string;
  }) {
    if (!Capacitor.isNativePlatform()) {
      throw new Error("saveFile() is only supported on native platforms");
    }
    const { data, targetPath, directory = "Data", subdirectory = "" } = options;
    const path = (subdirectory ? subdirectory + "/" : "") + `${this.cacheName}/${targetPath}`;
    // Docs for write_blob are here: https://github.com/diachedelic/capacitor-blob-writer#readme
    await write_blob({
      directory: Directory[directory],
      path,
      blob: data,
      fast_mode: true,
      recursive: true,
      on_fallback(error) {
        console.error(error);
      },
    });
    // write_blob returns no uri when it falls back to writing via Filesystem
    const { uri: localFilepath } = await Filesystem.getUri({
      directory: Directory[directory],
      path,
    });
    return { localFilepath, src: Capacitor.convertFileSrc(localFilepath) };
  }

  /** Delete a file from the local filesystem (native only) */
  public async deleteFile(localFilepath: string) {
    if (!Capacitor.isNativePlatform()) {
      throw new Error("deleteFile() is only supported on native platforms");
    }
    return await Filesystem.deleteFile({ path: localFilepath });
  }

  /**
   * Native only: check whether a file previously written via `saveFile` exists on disk, and if so
   * return its size in bytes. Uses the same path rule as `saveFile` so callers do not re-derive it.
   * Returns `{ exists: false }` when the file is not present (stat throws for a missing path).
   *
   * Deliberately does not return a webview src: callers that need one must resolve it at the point
   * of display via `getLocalAssetPathConfig`, so that no absolute path is ever persisted.
   */
  public async getSavedFileInfo(
    targetPath: string,
    options: { directory?: keyof typeof Directory; subdirectory?: string } = {}
  ): Promise<ISavedFileInfo> {
    if (!Capacitor.isNativePlatform()) {
      throw new Error("getSavedFileInfo() is only supported on native platforms");
    }
    const { directory = "Data", subdirectory = "" } = options;
    const path = (subdirectory ? subdirectory + "/" : "") + `${this.cacheName}/${targetPath}`;
    try {
      const { size } = await Filesystem.stat({ path, directory: Directory[directory] });
      return { exists: true, sizeBytes: size };
    } catch {
      return { exists: false };
    }
  }

  /**
   * Free space available to files this app writes, in bytes. The single point the disk-space API is
   * read from, so the plugin behind it can be swapped without touching callers. `realDiskFree` is
   * `volumeAvailableCapacityForImportantUsage` on iOS (counting space the OS will free on demand)
   * and the data partition on Android, where `saveFile` writes.
   *
   * PRIVACY: one of Apple's "required reason" APIs, declared as E174.1 in
   * `ios/App/App/PrivacyInfo.xcprivacy`, which forbids sending the value or anything derived from
   * it off-device. Compare it and discard it - never persist or display it, add it to
   * `device_info`, or pass it to Crashlytics.
   *
   * @returns free bytes, or `undefined` when the figure cannot be trusted (see
   * `normaliseFreeDiskSpaceBytes`). Callers MUST read that as "unknown" and carry on: a check that
   * cannot answer must never be what blocks a download.
   */
  public async getFreeDiskSpaceBytes(): Promise<number | undefined> {
    if (!Capacitor.isNativePlatform()) return undefined;
    try {
      const { realDiskFree } = await CommunityDevice.getInfo();
      return normaliseFreeDiskSpaceBytes(realDiskFree);
    } catch (error) {
      console.warn("[FILE MANAGER] Could not read free disk space", error);
      return undefined;
    }
  }

  /**
   * Native only: recursively delete a folder previously written to via `saveFile`, reclaiming the
   * storage it used. Uses the same path rule as `saveFile` so callers do not re-derive it.
   * Deleting a folder that does not exist is a no-op rather than an error.
   * @returns true if a folder was deleted, false if there was nothing to delete
   */
  public async deleteSavedFolder(
    targetPath: string,
    options: { directory?: keyof typeof Directory; subdirectory?: string } = {}
  ): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) {
      throw new Error("deleteSavedFolder() is only supported on native platforms");
    }
    const { directory = "Data", subdirectory = "" } = options;
    const path = (subdirectory ? subdirectory + "/" : "") + `${this.cacheName}/${targetPath}`;
    try {
      await Filesystem.rmdir({ path, directory: Directory[directory], recursive: true });
      return true;
    } catch (error) {
      // Distinguish "nothing to delete" (expected, e.g. a pack that was never downloaded) from a
      // real failure, which the caller should hear about rather than silently treat as success.
      const { exists } = await this.getSavedFileInfo(targetPath, options);
      if (!exists) return false;
      throw error;
    }
  }

  /**
   * Native only: resolve where `saveFile` writes to in the container the app is running in *now*.
   *
   * The container path is not stable across app updates on iOS (Apple TN2285), so this must be
   * called once per session and combined with a stored *relative* path at the point of use, rather
   * than baked into anything that gets persisted.
   */
  public async getLocalAssetPathConfig(): Promise<ILocalAssetPathConfig> {
    if (!Capacitor.isNativePlatform()) {
      throw new Error("getLocalAssetPathConfig() is only supported on native platforms");
    }
    const { uri } = await Filesystem.getUri({ path: this.cacheName, directory: Directory.Data });
    return { baseUri: uri, deploymentName: this.cacheName };
  }

  /**
   * @returns a URL to access the file (not currently used)
   * Adapted from https://www.npmjs.com/package/capacitor-blob-writer
   */
  private async getLocalUrl(relativePath: string) {
    // How the URI is obtained depends on the platform
    if (Capacitor.isNativePlatform()) {
      const { uri } = await Filesystem.getUri({
        path: `${this.cacheName}/${relativePath}`,
        directory: Directory.Data,
      });
      return Capacitor.convertFileSrc(uri);
    }
    // On web, return a URL from which to read the file
    else {
      const { data } = await Filesystem.readFile({
        path: `${this.cacheName}/${relativePath}`,
        directory: Directory.Data,
      });
      return URL.createObjectURL(new Blob([data]));
    }
  }

  public async getLocalFilepath(relativePath: string) {
    const { uri } = await Filesystem.stat({
      path: `${this.cacheName}/${relativePath}`,
      directory: Directory.Data,
    });
    const filePath = Capacitor.convertFileSrc(uri);
    return filePath;
  }
}

/**
 * Map a `realDiskFree` reading that cannot be trusted to `undefined` ("unknown") rather than to a
 * number a caller might act on.
 *
 * 0 is what the plugin resolves when the native read fails, so it cannot be told apart from a
 * genuinely full disk. Read as "unknown", a full device starts a download that fails as it does
 * today; read as "full", downloads would be blocked on every device the plugin cannot measure.
 */
export function normaliseFreeDiskSpaceBytes(realDiskFree: unknown): number | undefined {
  if (typeof realDiskFree !== "number" || !Number.isFinite(realDiskFree) || realDiskFree <= 0) {
    return undefined;
  }
  return realDiskFree;
}
