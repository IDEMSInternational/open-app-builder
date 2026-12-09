# Working with content authors

Authors build the app in Google Sheets: `template` tabs (pages of typed rows/components), `data_list` tabs,
`global` tabs, plus the workbook `contents` sheet that registers tabs. They do not edit code. Their sheets
are downloaded and compiled to JSON by the sync (see `AGENTS.md` → Content pipeline); previews and released
apps are built from that JSON, usually via the deployment repo's CI content sync.

Docs to point authors at: `documentation/docs/authors/` (quickstart, `actions.md`,
`template-component-parameter-list.md`, `local-sheets.md`, `translations.md`, `advanced/`) and
`documentation/docs/components/` (per-component parameters).

## What the assistant does for authors

- **Explain what a template/flow does**: read the generated JSON in `<deployment>/app_data/sheets/`
  (templates, data_list, global) and narrate it in author terms — rows, conditions, actions, which fields and
  globals gate what, what pop-ups/launch actions fire and in which order.
- **Find the sheet to edit**: use the `_source` block at the end of the flow JSON (workbook, Google Sheets
  `url`, tab = `flow_name`). If a flow exists in several workbooks, `_source` names the winning one; mention
  the shadowed copies (`source_data/sheet_json/_metadata.json`) so nobody edits the wrong workbook.
- **Diagnose "the app doesn't do X"**: start from the symptom index below. Then check, in this order — is the
  row's `condition` true (which `@fields`/`@global` values does it need)? is a field persisted from an earlier
  session (localStorage)? is the flow duplicated and shadowed (last-wins by `sheets_folders` order)? do several
  global sheets declare the same constant (later wins)? does the feature depend on a parser/component change
  that is not merged (`gh pr view …`)? was the content regenerated after the sheet edit (sync + cache)?
- **Propose sheet edits, never JSON edits**, in this format so it can be applied by copy-paste:

  ```
  Workbook: <name> — <Google Sheets link>      Tab: <flow_name>
  | Row (name / type / position)   | Column        | Current            | New                       |
  |--------------------------------|---------------|--------------------|---------------------------|
  | button_continue (button, ~r42) | action_list   | click | go_to: home | click | go_to: onboarding |
  Why: … Expected effect: … Side effects: … Then: re-sync (or wait for CI) and check <where>.
  ```

  Identify rows by their `name` column and type (row numbers in the cached xlsx can be read with a small
  read-only node/SheetJS script from `packages/scripts/node_modules/xlsx`; they are approximate once the sheet
  is edited). New rows: give the full row as tab-separated cells so it pastes into the sheet. Keep each
  cell on one line: several `parameter_list` entries can be written `a: x; b: y;` (entries are split on `;`
  and trimmed, `parseAppDataListString`). Avoid cell values Sheets converts on paste, e.g. a button label
  `+1` becomes the number 1.
- **Explain sync and preview**: what `yarn workflow sync_sheets --skip-download` + `populate_src_assets`
  do, when the parser cache must be deleted, why "Duplicate flows found" is usually noise, and the localhost
  `user_mode` trap (`AGENTS.md` → Local preview gotchas).
- **Route code asks to developers**: if the fix needs a new component parameter, action, or parser change,
  say so plainly and write the ask for a developer (what, where in the code, why) instead of hand-waving a
  sheet workaround.

## Symptom → likely cause

"Below" = the gotchas in this file; `validation` = `authoring-validation.md` → Things that fail silently.

