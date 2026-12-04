
# Reactive Templates

## Overview

Reactive templates are a feature of Open App Builder that allow you to define dynamic, data-driven UI components and logic using a declarative, template-based approach. They enable:

- Dynamic form and UI generation based on template definitions
- Reactive updates to UI when underlying data changes
- Parameterized and reusable component logic
- Integration with signals and Angular's reactivity system

## How It Works

- Templates are defined as JSON objects describing the structure, parameters, and logic of UI components.
- Each template can specify parameters, conditions, actions, and dependencies.
- The system uses Angular signals and a variable store to keep the UI in sync with data changes.
- Components implementing `RowBaseComponent` (e.g., `TextBoxComponent`, `SetVariableComponent`, etc.) are designed to work with reactive templates.

Internally, each page instance owns its local variable store and row/action registries. Nested
templates and loops on that page share them, so existing local paths continue to work. Global and
system stores remain shared across pages.

### Leaving a page

An `on_leave` row runs its child actions in order when the user navigates away from the page within the app. If one of them returns `cancelled`, the user stays on the page and the rest don't run. Only the row's own condition decides whether it runs, so it also runs when a row around it is hidden.

For a confirmation, put a `popup` under `on_leave` with two buttons: `click | emit: completed` to leave and `click | emit: cancelled` to stay. Closing the popup any other way (its close button, the backdrop or `emit: uncompleted`) also keeps the user on the page. An `action` child can open a popup rendered elsewhere on the page instead; that popup opens even if its own condition is false, so put any condition on the `action` row. Action references, action groups and loops pass `cancelled` on, which stops their remaining actions and loop iterations. Popups only wait like this when `on_leave` runs them; elsewhere a popup's `execute()` resolves as soon as it opens. A popup that isn't rendered, such as one inside an action group, doesn't open, so it doesn't wait.

- `on_leave` works among the rows shown on a page, including those of a nested template or a loop. Inside an action group it is ignored.
- It isn't a way to save data. Globals are saved as soon as they are set, and input rows run their `changed` actions as the user answers, so nothing waits to be saved when the user leaves. Leave actions also don't run when the app is closed or reloaded.
- While a leave check is running, `nav` rows are skipped with a warning and the actions after them run. Otherwise a `nav` row returns `cancelled` only when a leave action keeps the user on the page, so the actions after it don't run. Its parameters are evaluated when it runs, before the leave actions.
- If a leave action throws, the error is logged and the user can leave, so a broken leave action can't keep the user on the page.

Other navigation within the app also waits for the leave actions of the page it leaves, through a route deactivation guard: browser Back, Android's back button, the header's back button (including on a page opened directly, where it goes to the home page), the side menu, the footer and `go_to` actions. A navigation that starts while a check is running waits for the same check. Android's back button closes an open popup first, which keeps the user on the page. When the user stays, the current history entry is restored, so Back can be tried again. After browser Back, the address bar shows the new address until the check ends, but the page stays in view.

Not covered:

- iOS swipe-back shows the previous page before leave actions could run, so it is turned off while the page shown has an `on_leave` row whose condition is true, even if its actions can't keep the user on the page. An edge swipe then opens the side menu instead, if the app has one.
- Leaving the app: reloading or closing the tab, browser Back past the app's first page, or a link opened outside the router (`<a href>`, `window.open`).

Each template page provides its own `NavigationService`, with which its `on_leave` rows register their actions; the guard is `canLeaveReactiveTemplatePage`. A page's `nav` rows mark their navigation (the router's `info`), so the guard doesn't run that page's check again. The guard, the swipe-back setting and the router's `canceledNavigationResolution: "computed"` only apply when `useReactiveTemplates` is enabled; legacy pages skip the guard and never create the service.

## Enabling Reactive Templates

To enable reactive templates in your app, set the `useReactiveTemplates` flag to `true` in your app configuration. This is typically done in your deployment config.ts file

```typescript
    import { generateDeploymentConfig } from "scripts";
    const config = generateDeploymentConfig("test")

    // more config here... 

    config.useReactiveTemplates = true;

    // more config here... 

    export default config;
```

Once enabled, the app will use the new reactive template system for supported flows and components.

## Reactive Expressions

