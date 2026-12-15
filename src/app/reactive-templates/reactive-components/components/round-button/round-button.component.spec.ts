import { signal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { of } from "rxjs";
import { FlowTypes } from "packages/data-models";
import { TemplateAssetService } from "src/app/shared/components/template/services/template-asset.service";
import { TemplateMetadataService } from "src/app/shared/components/template/services/template-metadata.service";
import { ActionService } from "../../../services/action.service";
import { EvaluationService } from "../../../services/evaluation.service";
import { RowRegistry } from "../../../services/row.registry";
import { VariableStore } from "../../../stores/variable-store";
import { REACTIVE_COMPONENT_MAP } from "../index";
import { RoundButtonComponent } from "./round-button.component";

describe("RoundButtonComponent", () => {
  let fixture: ComponentFixture<RoundButtonComponent>;
  let handleActions: jasmine.Spy;

  async function render(parameter_list: FlowTypes.TemplateRow["parameter_list"] = {}, value = "") {
    fixture = TestBed.createComponent(RoundButtonComponent);
    fixture.componentRef.setInput("row", {
      _nested_name: "",
      name: "round",
      type: "round_button",
      value,
      parameter_list,
      action_list: [{ trigger: "click", action_id: "set_local", args: ["x", "1"] }],
    } satisfies FlowTypes.TemplateRow);
    // Resolves once the row's value has been evaluated and stored
    const initialised = new Promise<void>((resolve) =>
      fixture.componentRef.setInput("onInitialised", resolve)
    );
    fixture.detectChanges();
    await initialised;
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const button = (): HTMLButtonElement => fixture.nativeElement.querySelector("button");
  const icon = (): any => fixture.nativeElement.querySelector("ion-icon");

  beforeEach(async () => {
    const storedValue = signal<any>(undefined);
    handleActions = jasmine.createSpy("handleActions").and.resolveTo();

    await TestBed.configureTestingModule({
      imports: [RoundButtonComponent],
      providers: [
        provideRouter([]),
        {
          provide: VariableStore,
          useValue: {
            asSignal: () => storedValue,
            set: (_ref: unknown, value: unknown) => storedValue.set(value),
            watchMultiple: () => of({}),
            watchMultipleWithDescendants: () => of({}),
          },
        },
        {
          provide: EvaluationService,
          useValue: {
            evaluateExpression: (expression: unknown) => expression,
            getDependencies: () => [],
            hasDynamicIndexer: () => false,
          },
        },
        { provide: ActionService, useValue: { handleActions } },
        {
          provide: RowRegistry,
          useValue: { has: () => false, register: () => {}, unregister: () => {} },
        },
        {
          provide: TemplateMetadataService,
          useValue: { templateName: signal("template") },
        },
        {
          provide: TemplateAssetService,
          useValue: { getTranslatedAssetSignal: (path: string) => signal(`assets/${path}`) },
        },
      ],
    }).compileComponents();
  });

  it("shows an ion-icon by name, in the primary variant", async () => {
    await render({ icon_asset: "arrow-back" });

    expect(REACTIVE_COMPONENT_MAP.round_button).toBe(RoundButtonComponent);
    expect(icon().name).toBe("arrow-back");
    expect(button().getAttribute("data-variant")).toBe("primary");
    expect(button().getAttribute("data-test")).toBe("round");
    expect(button().hasAttribute("data-has-text")).toBeFalse();
  });

  it("is a native button, so it can be used with a keyboard and screen readers", async () => {
    await render({ icon_asset: "arrow-back" });

    expect(button().type).toBe("button");
    expect(icon().getAttribute("aria-hidden")).toBe("true");
  });

  it("shows an icon asset for its theme and language, and its value as text below it", async () => {
    await render({ icon_asset: "images/icon.svg" }, "Start");

    expect(icon().src).toBe("assets/images/icon.svg");
    expect(button().textContent.trim()).toBe("Start");
    expect(button().hasAttribute("data-has-text")).toBeTrue();
  });

  it("accepts the secondary and no_background variants only", async () => {
    await render({ variant: "secondary" });
    expect(button().getAttribute("data-variant")).toBe("secondary");

    await render({ variant: "no_background" });
    expect(button().getAttribute("data-variant")).toBe("no_background");

    spyOn(console, "warn");
    await render({ variant: "navigation" });
    expect(button().getAttribute("data-variant")).toBe("primary");
    expect(console.warn).toHaveBeenCalled();
  });

  it("triggers its click actions without passing the click to a parent", async () => {
    await render();
    const parentClick = jasmine.createSpy("parentClick");
    fixture.nativeElement.addEventListener("click", parentClick);

    button().click();

    expect(handleActions).toHaveBeenCalledOnceWith(
      fixture.componentInstance,
      "click",
      "",
      jasmine.any(Function)
    );
    expect(parentClick).not.toHaveBeenCalled();
  });

  it("doesn't trigger its click actions when disabled", async () => {
    await render({ disabled: "true" });

    button().click();

    expect(button().disabled).toBeTrue();
    expect(handleActions).not.toHaveBeenCalled();
  });
});
