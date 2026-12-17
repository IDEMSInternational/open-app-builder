# Remote Content

Remote content lets a deployment update some of its content without releasing a new version of the app. The sheets in a Google Drive folder marked as remote are published as a **content pack**. The app checks for new versions of the pack, downloads them in the background, and uses them from the next time it starts.

!!! warning "Current limitations"

    - Only `global` sheets are published so far (constants and field defaults). Templates and data lists in a remote folder still reach users only through app releases, and the sync warns about them.
    - Only apps that use the original template system read remote content. Apps with `useReactiveTemplates` enabled ignore it.

## How it works

1. **Sync.** The sheets in a remote folder are built into the app as usual, so a new install always works offline. The sync also writes them as a content pack, to be uploaded to storage.
2. **Check.** The app looks for a new version of each pack when it starts and when it is brought back to the foreground, at most once an hour after a check that succeeded. If a download fails, for example because the sheets file isn't uploaded yet, the app tries again the next time it starts or is brought back to the foreground. Checking and downloading happen in the background and never delay the app.
3. **Download.** A new version is downloaded, checked, and stored on the device. Nothing changes on screen yet.
4. **Apply.** The next time the app starts, the stored version is used in place of the built-in sheets with the same names. Sheets that are new in the pack are added. Until then, the app keeps using the version it started with.

