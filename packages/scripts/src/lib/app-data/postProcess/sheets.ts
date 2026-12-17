import * as path from "path";
import * as fs from "fs-extra";
import chalk from "chalk";
import { Logger, recursiveFindByExtension } from "../../../utils";

import { ActiveDeployment } from "../../../commands/deployment/get";
import { FlowTypes } from "data-models";
import { buildRemoteContentPacks, writeRemoteContentPacks } from "./remoteContent";
import packageJSON from "../../../../../../package.json";

interface ISheetsPostProcessorOptions {
  sourceSheetsFolder: string;
  sourceTranslationsFolder: string;
}

/***************************************************************************************
 * Main Methods
 *************************************************************************************/
/**
 *
 **/
export class SheetsPostProcessor {
  private activeDeployment = ActiveDeployment.get();
  constructor(private options: ISheetsPostProcessorOptions) {}

  /** `sheets_folders` entries also published as remote content packs */
  private remoteSources = (this.activeDeployment.google_drive?.sheets_folders || []).filter(
    (folder) => folder.remote
  );
  /** Flows from remote sheets folders, collected while generating contents */
  private remoteFlows: FlowTypes.FlowTypeWithData[] = [];

  public run() {
    const { app_data } = this.activeDeployment;
    // App Sheets
    // Setup Folders
    const { sourceSheetsFolder } = this.options;
    const appSheetsFolder = path.resolve(app_data.output_path, "sheets");
    fs.ensureDirSync(appSheetsFolder);
    fs.emptyDirSync(appSheetsFolder);
    // Handle Copy
    this.sheetsCopyFiles(sourceSheetsFolder, appSheetsFolder);
    const sheetContents = this.sheetsGenerateContents(appSheetsFolder);
    this.sheetsWriteContents(appSheetsFolder, sheetContents);

    // Sheet Translations (applied if sheets are copied)
    // Setup Folders
    const { sourceTranslationsFolder } = this.options;
    const appTranslationsFolder = path.resolve(app_data.output_path, "translations");
    // Handle Copy
    this.translationsWriteIndex(sourceTranslationsFolder);
    this.translationsCopyFiles(sourceTranslationsFolder, appTranslationsFolder);

    // Remote content packs (flows also stay in the app bundle)
    const remoteContentFolder = path.resolve(app_data.output_path, "remote_content");
    const packs = buildRemoteContentPacks({
      sources: this.remoteSources,
      flows: this.remoteFlows,
      translations: this.readTranslationStrings(appTranslationsFolder),
      content_version: this.activeDeployment.git?.content_tag_latest || "",
      app_builder_version: packageJSON.version,
    });
    writeRemoteContentPacks(remoteContentFolder, packs);

    console.log(chalk.green("Copy Complete"));

    if (this.remoteSources.length > 0 && !this.activeDeployment.remote_content) {
      Logger.warning({
        msg1: "Remote sheets folders are set, but config.remote_content is not",
        msg2: "Content packs are written, but apps only look for them when config.remote_content is set",
      });
    }
    if (this.remoteSources.length > 0 && !this.activeDeployment.git?.content_tag_latest) {
      Logger.warning({
        msg1: "Remote sheets folders are set, but config.git.content_tag_latest is not",
        msg2: "Content packs are written without a content version: apps built with one ignore them, and apps built without one apply them",
      });
    }
  }

  /**********************************************************************************************************
   *                                            Sheets
   *********************************************************************************************************/

  private sheetsCopyFiles(sourceFolder: string, targetFolder: string) {
    fs.ensureDirSync(sourceFolder);
    fs.ensureDirSync(targetFolder);
    fs.emptyDirSync(targetFolder);
    fs.copySync(sourceFolder, targetFolder);
  }