| Symptom | Likely cause | Where |
|---|---|---|
| Console `SyntaxError: Unexpected token ';'`, page blank | unbalanced `@calc(` | validation |
| Console `Mismatched Bracket: }` with `{@items[0}]` | `data_items` matched nothing; `@items[0].x` without `?.` | below: Loops |
| Console `[SET FIELD] undefined undefined` | `set_field \| name : value` (pipe instead of colon) | below: Actions |
| Console `No handler registered for action_id` | non-global action (`emit`, `set_local`) in a notification | below: Actions |
| `[data_list] "<x>" not found` | `_list_id: @local…` passed as literal text, or list name translated | below: Actions, Translations |
| `[template] "<name>" not found` | template failed to compile (`@item.` in `parameter_list`), `==content_list==` header deleted, or name typo | validation; below: Workbooks |
| Whole workbook missing after sync, nothing in `error.log` | `==content_list==` header row deleted | below: Workbooks |
| Row renders blank, no error | unknown row `type` | validation |
| Custom trigger never fires (acts like `click`) | trigger only exists in an unmerged parser branch | validation; `local-dev.md` #4 |
| Saved value is literal text like `@calc(<value>` | `\|` or `\|\|` inside action arguments | below: Actions |
| Text after a second `:` is missing | `parameter_list` / action args cut at the second colon | validation |
| Tapping a nested `template` row does nothing | `click` on a template row never fires | below: Templates |
| Wrong card flashes, then the right one | `data_changed \| set_local` runs after first render | validation |
| Follow-on row / pop-up never appears after an action list | the list rewrites a value its condition depends on | validation |
| Rows inside a `data_items` loop ignore `set_local`; nested module restarts | loop children are not re-processed / rebuilt | validation |
| Page behind a `nav_stack` modal is stale after closing it | nav-stack close does not refresh the page | below: Templates |
| Pop-up opened from `nav_enter` reopens every time it is closed | closing it fires `nav_enter` again | below: Templates |
| Page's `nav_enter` pop-up opens together with a nav stack's pop-up | the stack closes, then opens a pop-up | below: Templates |
| Translated copy of globals/tab shows English | deployment copy's `flow_name` is a near-miss | below: Overriding |
| Page blank, console `RxError (SC1) fieldnames do not match the regex` | data list column name with a space or symbol | below: Workbooks |
| Flow missing, only `No Contents: <flow_name>` in `warn.log` | tab name over 31 characters, or tab renamed but not its `==content_list==` row | below: Workbooks |
| Module generated without articles | no `<module id>_articles` tab after renaming a module | below: Workbooks |
| Override applies to everyone | bold/italic in the `override_condition` cell | below: Workbooks |
| Data list override still shows removed rows, some without `row_index` | saved data is merged into the override | below: Overriding |
| Completed module shows an old title; its page header says "null" | module `id` renamed; saved row comes back | below: Overriding |
| Override value on a nested template comes out empty | override values are evaluated in the parent | below: Templates |
| Number input: 0 passes an "empty" check, or disables the button | `!0` and `0 == ''` are true in JS | below: Variables |
| Link from the sheet isn't clickable, or a link opens the wrong page | cell hyperlinks are dropped; address has no `https://` | below: Workbooks |
| Component title/text set in `parameter_list` stays English | `parameter_list` is never translated | below: Translations |
| `@local.row.key` breaks when re-entering a `radio_list` page | `value_as_object` returns a string when re-rendered | below: Variables |
| `navigation_bar` button always opens `home_screen` | relative link; only works in the footer | below: Layout |
| Combo-box badge shows "FALSE" | boolean `false` in the badge column | below: Layout |
| Header and page side by side, left gap | `display_group` defaults to `style: row` | below: Layout |
| Content under the notch / home indicator in a sticky group | `border` in `style_list` on that edge | below: Layout |
| Onboarding never starts locally | `localhost` forces `user_mode=false` | `AGENTS.md` |
| Notification sent to users it shouldn't reach | `!==`/`===` against a number on a text field | below: Variables |
| One of two scheduled notifications never arrives | same campaign row in two `campaign_list` schedules | below: Variables |
| Date condition still true after its field is reset to `false` | `new Date(false)` is 1 Jan 1970 | below: Variables |
| Button `variant`/colour has no visible effect | unknown variant, or theme's `information` style wins | below: Layout |
| Text stays small when the phone's text size is larger | px size in `style_list` | below: Layout |
| Loop condition/toggle true for every item, only with text values | `@fields.@item.x == @item.y` compares unquoted text | below: Loops |
| A counter jumps or a sum looks like "011" | `+` on a `set_local`/`set_field` value that is text | below: Variables |
| Character in a speech bubble faces the wrong way | text_bubble mirrors right-side speakers | below: Layout |
| New module/list stays English after a translation round | its subtype folder isn't in translator_settings.json CoreGroups | below: Translations |
| "Unused Assets" report lists an asset that is in use | several paths in one cell, or used only in config.ts | below: Workbooks |

## Authoring gotchas (tell authors proactively)

Parser quirks — `parameter_list` cut at the second colon, unknown row types rendering blank, unknown triggers
becoming `click`, `_list`/`_collection` separator heuristics — are in `authoring-validation.md`.

### Workbooks, `contents` and cells

- Bold/italic in a cell becomes literal `<b>`/`<em>` in the value; %-formatted numbers become text; dates
  become Excel serial numbers unless the column is a known date field; empty rows/columns are dropped. In an
  `override_condition` cell, the added `<span>`/`<b>` tags make the condition fail, which applies the override
  to everyone. (as of 2026-08-12; override_condition found 2026-10-30: kids_teens_mx po_refl demo)
- **A `==content_list==` without its header row silently drops the whole workbook.** The first row is read as
  the column names (`flow_type`, `flow_subtype`, `flow_name`, `status`, …); if it's deleted, no row matches and
  every tab in that workbook is skipped with nothing in `packages/scripts/logs/error.log`. The app then fails at
  runtime with `[template] "<name>" not found`. Easy to do when deleting rows at the top of the tab.
  (found 2026-09-25: PLH proximal outcomes, 20 flows missing)
