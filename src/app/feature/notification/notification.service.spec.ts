import { TestBed } from "@angular/core/testing";
import { Capacitor, PermissionState } from "@capacitor/core";
import {
  CancelOptions,
  LocalNotifications,
  LocalNotificationsPlugin,
  ScheduleOptions,
} from "@capacitor/local-notifications";
import { of } from "rxjs";
import { NotificationService } from "./notification.service";
import { AppConfigService } from "src/app/shared/services/app-config/app-config.service";
import { DynamicDataService } from "src/app/shared/services/dynamic-data/dynamic-data.service";
import { LocalStorageService } from "src/app/shared/services/local-storage/local-storage.service";
import { INotification, IDBNotification, INotificationInternal } from "./notification.types";
import type { FlowTypes } from "data-models";
import { IAppConfig } from "data-models/appConfig";
import { CapacitorEventService } from "src/app/shared/services/capacitor-event/capacitor-event.service";
import { MockCapacitorEventService } from "src/app/shared/services/capacitor-event/capacitor-event.mock.spec";
import { TemplateActionRegistry } from "src/app/shared/components/template/services/instance/template-action.registry";
import { SystemVariableService } from "src/app/shared/services/system-variable/system-variable.service";
import { AppStartupService } from "src/app/shared/services/app-startup/app-startup.service";

/**
 * Mock methods designed to replace native calls to capacitor api
 * Individual tests can also spy on these methods and replace with their own return objects
 *
 * This requires test code to call LocalNotification api via an intermediate variable,
 * as the native api uses proxy objects that cannot be directly mocked
 */
export class MockCapacitorLocalNotifications implements Partial<LocalNotificationsPlugin> {
  async checkPermissions() {
    return { display: "granted" as PermissionState };
  }
  async requestPermissions() {
    return { display: "granted" as PermissionState };
  }
  async checkExactNotificationSetting() {
    return { exact_alarm: "granted" as PermissionState };
  }
  async schedule(options: ScheduleOptions) {
    return { notifications: [] };
  }
  async getPending() {
    return { notifications: [] };
  }

  async cancel(options: CancelOptions) {
    return;
  }
}

const mockNotificationDefaults: IAppConfig["NOTIFICATION_DEFAULTS"] = {
  title: "Default Title",
  text: "Default Text",
  time: { hour: 0, minute: 0 },
};

const mockAppConfig: Partial<IAppConfig> = {
  NOTIFICATION_DEFAULTS: mockNotificationDefaults,
};

const validNotification: INotification = {
  id: "test-notification",
  schedule_at: new Date(Date.now() + 60000).toISOString(), // 1 minute from now
  title: "Test Title",
  text: "Test Text",
};
const validNotificationInternal: INotificationInternal = {
  body: validNotification.text,
  id: 12345,
  extra: { source: "action", id: validNotification.id },
  title: validNotification.title,
  schedule: {
    at: new Date(validNotification.schedule_at),
  },
};

/**
 * Call standalone tests via:
 * yarn ng test --include src\app\feature\notification\notification.service.spec.ts
 */
