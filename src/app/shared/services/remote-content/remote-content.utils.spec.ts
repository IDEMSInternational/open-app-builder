import { IRemoteContentBundle } from "data-models";
import {
  compareVersions,
  filterSupportedFlowTypes,
  getRemoteContentSkipReason,
  isMissingFileError,
  isRemoteContentBundle,
  isRemoteContentManifest,
  sha256Hex,
} from "./remote-content.utils";

/**
 * yarn ng test --include src/app/shared/services/remote-content/remote-content.utils.spec.ts
 */
describe("remote content utils", () => {
  describe("compareVersions", () => {
    it("compares numeric versions", () => {
      expect(compareVersions("0.26.13", "0.26.9")).toBeGreaterThan(0);
      expect(compareVersions("0.26.9", "0.27.0")).toBeLessThan(0);
      expect(compareVersions("1.4.3", "1.4.3")).toEqual(0);
    });

    it("treats missing parts as 0 and allows a leading v", () => {
      expect(compareVersions("1.4", "1.4.0")).toEqual(0);
      expect(compareVersions("v1.5", "1.4.9")).toBeGreaterThan(0);
    });

    it("returns undefined for versions that are not numeric", () => {
      expect(compareVersions("", "1.0.0")).toBeUndefined();
      expect(compareVersions("1.0.0-beta", "1.0.0")).toBeUndefined();
      expect(compareVersions("release", "1.0.0")).toBeUndefined();
    });
  });

  describe("getRemoteContentSkipReason", () => {
    const app = { appVersion: "0.27.0", contentVersion: "1.4.3" };

    it("allows a pack with no requirements", () => {
      const noBundledVersion = { ...app, contentVersion: "" };
      expect(getRemoteContentSkipReason({ content_version: "" }, noBundledVersion)).toBeUndefined();
    });

    it("skips a pack that needs a newer app", () => {
      const pack = { content_version: "1.4.3", min_app_version: "0.28.0" };
      expect(getRemoteContentSkipReason(pack, app)).toContain("requires app version 0.28.0");
    });

    it("skips a pack with a min_app_version that cannot be compared", () => {
      const pack = { content_version: "1.4.3", min_app_version: "next" };
      expect(getRemoteContentSkipReason(pack, app)).toBeDefined();
    });

    it("allows a pack whose min_app_version is met", () => {
      const pack = { content_version: "1.4.3", min_app_version: "0.27.0" };
      expect(getRemoteContentSkipReason(pack, app)).toBeUndefined();
    });

    it("skips a pack built from content older than the bundled content", () => {
      const pack = { content_version: "1.4.2" };
      expect(getRemoteContentSkipReason(pack, app)).toContain("older than bundled 1.4.3");
    });

    it("allows a pack built from the same or newer content", () => {
      expect(getRemoteContentSkipReason({ content_version: "1.4.3" }, app)).toBeUndefined();
      expect(getRemoteContentSkipReason({ content_version: "1.5.0" }, app)).toBeUndefined();
    });

    it("skips a pack without a comparable content version when the app has one", () => {
      expect(getRemoteContentSkipReason({ content_version: "" }, app)).toContain("compared");
      expect(getRemoteContentSkipReason({ content_version: "draft" }, app)).toContain("compared");
    });

    it("allows a pack when the app has no comparable content version", () => {
      for (const contentVersion of ["", "draft"]) {
        for (const content_version of ["", "1.0.0"]) {
          const result = getRemoteContentSkipReason(
            { content_version },
            { ...app, contentVersion }
          );
          expect(result).toBeUndefined();
        }
      }
    });
  });

  describe("isRemoteContentBundle", () => {
    const bundle = { pack: "pack_1", contents: {}, sheets: {}, translations: {} };

    it("accepts a bundle for the named pack", () => {
      expect(isRemoteContentBundle(bundle, "pack_1")).toBeTrue();
    });

    it("rejects a bundle for another pack, or missing fields", () => {
      expect(isRemoteContentBundle(bundle, "pack_2")).toBeFalse();
      expect(isRemoteContentBundle({ ...bundle, sheets: [] }, "pack_1")).toBeFalse();
      expect(isRemoteContentBundle({ pack: "pack_1" }, "pack_1")).toBeFalse();
      expect(isRemoteContentBundle(null, "pack_1")).toBeFalse();
    });

    it("rejects a bundle with a malformed contents entry", () => {
      const withEntry = (entry: unknown) => ({ ...bundle, contents: { global: { g: entry } } });
      expect(isRemoteContentBundle(withEntry({ flow_name: "g" }), "pack_1")).toBeTrue();
      expect(isRemoteContentBundle(withEntry(null), "pack_1")).toBeFalse();
      expect(isRemoteContentBundle(withEntry({}), "pack_1")).toBeFalse();
      expect(
        isRemoteContentBundle({ ...bundle, contents: { global: null } }, "pack_1")
      ).toBeFalse();
    });
  });

  describe("isMissingFileError", () => {
    it("recognises a missing file on native and web", () => {
      expect(isMissingFileError({ code: "OS-PLUG-FILE-0008", message: "" })).toBeTrue();
      expect(isMissingFileError(new Error("File does not exist."))).toBeTrue();
    });

    it("treats other errors as read failures", () => {
      expect(isMissingFileError({ code: "OS-PLUG-FILE-0013", message: "failed" })).toBeFalse();
      expect(isMissingFileError(new Error("QuotaExceededError"))).toBeFalse();
      expect(isMissingFileError(undefined)).toBeFalse();
    });
  });

  describe("filterSupportedFlowTypes", () => {
    it("keeps only global flows", () => {
      const bundle: IRemoteContentBundle = {
        pack: "pack_1",
        content_version: "",
        contents: {
          global: { g: { flow_name: "g", flow_type: "global" } },
          template: { t: { flow_name: "t", flow_type: "template" } },
        },
        sheets: {
          global: { g: { flow_name: "g", flow_type: "global", rows: [] } },
          template: { t: { flow_name: "t", flow_type: "template", rows: [] } },
        },
        translations: { es: { Hello: "Hola" } },
      };
      const filtered = filterSupportedFlowTypes(bundle);
      expect(Object.keys(filtered.contents)).toEqual(["global"]);
      expect(Object.keys(filtered.sheets)).toEqual(["global"]);
      expect(filtered.pack).toEqual("pack_1");
      expect(filtered.translations).toEqual({ es: { Hello: "Hola" } });
    });
  });
  describe("sha256Hex", () => {
    it("matches the hash the content sync writes as the version", () => {
      // node: createHash("sha256").update(text, "utf8").digest("hex")
      expect(sha256Hex('{"text":"Salamu, ¿qué tal? 👋"}')).toEqual(
        "857467fa17282c97cbd497f8fe6cf9aec99753cc88595af500c5db22fe47b60f"
      );
    });
  });

  describe("isRemoteContentManifest", () => {
    const version = "a".repeat(64);

    it("accepts a manifest for the pack", () => {
      expect(isRemoteContentManifest({ pack: "pack_1", version }, "pack_1")).toBeTrue();
    });

    it("rejects another pack's manifest, or a version that is not a hash", () => {
      expect(isRemoteContentManifest({ pack: "pack_2", version }, "pack_1")).toBeFalse();
      expect(isRemoteContentManifest({ pack: "pack_1", version: "../x" }, "pack_1")).toBeFalse();
      expect(isRemoteContentManifest(null, "pack_1")).toBeFalse();
    });
  });
});
