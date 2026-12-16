import { Injectable } from "@angular/core";
import {
  ITemplateActionServiceHandle,
  TemplateActionRegistry,
} from "../../components/template/services/instance/template-action.registry";
import { SyncServiceBase } from "../syncService.base";

type ScrollPosition = "top" | "bottom";
interface IScrollActionParams {
  /**
   * Duration of the scroll animation in milliseconds
   */
  duration?: number;
}

/** Scrolling areas of pages and nav stacks (`ion-content`) and of pop-ups */
const SCROLL_AREA_SELECTOR = "ion-content, .popup-content";

@Injectable({
  providedIn: "root",
})
export class ScrollService extends SyncServiceBase {
  constructor(private templateActionRegistry: TemplateActionRegistry) {
    super("Scroll");
    this.registerTemplateActionHandlers();
  }

  private registerTemplateActionHandlers() {
    this.templateActionRegistry.register({
      scroll: async ({ args, params }, host) => {
        const [position] = args as [ScrollPosition];
        const { duration } = (params as IScrollActionParams) || {};
        if (position !== "top" && position !== "bottom") {
          console.error(`[SCROLL] - No action, "${position}"`);
          return;
        }
        return this.handleScroll(position, duration, host);
      },
    });
  }

  /**
   * Scrolls the page, nav stack or pop-up that contains the template running the action to the top
   * or bottom. Without a rendered template (e.g. reactive templates), scrolls the first visible ion-content
   * @param position - "top" or "bottom"
   * @param duration - Duration of the scroll animation in milliseconds
   */
  private async handleScroll(
    position: ScrollPosition,
    duration: number = 0,
    host?: ITemplateActionServiceHandle
  ) {
    const container = host?.container;
    const templateEl: HTMLElement | undefined = container?.elRef?.nativeElement;
    const scrollArea = templateEl
      ? templateEl.closest<HTMLElement>(SCROLL_AREA_SELECTOR)
      : this.getVisibleIonContent();
    if (!scrollArea) {
      const reason = templateEl
        ? `No scroll area around "${container?.name}"`
        : "No visible ion-content";
      console.warn(`[SCROLL] - ${reason}`);
      return;
    }
    if (isIonContent(scrollArea)) {
      if (position === "top") {
        await scrollArea.scrollToTop(duration);
      } else {
        await scrollArea.scrollToBottom(duration);
      }
    } else {
      const top = position === "top" ? 0 : scrollArea.scrollHeight - scrollArea.clientHeight;
      await animateScrollTop(scrollArea, top, duration);
    }
    const scrolled = templateEl ? `screen of "${container?.name}"` : "visible ion-content";
    console.log(`[SCROLL] - Scrolled ${scrolled} to ${position}`);
  }

  private getVisibleIonContent() {
    const contents = Array.from(document.querySelectorAll("ion-content"));
    return contents.find((c) => c.offsetParent !== null);
  }
}

function isIonContent(el: HTMLElement): el is HTMLIonContentElement {
  return el.tagName === "ION-CONTENT";
}

/** Scroll an element, easing out over the duration as `ion-content` does */
function animateScrollTop(el: HTMLElement, top: number, duration: number) {
  const from = el.scrollTop;
  if (duration < 32 || from === top) {
    el.scrollTop = top;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let start: number | undefined;
    const step = (time: number) => {
      start ??= time;
      const progress = Math.min(1, (time - start) / duration);
      el.scrollTop = from + (top - from) * (1 - Math.pow(1 - progress, 3));
      if (progress < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
}
