import { Component, computed, effect, ViewEncapsulation } from "@angular/core";
import { NgStyle, NgTemplateOutlet } from "@angular/common";
import { IonicModule } from "@ionic/angular";
import { TranslatedAssetPipe } from "src/app/shared/components/template/pipes/plh-asset.pipe";
import { defineParameters, Parameter } from "../../parameters";
import { ROW_PARAMETERS, RowBaseComponent } from "../../row-base.component";

const LAYOUTS = ["default", "circle-icon", "flex", "card"];
const VARIANTS = [...LAYOUTS, "secondary"];

const parameters = () =>
  defineParameters({
    options: new Parameter<unknown>("options", [], "script"),
    optionsKey: new Parameter("options_key", "key"),
    optionsValue: new Parameter("options_value", "value"),
    /** A layout (`default`, `circle-icon`, `flex` or `card`), optionally with `secondary` */
    variant: new Parameter("variant", "default"),
    itemWidth: new Parameter("item_width", "200px"),
    gridWidth: new Parameter("grid_width", "100%"),
    gridGap: new Parameter("grid_gap", "16px"),
    initialSelectedOptionKey: new Parameter("initial_selected_option_key", ""),
    valueAsObject: new Parameter("value_as_object", false),
  });

/** An option, with the fields named by `options_key` and `options_value` */
type GridOption = Record<string, any> & { image_asset?: string; image_checked_asset?: string };

/** The stored value with `value_as_object` */
interface GridObjectValue {
  key: string | number;
  value: unknown;
}

const isEmpty = (value: unknown) => value === undefined || value === null || value === "";

/** Keys are compared as text, as the stored key is text while data list keys can be numbers */
const isSameKey = (a: unknown, b: unknown) => String(a) === String(b);

@Component({
  selector: "oab-radio-button-grid",
  templateUrl: "./radio-button-grid.component.html",
  styleUrls: ["./radio-button-grid.component.scss"],
  // The card variant styles the radios that ion-radio-group places in its own wrapper
  encapsulation: ViewEncapsulation.None,
  imports: [IonicModule, NgStyle, NgTemplateOutlet, TranslatedAssetPipe],
  providers: [{ provide: ROW_PARAMETERS, useFactory: parameters }],
})
export class RadioButtonGridComponent extends RowBaseComponent<ReturnType<typeof parameters>> {
  private variantWords = computed(() => this.params.variant.value().split(/\s+/).filter(Boolean));

  /** The layout, followed by `secondary` when set */
  public variant = computed(() => {
    const words = this.variantWords();
    const layout = words.find((word) => LAYOUTS.includes(word)) ?? "default";
    return words.includes("secondary") ? `${layout} secondary` : layout;
  });

  public layout = computed(() => this.variant().split(" ")[0]);

  /** Options from `options`, a list such as a `value_type: list` row or a query */
  public radioItems = computed(() => {
    const options = this.params.options.value();
    if (!Array.isArray(options)) return [];
    const optionsValue = this.params.optionsValue.value();
    return (options as GridOption[]).filter(
      (item) => item && (!isEmpty(item[optionsValue]) || !!item.image_asset)
    );
  });

  /** Key of the selected option, including when the row stores an object value */
  public selectedKey = computed(() => {
    const value = this.value();
    if (this.params.valueAsObject.value() && value && typeof value === "object") {
      return (value as GridObjectValue).key;
    }
    return value;
  });

  /**
   * The selected option's own key. The stored key is text, as the row value is evaluated,
   * while option keys from a data list can be numbers.
   */
  public selectedOptionKey = computed(() => {
    const option = this.radioItems().find((item) => this.isOptionSelected(item));
    return option ? this.optionKey(option) : undefined;
  });

  public gridStyle = computed<Partial<CSSStyleDeclaration>>(() => ({
    maxWidth: this.params.gridWidth.value(),
    margin: "auto",
    gap: this.params.gridGap.value(),
    gridTemplateColumns: `repeat(auto-fit, minmax(${this.params.itemWidth.value()}, 1fr))`,
    gridAutoRows: "1fr",
  }));

  private hasAppliedInitialSelection = false;

  constructor() {
    super();
    effect(() => {
      const unknown = this.variantWords().filter((word) => !VARIANTS.includes(word));
      if (unknown.length > 0) {
        console.warn("[radio_button_grid] unknown variant", {
          row: this.name(),
          unknown,
          allowed: VARIANTS,
        });
      }
    });
    effect(() => {
      if (!this.initialised() || this.hasAppliedInitialSelection) return;
      const initialKey = this.params.initialSelectedOptionKey.value();
      const items = this.radioItems();
      if (!initialKey || items.length === 0) return;
      this.hasAppliedInitialSelection = true;
      void this.applyInitialSelection(initialKey);
    });
  }

  public optionKey(item: GridOption): string | number {
    return item[this.params.optionsKey.value()];
  }

  public isOptionSelected(item: GridOption): boolean {
    const selectedKey = this.selectedKey();
    return !isEmpty(selectedKey) && isSameKey(this.optionKey(item), selectedKey);
  }

  /** The option's image, or its checked image when selected */
  public imageAsset(item: GridOption): string {
    return this.isOptionSelected(item) && item.image_checked_asset
      ? item.image_checked_asset
      : item.image_asset;
  }

  public async handleItemClick(item: GridOption): Promise<void> {
    await this.handleKeySelection(this.optionKey(item));
  }

  public handleItemKeydown(event: KeyboardEvent, item: GridOption): void {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    void this.handleItemClick(item);
  }

  public async handleKeySelection(selectedKey: string | number): Promise<void> {
    if (isSameKey(selectedKey, this.selectedKey())) return;
    await this.setExpression(this.buildValueForKey(selectedKey));
    this.triggerActions("changed");
  }

  private findOption(key: unknown): GridOption | undefined {
    return this.radioItems().find((item) => isSameKey(this.optionKey(item), key));
  }

  private buildValueForKey(selectedKey: string | number): string | number | GridObjectValue {
    if (!this.params.valueAsObject.value()) return selectedKey;
    const option = this.findOption(selectedKey);
    return { key: selectedKey, value: option?.[this.params.optionsValue.value()] ?? null };
  }

  /** Select the option named by `initial_selected_option_key`, unless the row has a value */
  private async applyInitialSelection(initialKey: string): Promise<void> {
    // The expression includes a value passed by navigation, which isn't stored yet
    const authoredValue = this.evaluationService.evaluateExpression(
      this.expression(),
      this.namespace(),
      this.params.valueType.value()
    );
    const currentValue = isEmpty(this.value()) ? authoredValue : this.value();
    if (!isEmpty(currentValue)) {
      console.warn(
        "[radio_button_grid] `initial_selected_option_key` ignored as row already has a value",
        { row: this.name(), value: currentValue }
      );
      return;
    }
    const option = this.findOption(initialKey);
    if (!option) {
      console.warn("[radio_button_grid] `initial_selected_option_key` does not match any option", {
        row: this.name(),
        initial_selected_option_key: initialKey,
        options_key: this.params.optionsKey.value(),
      });
      return;
    }
    await this.setExpression(this.buildValueForKey(this.optionKey(option)));
  }
}
