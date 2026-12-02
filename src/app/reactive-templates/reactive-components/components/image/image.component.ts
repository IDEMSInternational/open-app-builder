import { Component } from "@angular/core";
import { TranslatedAssetPipe } from "src/app/shared/components/template/pipes/plh-asset.pipe";
import { ROW_PARAMETERS, RowBaseComponent } from "../../row-base.component";

@Component({
  selector: "oab-image",
  templateUrl: "./image.component.html",
  styleUrls: ["./image.component.scss"],
  imports: [TranslatedAssetPipe],
  providers: [{ provide: ROW_PARAMETERS, useValue: null }],
})
export class ImageComponent extends RowBaseComponent<null> {}
