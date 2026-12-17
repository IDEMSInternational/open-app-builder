import { DeploymentService } from "../deployment/deployment.service";
import { RemoteContentStoreService } from "./remote-content-store.service";

/**
 * yarn ng test --include src/app/shared/services/remote-content/remote-content-store.service.spec.ts
 */
describe("RemoteContentStoreService", () => {
  let store: RemoteContentStoreService;
  let readText: jasmine.Spy;

  beforeEach(() => {
    store = new RemoteContentStoreService({ config: { name: "test" } } as DeploymentService);
    // Capacitor plugins can't be stubbed (they sit behind a Proxy), so stub the file read instead
    readText = spyOn<any>(store, "readText");
  });

  describe("readState", () => {
    it("returns an empty state when none is stored", async () => {
      readText.and.resolveTo(null);
      await expectAsync(store.readState()).toBeResolvedTo({ packs: {} });
    });

    it("returns the stored state", async () => {
      const active = { version: "v1", content_version: "1.0.0", stored_at: "2026-12-17" };
      const state = { packs: { pack_1: { active } } };
      readText.and.resolveTo(JSON.stringify(state));
      await expectAsync(store.readState()).toBeResolvedTo(state);
    });

    it("returns an empty state when the stored file is not valid", async () => {
      spyOn(console, "error");
      for (const text of ["", "{", "null", '{"packs":[]}', '{"packs":"x"}']) {
        readText.and.resolveTo(text);
        await expectAsync(store.readState()).withContext(text).toBeResolvedTo({ packs: {} });
      }
    });

    it("throws when the stored file can't be read", async () => {
      readText.and.rejectWith(new Error("read failed"));
      await expectAsync(store.readState()).toBeRejectedWithError("read failed");
    });
  });
});
