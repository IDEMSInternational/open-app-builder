import { HttpClient } from "@angular/common/http";
import { DEFAULT_APP_LANGUAGE_CODE, IRemoteContentBundle } from "data-models";
import { Injectable, Optional } from "@angular/core";
import { SHEETS_CONTENT_LIST, TRANSLATIONS_CONTENT_LIST } from "src/app/data/app-data";
import { lastValueFrom } from "rxjs";
import { FlowTypes } from "../../model";
import { arrayToHashmap } from "../../utils";
import { SyncServiceBase } from "../syncService.base";
import { ErrorHandlerService } from "../error-handler/error-handler.service";
import { AppDataVariableService } from "./app-data-variable.service";
import { DeploymentService } from "../deployment/deployment.service";

/** Default folder app_data copied into (as defined in angular.json) */
const APP_DATA_BASE = "assets/app_data";

@Injectable({ providedIn: "root" })
export class AppDataService extends SyncServiceBase {
  constructor(
    private http: HttpClient,
    private errorHandler: ErrorHandlerService,
    private variableService: AppDataVariableService,
    /** Optional so mocks can omit it, which keeps the default subtype folders */
    @Optional() private deploymentService?: DeploymentService
  ) {
    super("AppData");
    this.initialise();
  }
  // Instantiate contents using protected method to allow mock overrides
  protected sheetContents = SHEETS_CONTENT_LIST;
  protected translationContents = TRANSLATIONS_CONTENT_LIST;
  public appDataCache: IAppDataCache = {
    asset_pack: {},
    data_pipe: {},
    data_list: {},
    generator: {},
    global: {},
    template: {},
    tour: {},
  };
  /** Flow data from registered content overlays, keyed like `appDataCache` */
  private overlaySheets: Partial<IAppDataCache> = {};
  /** Translation strings from registered content overlays, by language code */
  private overlayTranslations: IRemoteContentBundle["translations"] = {};

  private initialise() {
    this.addDataListMappings();
  }

  /**
   * Add or replace flows with those of a remote content pack. Must be called before the flows are
   * first read, as flows already loaded elsewhere are not updated.
   */
  public registerContentOverlay(overlay: IContentOverlay) {
    const { pack, version, contents, sheets, translations } = overlay;
    for (const [type, entries] of Object.entries(contents)) {
      const flow_type = type as FlowTypes.FlowType;
      for (const entry of Object.values(entries)) {
        const { flow_name } = entry;
        const flow = sheets[flow_type]?.[flow_name];
        if (!flow) {
          console.warn(`[App Data] overlay ${pack} has no data for [${flow_type}] "${flow_name}"`);
          continue;
        }
        this.overlaySheets[flow_type] ??= {};
        this.overlaySheets[flow_type][flow_name] = flow;
        this.setContentsEntry({ ...entry, flow_type, _remote: { pack, version } });
        this.removeFlowFromCache(flow_type, flow_name);
      }
    }
    this.addDataListMappings();
    for (const [language_code, strings] of Object.entries(translations || {})) {
      this.overlayTranslations[language_code] = {
        ...this.overlayTranslations[language_code],
        ...strings,
      };
    }
  }

  /** Load translations strings from asset json file, with any overlay strings applied */
  public async getTranslationStrings(language_code: string) {
    const overlayStrings = this.overlayTranslations[language_code];
    const contents = this.translationContents[language_code];
    if (contents) {
      const { filename } = contents;
      const assetPath = `${APP_DATA_BASE}/translations/${filename}`;
      const strings = (await lastValueFrom(this.http.get(assetPath))) as {
        [source_string: string]: string;
      };
      return overlayStrings ? { ...strings, ...overlayStrings } : strings;
    } else if (overlayStrings) {
      return { ...overlayStrings };
    } else {
      // Source language strings are authored directly in sheets, so no translation file is expected
      if (language_code !== DEFAULT_APP_LANGUAGE_CODE) {
        console.error("No translations exist for language", language_code);
      }
      return {};
    }
  }

