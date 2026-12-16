import { TestBed } from "@angular/core/testing";

import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";

import { AppDataVariableService } from "./app-data-variable.service";
import { AppDataService, IAppDataCache } from "./app-data.service";
import { MockAppDataVariableService } from "./app-data-variable.service.spec";
import { ErrorHandlerService } from "../error-handler/error-handler.service";
import { MockErrorHandlerService } from "../error-handler/error-handler.service.mock.spec";
import { DbService } from "../db/db.service";
import { MockDbService } from "../db/db.service.mock.spec";
import { Injectable } from "@angular/core";
import { ISheetContents } from "src/app/data";
import { _wait } from "packages/shared/src/utils/async-utils";
import { provideHttpClient, withInterceptorsFromDi, HttpClient } from "@angular/common/http";
import { IRemoteContentBundle } from "data-models";

/** Base mock data for use with any services calling mock app-data handlers */
const DATA_CACHE_CLEAN: IAppDataCache = {
  asset_pack: {},
  data_list: {},
  data_pipe: {},
  generator: {},
  global: {},
  template: {},
  tour: {},
};

/** Mock data used specifically for the app-data service spec */
const SPEC_MOCK_DATA: Partial<IAppDataCache> = {
  data_list: {
    flow_a: {
      flow_name: "flow_a",
      flow_type: "data_list",
      rows: [
        { id: "a_id1", number: 1, string: "a_hello", boolean: true },
        { id: "a_id2", number: 2, string: "a_goodbye", boolean: false },
      ],
    },
    flow_b: {
      flow_name: "flow_b",
      flow_type: "data_list",
      rows: [
        { id: "b_id1", number: 1, string: "b_hello", boolean: true },
        { id: "b_id2", number: 2, string: "b_goodbye", boolean: false },
      ],
      _overrides: { flow_c: "true" },
    },
    flow_c: {
      flow_name: "flow_c",
      flow_type: "data_list",
      rows: [
        { id: "c_id1", number: 1, string: "c_hello", boolean: true },
        { id: "c_id2", number: 2, string: "c_goodbye", boolean: false },
      ],
      _overrides: { flow_b: "true" },
    },
    flow_d: {
      flow_name: "flow_d",
      flow_type: "data_list",
      rows: [
        { id: "d_id1", number: 1, string: "d_hello", boolean: true },
        { id: "d_id2", number: 2, string: "d_goodbye", boolean: false },
      ],
      _overrides: { flow_a: "true" },
    },
  },
};

const CONTENTS_MOCK: ISheetContents = {
  asset_pack: {},
  data_list: {
    flow_a: {
      flow_name: "flow_a",
      flow_type: "data_list",
    },
    flow_b: {
      flow_name: "flow_b",
      flow_type: "data_list",
      _overrides: { flow_c: "true" },
    },
    flow_c: {
      flow_name: "flow_c",
      flow_type: "data_list",
      _overrides: { flow_b: "true" },
    },
    flow_d: {
      flow_name: "flow_d",
      flow_type: "data_list",
      _overrides: { flow_a: "true" },
    },
  },
  data_pipe: {},
  generator: {},
  global: {
    global_a: { flow_name: "global_a", flow_type: "global" },
    global_c: { flow_name: "global_c", flow_type: "global" },
  },
  template: {},
  tour: {},
};

const GLOBALS_MOCK_DATA: Partial<IAppDataCache> = {
  global: {
    global_a: {
      flow_name: "global_a",
      flow_type: "global",
      rows: [{ type: "declare_global_constant", name: "a", value: "bundled" }],
    },
    global_c: {
      flow_name: "global_c",
      flow_type: "global",
      rows: [{ type: "declare_global_constant", name: "c", value: "bundled" }],
    },
  },
};

