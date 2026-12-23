import { signal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { of } from "rxjs";
import { FlowTypes } from "packages/data-models";
import { RadioButtonGridComponent } from "./radio-button-grid.component";
import { ActionService } from "../../../services/action.service";
import { EvaluationService } from "../../../services/evaluation.service";
import { NamespaceService } from "../../../services/namespace.service";
import { RowRegistry } from "../../../services/row.registry";
import { VariableStore } from "../../../stores/variable-store";
import { TemplateMetadataService } from "src/app/shared/components/template/services/template-metadata.service";
import { ActivatedRoute, Router } from "@angular/router";

describe("RadioButtonGridComponent", () => {
  let component: RadioButtonGridComponent;
  let fixture: ComponentFixture<RadioButtonGridComponent>;
  let mockRow: FlowTypes.TemplateRow;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [RadioButtonGridComponent],
      providers: [
        { provide: ActionService, useValue: {} },
        {
          provide: EvaluationService,
          useValue: {
            evaluateExpression: (value: any) => value,
            getDependencies: () => [],
            hasDynamicIndexer: () => false,
          },
        },
        { provide: NamespaceService, useValue: { getFullName: (_: string, name: string) => name } },
        {
          provide: RowRegistry,
          useValue: { has: () => false, register: () => {}, unregister: () => {} },
        },
        { provide: VariableStore, useValue: { asSignal: () => signal(undefined), set: () => {} } },
        { provide: TemplateMetadataService, useValue: { templateName: () => "" } },
        { provide: ActivatedRoute, useValue: {} },
        { provide: Router, useValue: { url: "/", events: of() } },
      ],
    });
    fixture = TestBed.createComponent(RadioButtonGridComponent);
    component = fixture.componentInstance;
    mockRow = {
      _nested_name: "radio_button_grid",
      name: "radio_button_grid",
      type: "radio_button_grid",
      parameter_list: {},
    };
    fixture.componentRef.setInput("row", mockRow);
    fixture.detectChanges();
  });

  it("stores the selected key and triggers changed actions", async () => {
    const setExpression = spyOn(component, "setExpression").and.resolveTo();
    const triggerActions = spyOn(component, "triggerActions");
    await component.handleKeySelection("option_2");
    expect(setExpression).toHaveBeenCalledWith("option_2");
    expect(triggerActions).toHaveBeenCalledWith("changed");
  });

  it("does not trigger changed actions when the selected key is unchanged", async () => {
    component.value = signal("option_2");
    const setExpression = spyOn(component, "setExpression").and.resolveTo();
    const triggerActions = spyOn(component, "triggerActions");

    await component.handleKeySelection("option_2");

    expect(setExpression).not.toHaveBeenCalled();
    expect(triggerActions).not.toHaveBeenCalled();
  });

  it("stores the selected option as an object when value_as_object is true", async () => {
    component.params.options.setValue([
      { key: "option_1", value: "First" },
      { key: "option_2", value: "Second" },
    ]);
    component.params.valueAsObject.setValue(true);
    const setExpression = spyOn(component, "setExpression").and.resolveTo();
    spyOn(component, "triggerActions");

    await component.handleKeySelection("option_2");

    expect(setExpression).toHaveBeenCalledWith({ key: "option_2", value: "Second" });
  });

  it("derives the selected key from an object value", () => {
    component.params.valueAsObject.setValue(true);
    component.value = signal({ key: "option_2", value: "Second" });

    expect(component.selectedKey()).toBe("option_2");
  });

  it("applies the initial selected option without triggering changed actions", async () => {
    component.params.options.setValue([{ key: "option_2", value: "Second" }]);
    component.params.initialSelectedOptionKey.setValue("option_2");
    const setExpression = spyOn(component, "setExpression").and.resolveTo();
    const triggerActions = spyOn(component, "triggerActions");

    fixture.detectChanges();
    await fixture.whenStable();

    expect(setExpression).toHaveBeenCalledWith("option_2");
    expect(triggerActions).not.toHaveBeenCalled();
  });

  it("does not override a value authored on the row", async () => {
    spyOn(component, "expression").and.returnValue("option_1");
    component.params.options.setValue([{ key: "option_2", value: "Second" }]);
    component.params.initialSelectedOptionKey.setValue("option_2");
    const setExpression = spyOn(component, "setExpression").and.resolveTo();

    fixture.detectChanges();
    await fixture.whenStable();

    expect(setExpression).not.toHaveBeenCalled();
  });

  it("warns when the initial selected option key matches no option", async () => {
    const warn = spyOn(console, "warn");
    component.params.options.setValue([{ key: "option_2", value: "Second" }]);
    component.params.initialSelectedOptionKey.setValue("option_3");

    fixture.detectChanges();
    await fixture.whenStable();

    expect(warn).toHaveBeenCalledWith(
      jasmine.stringContaining("does not match any option"),
      jasmine.anything()
    );
  });

  it("shows no options unless options is a list", () => {
    component.params.options.setValue("key: a | value: A; key: b | value: B");

    expect(component.radioItems()).toEqual([]);
  });

  it("reads options with the fields named by options_key and options_value", () => {
    component.params.options.setValue([
      { id: "a", label: "A" },
      { id: "b", label: "" },
    ]);
    component.params.optionsKey.setValue("id");
    component.params.optionsValue.setValue("label");

    expect(component.radioItems().map((item) => component.optionKey(item))).toEqual(["a"]);
  });

  it("combines a layout with the secondary variant", () => {
    component.params.variant.setValue("secondary flex");

    expect(component.variant()).toBe("flex secondary");
    expect(component.layout()).toBe("flex");
  });

  it("uses the default layout, with a warning, for an unknown variant", () => {
    const warn = spyOn(console, "warn");
    component.params.variant.setValue("Card");
    fixture.detectChanges();

    expect(component.variant()).toBe("default");
    expect(warn).toHaveBeenCalledWith(
      "[radio_button_grid] unknown variant",
      jasmine.objectContaining({ unknown: ["Card"] })
    );
  });

  it("matches a numeric option key with the stored text key", () => {
    component.params.options.setValue([{ key: 1, value: "One" }]);
    component.value = signal("1");

    expect(component.isOptionSelected(component.radioItems()[0])).toBeTrue();
    expect(component.selectedOptionKey()).toBe(1);
  });

  it("does not trigger changed actions when the selected object key is unchanged", async () => {
    component.params.valueAsObject.setValue(true);
    component.value = signal({ key: "option_2", value: "Second" });
    const setExpression = spyOn(component, "setExpression").and.resolveTo();

    await component.handleKeySelection("option_2");

    expect(setExpression).not.toHaveBeenCalled();
  });
});