  /** Extract a list of all sheets by type including flow contents */
  private sheetsGenerateContents(baseFolder: string) {
    // Generate contents
    const contents: ISheetContents = {
      asset_pack: {},
      data_list: {},
      data_pipe: {},
      generator: {},
      global: {},
      template: {},
      tour: {},
    };
    const sheetPaths = recursiveFindByExtension(baseFolder, "json").sort();
    for (const sheetPath of sheetPaths) {
      const filePath = path.resolve(baseFolder, sheetPath);
      const sheetContents: FlowTypes.FlowTypeWithData = fs.readJsonSync(filePath);
      const { flow_type, flow_name } = sheetContents;
      this.qualityCheckSheets(contents, sheetContents);
      contents[flow_type][flow_name] = this.extractContentsData(sheetContents);
      if (this.remoteSources.some((source) => source.name === sheetContents._source?.name)) {
        this.remoteFlows.push(sheetContents);
      }
    }
    return contents;
  }

  private extractContentsData(flow: FlowTypes.FlowTypeWithData): FlowTypes.FlowTypeBase {
    // remove rows property (if exists)
    const { rows, status, ...keptFields } = flow;
    return keptFields as FlowTypes.FlowTypeBase;
  }
  private sheetsWriteContents(baseFolder: string, contents: ISheetContents) {
    const contentsOutputPath = path.resolve(baseFolder, "contents.json");
    fs.writeFileSync(contentsOutputPath, JSON.stringify(contents, null, 2));
  }
  /**
   * Check for unsupported flow types or flows with duplicate names (can happen across subtypes)
   */
  private qualityCheckSheets(
    existingContents: ISheetContents,
    sheetContents: FlowTypes.FlowTypeWithData
  ) {
    const { flow_name, flow_type, _source } = sheetContents;
    if (!existingContents.hasOwnProperty(flow_type)) {
      Logger.error({
        msg1: `Unsupported flow_type: [${flow_type}]`,
        msg2: `${_source.path}`,
      });
    }
    if (existingContents[flow_type].hasOwnProperty(flow_name)) {
      const duplicateFlowContents = existingContents[flow_type][flow_name];
      Logger.error({
        msg1: `Duplicate flow_name found: [${flow_type}]`,
        msg2: `${_source.path}\n${duplicateFlowContents._source.path}`,
      });
    }
  }

  /**********************************************************************************************************
   *                                            Translations
   *********************************************************************************************************/
  private translationsWriteIndex(baseFolder: string) {
    type ITranslationContents = { [language_code: string]: { filename: string } };
    const contents: ITranslationContents = {};
    fs.ensureDirSync(baseFolder);
    fs.readdirSync(baseFolder).forEach((language_code) => {
      contents[language_code] = { filename: `${language_code}/strings.json` };
    });
    const TRANSLATIONS_INDEX_PATH = path.resolve(baseFolder, "contents.json");
    fs.writeFileSync(TRANSLATIONS_INDEX_PATH, JSON.stringify(contents, null, 2));
  }

  /** Read translation strings of every language in the app translations folder */
  private readTranslationStrings(baseFolder: string) {
    const translations: { [language_code: string]: { [source_text: string]: string } } = {};
    if (!fs.existsSync(baseFolder)) return translations;
    for (const entry of fs.readdirSync(baseFolder, { withFileTypes: true })) {
      const stringsPath = path.resolve(baseFolder, entry.name, "strings.json");
      if (entry.isDirectory() && fs.existsSync(stringsPath)) {
        translations[entry.name] = fs.readJsonSync(stringsPath);
      }
    }
    return translations;
  }

  private translationsCopyFiles(sourceFolder: string, targetFolder: string) {
    fs.ensureDirSync(sourceFolder);
    fs.ensureDirSync(targetFolder);
    fs.emptyDirSync(targetFolder);
    fs.copySync(sourceFolder, targetFolder);
  }
}

/**********************************************************************************************************
 *                                            Types and Utilities
 *********************************************************************************************************/
export type ISheetContents = {
  [flow_type in FlowTypes.FlowType]: { [flow_name: string]: FlowTypes.FlowTypeBase };
};
