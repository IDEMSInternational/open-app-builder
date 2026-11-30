import { Component, computed } from "@angular/core";
import { IonicModule } from "@ionic/angular";
import { TranslatedAssetPipe } from "src/app/shared/components/template/pipes/plh-asset.pipe";
import { defineParameters, Parameter } from "../../parameters";
import { ROW_PARAMETERS, RowBaseComponent } from "../../row-base.component";

const parameters = () =>
  defineParameters({
    variant: Parameter.oneOf("variant", ["primary", "secondary", "no_background"], "primary"),
    disabled: new Parameter("disabled", false),
    /** An asset path, or the name of an ion-icon */
    iconAsset: new Parameter("icon_asset", ""),
    /** Text shown below the icon */
    text: new Parameter("text", ""),
  });

@Component({
  selector: "oab-round-button",
  templateUrl: "./round-button.component.html",
  styleUrls: ["./round-button.component.scss"],
  imports: [IonicModule, TranslatedAssetPipe],
  providers: [{ provide: ROW_PARAMETERS, useFactory: parameters }],
})
export class RoundButtonComponent extends RowBaseComponent<ReturnType<typeof parameters>> {
  /** An icon name has no file extension */
  public isIconName = computed(() => !this.params.iconAsset.value().includes("."));

  public onClick(event: Event) {
    // Don't also trigger a parent row's click, e.g. a button the round button is in
    event.stopPropagation();
    if (this.params.disabled.value()) return;
    this.triggerActions("click");
  }
}