  /** Return a list of all sheets by type without data rows */
  public listSheetsByType(type: FlowTypes.FlowType) {
    return Object.values(this.sheetContents[type]);
  }
  /** Return a hashmap of all sheets by type, keyed by flow_name */
  public listSheetsByTypeHashmap(type: FlowTypes.FlowType) {
    return this.sheetContents[type];
  }

  /** Check whether a flow has been registered in app data contents or runtime cache. */
  public hasFlow(flow_type: FlowTypes.FlowType, flow_name: string) {
    return !!this.sheetContents[flow_type]?.[flow_name];
  }

  /**
   * Return a list of all sheets by type with data rows
   * NOTE - this may be a slower operation depending on the amount of data to retrieve from disk
   */
  public async getSheetsWithData<T extends FlowTypes.FlowTypeWithData>(
    type: FlowTypes.FlowType,
    filterFn?: (contents: FlowTypes.FlowTypeBase) => boolean
  ) {
    const contents = this.listSheetsByType(type);
    const filteredContents = filterFn ? contents.filter((content) => filterFn(content)) : contents;
    const sheets = await Promise.all(
      filteredContents.map((flow) => this.getSheet(flow.flow_type, flow.flow_name))
    );
    return sheets as T[];
  }

  /** Return the json data for a single sheet **/
  public async getSheet<T extends FlowTypes.FlowTypeWithData>(
    flow_type: FlowTypes.FlowType,
    flow_name: string,
    is_override_target: boolean = false,
    /** Keep log of previous override flow names to avoid infinite loops, e.g. flow_a -> flow_b -> flow_a  */
    overrideHistory: string[] = []
  ): Promise<T> {
    const flowContents = this.sheetContents[flow_type][flow_name];
    if (!flowContents) {
      // log error but don't throw to allow further processing
      this.errorHandler.handleError(new Error(`[${flow_type}] "${flow_name}" not found`));
      return null;
    }

    // is_override_target is true for a template in the case that there is a reference to that original template
    // in another template that overrides it. In this case, do not apply override to nested template
    if (!is_override_target) {
      // Check for any runtime overrides to flows
      const overrideFlowName = await this.checkFlowOverrides(flowContents);
      if (overrideFlowName) {
        if (overrideHistory.includes(overrideFlowName)) {
          const msg = `Circular overrides detected: ${flow_name} and ${overrideFlowName} override each other.`;
          console.error(msg);
        } else {
          overrideHistory.push(flow_name);
          return this.getSheet(flow_type, overrideFlowName, is_override_target, overrideHistory);
        }
      }
    }
    // Populate flow from cache if exists, or load json if it does not
    let flow = this.appDataCache[flow_type][flow_name];
    if (!flow) {
      flow = await this.loadSheetFromJson(flowContents);
      this.addFlowToCache(flow);
    }

    // return as new object to prevent modification to raw list
    return JSON.parse(JSON.stringify(this.appDataCache[flow_type][flow_name])) as T;
  }

  /**
   * Add a custom flow to contents at runtime
   * This can be used to populate a dynamic flow which does not exist in contents json
   * */
  public addRuntimeFlowToContents(flow: FlowTypes.FlowTypeWithData) {
    const { flow_type, flow_name } = flow;
    this.sheetContents[flow_type][flow_name] = { flow_type, flow_name };
    this.addFlowToCache(flow);
  }

  /** Store a retrieved flow in cache for future lookup */
  private addFlowToCache(flow: FlowTypes.FlowTypeWithData) {
    const { flow_type, flow_name } = flow;
    this.appDataCache[flow_type][flow_name] = flow;
    // Data lists have additional processing, default is just to populate value
    if (flow.flow_type === "data_list" || flow.flow_type === "asset_pack") {
      this.populateCacheDataList(flow);
    }
  }

  /** Evaluate any flow override conditions, return name of override flow if satisfied */
  private async checkFlowOverrides(flow: FlowTypes.FlowTypeBase): Promise<string | undefined> {
    await this.variableService.ready();
    if (flow._overrides) {
      for (const [overrideName, condition] of Object.entries(flow._overrides)) {
        const satisfied = await this.variableService.evaluateExpression(condition);
        if (satisfied) {
          return overrideName;
        }
      }
    }
    return;
  }

