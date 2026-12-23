import {
  AfterViewInit,
  Component,
  computed,
  ElementRef,
  OnDestroy,
  viewChild,
} from "@angular/core";
import {
  defineAuthorParameterSchema,
  TemplateBaseComponentWithParams,
} from "src/app/shared/components/template/components/base";

const PROGRESS_BAR_ROW_TYPE = "task_progress_bar";

/** The card's content width, in px at the default text size, at or below which the button is a pill */
const PILL_MAX_WIDTH = 280;

const AuthorSchema = defineAuthorParameterSchema((coerce) => ({
  background_image_asset: coerce.string(""),
  badge_text: coerce.string(""),
  cta_text: coerce.string(""),
  subtitle: coerce.string(""),
  title: coerce.string(""),
}));

@Component({
  selector: "plh-lesson-cta",
  templateUrl: "./lesson-cta.component.html",
  styleUrls: ["./lesson-cta.component.scss"],
  standalone: false,
})
export class PlhLessonCtaComponent
  extends TemplateBaseComponentWithParams(AuthorSchema)
  implements AfterViewInit, OnDestroy
{
  progressBarRow = computed(() => this.rows()?.find((row) => row.type === PROGRESS_BAR_ROW_TYPE));

  private sizeProbe = viewChild.required<ElementRef<HTMLElement>>("sizeProbe");

  /**
   * Makes the button a pill when the text is large for the card's width; the stylesheet's container
   * query covers the default text size. A container query can't do this on its own, as `em` and `rem`
   * don't follow Android's text zoom
   */
  private resizeObserver = new ResizeObserver(([entry]) => {
    const isPill = entry.contentRect.width <= PILL_MAX_WIDTH * getTextScale();
    // Set directly rather than bound in the template, so it applies before the card is first drawn
    entry.target.parentElement?.classList.toggle("pill", isPill);
  });

  ngAfterViewInit() {
    // The probe, not the card: the card's size changes with the pill, which would trigger the
    // observer again within the same frame
    this.resizeObserver.observe(this.sizeProbe().nativeElement);
  }

  ngOnDestroy() {
    this.resizeObserver.disconnect();
  }
}

/**
 * The text size relative to the default, up to the largest supported (`--text-scale-max`), from the
 * root font size: Ionic sets it from the device text size on iOS, and the WebView zooms it on Android
 */
function getTextScale() {
  const root = getComputedStyle(document.documentElement);
  const defaultSize = parseFloat(root.getPropertyValue("--font-root")) || 16;
  const max = parseFloat(root.getPropertyValue("--text-scale-max")) || 2;
  return Math.min(parseFloat(root.fontSize) / defaultSize, max);
}