- **A data list column name with a space or symbol blanks every page that loads the list.** Lists used by
  a page are loaded into the on-device database (RxDB), which only accepts names matching
  `^[a-zA-Z](…[a-zA-Z0-9])?$`; anything else throws `RxError (SC1) fieldnames do not match the regex` and
  the page stays blank. Data pipes copy columns into generated lists, so one bad column can break many
  modules. Use letters, digits and `_` in column headers. (found 2026-11-03: kids_teens_mx MX relax
  `New version` → 42 `<module>_article_tasks` lists, content 1.1.39–1.1.44)
- **A hyperlink set on a spreadsheet cell does not reach the app; only the cell's text does.** `xlsxToJson`
  (`xlsx.utils.ts`) ignores the cell's link field, and the text component decides links from the text via
  `parseMarkdown` (`utils.ts`). `https://…`, lowercase `www.…` and emails become links; `example.com` stays
  plain text; `Www.example.com` and `[x](example.com)` become relative links that miss the website. Write
  `[example.com](https://example.com)`. (verified 2026-11-02: marked 11.2 in Node and SheetJS round trip)
- **Tab names (and so `flow_name`s) over 31 characters silently drop the flow.** The xlsx export cuts tab names
  to 31 characters (Excel limit); `mergeContentsSheet` (`convert/index.ts`) matches `flow_name` to the tab name
  exactly, so the flow is skipped with only a `No Contents: <flow_name>` warning in
  `packages/scripts/logs/warn.log`. Keep tab-based flow names ≤ 31 characters (generated flows can be longer).
  (found 2026-10-29: kids_teens_mx A/B override template `proximal_outcome_base_question_ab_po_scale_3`)
- **Renaming a module ID means renaming its article tab and that tab's `==content_list==` row too.** The
  generator (`gen_prep_articles`, input `{@gen.id}_articles`) and the shared article templates
  (`article`, `question`, `section`: `@local.module_id@local.articles`) look up `<module id>_articles` by name.
  A module with no such list is generated without articles (only "Max defer limit reached" for
  `prep_<id>_articles` in error.log), and a content-list row whose tab was renamed only gives a
  "No Contents: <name>" warning. Splitting a module (`_f`/`_m`, `_p1`/`_p2`) needs one tab per new ID.
  (found 2026-10-21: kids_teens_mx module restructure, 85 of 98 modules without articles)
  - **A `@default` first row fills empty cells in the rest of the tab.** If the first row's id is `@default`,
  its values are copied into every row where that cell is empty (`default.parser.ts`
  `processRowDefaultValues`). It only matters if it holds values other rows rely on; GPI Sidekick fails on an
  empty one (`appendTable` with `number[]`, doc stops after "@default"). (verified 2026-11-24: MX/PA
  `*_articles` held only `nested: FALSE`, safe to remove; `check_in`, `hp_check_in`, `hp_challenges` hold content)
  - **A data pipe can read lists from any workbook in the deployment.** `data_pipe.parser.ts`
  `loadInputSources` gets every processed data list, and the pipe waits and retries if an input isn't
  processed yet, so a pipe can live in a shared workbook and build from each deployment's own list (e.g.
  `courses`). If the input doesn't exist, the output list is missing with only "Max defer limit reached"
  in error.log. (verified 2026-11-24: certificate_tracking from courses)
  - **The "Unused Assets" report can list assets that are in use.** `AssetsSummaryReport`
  (`report/reporters/asset-summary.ts`) only counts a string cell whose whole value ends in a known asset
  extension, and never reads `config.ts`. So several paths in one cell (`a.webp; b.webp`) are flagged as
  unused (and the joined string as missing), as are assets only named in the config (app icon
  `logo_asset_path`, `web.favicon_asset`). Before deleting, grep `app_data/sheets` and `config.ts` for each
  file name; delete in Canto, not only in the repo, or the next sync restores it. (verified 2026-12-09:
  kids_teens_mx `unlock_play_animation_assets` rewards, `icon-foreground.png`)

### Overriding shared tabs, globals and data lists

- **The same `flow_name` in two workbooks: the last workbook wins, per tab.** The order is `sheets_folders`
  in the deployment `config.ts`. This is how a deployment overrides or forks a shared workbook: copy it into a
  folder listed *after* the shared one. Each tab with an identical `flow_name` replaces the shared one whole
  (no merge, so copy every row; a global constant left out becomes undefined), and any tab missing from the
  copy (even if its `==content_list==` row is present) silently falls back to the shared version. Check the
  result via `_source` at the end of each generated JSON. (verified 2026-10-21: kids_teens_mx MX goals / MX
  proximal_outcomes over V3)