describe("NotificationService", () => {
  let service: NotificationService;
  let mockLocalStorageService: jasmine.SpyObj<LocalStorageService>;
  let mockAppConfigService: jasmine.SpyObj<AppConfigService>;
  let mockDynamicDataService: jasmine.SpyObj<DynamicDataService>;
  let mockTemplateActionRegistry: jasmine.SpyObj<TemplateActionRegistry>;
  let mockSystemVariableService: jasmine.SpyObj<SystemVariableService>;

  let scheduleSpy: jasmine.Spy<(typeof LocalNotifications)["schedule"]>;

  beforeEach(async () => {
    // Create spy objects
    mockLocalStorageService = jasmine.createSpyObj("LocalStorageService", ["setProtected"]);
    mockAppConfigService = jasmine.createSpyObj("AppConfigService", ["appConfig"]);
    mockDynamicDataService = jasmine.createSpyObj("DynamicDataService", [
      "upsert",
      "bulkUpsert",
      "remove",
      "resetFlow",
      "query$",
      "ready",
    ]);
    mockTemplateActionRegistry = jasmine.createSpyObj("TemplateActionRegistry", [
      "trigger",
      "register",
    ]);
    mockSystemVariableService = jasmine.createSpyObj("SystemVariableService", [
      "set",
      "get",
      "remove",
    ]);

    // Setup default return values
    mockAppConfigService.appConfig.and.returnValue(mockAppConfig as IAppConfig);
    mockDynamicDataService.query$.and.returnValue(of([]));

    TestBed.configureTestingModule({
      providers: [
        { provide: LocalStorageService, useValue: mockLocalStorageService },
        { provide: AppConfigService, useValue: mockAppConfigService },
        { provide: DynamicDataService, useValue: mockDynamicDataService },
        { provide: CapacitorEventService, useValue: new MockCapacitorEventService() },
        { provide: TemplateActionRegistry, useValue: mockTemplateActionRegistry },
        { provide: SystemVariableService, useValue: mockSystemVariableService },
      ],
    });

    service = TestBed.inject(NotificationService);

    // Most tests assume app startup has finished, so notification actions run straight away
    TestBed.inject(AppStartupService).markComplete();

    // Replace localnotification api with mock
    service["api"] = new MockCapacitorLocalNotifications() as any as LocalNotificationsPlugin;

    // Create shared schedule spy as used in most other tests
    scheduleSpy = spyOn(service["api"], "schedule").and.resolveTo({ notifications: [] });
  });

  it("should be created", () => {
    expect(service).toBeTruthy();
  });

  it("should set permission status to system variables", async () => {
    await service["checkPermissions"]();
    expect(mockSystemVariableService.set).toHaveBeenCalledWith(
      "NOTIFICATION_PERMISSION_STATUS",
      "granted"
    );
  });

  it("should update permission status system variable after permission request", async () => {
    const checkPermissionsSpy = spyOn(service["api"], "checkPermissions").and.resolveTo({
      display: "prompt" as PermissionState,
    });
    // Android only returns granted/denied from request, so status should come from re-check
    spyOn(service["api"], "requestPermissions").and.callFake(async () => {
      checkPermissionsSpy.and.resolveTo({ display: "prompt-with-rationale" as PermissionState });
      return { display: "denied" as PermissionState };
    });
    const status = await service.requestPermission();
    expect(status).toEqual("prompt-with-rationale");
    expect(mockSystemVariableService.set).toHaveBeenCalledWith(
      "NOTIFICATION_PERMISSION_STATUS",
      "prompt-with-rationale"
    );
  });

  describe("scheduleNotification", () => {
    it("should schedule a valid notification", async () => {
      await service.scheduleNotification(validNotification);

      expect(scheduleSpy).toHaveBeenCalledOnceWith({
        notifications: [
          jasmine.objectContaining({
            id: jasmine.any(Number),
            extra: { id: validNotification.id, source: "action" },
          }),
        ],
      });

      expect(mockDynamicDataService.upsert).toHaveBeenCalledWith(
        "data_list",
        "_notifications",
        jasmine.objectContaining({
          id: validNotification.id,
          _internal_id: jasmine.any(Number),
        })
      );
    });

    it("should use default title and text when not provided", async () => {
      const notificationWithoutDefaults: INotification = {
        id: "test-notification",
        schedule_at: new Date(Date.now() + 60000).toISOString(),
      };

      await service.scheduleNotification(notificationWithoutDefaults);
      expect(scheduleSpy).toHaveBeenCalledWith({
        notifications: [
          jasmine.objectContaining({
            title: mockNotificationDefaults.title,
            body: mockNotificationDefaults.text,
          }),
        ],
      });
    });

    it("should cancel existing notification with same id before scheduling new one", async () => {
      const existingNotification: IDBNotification = {
        ...validNotification,
        status: "pending",
        _internal_id: 12345,
      };
      mockDynamicDataService.query$.and.returnValue(of([existingNotification]));

      const cancelSpy = spyOn(service["api"], "cancel").and.resolveTo();

      await service.scheduleNotification(validNotification);

      expect(cancelSpy).toHaveBeenCalledWith({
        notifications: [{ id: 12345 }],
      });
    });

    it("should not schedule notification without id", async () => {
      const invalidNotification = {
        schedule_at: new Date(Date.now() + 60000).toISOString(),
        title: "Test",
      } as INotification;
      const consoleWarnSpy = spyOn(console, "warn");
      await service.scheduleNotification(invalidNotification);
      expect(consoleWarnSpy).toHaveBeenCalledOnceWith(
        "[Notification]",
        "id not specified",
        "cannot create"
      );
      expect(scheduleSpy).not.toHaveBeenCalled();
    });

    it("should not schedule notification without schedule_at", async () => {
      const invalidNotification = {
        id: "test",
        title: "Test",
      } as INotification;
      const consoleWarnSpy = spyOn(console, "warn");
      await service.scheduleNotification(invalidNotification);
      expect(consoleWarnSpy).toHaveBeenCalledOnceWith(
        "[Notification]",
        "schedule_at not specified",
        "cannot create"
      );
      expect(scheduleSpy).not.toHaveBeenCalled();
    });

    it("should not schedule notification with past schedule_at", async () => {
      const invalidNotification: INotification = {
        id: "test",
        schedule_at: new Date(Date.now() - 60000).toISOString(), // 1 minute ago
        title: "Test",
        text: "test text",
      };
      const consoleWarnSpy = spyOn(console, "warn");
      await service.scheduleNotification(invalidNotification);
      expect(consoleWarnSpy).toHaveBeenCalled();
      expect(scheduleSpy).not.toHaveBeenCalled();
    });

    it("should handle native scheduling errors and rollback", async () => {
      // replace schedule spay
      service["api"].schedule = jasmine.createSpy().and.throwError("Native api schedule error");

      spyOn(service, "cancelNotification").and.resolveTo();
      const consoleErrorSpy = spyOn(console, "error");
      await service.scheduleNotification(validNotification);
      expect(consoleErrorSpy).toHaveBeenCalledOnceWith(
        "[Notification]",
        // Error object passed as second param
        jasmine.objectContaining({ message: "Native api schedule error" })
      );
      expect(mockDynamicDataService.upsert).not.toHaveBeenCalled();
      expect(service.cancelNotification).toHaveBeenCalledWith(validNotification.id);
    });
  });

  describe("cancelNotification", () => {
    it("should cancel existing notification", async () => {
      const existingNotification: IDBNotification = {
        id: "test-notification",
        schedule_at: new Date(Date.now() + 60000).toISOString(),
        status: "pending",
        _internal_id: 12345,
      };
      mockDynamicDataService.query$.and.returnValue(of([existingNotification]));

      const cancelSpy = spyOn(service["api"], "cancel").and.resolveTo();

      await service.cancelNotification("test-notification");

      expect(cancelSpy).toHaveBeenCalledWith({
        notifications: [{ id: 12345 }],
      });
      expect(mockDynamicDataService.remove).toHaveBeenCalledWith("data_list", "_notifications", [
        "test-notification",
      ]);
    });

    it("should do nothing when notification does not exist", async () => {
      mockDynamicDataService.query$.and.returnValue(of([]));

      const cancelSpy = spyOn(service["api"], "cancel").and.resolveTo();

      await service.cancelNotification("non-existent");

      expect(cancelSpy).not.toHaveBeenCalled();
      expect(mockDynamicDataService.remove).not.toHaveBeenCalled();
    });
  });

  describe("cancelAll", () => {
    const actionNotification = { id: 1, extra: { source: "action", id: "action_notification" } };
    const campaignNotification = { id: 2, extra: { campaign_id: "campaign_1", row_id: "row_1" } };

    it("should cancel all notifications booked by the notification action", async () => {
      spyOn(service["api"], "getPending").and.resolveTo({
        notifications: [actionNotification, campaignNotification] as any,
      });
      const cancelSpy = spyOn(service["api"], "cancel").and.resolveTo();

      await service.cancelAll();

      expect(cancelSpy).toHaveBeenCalledOnceWith({
        notifications: [actionNotification] as any,
      });
      expect(mockDynamicDataService.resetFlow).toHaveBeenCalledWith("data_list", "_notifications");
    });

    it("should not cancel notifications booked by other sources (e.g. campaigns)", async () => {
      spyOn(service["api"], "getPending").and.resolveTo({
        notifications: [campaignNotification] as any,
      });
      const cancelSpy = spyOn(service["api"], "cancel").and.resolveTo();

      await service.cancelAll();

      expect(cancelSpy).not.toHaveBeenCalled();
      expect(mockDynamicDataService.resetFlow).toHaveBeenCalledWith("data_list", "_notifications");
    });
  });

  describe("permission validation", () => {
    it("should reject scheduling when permissions are unsupported", async () => {
      const consoleWarnSpy = spyOn(console, "warn");
      spyOn(service["api"], "checkPermissions").and.resolveTo({
        display: "denied" as PermissionState,
      });
      spyOn(service["api"], "requestPermissions").and.resolveTo({
        display: "denied" as PermissionState,
      });
      await service.scheduleNotification(validNotification);
      expect(consoleWarnSpy).toHaveBeenCalledOnceWith(
        "[Notification]",
        "permission not granted (status: denied)",
        "cannot create"
      );
      expect(scheduleSpy).not.toHaveBeenCalled();
    });

    it("should reject scheduling when permission request not granted", async () => {
      const consoleWarnSpy = spyOn(console, "warn");
      spyOn(service["api"], "checkPermissions").and.resolveTo({
        display: "prompt-with-rationale" as PermissionState,
      });
      spyOn(service["api"], "requestPermissions").and.resolveTo({
        display: "denied" as PermissionState,
      });
      await service.scheduleNotification(validNotification);
      expect(consoleWarnSpy).toHaveBeenCalledOnceWith(
        "[Notification]",
        "permission not granted (status: prompt-with-rationale)",
        "cannot create"
      );
      expect(scheduleSpy).not.toHaveBeenCalled();
    });

    it("should request permission when not granted and proceed if granted", async () => {
      const checkPermissionsSpy = spyOn(service["api"], "checkPermissions").and.resolveTo({
        display: "prompt" as PermissionState,
      });
      // Permission status re-checked after request, so update check result once granted
      const requestPermissionsSpy = spyOn(service["api"], "requestPermissions").and.callFake(
        async () => {
          checkPermissionsSpy.and.resolveTo({ display: "granted" as PermissionState });
          return { display: "granted" as PermissionState };
        }
      );

      const notification: INotification = {
        id: "test",
        schedule_at: new Date(Date.now() + 60000).toISOString(),
      };

      await service.scheduleNotification(notification);

      expect(requestPermissionsSpy).toHaveBeenCalled();
      expect(scheduleSpy).toHaveBeenCalled();
    });
  });

  describe("web platform specific behavior", () => {
    it("should reschedule pending notifications on web platform", async () => {
      const serviceScheduleSpy = spyOn(service, "scheduleNotification");
      const futureDate = new Date(Date.now() + 60000).toISOString();
      const pendingNotification: IDBNotification = {
        ...validNotification,
        schedule_at: futureDate,
        status: "pending",
        _internal_id: 12345,
      };
      mockDynamicDataService.query$.and.returnValue(of([pendingNotification]));
      // will automatically be triggered by effect but call manually to ensure processed
      await service["recheckScheduledNotifications"]();
      expect(serviceScheduleSpy).toHaveBeenCalledWith(pendingNotification);
    });
  });

  describe("notification interaction", () => {
    xit("automatically updates notifications db on app start and when resumed from background", async () => {
      // TODO - hard to mock app lifecycle but present in code
    });
    it("marks notifications as ignored if received while app in foreground", async () => {
      const pastDate = new Date(Date.now() - 60000).toISOString();
      const pendingNotification: IDBNotification = {
        ...validNotification,
        schedule_at: pastDate,
        status: "pending",
        _internal_id: 12345,
      };
      mockDynamicDataService.query$.and.returnValue(of([pendingNotification]));
      // NOTE - hard to mock specific notification listener so just trigger
      await service["handleNotificationReceived"](validNotificationInternal);
      expect(mockDynamicDataService.upsert).toHaveBeenCalledOnceWith(
        "data_list",
        "_notifications",
        jasmine.objectContaining({
          id: validNotification.id,
          status: "ignored",
        })
      );
    });
    it("marks notifications as interacted if notified from native", async () => {
      const pastDate = new Date(Date.now() - 60000).toISOString();
      const pendingNotification: IDBNotification = {
        ...validNotification,
        schedule_at: pastDate,
        status: "pending",
        _internal_id: 12345,
      };
      mockDynamicDataService.query$.and.returnValue(of([pendingNotification]));
      // NOTE - hard to mock specific notification listener so just trigger
      await service["handleNotificationInteracted"]("tap", validNotificationInternal);
      expect(mockDynamicDataService.upsert).toHaveBeenCalledOnceWith(
        "data_list",
        "_notifications",
        jasmine.objectContaining({
          id: validNotification.id,
          status: "interacted",
          action_performed: {
            timestamp: jasmine.any(String), // timestamp generated when received
            id: "tap",
          },
        })
      );
    });
  });

  const action_list: FlowTypes.TemplateRowAction[] = [
    {
      action_id: "set_field",
      args: ["test_received", "true"],
      trigger: "notification_received",
    },
    {
      action_id: "set_field",
      args: ["test_interacted", "true"],
      trigger: "notification_interacted",
    },
  ];

  describe("notification triggered actions", () => {
    it("should triggers actions when received", async () => {
      const notification = { ...validNotification, action_list };
      await service.scheduleNotification(notification);
      mockDynamicDataService.query$.and.returnValue(of([notification]));
      await service["handleNotificationReceived"]({
        extra: { id: notification.id },
      } as INotificationInternal);
      expect(mockTemplateActionRegistry.trigger).toHaveBeenCalledOnceWith(action_list[0]);
    });
    it("should wait for app startup to finish before triggering actions", async () => {
      // e.g. a notification tap that opened the app
      const appStartupService = new AppStartupService();
      service["appStartupService"] = appStartupService;
      const notification = { ...validNotification, action_list };
      mockDynamicDataService.query$.and.returnValue(of([notification]));

      const handled = service["handleNotificationInteracted"]("tap", {
        extra: { id: notification.id },
      } as INotificationInternal);
      await new Promise((resolve) => setTimeout(resolve));
      expect(mockTemplateActionRegistry.trigger).not.toHaveBeenCalled();

      appStartupService.markComplete();
      await handled;
      expect(mockTemplateActionRegistry.trigger).toHaveBeenCalledOnceWith(action_list[1]);
    });
    it("should triggers actions when interacted", async () => {
      const notification = { ...validNotification, action_list };
      await service.scheduleNotification(notification);
      mockDynamicDataService.query$.and.returnValue(of([notification]));
      await service["handleNotificationInteracted"]("tap", {
        extra: { id: notification.id },
      } as INotificationInternal);
      expect(mockTemplateActionRegistry.trigger).toHaveBeenCalledOnceWith(action_list[1]);
    });
    it("should triggers actions when ignored", async () => {
      const pastDate = new Date(Date.now() - 60000).toISOString();
      const dbNotification: IDBNotification = {
        ...validNotification,
        schedule_at: pastDate,
        action_list,
        status: "pending",
        _internal_id: 12345,
      };
      mockDynamicDataService.query$.and.returnValue(of([dbNotification]));
      await service["checkIgnoredNotifications"]();
      expect(mockTemplateActionRegistry.trigger).toHaveBeenCalledOnceWith(action_list[0]);
    });
    it("should only trigger actions once when ignored checks overlap", async () => {
      const pastDate = new Date(Date.now() - 60000).toISOString();
      const dbNotification: IDBNotification = {
        ...validNotification,
        schedule_at: pastDate,
        action_list,
        status: "pending",
        _internal_id: 12345,
      };
      // Return fresh copy each query, as db would before either check has written updates
      mockDynamicDataService.query$.and.callFake(() => of([{ ...dbNotification }]) as any);
      await Promise.all([
        service["checkIgnoredNotifications"](),
        service["checkIgnoredNotifications"](),
      ]);
      expect(mockTemplateActionRegistry.trigger).toHaveBeenCalledOnceWith(action_list[0]);
    });
  });

  describe("generateInternalNotification", () => {
    it("should generate internal notification with correct structure", async () => {
      const notification: INotification = {
        id: "test-notification",
        schedule_at: new Date(Date.now() + 60000).toISOString(),
        title: "Test Title",
        text: "Test Text",
      };
      await service.scheduleNotification(notification);
      expect(scheduleSpy).toHaveBeenCalledOnceWith({
        notifications: [
          jasmine.objectContaining({
            title: "Test Title",
            body: "Test Text",
            schedule: { at: jasmine.any(Date), allowWhileIdle: true },
            isExactNotification: false,
            id: jasmine.any(Number),
            extra: { id: "test-notification", source: "action" },
          }),
        ],
      });
    });
  });

  describe("exact alarms", () => {
    it("should not check exact alarm permission off Android", async () => {
      const checkSpy = spyOn(service["api"], "checkExactNotificationSetting");

      expect(await service.canScheduleExactAlarms()).toBeFalse();
      expect(checkSpy).not.toHaveBeenCalled();
    });

    describe("on Android", () => {
      beforeEach(() => {
        spyOn(Capacitor, "getPlatform").and.returnValue("android");
      });

      it("should ask for an exact alarm when Android allows it", async () => {
        await service.scheduleNotification(validNotification);

        const [{ notifications }] = scheduleSpy.calls.mostRecent().args;
        expect(notifications[0].isExactNotification).toBeTrue();
      });

      it("should ask for an inexact alarm without exact alarm permission", async () => {
        // asking for an exact alarm would open the "Alarms & reminders" settings screen
        spyOn(service["api"], "checkExactNotificationSetting").and.resolveTo({
          exact_alarm: "denied",
        });

        await service.scheduleNotification(validNotification);

        const [{ notifications }] = scheduleSpy.calls.mostRecent().args;
        expect(notifications[0].isExactNotification).toBeFalse();
      });
    });
  });
});
