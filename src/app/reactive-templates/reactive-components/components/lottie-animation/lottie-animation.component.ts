import { Component, computed, inject } from "@angular/core";
import { AnimationOptions, LottieComponent } from "ngx-lottie";
import { TemplateAssetService } from "src/app/shared/components/template/services/template-asset.service";
import { defineParameters, Parameter } from "../../parameters";
import { ROW_PARAMETERS, RowBaseComponent } from "../../row-base.component";

const parameters = () =>
  defineParameters({
    loop: new Parameter("loop", true),
    style: new Parameter("style", ""),
  });

/** Plays the lottie animation at the asset path given by the row's value */
@Component({
  selector: "oab-lottie-animation",
  templateUrl: "./lottie-animation.component.html",
  styleUrls: ["../../../../shared/components/template/components/tmpl-components-common.scss"],
  imports: [LottieComponent],
  providers: [{ provide: ROW_PARAMETERS, useFactory: parameters }],
})
export class LottieAnimationComponent extends RowBaseComponent<ReturnType<typeof parameters>> {
  private templateAssetService = inject(TemplateAssetService);

  /** The animation, with the asset for the app's theme and language */
  public options = computed<AnimationOptions | null>(() => {
    const value = this.value();
    if (!value) return null;
    return {
      path: this.templateAssetService.getTranslatedAssetSignal(String(value))(),
      loop: this.params.loop.value(),
    };
  });
}
