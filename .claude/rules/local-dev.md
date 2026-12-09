# Local development gotchas (verified Aug 2026)

1. **Onboarding never starts on `localhost`.** `hackSetDeveloperOptions()` in `src/app/app.component.ts`
   forces `user_mode = "false"` whenever `location.hostname === "localhost"` and the build is not production
   — on every startup. All onboarding launch actions require `@fields.user_mode`, so onboarding is silently
   skipped; clearing storage/incognito does not help. Workaround: open `http://127.0.0.1:<port>` (different
   hostname *and* a fresh origin). A production build also bypasses it.

2. **Fields persist across restarts.** `@fields.*` live in localStorage (`rp-contact-field.` prefix) per
   origin. Flags like `onboarding_*_completed` latch permanently once set — clear site data or use a fresh
   origin to retest.

3. **After switching branches that touch the converter/parser, regenerate content:** delete
   `<deployment>/tasks/template/cache/FlowParserProcessor/` (cache version is rarely bumped on feature
   branches → stale hits), then `yarn workflow sync_sheets --skip-download` and
   `yarn workflow populate_src_assets`. Do not use `clear_workflow_cache` for this — it deletes the whole
   `tasks/` folder including the xlsx download cache.

4. **Content authored against an unmerged feature looks "broken" on master.** Because actions are parsed at
   sync time, a sheet using a trigger/parameter that only an open PR's parser understands will be silently
   parsed as `click` on master. Check the PR/branch state with `gh pr view <n> --repo
   IDEMSInternational/open-app-builder` before debugging, and check that the trigger is in the parser's
   allowlist (`app-data-action.utils.ts`) on the branch the content was synced with. A new trigger usually
   needs both a component change and a parser change, so both must be merged and the content re-synced.

5. "Duplicate flows found" entries in `packages/scripts/logs/error.log` are usually pre-existing authoring
   noise (last-wins resolution, see `content-pipeline.md`), not blockers.

6. **`ng serve` can keep serving stale `src/assets` after a sync.** The dev server holds its own in-memory
   copy of assets; after `sync`/`populate_src_assets` some files update and others don't (seen 2026-09-11: 1
   generated template stale while `contents.json` and the generator JSON updated). Likely cause:
   `replicateDir` back-dates copies to the source mtime (`fs.utimesSync`,
   `packages/shared/src/utils/file-utils.ts`), which can land inside an in-progress webpack rebuild's
   snapshot. Browser "Disable cache" does not help. Check by fetching
   `http://localhost:4200/assets/app_data/<path>` and comparing to disk; fix by restarting `yarn start`.

7. **`ng serve` binds to IPv6 `::1` only on Windows/Node ≥17,** so `127.0.0.1:4200` refuses connections. To
   use the `127.0.0.1` onboarding workaround (item 1), start with `yarn start --host 127.0.0.1`.
   (verified 2026-09-11)

8. **Testing a content fix without editing repo files or sheets:** re-run the converter's `TemplateParser` on
   the raw `<deployment>/tasks/template/sheet_json/template/<flow>.json` with the rows overridden (ts-node
   from `packages/scripts`, `NODE_PATH=packages/scripts/node_modules`), then serve that JSON to headless
   Chrome via CDP `Fetch.enable` interception of `*<flow>.json*`. Dynamic-data state can be seeded with
   `ng.getComponent(document.querySelector('plh-data-items')).dataItemsService.dynamicDataService.update(...)`.
   (verified 2026-08-19)

9. **A Google Sheet whose name contains `:` (e.g. Drive's "Copy of X - October 20, 5:32 PM") cannot be synced on
   Windows.** The downloader writes `<name>.xlsx` and NTFS treats the colon as an alternate-data-stream
   separator: you get an empty file cut at the colon, with the real xlsx hidden in a stream (`dir /r` shows it).
   The converter loads nothing from that workbook, with no error; its flows are simply missing (seen as
   "data list not found" at runtime). Rename the sheet without `: \ / * ? " < > |`, delete the truncated file
   with `Remove-Item -LiteralPath`, and sync again. Linux CI is not affected. (verified 2026-10-21)

10. **Previewing a debug sheet that isn't in Drive yet** (e.g. for a new component): write the workbook as an
    xlsx (SheetJS from `packages/scripts/node_modules/xlsx`, tabs `==content_list==` and the template) into
    `<deployment>/tasks/gdrive/outputs/sheets/<sheets folder name>/…`, then run `yarn workflow sync_sheets
    --skip-download`; every xlsx in that folder is converted. The next sync *with* download deletes it, since
    files not on Drive are removed (`gdrive-tools` `download.ts` `prepareSyncActionsList`).
    (verified 2026-11-05: debug `comp_plh_progress_summary`)

11. **Screenshotting the app headlessly** (puppeteer is in `packages/test-visual/node_modules`): once assets
    are populated, serve with `yarn ng serve --no-open` (`yarn start` opens a browser). Dismiss first-launch
    pop-ups by calling `.dismiss()` on each `ion-modal`. For a full-page shot, size the viewport to the
    largest `ion-content` `getScrollElement()` height, as pages scroll inside it. Switch theme by setting
    `data-theme` on `<html>`. For RTL, set `dir` on the app's own `[dir]` element (bound in
    `app.component.html`); `<html dir>` is overridden. (verified 2026-11-05)

12. **An asset folder whose name changes only in capital letters keeps its old name in `src/assets` on Windows.**
    Windows ignores case, so copying `one_on_one_time/` over an existing `One_on_one_time/` keeps the old
    folder name, but `ng serve` matches paths case-sensitively and returns 404, so the images vanish only
    locally. Check by fetching both spellings from `http://localhost:4200/assets/app_data/assets/…`; fix by
    deleting the folder under `src/assets/app_data/assets/` and re-running `populate_src_assets`.
    (found 2026-11-19: MX `comic/relation/One_on_one_time`)

13. **Live reload on the Android emulator: the app never starts unless the dev server's own reload is off.**
    With it on, the dev server's websocket can reload the page before the vendor bundle has loaded, over and
    over. Set `server.url: "http://10.0.2.2:4200"` (the host as seen from the emulator, so it works on any
    network) and `cleartext: true` in the generated `capacitor.config.ts` (see its `server` comment), run
    `npx cap sync android`, install a debug APK, and serve with `yarn ng serve --configuration=external
    --live-reload=false --hmr=false`. Relaunch the app after each recompile (`adb shell am force-stop <app id>`,
    then `adb shell monkey -p <app id> 1`). Afterwards run `yarn workflow android configure` to drop the url.
    (verified 2026-11-24: debug deployment, Pixel 8 API 35)

14. **Testing remote asset or content-pack downloads on a simulator without a bucket:** use the Supabase
    provider with `config.supabase.url` set to a local mock on `http://127.0.0.1:<port>` that serves both
    `/storage/v1/object/public/<bucket>/<path>` and `/storage/v1/object/<bucket>/<path>` with CORS (the
    provider uses both, `supabase.remote-asset.ts`). The iOS simulator reaches it directly with no ATS change;
    Android needs `adb reverse tcp:<port> tcp:<port>` (WebView origin `http://localhost`, cleartext allowed).
    This runs the app's real download path with nothing uploaded. Revert the config afterwards.
    (verified 2026-12-08: remote content packs, iOS 26.3 and Android API 37)