- **A deployment copy of a shared tab only overrides it if the `flow_name` matches exactly.** A near-miss
  (`app_menu_global` vs shared `app_menu_globals`) loads *both* tabs; for globals the alphabetically later tab
  then wins per constant (next entry), so the shared English values silently beat the translated copy. Check
  with: same constant names declared in two global tabs from different workbooks. (found 2026-09-16:
  kids_teens_mx `app_menu_global`, `auth_global`)
- **The same constant in two global tabs: the alphabetically later tab wins.** All global tabs are applied at
  app start in `contents.json` order (alphabetical by `flow_name`) and `setGlobal` overwrites, with no warning
  (`template.service.ts` `initialiseDefaultFieldAndGlobals`, `template-field.service.ts` `setGlobal`).
  `override_target` + `override_condition` also work on a global tab: it swaps the whole target tab at
  start-up when the condition holds (the docs only mention templates/data lists). Constants are re-applied on
  every start (not stored on the device), unlike `declare_field_default`. (verified 2026-10-23)
- **A data_list override can't remove rows from a list with saved data.** Writes are stored under the
  original list's name by row `id`, and `prepareInitialData` merges every saved row into the override's rows
  (`dynamic-data.service.ts` `mergeWriteCacheData` → `deepMergeArrays`), including ids the override doesn't
  have, which come back as partial rows without `row_index`. Keep every id in the override list and change
  only static columns. (found 2026-10-30: kids_teens_mx po_refl demo, `proximal_outcome_7d_pages`)
- **Renaming a data list row's `id` after release leaves a ghost copy on devices that wrote to it.**
  `set_data` saves the whole row, not just the changed columns (`set_data.action.ts` `parseUpdateData`
  → `bulkUpsert`), and `mergeWriteCacheData` (`dynamic-data.service.ts`) adds saved rows back even when
  their id is gone from the sheet. The old row keeps its old title/columns, so it still passes list
  filters, and lookups by its id in other lists return nothing (a module_landing header shows "null").
  Progress also doesn't move to the new id. Avoid renaming ids once users have data, or plan a migration.
  (found 2026-11-23: kids_teens_mx `i_one_on_one_t` → `one_on_one_time_t_*`, content 1.1.33/1.1.38)

### Actions

- **Never use `|` inside an `action_list` cell's arguments, including `||` in `@calc(...)`.** Each action is
  split on every `|` (`app-data-action.utils.ts` `parseAppDataActionString`), so
  `click | set_field: x: @calc(@local.a || '')` saves the literal text `@calc(<value of a>` with no error.
  Use a ternary instead (`@local.a ? … : …`), or compute the value in a `set_variable` row and pass
  `@local.<name>`. `||` is fine in `value`/`condition` cells. (verified 2026-09-16)
- **`set_field | name : value` (pipe instead of colon) silently writes nothing useful.** The text after the
  second `|` becomes named params, so the action gets `args: []` and `set_field` (which only reads args,
  `template-field.service.ts` `registerTemplateActionHandlers`) calls `setField(undefined, undefined)`:
  console `[SET FIELD] undefined undefined`, a localStorage key `rp-contact-field.undefined`, no error. Write
  `set_field: name: value`. (found 2026-10-14: V3 `module_start_at_id_get_unlock`, `completed_all` never set
  in mx/my/pa)
- **`@local`/`@fields` are not resolved in action parameters whose name starts with `_`**, except `_id`,
  `_index`, `_first`, `_last` (`shouldEvaluateField`, `template-variables.service.ts`;
  `TEMPLATE_ROW_ITEM_METADATA_FIELDS`, `flowTypes.ts`). So `set_data | _list_id: @local.x` passes the
  literal text `@local.x`, set_data throws "[data_list] … not found", and the rest of that action list
  never runs. Use a fixed list name (or one row per list). (verified 2026-09-25: gen_stack_module_start_at_id
  check-in hand-over)
- **Notification tap actions only support globally registered actions, and one bad action stops the rest.**
  `action_list` on `notification: create` runs through `TemplateActionRegistry.trigger`
  (`src/app/feature/notification/notification.service.ts` `triggerNotificationActions`), not the template
  action queue. `emit` (`force_reload`, `completed`, …), `set_local` and other container actions are not
  registered: the registry throws `No handler registered for action_id`, and the remaining actions in the list
  do not run. Use `set_field`, `set_data`, `add_data`, `go_to`, `nav_stack` etc., and keep values static,
  since they may be evaluated when the notification is created rather than when it's tapped. The variable
  holding the list must be named `…_action_list` to parse. (verified 2026-09-21)
  - **A campaign row's `sent` actions only run at the next app start.** `handleUnprocessedNotifications`
  (`local-notification.service.ts`) stamps notifications that are already due only during startup, and only
  those reach `handledTriggeredNotifications` (`campaign.service.ts`) with trigger `sent`. A tap runs only
  `click` actions. So a field set by `sent | set_field` (and a deactivation condition on it) stays unchanged
  until the app is closed and reopened, debug sends included. (verified 2026-11-27: MX positive_reinforcement)

