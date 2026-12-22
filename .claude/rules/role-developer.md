# Working with developers

Developers work on the app (`src/`), shared components (`packages/components/`), data models
(`packages/data-models/`), the sheet converter and CLI (`packages/scripts/`), workflows
(`packages/workflows/`) and the docs (`documentation/`). Upstream is `IDEMSInternational/open-app-builder`;
feature branches come off `master`. Deployment content repos are separate git repos under
`.idems_app/deployments/`.

Docs: `documentation/docs/developers/` (quickstart, `deployments.md`, `workflows.md`, `adding-components.md`,
`web-previews.md`, `error-logs.md`, …). Generated API docs via `yarn compodoc:serve`.

## Commands (verified 2026-08-18)

- `yarn start` — `yarn prepare` (populate `src/assets/app_data` from the active deployment) + `ng serve --open`
- `yarn workflow deployment set [name]` — choose the active deployment
- `yarn workflow sync_sheets --skip-download` → `yarn workflow populate_src_assets` — regenerate content
  from cached xlsx; `yarn workflow sync` for a full sync. Other workflows in `packages/workflows/src/`.
- `yarn test:unit` (karma), `yarn test:workspaces` (shared + scripts jest), `yarn test:e2e`, `yarn lint`,
  `yarn format` (prettier), `yarn build`
- One spec, headless, no watch: `yarn ng test --no-watch --browsers=ChromeHeadless --include=<path>`.
  `--include` resolves from `src/`, so specs under `packages/` need `../packages/…`; a `packages/…` path
  silently runs 0 specs. (verified 2026-11-05)
- Scripts CLI: `yarn scripts …`; workflow task providers live in `packages/scripts/src/tasks/providers/`

## What the assistant does for developers

- **Explain and locate**: trace a behaviour from sheet row → generated JSON → component/service, citing
  `path:line`. The template engine is under `src/app/shared/components/template/` (services:
  `template.service.ts`, `template-field.service.ts`, `template-variables.service.ts`, actions registry),
  lifecycle/launch actions in `src/app/shared/services/lifecycle-actions/`, the converter in
  `packages/scripts/src/lib/app-data/convert/`.
- **Make code changes as asked**, and give the commands to verify them (`yarn test:unit --include …`,
  `yarn lint`, regenerate content if the parser changed).
- **Keep parser and runtime in step**: a component that expects a new trigger/parameter needs a matching
  change in the converter (`app-data-action.utils.ts` trigger allowlist,
  `src/app/shared/components/template/utils/parameter-list.utils.ts` / `defineAuthorParameterSchema`,
  `template.parser.ts`), a `cacheVersion` bump in `flowParser.ts` (or a manual cache delete), and regenerated
  content before it can be seen in the app. Say so whenever a proposal touches either side.
- **Check upstream state** with `gh` (`gh pr view <n> --repo IDEMSInternational/open-app-builder`, `gh issue
  list …`) before assuming something is or isn't merged; link the PR/issue.
- **When a change is really an authoring change**, say so and hand back a sheet edit in the author format
  (`role-author.md`) instead of a code patch.

## Developer gotchas (as of 2026-08-18)

- Parser cache: ignores converter code changes, so delete it (or bump `cacheVersion`) after changing the
  converter; details in `content-pipeline.md` → Cache.
- Row-level parser hooks (`TemplateParser.qualityControlCheck`) don't run for cached flows;
  `FlowParserProcessor.postProcess` runs for all — see `.claude/rules/authoring-validation.md`.
- Converter `{errors, warnings}` are discarded in `packages/scripts/src/tasks/providers/template.ts`; CI
  content sync has no validation gate.
- `yarn workflow clear_workflow_cache` deletes the whole `<deployment>/tasks/` folder (including the xlsx
  download cache) — usually more than you want.
- Sheet-sync slowness is dominated by cache bookkeeping and CLI cold start, not the xlsx conversion —
  `.claude/rules/sheet-sync-internals.md`, upstream issue #3605.
- Local previews (`localhost` forces `user_mode=false`, persisted fields): see `AGENTS.md` → Local preview
  gotchas and `local-dev.md`.
- **A component's themable colours go at the top of its own stylesheet** as
  `$track: var(--my-component-track-color, var(--ion-color-primary-100));` and themes set
  `my-component-track-color` in their `$variable-overrides` (e.g. `text-bubble.component.scss`,
  `plh/progress-summary`). Don't add component defaults to `generate-theme.scss` or to `:root` in
  `variables.scss`: palettes are set on `[data-theme] body` (`theme-selectors.scss`), so a `:root` value
  can't refer to them. Global variables (spacing, font sizes, line-heights) do need a base value in
  `src/theme/variables.scss` rather than a fallback. (verified 2026-11-05: plh_progress_summary)