/** Deep copy, as registering a pack modifies contents and cache in place */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** Use an extended service for testing to allow override of protected variables */
@Injectable({ providedIn: "root" })
class AppDataServiceExtended extends AppDataService {
  protected sheetContents = clone(CONTENTS_MOCK);
  protected translationContents: any = {};
  public appDataCache = clone({ ...DATA_CACHE_CLEAN, ...SPEC_MOCK_DATA, ...GLOBALS_MOCK_DATA });

  public setTranslationContents(contents: any) {
    this.translationContents = contents;
  }

  constructor(
    http: HttpClient,
    errorHandler: ErrorHandlerService,
    variableService: AppDataVariableService
  ) {
    super(http, errorHandler, variableService);
  }
}

/********************************************************************************
 * Tests
 * yarn ng test --include src\app\shared\services\data\app-data.service.spec.ts
 *******************************************************************************/
describe("AppDataService", () => {
  let service: AppDataServiceExtended;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [],
      providers: [
        { provide: AppDataVariableService, useValue: new MockAppDataVariableService() },
        { provide: ErrorHandlerService, useValue: new MockErrorHandlerService() },
        { provide: DbService, useValue: new MockDbService() },
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
      ],
    });

    service = TestBed.inject(AppDataServiceExtended);
    TestBed.inject(AppDataServiceExtended);
  });

  it("should be created", () => {
    expect(service).toBeTruthy();
  });

  it("returns data for a flow", async () => {
    const data = await service.getSheet("data_list", "flow_a");
    expect(data.rows?.[0].id).toEqual("a_id1");
  });

  it("handles flow overrides", async () => {
    const data = await service.getSheet("data_list", "flow_d");
    expect(data.rows?.[0].id).toEqual("a_id1");
  });

  // In the case that flow_b is overridden by flow_c, which in turn is overridden by flow_b,
  // the loop should be broken after the initial override
  it("handles recursive flow overrides", async () => {
    const data = await service.getSheet("data_list", "flow_b");
    expect(data.rows?.[0].id).toEqual("c_id1");
  });
  // TODO - add public method tests

  describe("remote content packs", () => {
    const globalFlow = (flow_name: string, value: string) => ({
      flow_name,
      flow_type: "global" as const,
      rows: [{ type: "declare_global_constant", name: flow_name, value }],
    });

    const bundle = (partial: Partial<IRemoteContentBundle>): IRemoteContentBundle => ({
      pack: "pack_1",
      content_version: "",
      contents: {},
      sheets: {},
      translations: {},
      ...partial,
    });

    it("replaces a bundled flow, including one already loaded", async () => {
      service.registerRemoteContentPack(
        bundle({
          contents: { global: { global_a: { flow_name: "global_a", flow_type: "global" } } },
          sheets: { global: { global_a: globalFlow("global_a", "remote") } },
        }),
        "v1"
      );
      const flow = await service.getSheet("global", "global_a");
      expect(flow.rows[0].value).toEqual("remote");
    });

    it("tags contents entries with their pack", () => {
      service.registerRemoteContentPack(
        bundle({
          contents: { global: { global_a: { flow_name: "global_a", flow_type: "global" } } },
          sheets: { global: { global_a: globalFlow("global_a", "remote") } },
        }),
        "v1"
      );
      const entry = service.listSheetsByTypeHashmap("global").global_a;
      expect(entry._remote).toEqual({ pack: "pack_1", version: "v1" });
    });

    it("adds new flows in the order the sync would list them", async () => {
      service.registerRemoteContentPack(
        bundle({
          contents: {
            global: {
              global_b: { flow_name: "global_b", flow_type: "global" },
              global_d: { flow_name: "global_d", flow_type: "global" },
            },
          },
          sheets: {
            global: {
              global_b: globalFlow("global_b", "remote"),
              global_d: globalFlow("global_d", "remote"),
            },
          },
        }),
        "v1"
      );
      const names = service.listSheetsByType("global").map((flow) => flow.flow_name);
      expect(names).toEqual(["global_a", "global_b", "global_c", "global_d"]);
      expect(service.hasFlow("global", "global_b")).toBeTrue();
      const flow = await service.getSheet("global", "global_b");
      expect(flow.rows[0].value).toEqual("remote");
    });

    it("keeps the position of a replaced flow", () => {
      service.registerRemoteContentPack(
        bundle({
          contents: { global: { global_a: { flow_name: "global_a", flow_type: "global" } } },
          sheets: { global: { global_a: globalFlow("global_a", "remote") } },
        }),
        "v1"
      );
      const names = service.listSheetsByType("global").map((flow) => flow.flow_name);
      expect(names).toEqual(["global_a", "global_c"]);
    });

    it("skips contents entries without flow data", () => {
      service.registerRemoteContentPack(
        bundle({
          contents: { global: { global_x: { flow_name: "global_x", flow_type: "global" } } },
        }),
        "v1"
      );
      expect(service.hasFlow("global", "global_x")).toBeFalse();
    });

    it("keeps data list aliases and overrides working", async () => {
      service.registerRemoteContentPack(
        bundle({
          contents: {
            data_list: {
              flow_e: {
                flow_name: "flow_e",
                flow_type: "data_list",
                data_list_name: "alias_e",
              },
              flow_f: {
                flow_name: "flow_f",
                flow_type: "data_list",
                _overrides: { flow_a: "true" },
              },
            },
          },
          sheets: {
            data_list: {
              flow_e: {
                flow_name: "flow_e",
                flow_type: "data_list",
                data_list_name: "alias_e",
                rows: [{ id: "e_id1" }],
              },
              flow_f: { flow_name: "flow_f", flow_type: "data_list", rows: [{ id: "f_id1" }] },
            },
          },
        }),
        "v1"
      );
      expect(service.hasFlow("data_list", "alias_e")).toBeTrue();
      const aliased = await service.getSheet("data_list", "alias_e");
      expect(aliased.rows[0].id).toEqual("e_id1");
      const overridden = await service.getSheet("data_list", "flow_f");
      expect(overridden.rows[0].id).toEqual("a_id1");
    });

    it("points a replaced data list's alias at the new entry, and drops a renamed alias", () => {
      const aliasedList = (data_list_name: string) =>
        bundle({
          contents: {
            data_list: { flow_e: { flow_name: "flow_e", flow_type: "data_list", data_list_name } },
          },
          sheets: {
            data_list: {
              flow_e: { flow_name: "flow_e", flow_type: "data_list", data_list_name, rows: [] },
            },
          },
        });
      service.registerRemoteContentPack(aliasedList("alias_e"), "v1");
      service.registerRemoteContentPack(aliasedList("alias_e"), "v2");
      const lists = service.listSheetsByTypeHashmap("data_list");
      expect(lists.alias_e).toBe(lists.flow_e);
      expect(lists.alias_e._remote.version).toEqual("v2");

      service.registerRemoteContentPack(aliasedList("alias_e2"), "v3");
      expect(service.hasFlow("data_list", "alias_e")).toBeFalse();
      expect(service.hasFlow("data_list", "alias_e2")).toBeTrue();
    });

    it("returns pack translation strings for a language with no bundled file", async () => {
      service.registerRemoteContentPack(bundle({ translations: { es: { Hello: "Hola" } } }), "v1");
      expect(await service.getTranslationStrings("es")).toEqual({ Hello: "Hola" });
    });

    it("merges pack translation strings over bundled ones", async () => {
      service.setTranslationContents({ es: { filename: "es/strings.json" } });
      service.registerRemoteContentPack(bundle({ translations: { es: { Hello: "Hola!" } } }), "v1");
      const stringsPromise = service.getTranslationStrings("es");
      const httpTesting = TestBed.inject(HttpTestingController);
      httpTesting
        .expectOne("assets/app_data/translations/es/strings.json")
        .flush({ Hello: "Hola", Goodbye: "Adiós" });
      expect(await stringsPromise).toEqual({ Hello: "Hola!", Goodbye: "Adiós" });
    });
  });
});
