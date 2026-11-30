// Text sizes must grow with the device text size setting, so a px font size or line height has to be
// written as `text-size.scaled(16px)`. See documentation/docs/developers/styling.md#text-sizes

/**
 * A px length that is not the argument of `text-size.scaled()`. A `var()` fallback is allowed, as the
 * variable is checked where it is defined.
 */
const FIXED_PX = /(?<!text-size\.scaled\(|var\(\s*--[\w-]+\s*,\s*)(?<![\w.-])\d*\.?\d+px\b/;

/** @type {import("stylelint").Config} */
export default {
  customSyntax: "postcss-scss",
  ignoreFiles: [
    "**/node_modules/**",
    "src/app/shared/components/template/components/odk-form/libs/**",
  ],
  reportDescriptionlessDisables: true,
  reportNeedlessDisables: true,
  rules: {
    "declaration-property-value-disallowed-list": [
      {
        "/^(font|font-size|line-height)$/": [FIXED_PX],
        // Custom properties that hold a text size: the names converted in `generate-theme-variables`
        // (contains `font-size` or starts with `line-height`), and two that don't follow that pattern
        "/^--(.*font-size|line-height|audio-title-size$|timer-title-size$)/": [FIXED_PX],
      },
      {
        message: (property, value) =>
          `Fixed text size "${value}" for "${property}": write px sizes as text-size.scaled(…) so text grows with the device text size, or add a disable comment saying why it stays fixed (e.g. an icon)`,
      },
    ],
  },
};
