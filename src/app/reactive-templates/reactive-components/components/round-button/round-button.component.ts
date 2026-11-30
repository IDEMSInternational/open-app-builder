import { Component, computed } from "@angular/core";
import { IonicModule } from "@ionic/angular";
import { TranslatedAssetPipe } from "src/app/shared/components/template/pipes/plh-asset.pipe";
import { defineParameters, Parameter } from "../../parameters";
import { ROW_PARAMETERS, RowBaseComponent } from "../../row-base.component";

const VARIANTS = [
  "alternative",
  "category",
  "dark_orange",
  "get_me_going",
  "home_screen",
  "information",
  "make_me_smile",
  "module",
  "navigation",
  "no-background",
  "options",
  "orange",
  "primary_light",
  "standard",
  "yellow",
];

const parameters = () =>
  defineParameters({
    /** One or more of `VARIANTS`, separated by spaces or commas */
    variant: new Parameter("variant", ""),
    style: new Parameter("style", "information"),
    disabled: new Parameter("disabled", false),
    /** An asset path, or the name of an ion-icon */
    iconSrc: new Parameter("icon_src", ""),
    /** Text shown below the icon */
    text: new Parameter("text", ""),
  });

@Component({
  // The selector theme overrides use for round buttons
  selector: "plh-round-button",
  templateUrl: "./round-button.component.html",
  styleUrls: [
    "../../../../shared/components/template/components/button/button.component.scss",
    "../../../../shared/components/template/components/round-icon-button/round-icon-button.component.scss",
    "./round-button.component.scss",
  ],
  imports: [IonicModule, TranslatedAssetPipe],
  providers: [{ provide: ROW_PARAMETERS, useFactory: parameters }],
})
export class RoundButtonComponent extends RowBaseComponent<ReturnType<typeof parameters>> {
  /** The known variants, separated by spaces */
  public variants = computed(() =>
    this.params.variant
      .value()
      .split(/[\s,]+/)
      .filter((variant) => VARIANTS.includes(variant))
      .join(" ")
  );

  public isHomeScreen = computed(
    () =>
      this.params.style.value().includes("home_screen") ||
      this.variants().split(" ").includes("home_screen")
  );

  /** An icon name has no file extension */
  public isIconName = computed(() => !this.params.iconSrc.value().includes("."));

  public onClick(event: Event) {
    // Don't also trigger a parent row's click, e.g. a button the round button is in
    event.stopPropagation();
    if (this.params.disabled.value()) return;
    this.triggerActions("click");
  }
}
