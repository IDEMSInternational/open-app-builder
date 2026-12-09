import type { DbService } from "../db/db.service";
import type { DeploymentService } from "../deployment/deployment.service";
import { ITaskEntry, TaskActionService } from "./task-action.service";

describe("TaskActionService", () => {
  let listeners: { type: string; listener: EventListener }[];
  let put: jasmine.Spy;
  let originalOnBlur: typeof window.onblur;
  let originalOnFocus: typeof window.onfocus;

  beforeEach(async () => {
    listeners = [];
    spyOn(window, "addEventListener").and.callFake((type: string, listener: EventListener) => {
      listeners.push({ type, listener });
    });
    originalOnBlur = window.onblur;
    originalOnFocus = window.onfocus;
    put = jasmine.createSpy("put").and.resolveTo();
    const db = { ready: async () => true, table: () => ({ put }) } as unknown as DbService;
    const deployment = {
      config: { _app_builder_version: "1.0.0" },
    } as unknown as DeploymentService;
    await new TaskActionService(db, deployment).ready();
  });

  afterEach(() => {
    window.onblur = originalOnBlur;
    window.onfocus = originalOnFocus;
  });

  const dispatch = async (type: string, event = new Event(type, { cancelable: true })) => {
    for (const entry of listeners.filter((l) => l.type === type)) {
      await entry.listener(event);
    }
    return event;
  };

  it("does not ask the user to confirm before the page unloads", async () => {
    const event = await dispatch("beforeunload");
    expect(event.defaultPrevented).toBeFalse();
  });

  it("records the session as ended when the page is hidden", async () => {
    await dispatch("pagehide");
    const session: ITaskEntry = put.calls.mostRecent().args[0];
    expect(session.task_id).toEqual("app_session");
    expect(session._completed).toBeTrue();
    expect(session.actions.map((a) => a.type)).toEqual(["started", "ended"]);
  });
});
