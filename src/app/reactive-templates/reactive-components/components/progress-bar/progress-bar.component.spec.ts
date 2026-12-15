import { signal, WritableSignal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { of } from "rxjs";
import { FlowTypes } from "packages/data-models";
import { TemplateMetadataService } from "src/app/shared/components/template/services/template-metadata.service";
import { ActionFilter, ActionService } from "../../../services/action.service";
import { EvaluationService } from "../../../services/evaluation.service";
import { RowRegistry } from "../../../services/row.registry";
import { VariableStore } from "../../../stores/variable-store";
import { REACTIVE_COMPONENT_MAP } from "../index";
import { ProgressBarComponent } from "./progress-bar.component";

const ACTIONS: FlowTypes.TemplateRowAction[] = [
  { trigger: "on_progress", trigger_args: ["20"], action_id: "set_local", args: ["at", "20"] },
  { trigger: "on_progress", trigger_args: ["50"], action_id: "set_local", args: ["at", "50"] },
  { trigger: "on_progress", trigger_args: ["80"], action_id: "set_local", args: ["at", "80"] },
  { trigger: "completed", action_id: "set_local", args: ["at", "completed"] },
];

describe("ProgressBarComponent", () => {
  let fixture: ComponentFixture<ProgressBarComponent>;
  let storedValue: WritableSignal<any>;
  /** The actions run, by their `at` argument */
  let ran: string[];
  let frames: Map<number, FrameRequestCallback>;
  let now: number;
  /** The row's condition when rendered */
  let opensShown: boolean;

  async function render(
    value: any,
    parameter_list: FlowTypes.TemplateRow["parameter_list"] = {},
    action_list: FlowTypes.TemplateRowAction[] = []
  ) {
    fixture = TestBed.createComponent(ProgressBarComponent);
    fixture.componentRef.setInput("row", {
      _nested_name: "",
      name: "progress",
      type: "progress_bar",
      value,
      parameter_list,
      action_list,
      condition: opensShown,
    } satisfies FlowTypes.TemplateRow);
    // Resolves once the row's value has been evaluated and stored
    const initialised = new Promise<void>((resolve) =>
      fixture.componentRef.setInput("onInitialised", resolve)
    );
    fixture.detectChanges();
    await initialised;
    await update();
  }

  async function update() {
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setValue(value: any) {
    await fixture.componentInstance.setExpression(value);
    await update();
  }

  async function setShown(shown: boolean) {
    fixture.componentInstance.condition.set(shown);
    await update();
  }

  /** Run the waiting animation frame at `time` ms */
  async function frameAt(time: number) {
    now = time;
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach((callback) => callback(time));
    await update();
  }

  const element = (selector: string): HTMLElement => fixture.nativeElement.querySelector(selector);
  const progressbar = () => element("[role=progressbar]");
  const barWidth = () => element(".progress-bar .fill").style.width;

  beforeEach(async () => {
    storedValue = signal<any>(undefined);
    ran = [];
    frames = new Map();
    now = 0;
    opensShown = true;
    let nextId = 1;
    spyOn(performance, "now").and.callFake(() => now);
    spyOn(window, "requestAnimationFrame").and.callFake((callback) => {
      frames.set(nextId, callback);
      return nextId++;
    });
    spyOn(window, "cancelAnimationFrame").and.callFake((id) => frames.delete(id));

    const handleActions = (
      component: ProgressBarComponent,
      trigger: string,
      _namespace: string,
      filter: ActionFilter
    ) => {
      const actions = (component.row().action_list ?? []).filter(
        (a) => a.trigger === trigger && filter(a)
      );
      ran.push(...actions.map((a) => a.args[1]));
    };

    await TestBed.configureTestingModule({
      imports: [ProgressBarComponent],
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
        { provide: TemplateMetadataService, useValue: { templateName: signal("template") } },
      ],
    }).compileComponents();
  });

  it("shows its value as a bar", async () => {
    await render(40);

    expect(REACTIVE_COMPONENT_MAP.progress_bar).toBe(ProgressBarComponent);
    expect(barWidth()).toBe("40%");
    expect(progressbar().getAttribute("aria-valuenow")).toBe("40");
    expect(progressbar().getAttribute("data-test")).toBe("progress");
    expect(element(".percentage")).toBeNull();
  });

  it("reads text as a number, and keeps values within 0 to 100", async () => {
    await render("150");
    expect(barWidth()).toBe("100%");

    await setValue("-5");
    expect(barWidth()).toBe("0%");

    await setValue("not a number");
    expect(barWidth()).toBe("0%");

    await setValue("");
    expect(barWidth()).toBe("0%");
  });

  it("shows the percentage in whole steps from 1 to 99, hidden at 0 and a tick at 100", async () => {
    await render(0, { show_percentage: "true" });
    const percentage = () => element(".percentage");
    expect(percentage().classList).toContain("hidden");

    await setValue(0.4);
    expect(percentage().classList).not.toContain("hidden");
    expect(percentage().textContent.trim()).toBe("1%");

    await setValue(99.6);
    expect(percentage().textContent.trim()).toBe("99%");

    await setValue(100);
    expect(percentage().querySelector("ion-icon").getAttribute("name")).toBe("checkmark-outline");
  });

  it("shows a wheel for the wheel variant", async () => {
    await render(25, { variant: "wheel", show_percentage: "true" });

    const circumference = 2 * Math.PI * 16;
    const fill = element(".progress-wheel circle.fill");
    expect(element(".progress-bar")).toBeNull();
    expect(parseFloat(fill.style.strokeDashoffset)).toBeCloseTo(circumference * 0.75, 3);
    expect(element(".progress-wheel .percentage").textContent.trim()).toBe("25%");
  });

  it("runs on_progress actions on reaching their percentage, and completed on reaching 100, each once", async () => {
    await render(30, {}, ACTIONS);
    expect(ran).toEqual([]);

    await setValue(60);
    expect(ran).toEqual(["50"]);

    await setValue(40);
    await setValue(60);
    expect(ran).toEqual(["50"]);

    await setValue(100);
    expect(ran).toEqual(["50", "80", "completed"]);

    await setValue(0);
    await setValue(100);
    expect(ran).toEqual(["50", "80", "completed"]);
  });

  it("doesn't run actions for the value it opens with", async () => {
    await render(100, {}, ACTIONS);

    expect(ran).toEqual([]);
  });

  it("animates from its value up to 100 with auto_play, running actions on the way, then stores 100", async () => {
    await render(40, { duration: "1000", auto_play: "true" }, ACTIONS);

    await frameAt(100);
    expect(barWidth()).toBe("50%");
    expect(ran).toEqual(["50"]);
    expect(storedValue()).toBe(40);

    await frameAt(600);
    expect(barWidth()).toBe("100%");
    expect(ran).toEqual(["50", "80", "completed"]);
    expect(storedValue()).toBe(100);
    expect(frames.size).toBe(0);
  });

  it("pauses when auto_play is turned off, storing the value reached, and goes on from there", async () => {
    await render(40, { duration: "1000", auto_play: "true" });
    await frameAt(300);
    expect(barWidth()).toBe("70%");

    fixture.componentInstance.params.autoPlay.setValue(false);
    await update();
    await frameAt(500);
    expect(barWidth()).toBe("70%");
    expect(storedValue()).toBe(70);

    fixture.componentInstance.params.autoPlay.setValue(true);
    await update();
    await frameAt(600);
    expect(barWidth()).toBe("80%");
  });

  it("pauses while hidden, storing the value reached, and goes on when shown", async () => {
    await render(40, { duration: "1000", auto_play: "true" });
    await frameAt(100);

    await setShown(false);
    await frameAt(500);
    expect(barWidth()).toBe("50%");
    expect(storedValue()).toBe(50);

    await setShown(true);
    await frameAt(600);
    expect(barWidth()).toBe("60%");
  });

  it("doesn't play while it opens hidden", async () => {
    opensShown = false;
    await render(40, { duration: "1000", auto_play: "true" });
    expect(frames.size).toBe(0);

    await setShown(true);
    expect(frames.size).toBe(1);
  });

  it("runs no actions while hidden, and starts afresh from the value it shows", async () => {
    await render(30, {}, ACTIONS);
    await setValue(60);
    expect(ran).toEqual(["50"]);

    await setShown(false);
    await setValue(90);
    expect(ran).toEqual(["50"]);

    await setShown(true);
    expect(ran).toEqual(["50"]);
    await setValue(100);
    expect(ran).toEqual(["50", "completed"]);

    await setShown(false);
    await setValue(40);
    await setShown(true);
    await setValue(60);
    expect(ran).toEqual(["50", "completed", "50"]);
  });

  it("doesn't animate without a duration, or once at 100", async () => {
    await render(40, { auto_play: "true" });
    expect(frames.size).toBe(0);

    await render(100, { duration: "1000", auto_play: "true" });
    expect(frames.size).toBe(0);
  });
});