### Variables, fields and inputs

- **Field defaults (`declare_field_default`) only apply if the field has never been set** on that
  device/origin. (as of 2026-08-12)
- **`set_variable` values are evaluated as JavaScript**, so `value: @local.a >= @global.b` stores a real
  true/false, not text, and `!@local.x` in a condition negates it correctly. References are swapped for
  `this.local.…` and the whole expression is evaluated; plain-text substitution is only the fallback when
  that fails (e.g. mixed text like `Score: @local.x`) (`template-variables.service.ts`
  `parseContextExpression`). No `@calc()` wrapper is needed for comparisons. (verified 2026-09-25)
- **`changed` actions on an input row only see the *previous* `@local.<own_row>` value.** Use `this.value` for
  self-references; derive keys/fallbacks in a separate `set_variable` row and reference that from `click`
  actions. (verified 2026-08-19)
- **`radio_list` with `value_as_object: true` returns `{key,value}` on tap but a plain string key when
  re-rendered from a field** (`value: @fields.x_id`), so actions using `@local.row.key` must fall back to
  `@local.row`. (verified 2026-08-19)
- **`text_area` shows the row's `value` column, not a `value:` parameter.** `parameter_list: value: …` is
  silently ignored; pre-fill with `value: @fields.x` in the value column. (verified 2026-09-14)
- **Numbers in fields and in values saved by actions are text, so `===`/`!==` and `+` misbehave.** Fields are
  stored in localStorage as strings (`template-field.service.ts` `getField`), and action arguments are strings
  too (`set_local: n: 0` stores `"0"`; `setLocalVariable` in `template-action.service.ts` only converts
  `"true"`/`"false"`), unlike a `set_variable` value typed as a number in the sheet. So `@fields.n !== 0` is
  always true even when the field is `"0"`: use `==`/`!=`/`>`, e.g. `@fields.n > 0`. And
  `@calc(@local.n + 1)` gives `"01"`, `"011"`…, which comparisons read as 11: use
  `@calc(Number(@local.n) + 1)`. (found 2026-10-20: ZA `nf_definition_inactive` positive_reinforcement
  active for every user; 2026-11-13: V3 settings `version_taps`, menu opened after 3 taps instead of 5)
- **A `number_input` text box treats 0 as empty in `!x` / `x == ''` checks.** With `number_input: true` the
  value is stored as a number (`coerceValue`, `text-box.component.ts`), and in JS `!0` and `0 == ''` are both
  true, so a "valid or empty" rule accepts 0 (no warning) while `!!x` disables the button. Test empty with
  `x === '' || x == null`. (found 2026-11-03: kids_teens_mx onboarding_settings_page_10 / _4)
- **A campaign row listed in two `campaign_list` schedules is only scheduled once.** Notifications are keyed
  by row `id` (`campaign.service.ts` `scheduleNotification` → `local-notification.service.ts`), so the later
  schedule replaces the earlier one when both pick the same row. Give each schedule its own copy of the row
  with a distinct id. (found 2026-10-20: ZA win_back/resume_lesson in 2-day and 1-week schedules)
- **A date comparison with a field that was reset to `false` is always true.** Fields saved as `false` are
  read back as boolean `false` (`template-field.service.ts` `getField`), and `new Date(false)` is
  1 January 1970, so `@calc(new Date() >= new Date(@fields.x))` passes once `x` is "cleared" this way.
  Require the field as well, e.g. `@fields.x; @calc(new Date() >= new Date(@fields.x))` in a condition
  list. (found 2026-11-03: debug_campaigns `debug_recalculate`, active after Reset)
- **`set_local` on a `set_variable` whose value contains `@` references only lasts until the next
  recalculation.** Rows with dynamic values are kept as formulas and re-evaluated after every
  `set_local`/`set_field` (`template-row.service.ts` `set_variable` case, `processRowUpdates`), while
  plain values (`TRUE`, `0`) are not, so `set_local` on those sticks. To latch a formula, add a plain
  variable (`x_latched: FALSE`), `set_local` that, and read it in the formula (`… || @local.x_latched`).
  (verified 2026-11-24: onboarding_loading `ask_po`, question bars swapped for the plain bars)
  
