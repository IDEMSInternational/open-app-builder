import { ElementRef } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { FlowTypes } from "data-models";
import {
  ITemplateActionServiceHandle,
  TemplateActionRegistry,
} from "../../components/template/services/instance/template-action.registry";
import { ScrollService } from "./scroll.service";

describe("ScrollService", () => {
  let registry: TemplateActionRegistry;
  let fixtures: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    registry = TestBed.inject(TemplateActionRegistry);
    TestBed.inject(ScrollService);
    fixtures = document.createElement("div");
    // first in the document, as the fallback scrolls the first visible ion-content
    document.body.prepend(fixtures);
  });

  afterEach(() => fixtures.remove());

  function scroll(position: string, host?: ITemplateActionServiceHandle, params = {}) {
    const action: FlowTypes.TemplateRowAction = {
      trigger: "click",
      action_id: "scroll",
      args: [position],
      params,
    };
    return registry.trigger(action, host);
  }

  /** Action service handle of a template rendered inside an element */
  function templateIn(parent: HTMLElement): ITemplateActionServiceHandle {
    const el = document.createElement("plh-template-container");
    parent.appendChild(el);
    const container = { name: "test_template", elRef: new ElementRef(el) } as any;
    return { enqueueActions: () => null, container };
  }

  /** ion-content of a page or nav stack, recording calls to its scroll methods */
  function addIonContent() {
    const el = document.createElement("ion-content");
    const calls: string[] = [];
    for (const method of ["scrollToTop", "scrollToBottom"]) {
      const value = async (duration: number) => {
        calls.push(`${method}(${duration})`);
      };
      Object.defineProperty(el, method, { value });
    }
    fixtures.appendChild(el);
    return { el, calls };
  }

  /** Pop-up content, scrolled part of the way down */
  function addPopupContent() {
    const el = document.createElement("div");
    el.className = "popup-content";
    el.style.cssText = "height: 100px; overflow: auto";
    const inner = document.createElement("div");
    inner.style.height = "1000px";
    el.appendChild(inner);
    fixtures.appendChild(el);
    el.scrollTop = 500;
    return { el, inner };
  }

  it("scrolls the ion-content of the template running the action, not the page behind", async () => {
    const page = addIonContent();
    const navStack = addIonContent();
    await scroll("top", templateIn(navStack.el));
    expect(navStack.calls).toEqual(["scrollToTop(0)"]);
    expect(page.calls).toEqual([]);
  });

  it("scrolls an ion-content to the bottom over the duration", async () => {
    const page = addIonContent();
    await scroll("bottom", templateIn(page.el), { duration: 300 });
    expect(page.calls).toEqual(["scrollToBottom(300)"]);
  });

  it("scrolls the pop-up content of the template running the action", async () => {
    const page = addIonContent();
    const popup = addPopupContent();
    await scroll("bottom", templateIn(popup.inner));
    expect(popup.el.scrollTop).toBe(900);
    await scroll("top", templateIn(popup.inner));
    expect(popup.el.scrollTop).toBe(0);
    expect(page.calls).toEqual([]);
  });

  it("animates the pop-up content over the duration", async () => {
    const popup = addPopupContent();
    const scrolled = scroll("top", templateIn(popup.inner), { duration: 50 });
    expect(popup.el.scrollTop).toBe(500);
    await scrolled;
    expect(popup.el.scrollTop).toBe(0);
  });

  it("scrolls the first visible ion-content without a template", async () => {
    const hidden = addIonContent();
    hidden.el.style.display = "none";
    const visible = addIonContent();
    await scroll("top");
    expect(visible.calls).toEqual(["scrollToTop(0)"]);
    expect(hidden.calls).toEqual([]);
  });

  it("does not scroll another screen for a template outside a page, nav stack or pop-up", async () => {
    spyOn(console, "warn");
    const page = addIonContent();
    const outside = document.createElement("div");
    fixtures.appendChild(outside);
    await scroll("top", templateIn(outside));
    expect(page.calls).toEqual([]);
    expect(console.warn).toHaveBeenCalledOnceWith(
      '[SCROLL] - No scroll area around "test_template"'
    );
  });
});
