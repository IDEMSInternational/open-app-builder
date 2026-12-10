import { TestBed } from "@angular/core/testing";
import { ModalController } from "@ionic/angular";
import { BehaviorSubject } from "rxjs";
import { TemplateService } from "./template.service";
import { TemplateTranslateService } from "./template-translate.service";
import { TemplateVariablesService } from "./template-variables.service";
import { TemplateFieldService } from "./template-field.service";
import { AppDataService } from "src/app/shared/services/data/app-data.service";
import { MockAppDataService } from "src/app/shared/services/data/app-data.service.mock.spec";
import { DbService } from "src/app/shared/services/db/db.service";
import { MockDbService } from "src/app/shared/services/db/db.service.mock.spec";
import { LocalStorageService } from "src/app/shared/services/local-storage/local-storage.service";
import { MockLocalStorageService } from "src/app/shared/services/local-storage/local-storage.service.mock.spec";
import { RemoteContentService } from "src/app/shared/services/remote-content/remote-content.service";
import { MockRemoteContentService } from "src/app/shared/services/remote-content/remote-content.service.mock.spec";

/**
 * yarn ng test --include src/app/shared/components/template/services/template.service.spec.ts
 */
describe("TemplateService", () => {
  let resolveRemoteContent: (ready: boolean) => void;
  let templateFieldService: jasmine.SpyObj<TemplateFieldService>;
  let appDataService: MockAppDataService;

  beforeEach(() => {
    const remoteContentReady = new Promise<boolean>((resolve) => (resolveRemoteContent = resolve));
    templateFieldService = jasmine.createSpyObj("TemplateFieldService", [
      "ready",
      "setField",
      "setGlobal",
    ]);
    templateFieldService.ready.and.resolveTo(true);
    appDataService = new MockAppDataService({
      global: {
        globals_a: {
          flow_name: "globals_a",
          flow_type: "global",
          rows: [{ type: "declare_global_constant", name: "greeting", value: "hello" }],
        },
      },
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: AppDataService, useValue: appDataService },
        { provide: DbService, useValue: new MockDbService() },
        { provide: LocalStorageService, useValue: new MockLocalStorageService() },
        { provide: ModalController, useValue: {} },
        {
          provide: TemplateTranslateService,
          useValue: {
            app_language$: new BehaviorSubject<string>(null),
            ready: async () => true,
            translateRow: (row: any) => row,
          },
        },
        {
          provide: TemplateVariablesService,
          useValue: { ready: async () => true, evaluateConditionString: async () => true },
        },
        { provide: TemplateFieldService, useValue: templateFieldService },
        {
          provide: RemoteContentService,
          useValue: new MockRemoteContentService(remoteContentReady),
        },
      ],
    });
  });

  it("reads globals only after remote content is applied", async () => {
    spyOn(appDataService, "getSheetsWithData").and.callThrough();
    // Constructing the service applies globals, via the initial app language value
    const service = TestBed.inject(TemplateService);
    const applied = service.initialiseDefaultFieldAndGlobals();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(appDataService.getSheetsWithData).not.toHaveBeenCalled();

    resolveRemoteContent(true);
    await applied;
    expect(templateFieldService.setGlobal).toHaveBeenCalledWith(
      jasmine.objectContaining({ name: "greeting", value: "hello" })
    );
  });
});
