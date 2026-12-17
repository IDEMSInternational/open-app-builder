# Scroll action

The `scroll` action scrolls the screen it runs on to the top or the bottom:

| type   | name          | value          | action_list                              |
| ------ | ------------- | -------------- | ---------------------------------------- |
| button | button_top    | Back to top    | click \| scroll: top                     |
| button | button_bottom | Go to the end  | click \| scroll: bottom \| duration: 500 |

`duration` is optional: how long the scroll takes, in milliseconds. Without it, the screen jumps straight to the top or bottom. The rest of the action list waits until the scroll has finished, and so does any change to what's shown, so leave `duration` out when the same list moves on to new content.

## Which screen scrolls

The action scrolls the page, nav stack or pop-up that shows the template running it. A page behind a nav stack or pop-up doesn't move. Actions that don't run in a template on screen, such as launch actions or a notification's actions, scroll the page that's open instead, even when a nav stack or pop-up covers it.

Actions on a nested template's row run in the parent template, so they scroll the parent's screen. For example, in a module shown in a nav stack, this scrolls the nav stack to the top when the user moves on to the next article:

| type     | name    | value        | action_list                                                                     |
| -------- | ------- | ------------ | ------------------------------------------------------------------------------- |
| template | article | article_wrap | completed \| set_local: active_index: @item._index + 1; completed \| scroll: top |

Wherever `scroll: top` is in the list, it scrolls the article that's on screen. Rows are only updated once the whole action list has run, so the next article is drawn afterwards, and the old article can show at its top for a moment before it's replaced.
