import { Component, input, signal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { provideRouter } from "@angular/router";
import { AnimationOptions, LottieComponent } from "ngx-lottie";
import { of } from "rxjs";
import { FlowTypes } from "packages/data-models";
import { TemplateAssetService } from "src/app/shared/components/template/services/template-asset.service";
import { TemplateMetadataService } from "src/app/shared/components/template/services/template-metadata.service";
import { ActionService } from "../../../services/action.service";
import { EvaluationService } from "../../../services/evaluation.service";
import { RowRegistry } from "../../../services/row.registry";
import { VariableStore } from "../../../stores/variable-store";
import { REACTIVE_COMPONENT_MAP } from "../index";
import { LottieAnimationComponent } from "./lottie-animation.component";

@Component({ selector: "ng-lottie", template: "" })
class MockLottieComponent {
  public options = input<AnimationOptions | null>(null);
}

describe("LottieAnimationComponent", () => {
  let fixture: ComponentFixture<LottieAnimationComponent>;

  async function render(row: Partial<FlowTypes.TemplateRow>) {
    fixture = TestBed.createComponent(LottieAnimationComponent);
    fixture.componentRef.setInput("row", {
      _nested_name: "",
      name: "animation",
      type: "lottie_animation",
      ...row,
    } satisfies FlowTypes.TemplateRow);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const playerOptions = () =>
    fixture.debugElement.query(By.directive(MockLottieComponent))?.componentInstance.options();

  beforeEach(async () => {
    const storedValue = signal<any>(undefined);

    await TestBed.configureTestingModule({
      imports: [LottieAnimationComponent],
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
        { provide: ActionService, useValue: { handleActions: () => Promise.resolve() } },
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
    })
      .overrideComponent(LottieAnimationComponent, {
        remove: { imports: [LottieComponent] },
        add: { imports: [MockLottieComponent] },
      })
      .compileComponents();
  });

  it("plays the translated animation asset, looping by default", async () => {
    await render({ value: "lottie/animation.json" });

    expect(REACTIVE_COMPONENT_MAP.lottie_animation).toBe(LottieAnimationComponent);
    expect(playerOptions()).toEqual({ path: "assets/lottie/animation.json", loop: true });
    const container = fixture.nativeElement.querySelector(".tmpl-lottie-anim-container");
    expect(container.getAttribute("data-test")).toBe("animation");
  });

  it("plays once with loop: false, and adds the style to the container", async () => {
    await render({
      value: "lottie/animation.json",
      parameter_list: { loop: "false", style: "rounded_corners" },
    });

    expect(playerOptions()).toEqual({ path: "assets/lottie/animation.json", loop: false });
    const container = fixture.nativeElement.querySelector(".tmpl-lottie-anim-container");
    expect(container.classList).toContain("tmpl-lottie-anim-container");
    expect(container.classList).toContain("rounded_corners");
  });

  it("changes the animation when its reactive value changes", async () => {
    await render({ value: "lottie/animation.json" });

    await fixture.componentInstance.setExpression("lottie/updated.json");
    fixture.detectChanges();

    expect(playerOptions()?.path).toBe("assets/lottie/updated.json");
  });

  it("shows no animation without a value", async () => {
    await render({ value: "" });

    expect(fixture.debugElement.query(By.directive(MockLottieComponent))).toBeNull();
  });
});
