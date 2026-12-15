# Scroll action

The `scroll` action scrolls the screen it runs on to the top or the bottom:

| type   | name          | value          | action_list                              |
| ------ | ------------- | -------------- | ---------------------------------------- |
| button | button_top    | Back to top    | click \| scroll: top                     |
| button | button_bottom | Go to the end  | click \| scroll: bottom \| duration: 500 |

`duration` is optional: how long the scroll takes, in milliseconds. Without it, the screen jumps straight to the top or bottom.

## Which screen scrolls

The action scrolls the page, nav stack or pop-up that shows the template running it. A page behind a nav stack or pop-up doesn't move.

Actions on a nested template's row run in the parent template, so they scroll the parent's screen. For example, in a module shown in a nav stack, this scrolls the nav stack to the top when the user moves on to the next article:

| type     | name    | value        | action_list                                                                     |
| -------- | ------- | ------------ | ------------------------------------------------------------------------------- |
| template | article | article_wrap | completed \| set_local: active_index: @item._index + 1; completed \| scroll: top |

Rows are only updated once the whole action list has run, so `scroll: top` always runs just before the new content appears, wherever it is in the list.
