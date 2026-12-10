import { TestBed } from "@angular/core/testing";
import { TemplateTranslateService } from "./template-translate.service";
import { AppDataService } from "src/app/shared/services/data/app-data.service";
import { MockAppDataService } from "src/app/shared/services/data/app-data.service.mock.spec";
import { AppConfigService } from "src/app/shared/services/app-config/app-config.service";
import { MockAppConfigService } from "src/app/shared/services/app-config/app-config.service.mock.spec";
import { SystemVariableService } from "src/app/shared/services/system-variable/system-variable.service";
import { RemoteContentService } from "src/app/shared/services/remote-content/remote-content.service";
import { MockRemoteContentService } from "src/app/shared/services/remote-content/remote-content.service.mock.spec";

const MOCK_DATA_LIST_ROWS = [
  {
    id: "id_1",
    text: "Hello",
    non_translated_text: "world",
    row_index: 0,
    _translations: {
      text: {
        es_sp: true,
      },
    },
    _translatedFields: {
      text: {
        eng: "Hello",
      },
    },
  },
];

/** Mock calls for field values from the template field service to return test data */
export class MockTemplateTranslateService implements Partial<TemplateTranslateService> {
  private translationMap: Record<string, string> = {};

  constructor(translationMap?: Record<string, string>) {
    if (translationMap) {
      this.translationMap = translationMap;
    }
  }

  public translateValue(value: string) {
    return this.translationMap[value] || value;
  }

  public translateRow(row: any) {
    return row;
  }

  public async ready(timeoutValue?: number): Promise<boolean> {
    return true;
  }
}

/**
 * Call standalone tests via:
 * yarn ng test --include src/app/shared/components/template/services/template-translate.service.spec.ts
 */
describe("TemplateTranslateService", () => {
  let service: TemplateTranslateService;
  let resolveRemoteContent: (ready: boolean) => void;

  beforeEach(() => {
    const remoteContentReady = new Promise<boolean>((resolve) => (resolveRemoteContent = resolve));
    TestBed.configureTestingModule({
      providers: [
        {
          provide: RemoteContentService,
          useValue: new MockRemoteContentService(remoteContentReady),
        },
        {
          provide: AppDataService,
          useValue: new MockAppDataService(
            { data_list: {} },
            {
              es_sp: {
                Hello: "hola",
              },
            }
          ),
        },
        {
          provide: AppConfigService,
          useValue: new MockAppConfigService({ APP_LANGUAGES: { default: "en_mock" } }),
        },
        {
          provide: SystemVariableService,
          useValue: { set: () => {}, get: () => null, remove: () => {} },
        },
      ],
    });
    service = TestBed.inject(TemplateTranslateService);
  });

  it("should be created", () => {
    expect(service).toBeTruthy();
  });

  it("loads translation strings only after remote content is applied", async () => {
    const appDataService = TestBed.inject(AppDataService);
    spyOn(appDataService, "getTranslationStrings").and.callThrough();
    const ready = service.ready();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(appDataService.getTranslationStrings).not.toHaveBeenCalled();
    resolveRemoteContent(true);
    await ready;
    expect(appDataService.getTranslationStrings).toHaveBeenCalledWith("en_mock");
  });

  it("Updates translation_strings on language set", async () => {
    await service.setLanguage("es_sp");
    expect(service.translation_strings).toEqual({ Hello: "hola" });
  });

  it("translateDataListRows", async () => {
    await service.setLanguage("es_sp");
    const [row_0] = service.translateDataListRows(MOCK_DATA_LIST_ROWS);
    expect(row_0.text).toEqual("hola");
    expect(row_0.non_translated_text).toEqual("world");
  });
});
