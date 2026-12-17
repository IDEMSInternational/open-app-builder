import type { RemoteContentService } from "./remote-content.service";

/** Remote content service with no packs, ready when the given promise resolves */
export class MockRemoteContentService implements Partial<RemoteContentService> {
  public activePacks: RemoteContentService["activePacks"] = [];

  constructor(private readyPromise: Promise<boolean> = Promise.resolve(true)) {}

  public ready() {
    return this.readyPromise;
  }
}