### Loops and `data_items`

- **`SyntaxError: Mismatched Bracket: }` with `{@items[0}].…` in the console = a `data_items` row matched
  nothing.** `data_changed` fires even with zero items; `@items[0].id` then fails as JS (swallowed,
  `appDataEvaluator.ts` `evaluateExpression`) and the string-template fallback mangles the brackets
  (`delimiters.ts` `addStringDelimiters`). The throw stops the whole `data_changed` action list.
  Always write `@items[0]?.id`, and decide what the page should do when the list is empty.
  (found 2026-10-13: module_start_at_id `find_last_completed`, home_screen `module_tasks`)
- **`@fields.@item.x == @item.y` is always "true" when `y` is text.** A dynamic field name makes the first
  JS evaluation fail, so values are substituted unquoted and re-evaluated (`template-variables.service.ts`
  `parseContextExpression`): `@fields.f == yes` throws again and the fallback is the non-empty string
  `"no == yes"`, which counts as true (toggles on, conditions pass). Numbers happen to work. Quote the item:
  `@fields.@item.x == "@item.y"`. (verified 2026-11-06: debug_ab_tests po_refl toggles)
- Re-render timing, loops and rows inside `data_items` that ignore `set_local`: see `authoring-validation.md`
  → Runtime.

### Templates, pop-ups and `nav_stack`

- **`click | …` on a `template` row never fires.** Actions on a nested-template row only run when the child
  template emits a value matching the trigger (`template-action.service.ts`, `emit` handler). Use the child's
  emitted values (e.g. `completed` / `uncompleted` from nav-button templates). (verified 2026-09-14)
- **`update_action_list` = a template adding actions to its own container row.** Its `action_list` entries
  are appended to the container's row as `_self_triggered` (tagged by row name, so re-processing replaces
  rather than duplicates them) and run in the child template's own queue when it emits the matching value
  (`template-row.service.ts` `update_action_list` case; `template-action.service.ts` emit handler). Triggers
  are emitted values (`completed`, `uncompleted`, custom emits), not `click`. Not documented under
  `documentation/docs/authors/`. (verified 2026-09-18)
- **`emit: completed` / `emit: uncompleted` at the root of a `nav_stack` template goes nowhere.** The
  nav-stack renders the template with no parent row and no `emittedValue` binding, so nothing listens. A
  template that must work both nested (parent row handles the emit) and as a nav-stack root can handle its own
  emit with an `update_action_list` row — e.g. `uncompleted | nav_stack: close_top`. Condition that row so it
  only applies in the standalone case: when the template *is* nested, `update_action_list` merges into the
  parent's row, which usually already carries the same handler, and you close one stack too many.
  (verified 2026-09-09)
- **A `nav_stack` modal does not refresh the page behind it when it closes.** Nav-stack dismissal only removes
  the modal (`src/app/feature/nav-stack/nav-stack.service.ts`); the automatic re-render `nav_resume` emit only
  happens on router navigation (`go_to`/`pop_up`, see `template-nav.service.ts` `handleQueryParamChange`). So
  any `set_variable` on the underlying page (e.g. a `@calc()` over a `@field.*` that the modal changed) stays
  stale until a manual refresh. Workaround: on the row that opens the stack, add `click | emit: force_reload`
  **after** `click | nav_stack: open` — that row is inside the underlying page's container chain, so the
  reload reaches the top-most template and happens invisibly behind the modal. Ordering matters: put it last,
  or the re-render destroys the row before the modal opens. Not usable: `emit: force_reload` from inside the
  modal (its container has no parent, so it only reloads itself), or `emit: force_reprocess` anywhere (it
  deliberately skips `set_variable` rows). (verified 2026-09-09)
  If the fields only change *later inside the modal* (so a reload at open is too early), latch on the
  underlying page instead: the opening row ends with `click | emit: completed` (not `force_reload`, which would
  reset the latch), the parent row handles `completed | set_local: <x>_opened: true`, and the page's
  conditions use that local. It resets on the next redraw, when everything is recalculated from fields.
  (used 2026-09-25: kids_teens_mx home check-in button, po_opened)
  A page with a `nav_enter` row needs neither workaround: it is reprocessed when the stack closes, before its
  `nav_enter` actions run (`template-lifecycle.service.ts`). (verified 2026-11-19: local debug probe)
