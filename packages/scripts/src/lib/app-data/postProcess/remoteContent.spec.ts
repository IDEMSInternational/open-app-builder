import { createHash } from "crypto";
import { resolve } from "path";
import { readJsonSync, readFileSync, readdirSync, existsSync } from "fs-extra";
import { vol } from "memfs";
import type { FlowTypes, IRemoteContentBundle } from "data-models";
import {
  buildRemoteContentPacks,
  collectTranslatableStrings,
  writeRemoteContentPacks,
} from "./remoteContent";
import { Logger } from "../../../utils";

// Mock all fs calls to use memfs implementation
jest.mock("fs", () => require("memfs"));

const globalFlow = (flow_name: string, folder: string, rows: any[] = []) =>
  ({
    flow_type: "global",
    flow_name,
    status: "released",
    rows,
    _source: { name: folder, path: `${folder}/sheet.xlsx` },
  }) as FlowTypes.FlowTypeWithData;

const translatedRow = (name: string, value: string) => ({
  type: "declare_global_constant",
  name,
  value,
  _translations: { value: {} },
});

const defaults = {
  translations: {},
  content_version: "1.4.3",
  app_builder_version: "0.27.0",
};

/** yarn workspace scripts test -t remoteContent.spec.ts */
describe("Remote content packs", () => {
  beforeEach(() => {
    jest.spyOn(Logger, "warning").mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("builds one pack per remote sheets folder from the flows that came from it", () => {
    const packs = buildRemoteContentPacks({
      ...defaults,
      sources: [{ id: "1", name: "remote_globals", remote: true }],
      flows: [globalFlow("globals_a", "remote_globals"), globalFlow("globals_b", "other")],
    });
    expect(packs.length).toEqual(1);
    const bundle: IRemoteContentBundle = JSON.parse(packs[0].bundleText);
    expect(Object.keys(bundle.sheets.global)).toEqual(["globals_a"]);
    expect(bundle.contents.global.globals_a).toEqual({
      flow_type: "global",
      flow_name: "globals_a",
      _source: { name: "remote_globals", path: "remote_globals/sheet.xlsx" },
    });
    expect(bundle.content_version).toEqual("1.4.3");
    expect(bundle.min_app_version).toBeUndefined();
  });

  it("names the version after the bundle's SHA-256", () => {
    const [{ manifest, bundleText }] = buildRemoteContentPacks({
      ...defaults,
      sources: [{ id: "1", name: "remote_globals", remote: true, min_app_version: "0.26.0" }],
      flows: [globalFlow("globals_a", "remote_globals")],
    });
    const sha256 = createHash("sha256").update(bundleText, "utf8").digest("hex");
    expect(manifest).toEqual({
      pack: "remote_globals",
      version: sha256,
      size_kb: expect.any(Number),
      content_version: "1.4.3",
      min_app_version: "0.26.0",
      app_builder_version: "0.27.0",
    });
    expect(JSON.parse(bundleText).min_app_version).toEqual("0.26.0");
  });

  it("gives the same version for the same content", () => {
    const build = () =>
      buildRemoteContentPacks({
        ...defaults,
        sources: [{ id: "1", name: "remote_globals", remote: true }],
        flows: [globalFlow("globals_a", "remote_globals", [translatedRow("x", "Hello")])],
      })[0].manifest.version;
    expect(build()).toEqual(build());
  });

  it("gives the same version whatever order translation languages are listed in", () => {
    const build = (languages: string[]) => {
      const flags = Object.fromEntries(languages.map((code) => [code, true]));
      const row = { ...translatedRow("x", "Hello"), _translations: { value: flags } };
      const [pack] = buildRemoteContentPacks({
        ...defaults,
        translations: Object.fromEntries(languages.map((code) => [code, { Hello: code }])),
        sources: [{ id: "1", name: "remote_globals", remote: true }],
        flows: [globalFlow("globals_a", "remote_globals", [row])],
      });
      return pack;
    };
    const packA = build(["es", "fr"]);
    expect(packA.manifest.version).toEqual(build(["fr", "es"]).manifest.version);
    // other keys keep their order
    const [row] = JSON.parse(packA.bundleText).sheets.global.globals_a.rows;
    expect(Object.keys(row)).toEqual(["type", "name", "value", "_translations"]);
  });

  it("keeps unsupported flow types out of the pack, with a warning", () => {
    const template = { ...globalFlow("home", "remote_globals"), flow_type: "template" as const };
    const [pack] = buildRemoteContentPacks({
      ...defaults,
      sources: [{ id: "1", name: "remote_globals", remote: true }],
      flows: [globalFlow("globals_a", "remote_globals"), template],
    });
    expect(Object.keys(JSON.parse(pack.bundleText).sheets)).toEqual(["global"]);
    expect(Logger.warning).toHaveBeenCalledTimes(1);
  });

  it("writes no pack for a folder with no supported flows, with one warning", () => {
    const template = { ...globalFlow("home", "remote_globals"), flow_type: "template" as const };
    for (const flows of [[], [template]]) {
      (Logger.warning as jest.Mock).mockClear();
      const packs = buildRemoteContentPacks({
        ...defaults,
        sources: [{ id: "1", name: "remote_globals", remote: true }],
        flows,
      });
      expect(packs).toEqual([]);
      expect(Logger.warning).toHaveBeenCalledTimes(1);
    }
  });

  it("includes only the translation strings the pack's flows use", () => {
    const [pack] = buildRemoteContentPacks({
      ...defaults,
      translations: {
        es: { Hello: "Hola", Goodbye: "Adiós" },
        fr: { Goodbye: "Au revoir" },
      },
      sources: [{ id: "1", name: "remote_globals", remote: true }],
      flows: [globalFlow("globals_a", "remote_globals", [translatedRow("greeting", "Hello")])],
    });
    expect(JSON.parse(pack.bundleText).translations).toEqual({ es: { Hello: "Hola" } });
  });

  it("collects translatable strings from nested rows and data list columns", () => {
    const strings = collectTranslatableStrings([
      {
        flow_type: "template",
        flow_name: "t",
        rows: [
          {
            type: "display_group",
            name: "group",
            rows: [{ type: "text", name: "text", value: "Nested", _translations: { value: {} } }],
          },
          { type: "text", name: "untranslated", value: "Not translated" },
        ],
      },
      {
        flow_type: "data_list",
        flow_name: "d",
        rows: [{ id: "1", label: "Label", _translatedFields: { label: { eng: "Label" } } }],
      },
    ] as any);
    expect([...strings].sort()).toEqual(["Label", "Nested"]);
  });

  describe("writeRemoteContentPacks", () => {
    afterEach(() => vol.reset());

    it("writes the manifest and bundle, replacing previous output", () => {
      const outputFolder = "mock/app_data/remote_content";
      vol.fromNestedJSON({ old_pack: { "old_pack.content.json": "{}" } }, outputFolder);
      const packs = buildRemoteContentPacks({
        ...defaults,
        sources: [{ id: "1", name: "remote_globals", remote: true }],
        flows: [globalFlow("globals_a", "remote_globals")],
      });
      writeRemoteContentPacks(outputFolder, packs);
      const { version } = packs[0].manifest;
      expect(existsSync(resolve(outputFolder, "old_pack"))).toBe(false);
      expect(readdirSync(resolve(outputFolder, "remote_globals")).sort()).toEqual(
        ["remote_globals.content.json", `remote_globals.sheets.${version}.json`].sort()
      );
      const manifest = readJsonSync(
        resolve(outputFolder, "remote_globals/remote_globals.content.json")
      );
      expect(manifest.version).toEqual(version);
      const bundleText = readFileSync(
        resolve(outputFolder, `remote_globals/remote_globals.sheets.${version}.json`),
        "utf8"
      );
      expect(bundleText).toEqual(packs[0].bundleText);
    });
  });
});
