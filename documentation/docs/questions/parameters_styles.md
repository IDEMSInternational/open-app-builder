# Parameters vs styles

**I’m guessing the style_list stuff are specifications that are based on CSS. Although I know of its existence, I’ve never worked my way through CSS stuff. I guess that’s another thing to learn something about. I put `text-align: right` in the `parameter_list` column and it did nothing, but it did what I would have expected in the `style_list` column. Similarly, `style: large center` has an effect in the `parameter_list` column but not the `style_list` column.**

_Asked on 10 February 2022_

The `parameter_list` takes only parameters that are specifically defined by us for every specific component. As such, these are going to be pretty impossible for you to guess without documentation. For what it's worth, [this file](https://github.com/IDEMSInternational/open-app-builder/blob/master/documentation/docs/authors/template-component-parameter-list.md) is the closest thing to documentation of those parameters that we have at the moment.  

Instead, the `style_list` does indeed interpret CSS directly. My knowledge of CSS is limited as well so I can't be of much help here, but [this documentation website](https://www.w3schools.com/cssref/default.asp) has proven handy to me in the past. 

_Answered on 14 February 2022 by ETW_

## Text sizes in `style_list`

Text in the app grows when someone chooses a larger text size in their phone's settings (on iOS: Settings > Accessibility > Display & Text Size > Larger Text). A size written in pixels in `style_list`, such as `font-size: 14px`, does not grow: it stays at 14px for everyone. To set a size that grows with the rest of the app, use one of the theme's text sizes:

| type | name | value | style_list |
| --- | --- | --- | --- |
| text | warning_text | Please answer every question | `font-size: var(--font-size-text-tiny)` |

| Text size | Size at the default text setting |
| --- | --- |
| `var(--font-size-text-tiny)` | 14px |
| `var(--font-size-text-small)` | 16px |
| `var(--font-size-text-medium)` | 18px |
| `var(--font-size-text-large)` | 20px |
| `var(--font-size-subtitle-small)` | 18px |
| `var(--font-size-subtitle-medium)` | 20px |
| `var(--font-size-subtitle-large)` | 22px |
| `var(--font-size-title-tiny)` | 24px |
| `var(--font-size-title-small)` | 26px |
| `var(--font-size-title-medium)` | 30px |
| `var(--font-size-title-large)` | 34px |
| `var(--font-size-title-largest)` | 36px |

These are the app's standard sizes; a theme can change them, so text set this way also matches the rest of the app in each theme.

For a size that isn't in the list, multiply the number of pixels by `var(--text-px)`, which is 1px at the default text setting and grows with it: `font-size: calc(15 * var(--text-px))`. Do the same for a `line-height` in pixels, e.g. `line-height: calc(20 * var(--text-px))`, or lines of text overlap as they grow. A size in `em`, such as `font-size: 1.2em`, also grows, as it is relative to the text around it.