- **`nav_enter` fires each time a page, nav-stack or fullscreen pop-up template comes to the front, including
  in between.** `TemplateLifecycleService` (`template-lifecycle.service.ts`) fires it on the template in front,
  after reprocessing it; cases are listed in `documentation/docs/authors/navigation-triggers.md`. So a pop-up
  opened from `nav_enter` reopens each time it closes unless its row's condition uses a field its own actions
  set (e.g. `x_shown`), and `completed | nav_stack: close_top` then `completed | pop_up: x` runs the page's
  `nav_enter` actions as `x` opens: use a hold field set by the stack before closing, or let the page open the
  pop-up from a field the stack sets. (verified 2026-11-19: local debug probe; fullscreen pop-ups 2026-11-24)
- **Override values on a nested template are evaluated in the parent, not the child.** The parent's child rows
  are processed in its own context before being merged into the child (`template-row.service.ts`
  `processParentOverrides`; `extractOverrideFields` drops dynamic refs), so an override like
  `options_list: name: 1 | text: @local.option_1` resolves to nothing if `option_1` only exists in the child.
  Override plain inputs instead (a static value the child branches on with `condition`). Note `radio_list`
  renders every `answer_list` entry, even one whose text is undefined; only the older `radio_group` drops
  them (`parseAnswerList`, `src/app/shared/utils/utils.ts`). (found 2026-10-30: kids_teens_mx po_scale B)

### Layout and components

- **Prefer `parameter_list` over `style_list`; if you must use `style_list`, use theme variables.** A
  `style_list` value is applied inline as written (`display-group.component.html`), so hex colours and px
  sizes ignore the theme (other deployments, dark mode) and the device text size. Use a component parameter
  where one exists (`style: column`, button `style:`), else `var(--ion-color-primary)`,
  `var(--regular-padding)`/`--small-margin`…, `var(--font-size-text-small)` (`src/theme/variables.scss`).
  (agreed 2026-12-09)
- **Layout settings can be changed for a single page.** In the workbook's `contents` tab, a page's
  `parameter_list` can set any app-config value for that page only: `app_config.APP_FOOTER_DEFAULTS.template:
  false;` hides the footer there, and `app_config.APP_FOOTER_DEFAULTS.template: footer;` shows it when the
  deployment `config.ts` sets no footer. It applies to the top-level page (or a full-screen pop-up) and resets
  on the next navigation, so every page a footer button opens needs the same line; values are static (no
  `@fields`). `templateName` is the deprecated alias of `template` (`template-metadata.service.ts`,
  `app-config.service.ts`). (verified 2026-10-15, debug `feature_app_layout`)
- **A `navigation_bar` inside a page always opens `home_screen`.** Its buttons use a relative link
  (`'template/' + target_template`, `navigation-bar.component.html`), which inside a page resolves to
  `/template/<page>/template/<target>` and falls back to `home_screen`; it only works in the app footer. The
  `plh-kids-kw` bottom navigation bar has the same link. Use it in the footer only, or ask a developer for the
  fix (a leading `/`). (verified 2026-09-24, unchanged on master 2026-10-20)
