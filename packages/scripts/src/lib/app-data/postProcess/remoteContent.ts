import * as path from "path";
import * as fs from "fs-extra";
import chalk from "chalk";
import { createHash } from "crypto";
import {
  FlowTypes,
  getRemoteContentBundleFileName,
  getRemoteContentManifestFileName,
  IRemoteContentBundle,
  IRemoteContentManifest,
  ISheetsSource,
  REMOTE_CONTENT_FLOW_TYPES,
} from "data-models";
import { Logger, sortJsonKeys } from "../../../utils";

type ITranslationStrings = IRemoteContentBundle["translations"];

export interface IRemoteContentPack {
  manifest: IRemoteContentManifest;
  /** Serialised bundle, whose SHA-256 is the manifest `version` */
  bundleText: string;
}

interface IBuildOptions {
  /** `sheets_folders` entries marked `remote` */
  sources: ISheetsSource[];
  /** Flows written to the app sheets folder. Each belongs to the pack named by `_source.name` */
  flows: FlowTypes.FlowTypeWithData[];
  translations: ITranslationStrings;
  content_version: string;
  app_builder_version: string;
}

/**
 * Build a remote content pack for each remote sheets folder. A flow belongs to a pack if the copy
 * that won during the sync (later `sheets_folders` entries win) came from that folder.
 */
export function buildRemoteContentPacks(options: IBuildOptions): IRemoteContentPack[] {
  const { sources, flows, translations, content_version, app_builder_version } = options;
  const packs: IRemoteContentPack[] = [];
  for (const { name: pack, min_app_version } of sources) {
    const packFlows = flows
      .filter((flow) => flow._source?.name === pack)
      .sort((a, b) => compareStrings(flowKey(a), flowKey(b)));
    const unsupported = packFlows.filter(
      (flow) => !REMOTE_CONTENT_FLOW_TYPES.includes(flow.flow_type)
    );
    const supported = packFlows.filter((flow) =>
      REMOTE_CONTENT_FLOW_TYPES.includes(flow.flow_type)
    );
    const flowTypes = REMOTE_CONTENT_FLOW_TYPES.join(", ");
    const unsupportedList = `Kept in the app bundle only:\n${unsupported.map(flowKey).join("\n")}`;
    if (supported.length === 0) {
      Logger.warning({
        msg1: `Remote content pack "${pack}" has no ${flowTypes} flows, so it is not written`,
        msg2:
          unsupported.length > 0
            ? unsupportedList
            : "A sheet is only in a pack if the copy used comes from that folder (later sheets_folders entries win)",
      });
      continue;
    }
    if (unsupported.length > 0) {
      Logger.warning({
        msg1: `Remote content pack "${pack}" can only contain ${flowTypes} flows`,
        msg2: unsupportedList,
      });
    }
    const bundle: IRemoteContentBundle = {
      pack,
      content_version,
      ...(min_app_version && { min_app_version }),
      contents: {},
      sheets: {},
      translations: sortJsonKeys(
        filterTranslationStrings(translations, collectTranslatableStrings(supported))
      ),
    };
    for (const flow of supported) {
      const { flow_type, flow_name } = flow;
      bundle.contents[flow_type] ??= {};
      bundle.sheets[flow_type] ??= {};
      bundle.contents[flow_type][flow_name] = toContentsEntry(flow);
      bundle.sheets[flow_type][flow_name] = sortTranslationLanguages(flow);
    }
    const bundleText = JSON.stringify(bundle);
    const manifest: IRemoteContentManifest = {
      pack,
      version: createHash("sha256").update(bundleText, "utf8").digest("hex"),
      size_kb: Math.round(Buffer.byteLength(bundleText, "utf8") / 102.4) / 10,
      content_version,
      ...(min_app_version && { min_app_version }),
      app_builder_version,
    };
    packs.push({ manifest, bundleText });
  }
  return packs;
}

/** Write each pack's manifest and bundle to `{outputFolder}/{pack}/`, replacing previous output */
export function writeRemoteContentPacks(outputFolder: string, packs: IRemoteContentPack[]) {
  fs.removeSync(outputFolder);
  for (const { manifest, bundleText } of packs) {
    const { pack, version, size_kb } = manifest;
    const packFolder = path.resolve(outputFolder, pack);
    fs.ensureDirSync(packFolder);
    fs.writeFileSync(
      path.resolve(packFolder, getRemoteContentBundleFileName(pack, version)),
      bundleText
    );
    fs.writeFileSync(
      path.resolve(packFolder, getRemoteContentManifestFileName(pack)),
      JSON.stringify(manifest, null, 2)
    );
    console.log(
      chalk.green(`Remote content pack ${pack}: ${version.slice(0, 12)} (${size_kb} kb)`)
    );
  }
}

function flowKey({ flow_type, flow_name }: FlowTypes.FlowTypeBase) {
  return `${flow_type}/${flow_name}`;
}

/** Plain `<` order, which unlike `localeCompare` doesn't depend on the machine's locale */
function compareStrings(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Copy of a flow with the language keys of `_translations` and `_translatedFields` sorted, as they
 * follow directory listing order, which can differ between machines and would change the version.
 * Other keys keep their order, which can matter (the first matching `_overrides` entry wins)
 */
function sortTranslationLanguages<T>(value: T): T {
  if (Array.isArray(value)) return value.map(sortTranslationLanguages) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      key === "_translations" || key === "_translatedFields"
        ? sortJsonKeys(child)
        : sortTranslationLanguages(child),
    ])
  ) as T;
}

/** Contents entry for a flow, matching the bundled sheets contents.json */
function toContentsEntry(flow: FlowTypes.FlowTypeWithData): FlowTypes.FlowTypeBase {
  const { rows, status, ...entry } = flow;
  return entry;
}

/**
 * Source strings of the fields the app translates: those named in a row's `_translations`, and
 * data list columns named in `_translatedFields`. Nested rows and row values are included.
 */
export function collectTranslatableStrings(flows: FlowTypes.FlowTypeWithData[]) {
  const strings = new Set<string>();
  const visit = (value: any) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const fields = [
      ...Object.keys(value._translations || {}),
      ...Object.keys(value._translatedFields || {}),
    ];
    for (const field of fields) {
      if (typeof value[field] === "string") strings.add(value[field]);
    }
    for (const [key, child] of Object.entries(value)) {
      if (!key.startsWith("_")) visit(child);
    }
  };
  flows.forEach((flow) => visit(flow.rows));
  return strings;
}

function filterTranslationStrings(translations: ITranslationStrings, sources: Set<string>) {
  const filtered: ITranslationStrings = {};
  for (const [language_code, strings] of Object.entries(translations)) {
    const entries = Object.entries(strings).filter(([source]) => sources.has(source));
    if (entries.length > 0) filtered[language_code] = Object.fromEntries(entries);
  }
  return filtered;
}
