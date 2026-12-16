# YouTube

Plays a YouTube video inside the app. The video is streamed, so the device needs an internet connection.

## Example

| type    | name       | value                                         | parameter_list         |
| ------- | ---------- | --------------------------------------------- | ---------------------- |
| youtube | youtube_1  | https://www.youtube.com/watch?v=YE7VzlLtp-4   |                        |
| youtube | youtube_2  | `https://www.youtube.com/watch?v=<id>`        | orientation: portrait; |

[Google Sheet Demo](https://docs.google.com/spreadsheets/d/1bQ2I077nSRFpe5aLszbPzhwNysZrAbS7EeEPlwCQ7AA)   
[Live Preview Demo](https://idems-debug.web.app/template/comp_youtube)

## Value

The video link, in the format `https://www.youtube.com/watch?v=<id>`. Short links (`youtu.be/<id>`) and
Shorts links (`youtube.com/shorts/<id>`) are not supported.

Other [YouTube player parameters](https://developers.google.com/youtube/player_parameters) can be added to
the link and are passed to the player, e.g. `&start=60&end=65` plays only that part of the video.

## Parameters

| Parameter        | Default   | Description |
| ---------        | --------- | --------- |
| allow_fullscreen | true      | Show the player's fullscreen button |
| orientation      | landscape | Shape of the player. `landscape` is 16:9. `portrait` is 9:16, for vertical videos: the player is centred and takes up at most about 70% of the screen height |
| progress_id      |           | Keep how far the video is watched in the `_video_progress` data list, in the row with this id. See [Tracking how far a video is watched](#tracking-how-far-a-video-is-watched) |

The `orientation` parameter only changes the shape of the player. It is not the same as the `orientation`
parameter on a template's row in the `contents` sheet, which locks the screen orientation.

## Tracking how far a video is watched

With `progress_id`, the player keeps a row in the `_video_progress` data list, which the app creates itself and syncs to the server with the rest of the user's data. There is one row per id, updated as the video plays: about every 5 seconds while it plays, and straight away when it is played, paused or ends, when the player is shown or fails to load, and when the page or app is closed. Players without `progress_id` record nothing.

Choose an id that says where the video is shown, e.g. its module and page. Players with the same id share a row: a page's fallback rows (one per language) can all use one id, and using the video id instead would combine every place that video appears. Build the id in a `set_variable` row: two references joined by `-` directly in `parameter_list` are worked out as a subtraction.

| type         | name              | value                                               | parameter_list                          |
| ------------ | ----------------- | --------------------------------------------------- | --------------------------------------- |
| set_variable | video_progress_id | `@calc(@local.module_id + "-" + @local.article_id)` |                                         |
| youtube      | youtube_1         | `https://www.youtube.com/watch?v=<id>`              | progress_id: @local.video_progress_id;  |

Columns of `_video_progress` (times in seconds, dates as ISO times):

| Column | Description |
| --- | --- |
| `id` | The player's `progress_id` |
| `video_id` | Id of the latest video shown with this `progress_id` |
| `duration` | Length of the video |
| `position` | Where the player is, or where it was last stopped |
| `max_position` | Furthest point reached, including by skipping ahead |
| `watched_seconds` | Time actually played: skipping ahead adds nothing, and watching a part again adds it again |
| `play_count` | Presses of play, including resuming after a pause |
| `first_played_at`, `last_played_at` | When the video was first and last played |
| `shown_count` | Page visits on which the player was shown |
| `error_count` | Times the player failed to load or play |
| `last_error` | Latest reason: `offline` (no connection when the page opened), `timeout` (the player had not loaded after 20 seconds, even if it loaded later), or a [YouTube error code](https://developers.google.com/youtube/iframe_api_reference#onError), e.g. `150` when the video can't be embedded |

There is no "watched" column: work out how much was watched from `max_position` or `watched_seconds` divided by `duration`, so the definition can change without an app update. The rows can also be shown in the app with a `data_items` loop over `_video_progress`.

