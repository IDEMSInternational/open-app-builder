import {
  FlowTypes,
  IRemoteContentBundle,
  IRemoteContentManifest,
  REMOTE_CONTENT_FLOW_TYPES,
} from "data-models";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

/** Folder (within the deployment's local storage) holding downloaded content packs */
export const REMOTE_CONTENT_STORAGE_FOLDER = "remote_content";

/** Longest wait for stored packs at startup, which delays globals and translations */
export const REMOTE_CONTENT_STARTUP_TIMEOUT_MS = 5000;

/** Minimum interval between automatic checks for new pack versions */
export const REMOTE_CONTENT_CHECK_INTERVAL_MS = 1000 * 60 * 60; // 1 hour

/** Minimum time between automatic update checks after one that failed */
export const REMOTE_CONTENT_RETRY_INTERVAL_MS = 1000 * 60 * 5; // 5 minutes

/** Retries for a manifest or bundle download, with backoff from the base delay */
export const REMOTE_CONTENT_DOWNLOAD_RETRY_LIMIT = 2;
export const REMOTE_CONTENT_DOWNLOAD_RETRY_BASE_DELAY_MS = 500;

/** SHA-256 of a string's UTF-8 bytes, as hex */
export function sha256Hex(text: string) {
  return bytesToHex(sha256(utf8ToBytes(text)));
}

/** Check that parsed json is a manifest for the given pack. Its version is used in file paths */
export function isRemoteContentManifest(value: any, pack: string): value is IRemoteContentManifest {
  return (
    !!value &&
    typeof value === "object" &&
    value.pack === pack &&
    typeof value.version === "string" &&
    /^[0-9a-f]{64}$/.test(value.version)
  );
}

/**
 * Compare dot-separated numeric versions, e.g. `0.26.13` or `v1.4`. Missing parts count as 0.
 * @returns negative if `a` is older, positive if newer, 0 if equal, undefined if either is not
 * a numeric version
 */
export function compareVersions(a: string, b: string): number | undefined {
  const partsA = parseVersion(a);
  const partsB = parseVersion(b);
  if (!partsA || !partsB) return undefined;
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const diff = (partsA[i] ?? 0) - (partsB[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function parseVersion(version: string) {
  const match = `${version ?? ""}`.trim().match(/^v?(\d+(?:\.\d+)*)$/);
  return match ? match[1].split(".").map(Number) : undefined;
}

/**
 * Reason a stored pack must not be applied by this app, or undefined if it can be.
 * A pack built from older content than the app's bundled content would undo newer content, so if
 * the app has a content version, a pack without a comparable one is skipped too.
 */
export function getRemoteContentSkipReason(
  pack: Pick<IRemoteContentBundle, "content_version" | "min_app_version">,
  app: { appVersion: string; contentVersion: string }
): string | undefined {
  const { content_version, min_app_version } = pack;
  if (min_app_version) {
    const comparison = compareVersions(app.appVersion, min_app_version);
    if (comparison === undefined || comparison < 0) {
      return `requires app version ${min_app_version} (app is ${app.appVersion})`;
    }
  }
  if (parseVersion(app.contentVersion)) {
    const comparison = compareVersions(content_version, app.contentVersion);
    if (comparison === undefined) {
      return `content version "${content_version}" can't be compared with bundled ${app.contentVersion}`;
    }
    if (comparison < 0) {
      return `content version ${content_version} is older than bundled ${app.contentVersion}`;
    }
  }
  return undefined;
}

/** Check that parsed json has the shape of a bundle for the given pack */
export function isRemoteContentBundle(value: any, pack: string): value is IRemoteContentBundle {
  return (
    !!value &&
    typeof value === "object" &&
    value.pack === pack &&
    isPlainObject(value.contents) &&
    Object.values(value.contents).every(isContentsEntryMap) &&
    isPlainObject(value.sheets) &&
    isPlainObject(value.translations)
  );
}

function isContentsEntryMap(entries: unknown) {
  return (
    isPlainObject(entries) &&
    Object.values(entries).every(
      (entry) => isPlainObject(entry) && typeof entry.flow_name === "string"
    )
  );
}

export function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Whether a Capacitor Filesystem error means the file does not exist. Native platforms give an
 * error code, web only a message.
 */
export function isMissingFileError(error: unknown) {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  return code === "OS-PLUG-FILE-0008" || /does not exist|no such file/i.test(message ?? "");
}

/** Copy of a bundle without the flow types a pack may not contain */
export function filterSupportedFlowTypes(bundle: IRemoteContentBundle): IRemoteContentBundle {
  const contents: IRemoteContentBundle["contents"] = {};
  const sheets: IRemoteContentBundle["sheets"] = {};
  for (const [flow_type, entries] of Object.entries(bundle.contents)) {
    if (!REMOTE_CONTENT_FLOW_TYPES.includes(flow_type as FlowTypes.FlowType)) {
      console.warn(`[REMOTE CONTENT] ${bundle.pack}: ignoring unsupported ${flow_type} flows`);
      continue;
    }
    contents[flow_type] = entries;
    sheets[flow_type] = bundle.sheets[flow_type] || {};
  }
  return { ...bundle, contents, sheets };
}
