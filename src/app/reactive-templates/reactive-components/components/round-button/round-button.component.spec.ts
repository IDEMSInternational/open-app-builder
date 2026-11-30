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

  async function render(parameter_list: FlowTypes.TemplateRow["parameter_list"] = {}) {
    fixture = TestBed.createComponent(RoundButtonComponent);
    fixture.componentRef.setInput("row", {
      _nested_name: "",
      name: "round",
      type: "round_button",
      parameter_list,
      action_list: [{ trigger: "click", action_id: "set_local", args: ["x", "1"] }],
    } satisfies FlowTypes.TemplateRow);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const button = (): HTMLElement => fixture.nativeElement.querySelector("ion-tab-button");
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

  it("shows an ion-icon by name, with the default information style", async () => {
    await render({ icon_src: "arrow-back" });

    expect(REACTIVE_COMPONENT_MAP.round_button).toBe(RoundButtonComponent);
    expect(icon().name).toBe("arrow-back");
    expect(button().classList).toContain("round-icon-button");
    expect(button().classList).toContain("information");
    expect(button().getAttribute("data-test")).toBe("round");
    expect(button().hasAttribute("data-has-text")).toBeFalse();
  });

  it("shows an icon asset for its theme and language, and text below it", async () => {
    await render({ icon_src: "images/icon.svg", text: "Start" });

    expect(icon().src).toBe("assets/images/icon.svg");
    expect(button().textContent.trim()).toBe("Start");
    expect(button().hasAttribute("data-has-text")).toBeTrue();
  });

  it("keeps the known variants, separated by commas or spaces", async () => {
    await render({ variant: "navigation, no-background unknown" });

    expect(button().getAttribute("data-variant")).toBe("navigation no-background");
  });

  it("uses the home screen layout for a home_screen style or variant", async () => {
    await render({ style: "home_screen yellow" });
    const wrapper = fixture.nativeElement.querySelector(".wrapper");
    expect(wrapper.classList).toContain("home_screen_wrapper");
    expect(button().classList).toContain("yellow");

    await render({ variant: "home_screen" });
    expect(fixture.nativeElement.querySelector(".wrapper").classList).toContain(
      "home_screen_wrapper"
    );
  });

  it("triggers its click actions without passing the click to a parent", async () => {
    await render();
    const parentClick = jasmine.createSpy("parentClick");
    fixture.nativeElement.addEventListener("click", parentClick);

    button().click();

    expect(handleActions).toHaveBeenCalledOnceWith(fixture.componentInstance, "click", "");
    expect(parentClick).not.toHaveBeenCalled();
  });

  it("doesn't trigger its click actions when disabled", async () => {
    await render({ disabled: "true" });

    button().click();

    expect((button() as any).disabled).toBeTrue();
    expect(handleActions).not.toHaveBeenCalled();
  });
});