The app can restart straight away to apply a download (see [Using remote content in templates](#using-remote-content-in-templates)). Otherwise the new content appears the next time the user opens the app after it has been closed. Coming back to an app that was left in the background keeps the content it started with, even the next day.

### Which version the app uses

An app ignores a pack it can't safely use, and carries on with its built-in sheets (or the last pack it applied):

| Rule | Why |
| --- | --- |
| The pack was built from an older content version than the content built into the app | After an app release, packs published before it would otherwise undo the newer content. The content version is `git.content_tag_latest` in the deployment config when the pack was synced. Publish a new pack after a release to update content again. Only a newer content version counts: an app built without a new `content_tag_latest` still uses packs synced from the same content version, in place of its own copies of those sheets. A pack synced without a `content_tag_latest` (the sync warns) is ignored by apps that have one. Apps built without one don't check content versions |
| The pack's folder sets `min_app_version`, and the app was built with an older app-builder version | For content that relies on a feature only newer apps have. Without `min_app_version`, every app version uses the pack |

### What a pack replaces

- A sheet in a pack replaces the built-in sheet with the same `flow_name` as a whole, just as a later workbook does in a sync. A constant removed from the sheet is no longer set, unless another global sheet declares it.
- When several global sheets declare the same constant, the later sheet wins (alphabetically by `flow_name`). A sheet from a pack keeps the place of the sheet it replaces.
- Field defaults (`declare_field_default`) only apply to users whose field has never been set, as with built-in content.
- A pack can't remove a built-in sheet. Moving a sheet out of the remote folder means the next pack no longer contains it, and apps go back to their built-in copy once they apply that pack.

## Deployment setup

Mark the sheets folder as remote in the deployment `config.ts`, and say where packs are stored:

```ts
config.google_drive.sheets_folders = [
  { id: "1AbC...", name: "app_sheets" },
  { id: "1XyZ...", name: "app_globals", remote: true },
];

config.remote_content = {
  provider: "firebase",
  // bucketName: "my-bucket", // required for supabase; ignored for firebase
  folderName: "remote_content",
};
```

Folder properties, on the `sheets_folders` entry:

| Property | Description |
| --- | --- |
| `remote` | Publish the flows from this folder as a content pack. The pack is named after the folder's `name`, which is also used for its folder and file names in storage, so use a stable name without spaces or slashes |
| `min_app_version` | Optional. The lowest app-builder version that may use the pack, e.g. `"0.27.0"`. This is the version of open-app-builder the app was built with, which templates can show with `@fields._app_version`, not the version number in the app stores. A value that is not a version number stops every app from using the pack. Not checked if unset |

Storage properties, on `config.remote_content`:

| Property | Description |
| --- | --- |
| `provider` | `"firebase"` or `"supabase"`. The provider must also be set up in the same config (`config.firebase` / `config.supabase`) |
| `bucketName` | Storage bucket name. Required for `supabase`; ignored for `firebase`, which reads the bucket from the firebase config |
| `folderName` | Path inside the bucket that all content packs are stored under |

!!! important "The list of packs is part of each app release"

    An app only looks for the packs named in the config it was built with. Marking a folder as remote, or renaming it, reaches users once they install an app version built with that config. Storage needs the same read access and (for web) CORS setup as remote assets: see [Remote assets: deployment and storage setup](remote-assets.md#deployment-and-storage-setup).

A sheet belongs to the pack of the folder its winning copy comes from. If the same `flow_name` is also in a later folder in `sheets_folders`, that copy wins and the sheet is not in the pack. The `_source` block at the end of each generated sheet shows which folder won.

## Publishing a pack

`yarn workflow sync` (or `sync_sheets`) writes every pack to the deployment's `app_data/remote_content/{pack}/` folder, replacing what was there. It doesn't upload anything, and the beta sheet sync doesn't write packs:

- `{pack}.sheets.{version}.json`: the pack's sheets and their translations. `{version}` is a fingerprint of the file, so every change gets a new name.
- `{pack}.content.json`: the manifest, which tells the app the current version.

Upload both files to storage so that it holds:

```
{folderName}/{pack}/{pack}.content.json
{folderName}/{pack}/{pack}.sheets.{version}.json
```

!!! warning "Upload the sheets file first, and the manifest last"

    The manifest is what tells apps a new version exists. If it arrives first, apps look for a file that isn't there yet; they try again at their next check, but it looks like an error in the meantime.

    Uploading adds files rather than replacing them. Older `{pack}.sheets.{version}.json` files can be deleted once a newer manifest has been uploaded for a while, unless you might roll back to them.

**Rolling back.** Upload the manifest of an earlier version again, with its sheets file if it was deleted. Apps that downloaded the newer version but haven't applied it yet drop it, and apps that already applied it download the earlier version and use it from their next start.

**Translations.** The pack includes the translations of its sheets' text, taken from the deployment's translations at the time of the sync. New text is shown in the source language until its translations have been added to the deployment and a new pack is published. Translations apply by source text across the whole app, so a pack that changes the translation of a common text such as "Back" changes it on every page, not only in the pack's sheets.

## Using remote content in templates

Two fields show the state of remote content. Their values are set by the app, and templates can only read them:

| Field | Value |
| --- | --- |
| `@fields._content_pack_update_pending` | `true` when a downloaded version will be used from the next start. When it changes, open pages are processed again (one under a pop-up or nav stack once that closes), so a banner that depends on it appears without leaving the page |
| `@fields._remote_content_version` | The packs in use, e.g. `app_globals@1be19b0a8f73` (pack name and the start of its version), comma-separated. Empty when the app is using only built-in content |

Two actions manage packs:

| Action | Effect |
| --- | --- |
| `content_pack: download` | Check for new versions now, ignoring the hourly limit. Add a pack name to check just that pack: `content_pack: download: app_globals`. The following actions run once the check has finished |
| `content_pack: reset` | Delete every downloaded pack. This clears the downloads rather than switching remote content off: the next check (at the next start, or when the app is brought back to the foreground) downloads the published version again, and the start after that uses it. Until the app restarts, the packs already in use stay in use and `@fields._remote_content_version` still shows them. To stop users getting a version, publish an earlier one (see [Rolling back](#publishing-a-pack)) |

To apply a downloaded update straight away, restart the app with `emit: force_restart`. For example, a banner on the home screen:

| type | name | value | condition | action_list |
| --- | --- | --- | --- | --- |
| text | update_text | New content is available | @fields._content_pack_update_pending | |
| button | update_button | Update now | @fields._content_pack_update_pending | click \| emit: force_restart |

A restart reloads the app at its home screen, so only offer it where the user won't lose anything they are part-way through.

## Testing and debugging

- Messages from remote content start with `[REMOTE CONTENT]` in the console, including why a pack was not used. Error reports are tagged `remote_content` with the packs in use.
- On web, downloaded packs are stored in the browser for that site, and clearing the site's data deletes them.
- To see the built-in content once, run `content_pack: reset` and restart the app straight away. That start uses the built-in content, then downloads the published version again, which the start after uses. Bringing the app back from the background before restarting downloads it sooner, so that restart already uses it.
- To test a new pack on a device without waiting an hour, run `content_pack: download` from a debug page, then restart the app.