| type         | name | value                                             | parameter_list     | condition             | comments                                                                                               |
| ----         | ---- | -----                                             | --------------     | ---------             | --------                                                                                               |
| text         | ex1  | This value: ${local.myVar} will be displayed      | value_type: string |                       | typical string value type in a displayed component                                                     |
| text         | ex2  | "This value" + local.myVar + "will be displayed"  | value_type: script |                       | alternative syntax to resolve a string for display                                                     |
| text         | ex3  | This is conditional                               | value_type: string | local.myVar === "foo" | condition is always evaluated as value_type: script                                                    |
| text         | ex4  | local.count > 0 ? local.count + " items" : "none" | value_type: script |                       | ternary expression returning a computed string                                                         |
| set_variable | ex5  | key: name_1 \| value: This is value 1;<br>key: name_2 \| value: This is value 2; | value_type: list   |                       | semicolon-separated entries, each with pipe-separated key:value pairs; parsed into an array of objects |
| set_variable | ex6  | key: ${local.key} \| value: static label;         | value_type: list   |                       | values may reference local/global/system variables using `${local.var}` or bare `local.var` syntax     |
| dropdown     | ex7  | key: opt_a \| value: Option A;<br>key: opt_b \| value: Option B;<br>key: opt_c \| value: Option C; | value_type: list   |                       | inline static options list for a dropdown component                                                    |

## Data list pages

Data lists can be viewed at `/data_list/<flow_name>` (all lists, with a search box, at `/data_list`).
The page shows the list's source sheet, with an **Open spreadsheet** link when it was synced from
Google Drive, and a table of the rows in its json (as loaded from app_data, before any dynamic data
changes; the first 500 rows).

## Debug: open a template's spreadsheet

With `?debugMode=true` each template shows a debugger bar. If the template has a `_source.url`
(synced from Google Drive) an **Open spreadsheet** link opens it. When running locally with no
`_source`, **Create spreadsheet** creates a Google Sheet from the template json (in the first
`google_drive.sheets_folders` folder) and opens it. This needs the local dev server running beside
`yarn start`:

```sh
yarn workflow beta dev_server            # app calls http://127.0.0.1:3010
yarn workflow beta open_sheet <flow_name>    # same thing from the terminal
yarn workflow beta create_sheet <flow_name>  # always create a new sheet
yarn workflow beta create_sheet <flow_a> <flow_b> --name <sheet_name>  # one sheet, a tab per flow
yarn workflow beta sync_transient_sheets     # sync created sheets into the app
```

Created sheets are *transient*: they go in My Drive (unless `--folder` is given) and the external
deployment json is not changed. Instead the app copy in `src/assets/app_data/sheets/<flow_type>/`
gets the sheet's `_source` and `"transient": "true"`, and the flow is added to
`src/assets/app_data/transient_sheets.json`. Next to the spreadsheet button, **Sync fixed
sheets** runs `beta sync_fixed_sheets` (the deployment `sheets_folders`, written to `google_drive/`, then
everything is re-processed into `src/assets`, which replaces transient copies), and **Sync transient
sheets** downloads the sheets in `transient_sheets.json` and re-processes only those flows into
`src/assets`. Only templates and data lists can have transient sheets.

Data lists have their own page at `/data_list/<flow_name>` (all lists at `/data_list`), showing the
same open/create spreadsheet button and a table of the list's rows from its json.

The first sheet creation asks for Google Drive permission to create files; run `open_sheet` in a
terminal once if the app reports Drive is not authorized.

## Further Reading

- See the `reactive-components` directory for available base and UI components.
- Deployment-specific components (currently PLH) live in `reactive-components/plh/`, with their own
  component map that is spread into `REACTIVE_COMPONENT_MAP`, so they can be moved to a separate package later.
- Review the `parameters.ts` file for how to define and use parameters in templates.

## TODO

Technical Tasks

* Run end to end tests on pr

Functionality not yet supported by reactive templates:

* Modals and modal navigation e.g. nav stack
* Translations

Components without reactive equivalents:

* animated-slides
* audio x
* button-apple-sign-in
* button-google-sign-in
* carousel
* combo-box x
* dashed-box
* data-items
* date-time-picker x
* drawer
* html
* icon-banner
* latex
* layout
* navigation-bar x
* number-selector
* odk-form
* pdf x
* progress-path
* qr-code
* radio-group 
* radio-list x
* select-text
* shared-data
* simple-checkbox
* slider
* square-icon-button
* table
* task-card
* task-progress-bar
* text-area
* tile-component
* timer