- **A `combo_box` badge shows "FALSE" when the badge column holds boolean `false`.**
  `resolveOptionMetaBadgeText` (`combo-box-meta-badge.config.ts`) only treats empty/null as "no badge" and
  stringifies anything else (since PR #3488, 2026-06). Store `""` rather than `false` in the column named by
  `options_meta_badge_text`, e.g. a separate field set to `@calc(@local.x || "")`. (verified 2026-08-25,
  MY #315)
- **A `display_group` without `style` is a row.** The default is `style: row` (`display-group.component.ts`),
  so wrapping a `header` and a page in a display group puts them side by side, and every child after the
  first gets a `1em` left margin (`display-group.component.scss`). Add `parameter_list: style: column` to any
  display group used just to show/hide a stack of rows. (found 2026-09-25: V3 article_wrap `is_relax`, white
  space left of the module pause)
- **A sticky display group's space for the system bars comes on top of its `style_list` padding.** At the
  edge of the screen, the group's wrapper gets a transparent border as wide as the safe area
  (`display-group-sticky.component.global.scss`), since `style_list` is applied inline
  (`display-group.component.html`) and would replace padding. So `padding` in `style_list` is the space
  around the content, and the group's background fills the strip behind the bars. A `border` in `style_list`
  on that edge replaces the space, and content slides under the notch or home indicator. A `style_list` that
  already adds `var(--ion-safe-area-top)` / `-bottom` to its own padding (needed before PR #3783) gets no
  border. (verified 2026-12-01: MX onboarding_settings pop-ups, settings_profile)
- **A button `variant` can be silently ignored.** `variant` only accepts the values in `VARIANTS`
  (`button.component.ts`); anything else (e.g. `orange`) is dropped by `allowedValuesList`
  (`parameter-list.utils.ts`) with no warning. Even valid colour variants like `card` lose to the theme in
  plh_kids_teens_*: every button also gets the legacy `style` class (default `information`), which the theme
  colours with higher specificity (`themes/plh_kids_teens/_overrides.scss`). To change the colour, set
  `style:` instead, e.g. `style: navigation` (primary-variant, bright turquoise in MX). (verified 2026-11-05:
  V3 debug_complete_course)
- **A `text_bubble` speaker on the `right` is mirrored.** `speaker_position: right` applies `scaleX(-1)` to
  the speaker image (`text-bubble.component.scss`), assuming images are drawn facing right; an image drawn
  facing left ends up looking away from its bubble. Upload right-facing art, or ask a developer for an
  option to turn the mirroring off. (found 2026-11-19: MX #238, caregivers in `comic_bubble`)
- **A px `font-size` in `style_list` doesn't grow with the device text size.** App text sizes are multiples of
  `--text-px` (`src/theme/_text-size.scss`), but a `style_list` value is applied as written. Use a theme size
  (`font-size: var(--font-size-text-small)`) or `calc(15 * var(--text-px))`, and the same for `line-height`.
  (found 2026-11-30: MX `no_more_reprints` `title_2` and 4 more rows)
  - **A display group's `style_list` is applied twice: to the row's outer element and to its inner wrapper.**
  `TemplateComponent.setStyleList` (`template-component.ts`) styles the host and `display-group.component.html`
  styles `.display-group-wrapper`, so padding, margin and box-shadow count twice (a card inside a card).
  For `sticky` groups the host is the placeholder left in the page: only `background`/`border` are
  cleared there (`makeStickyHostTransparent`), so a `box-shadow` draws an empty outline in the page.
  Halve padding on normal groups; on sticky groups use a border instead of a shadow.
  (verified 2026-11-25: onboarding_download_problem panel)

### Translations

- **A `data_items` list name can be translated into a list that doesn't exist.** Translation applies to every
  string `value` of a row without child rows (`packages/translations/src/commands/compile.ts`);
  `exclude_from_translation` only affects string extraction for Crowdin, not the app. If the dictionary has
  the list name as a word (`parents` → `ibu bapa`), the translated app fails with
  `[data_list] "ibu bapa" not found`. Avoid plain-word list names, or remove that source string from the
  dictionary. (verified 2026-09-22, MY GlitchTip 7037593)
- **Text in `parameter_list` is never translated.** For templates only the `value` column is marked for
  translation (`packages/translations/src/commands/compile.ts` `getTranslatedFields`), and at runtime
  `translateRow` (`template-translate.service.ts`) only translates fields listed in `_translations`. So
  `title: Well done!` on a component stays English in a translated app. Put the text in the `value` of a
  `set_variable` row and pass it in: `title: @local.<name>`. (verified 2026-11-05: `plh_progress_summary`
  title/text; `plh_progress_bar` title works the same way)
- **Where translations live (deployment repo):** runtime lookup is `app_data/translations/<lang>/strings.json`
  (English source text → translation); raw download is `app_data/translations_source/translated_strings/
  translated.<lang>.json`; each row also needs `_translations.<field>.<lang>: true` in the generated sheet JSON.
  The "translation sync" action does **not** commit to main — it opens a PR (branch `create-pull-request/patch`)
  whose Deployment Preview run is green before merge. Locally on `main` the strings stay English until that PR
  is merged or checked out. (verified 2026-10-16: kids_teens_my PR #281)
- **Strings are extracted from the synced `app_data/sheets`, filtered by `translator_settings.json`.** The
  deployment's "Upload source strings" action (`translations_up.yml` → open-app-builder-actions →
  idems_translation `prepare_for_translation.py`) reads only what the sync wrote: draft tabs, tabs with an
  empty status and tabs missing from `==content_list==` are never converted (`applyFlowFilters`,
  `mergeContentsSheet` in `convert/index.ts`), so never extracted. In `CoreGroups`, files directly under each
  flow-type folder are included, but `flow_subtype` subfolders only if listed, and unlisted flow types are
  skipped. A released flow with a new subtype therefore stays English until it is added there.
  Extracted: template/global `value` (not `parameter_list`, not media/`template`/`display_group` rows),
  data_list `_translatedFields`, tour `title`/`message_text`. (verified 2026-11-26: ZA translator_settings)

### Testing on a device

- **Reaching debug pages on a device.** The side menu (`app_menu`) opens by swiping in from the left edge
  when the app header is hidden (no menu icon). Its developer section only shows when `@fields.user_mode` is
  false; on a device you set that from "Developer mode" (`enter_dev_mode`), using `@global.dev_mode_code` /
  `test_mode_code`, then the app restarts. `/notifications` and `/campaigns` are the built-in notification
  debug pages. (found 2026-11-04: kids_teens_mx)