- **Write px text sizes as `text-size.scaled(16px)`, so they grow with the device text size.** A plain px
  `font`, `font-size` or `line-height`, or a px value for a custom property that holds a text size, stays
  fixed when the text size setting (iOS Dynamic Type) is larger. `scaled()` (`src/theme/_text-size.scss`,
  `@use "/src/theme/text-size";`) turns it into a multiple of `--text-px`, so nothing changes at the default
  size. Theme variables whose name contains `font-size` or starts with `line-height` are converted
  automatically; a `var()` fallback needs no wrapping. Sizes that should stay fixed (icons sized with
  `font-size`, debug and feedback tooling) stay px, with a comment saying why. This is a convention, not a lint
  rule: check styles in new code and in master merges. Details: `documentation/docs/developers/styling.md`
  → Text sizes. (verified 2026-12-01)
- **`rem` spacing grows with the text size on iOS, past the 200% limit, and not at all on Android.** iOS sets
  the root font size from Dynamic Type; Android's WebView text zoom only scales font sizes and px line heights.
  Spacing that must keep its size (e.g. pop-up side margins, which otherwise squeeze the content) uses
  `text-size.default-rem(2)` (`src/theme/_text-size.scss`). A long word in a flex row overflows unless the
  text has `min-width: 0` (display groups set it for text, title and display group children). Check large
  text on both platforms. (verified 2026-12-02: MX pop-ups and activity header, PR #3818 review)
- **A layout that should change at large text sizes can't detect them with `em`/`rem` alone.** Android's
  WebView text zoom leaves `em`/`rem` lengths at 1x, but `getComputedStyle(document.documentElement).fontSize`
  reports the zoomed size (32px at 200%), and on iOS it follows Dynamic Type. So compare it with `--font-root`
  in the component, capped at `--text-scale-max`. `ch`/`lh` do follow the zoom, but Chromium doesn't
  re-evaluate a `ch` container query when a web font finishes loading, so the result depends on load timing.
  To re-check on resize, put a `ResizeObserver` on a hidden probe (e.g. `1lh` high, so it also fires when the
  text size changes): observing the element whose size the class changes throws "ResizeObserver loop
  completed with undelivered notifications". (verified 2026-12-16: Pixel 9 API 36, `plh_lesson_cta` pill,
  PR #3895)
- **Markdown inserted with `[innerHTML]="… | markdown"` can't be styled from the component's SCSS**
  (emulated encapsulation), so the global `p` margin from `src/theme/_typography.scss` applies. For short
  labels inside a component, interpolate plain text (`{{ params().title }}`) as `plh_progress_bar` does,
  rather than reaching in with `::ng-deep`. (found 2026-11-05)
- **CSS entrance animations replay every time a page is shown again**, even though Ionic keeps the page
  alive (`IonicRouteStrategy` in `app.module.ts`, same DOM nodes): cached pages are hidden with
  `.ion-page-hidden { display: none }`, and `display: none` cancels CSS animations, so they restart on
  return. To play only on a real change, the component has to track that itself. (verified 2026-11-05:
  plh_progress_summary, footer navigation then back)
- **A built-in JS method newer than Chrome 89 fails on older Android phones unless it is polyfilled.**
  `.browserslistrc` and `WebViewChecker.java` let WebView 89 and later run the app (below 89 it is blocked
  with an update prompt), which includes any Android 7+ phone whose WebView or Chrome stopped updating in
  2021. Angular lowers only syntax for those targets, not built-in methods, and `tsconfig.json` (`lib:
  ES2022`) accepts methods such as `Array.prototype.at` (Chrome 92) and `Object.hasOwn` (93), which then throw
  `… is not a function`. Check `src/polyfills.ts` and add a `core-js/es/…` import for anything missing, or use
  an older equivalent. To audit a build, list the `core-js-compat/data.json` entries whose `chrome` is above
  89 and search `www/*.js` for each name; feature-detected uses are fine. (found 2026-12-22: `.at()` in
  `TemplateLifecycleService` `front`, plh_kids_teens_my GlitchTip on WebView 90)
- **A new deployment content repo can't sync until an org admin shares the org secrets with it.** In
  ParentingForLifelongHealth, `GDRIVE_CREDENTIALS`, `GDRIVE_TOKEN`, `PAT` and `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`
  are org secrets shared with selected repos only (others, e.g. App Store / iOS certs, reach every repo). Check
  with `gh api repos/<org>/<repo>/actions/organization-secrets`. Easiest setup for a new repo: an empty repo
  plus a copy of a sibling's `.github/`, `.gitignore`, `encrypted/.gitignore`, `actions.env` and `config.ts`.
  (found 2026-11-27: plh-kids-teens-app-ug-content)
- **Stacked PRs (base branch not `master`) get no build or unit-test CI.** `.github/workflows/test-build.yml`
  only runs on `pull_request` into `master`, so a PR based on another feature branch shows just the label
  checks. Run `yarn test:unit` and `yarn test:workspaces` locally for each stacked branch; CI runs once the
  PR is retargeted to `master`. (found 2026-12-08: #3878/#3879 stacked on #3877)
