import { Component, computed, inject } from "@angular/core";
import { Config, IonicModule } from "@ionic/angular";
import { TranslatedAssetPipe } from "src/app/shared/components/template/pipes/plh-asset.pipe";
import { defineParameters, Parameter } from "../../parameters";
import { ROW_PARAMETERS, RowBaseComponent } from "../../row-base.component";

const parameters = () =>
  defineParameters({
    variant: Parameter.oneOf("variant", ["primary", "secondary", "no_background"], "primary"),
    disabled: new Parameter("disabled", false),
    /** An asset path, or the name of an ion-icon */
    iconAsset: new Parameter("icon_asset", ""),
  });

/** A round button with an icon, and the row's value as text below it */
@Component({
  selector: "oab-round-button",
  templateUrl: "./round-button.component.html",
  styleUrls: ["./round-button.component.scss"],
  imports: [IonicModule, TranslatedAssetPipe],
  providers: [{ provide: ROW_PARAMETERS, useFactory: parameters }],
})
export class RoundButtonComponent extends RowBaseComponent<ReturnType<typeof parameters>> {
  /** Ionic buttons only show a ripple in Material Design mode */
  public showRipple = inject(Config).get("mode") === "md";

  /** An icon name has no file extension */
  public isIconName = computed(() => !this.params.iconAsset.value().includes("."));

  public onClick(event: Event) {
    // Don't also trigger a parent row's click, e.g. a button the round button is in
    event.stopPropagation();
    if (this.params.disabled.value()) return;
    this.triggerActions("click");
  }
}
