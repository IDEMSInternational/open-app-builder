import { signal, Type } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { of } from "rxjs";
import { FlowTypes } from "packages/data-models";
import { TemplateMetadataService } from "src/app/shared/components/template/services/template-metadata.service";
import { ActionService } from "../../../services/action.service";
import { EvaluationService } from "../../../services/evaluation.service";
import { RowRegistry } from "../../../services/row.registry";
import { VariableStore } from "../../../stores/variable-store";
import { REACTIVE_COMPONENT_MAP } from "../index";
import { AccordionSectionComponent } from "./accordion-section/accordion-section.component";
import { AccordionComponent } from "./accordion.component";

async function render<T>(component: Type<T>, row: Partial<FlowTypes.TemplateRow>) {
  const storedValue = signal<any>(undefined);

  await TestBed.configureTestingModule({
    imports: [component],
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
      { provide: TemplateMetadataService, useValue: { templateName: signal("template") } },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(component);
  fixture.componentRef.setInput("row", { _nested_name: "", name: "row", ...row });
  // Resolves once the row's value has been evaluated and stored
  const initialised = new Promise<void>((resolve) =>
    fixture.componentRef.setInput("onInitialised", resolve)
  );
  fixture.detectChanges();
  await initialised;
  await fixture.whenStable();
  fixture.detectChanges();
  return fixture;
}

describe("AccordionComponent", () => {
  it("is registered for accordion rows", () => {
    expect(REACTIVE_COMPONENT_MAP.accordion).toBe(AccordionComponent);
    expect(REACTIVE_COMPONENT_MAP.accordion_section).toBe(AccordionSectionComponent);
  });

  it("keeps one section open by default", async () => {
    const accordion = (await render(AccordionComponent, { type: "accordion" })).componentInstance;

    accordion.setSectionOpen("first", true);
    accordion.setSectionOpen("second", true);

    expect(accordion.groupValue()).toBe("second");
  });

  it("keeps several sections open with multiple: true", async () => {
    const fixture = await render(AccordionComponent, {
      type: "accordion",
      parameter_list: { multiple: "true" },
    });
    const accordion = fixture.componentInstance;

    accordion.setSectionOpen("first", true);
    accordion.setSectionOpen("second", true);

    expect(accordion.groupValue()).toEqual(["first", "second"]);
  });
});

describe("AccordionSectionComponent", () => {
  const headerIcon = (element: HTMLElement) =>
    element.querySelector<HTMLIonIconElement>(".accordion-header ion-icon");

  it("shows its value as the title, with the arrow-down-circle icon by default", async () => {
    const fixture = await render(AccordionSectionComponent, {
      type: "accordion_section",
      value: "Section title",
    });
    const element: HTMLElement = fixture.nativeElement;
    const title = element.querySelector<HTMLIonLabelElement>(".accordion-section-title");
    // Once a spec has registered Ionic's elements, ion-label reports no text until it has loaded
    await title.componentOnReady?.();

    expect(title.textContent.trim()).toBe("Section title");
    expect(headerIcon(element).name).toBe("arrow-down-circle");
  });

  it("shows the icon_name icon", async () => {
    const fixture = await render(AccordionSectionComponent, {
      type: "accordion_section",
      value: "Section title",
      parameter_list: { icon_name: "chevron-down-outline" },
    });

    expect(headerIcon(fixture.nativeElement).name).toBe("chevron-down-outline");
  });
});