  private async loadSheetFromJson<T extends FlowTypes.FlowTypeWithData>(
    contents: FlowTypes.FlowTypeBase
  ) {
    const { flow_type, flow_name } = contents;
    const overlayFlow = contents._remote && this.overlaySheets[flow_type]?.[flow_name];
    if (overlayFlow) {
      return JSON.parse(JSON.stringify(overlayFlow)) as T;
    }
    const path = `${APP_DATA_BASE}/sheets/${this.getSheetRelativePath(contents)}`;
    try {
      const data = await lastValueFrom(this.http.get(path));
      return data as T;
    } catch (error) {
      // Sheet no longer in assets folder. This typically only happens
      // if manually deleted (like test-visual-generate ci scripts)
      console.error("Failed to load sheet", flow_name);
      return { rows: [] } as T;
    }
  }

  /** Path of a flow's json file within the sheets folder */
  private getSheetRelativePath(contents: FlowTypes.FlowTypeBase) {
    const { flow_type, flow_subtype, flow_name } = contents;
    let type_path = `${flow_type}`;
    // Reactive template deployments (beta sync) keep flows flat within each flow_type folder
    const useSubtypeFolder = !this.deploymentService?.config.useReactiveTemplates;
    if (flow_subtype && useSubtypeFolder) type_path += `/${flow_subtype}`;
    return `${type_path}/${flow_name}.json`;
  }

  /**
   * Replace a contents entry in place, or add a new one where the sync would have listed it
   * (sorted by file path), so that flows applied in contents order keep their precedence
   */
  private setContentsEntry(entry: FlowTypes.FlowTypeBase) {
    const { flow_type, flow_name } = entry;
    const entries = this.sheetContents[flow_type];
    if (entries[flow_name]) {
      entries[flow_name] = entry;
      return;
    }
    const entryPath = this.getSheetRelativePath(entry);
    const sorted: { [flow_name: string]: FlowTypes.FlowTypeBase } = {};
    let inserted = false;
    for (const [name, existing] of Object.entries(entries)) {
      // skip data list aliases, which are re-added by `addDataListMappings`
      if (name !== existing.flow_name) continue;
      if (!inserted && this.getSheetRelativePath(existing) > entryPath) {
        sorted[flow_name] = entry;
        inserted = true;
      }
      sorted[name] = existing;
    }
    if (!inserted) sorted[flow_name] = entry;
    this.sheetContents[flow_type] = sorted;
  }

  private removeFlowFromCache(flow_type: FlowTypes.FlowType, flow_name: string) {
    const cached = this.appDataCache[flow_type][flow_name];
    delete this.appDataCache[flow_type][flow_name];
    if (cached?.data_list_name) {
      delete this.appDataCache[flow_type][cached.data_list_name];
    }
  }

  /** Include rowsHashmap field and aliased cache entry for datalists  */
  private populateCacheDataList(flow: FlowTypes.FlowTypeWithData) {
    const { flow_name, flow_type, data_list_name, rows } = flow;
    flow.rowsHashmap = arrayToHashmap(rows, "id");
    this.appDataCache[flow_type][flow_name] = flow;
    if (data_list_name) {
      this.appDataCache[flow_type][data_list_name] = flow;
    }
  }

  /**
   * Datalists can include alias `data_list_name` used as an accessor,
   * So include these aliases in the default list for faster lookup
   */
  private addDataListMappings() {
    for (const dataList of Object.values(this.sheetContents.data_list)) {
      if (dataList.data_list_name) {
        this.sheetContents.data_list[dataList.data_list_name] = dataList;
      }
    }
  }
}

/** Flows and translation strings of a remote content pack, applied over bundled content */
export interface IContentOverlay extends Pick<
  IRemoteContentBundle,
  "contents" | "sheets" | "translations"
> {
  pack: string;
  version: string;
}

export type IAppDataCache = {
  [flow_type in FlowTypes.FlowType]: { [flow_name: string]: FlowTypes.FlowTypeWithData };
};
