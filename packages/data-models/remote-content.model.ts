import type { FlowTypes } from "./flowTypes";

/** Flow types a remote content pack may contain */
export const REMOTE_CONTENT_FLOW_TYPES: FlowTypes.FlowType[] = ["global"];

type IFlowsByType<T> = { [flow_type in FlowTypes.FlowType]?: { [flow_name: string]: T } };

/**
 * Parsed sheets and translation strings published together as one version of a remote content
 * pack. Written by the sync and applied by the app over its bundled content.
 */
export interface IRemoteContentBundle {
  /** Pack name, the `name` of the remote `sheets_folders` entry */
  pack: string;
  /** Deployment `_content_version` at sync time. An app with newer bundled content ignores the pack */
  content_version: string;
  /** Lowest app-builder version that may apply the pack. Not checked if unset */
  min_app_version?: string;
  /** Contents entries (flows without rows), as in the bundled sheets `contents.json` */
  contents: IFlowsByType<FlowTypes.FlowTypeBase>;
  /** Full flow data */
  sheets: IFlowsByType<FlowTypes.FlowTypeWithData>;
  /** Translated strings used by the pack's flows, by language code then source text */
  translations: { [language_code: string]: { [source_text: string]: string } };
}

/** Describes the current published version of a remote content pack */
export interface IRemoteContentManifest {
  pack: string;
  /** SHA-256 (hex) of the bundle file, which is named after it */
  version: string;
  /** Bundle file size */
  size_kb: number;
  content_version: string;
  min_app_version?: string;
  /** App-builder version used by the sync */
  app_builder_version: string;
}

/** Manifest file name, relative to the pack folder */
export function getRemoteContentManifestFileName(pack: string) {
  return `${pack}.content.json`;
}

/** Bundle file name, relative to the pack folder */
export function getRemoteContentBundleFileName(pack: string, version: string) {
  return `${pack}.sheets.${version}.json`;
}
