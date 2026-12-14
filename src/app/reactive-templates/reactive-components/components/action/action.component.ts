import {
  Component,
  ComponentRef,
  EnvironmentInjector,
  inject,
  Injector,
  OnDestroy,
  OnInit,
  signal,
} from "@angular/core";
import { defineParameters } from "../../parameters";
import { ROW_PARAMETERS, RowBaseComponent } from "../../row-base.component";
import {
  ActionExecutionResult,
  ActionRegistry,
  IAction,
  IActionExecuteOptions,
  IActionParameter,
  isAction,
} from "src/app/reactive-templates/services/action.registry";
import { REACTIVE_COMPONENT_MAP } from "..";
import { SetVariableComponent } from "../set-variable/set-variable.component";
import { createReactiveComponentRef, destroyComponentRefs } from "../../reactive-component-host";

const parameters = () => defineParameters({});

@Component({
  selector: "oab-action",
  template: "", // no template needed
  providers: [{ provide: ROW_PARAMETERS, useFactory: parameters }],
})
export class ActionComponent
  extends RowBaseComponent<ReturnType<typeof parameters>>
  implements OnInit, OnDestroy, IAction
{
  private actionRegistry = inject(ActionRegistry);
  private injector = inject(EnvironmentInjector);
  private elementInjector = inject(Injector);

  private readonly actions = new Map<string, IAction>();

  /** Holds a dictionary of 'set_variable' type rows keyed by their name */
  private readonly setVariableRows = new Map<string, SetVariableComponent>();

  private readonly componentRefs: ComponentRef<any>[] = [];
  private actionInitialized = signal(false);

  public actionParameters(): IActionParameter[] {
    return Array.from(this.setVariableRows.values()).map((row) => {
      const templateRow = row.row();
      return {
        name: templateRow.name,
        value: templateRow.value,
      } as IActionParameter;
    });
  }

  public async execute(
    params?: IActionParameter[],
    options?: IActionExecuteOptions
  ): Promise<ActionExecutionResult> {
    if (!this.condition()) {
      return;
    }

    const name = this.name();
    const expression = this.expression();

    // Any row with a name that matches a param should be updated with the param value
    for (const param of params ?? []) {
      const row = this.setVariableRows.get(param.name);
      if (row) {
        row.setExpression(param.value);
      }
    }

    // Params passed to execute() override this action's setVariableRow values where names match
    const mergedParams = this.actionParameters().map((p) => {
      const param = params?.find((i) => i.name === p.name);
      return param ? { ...p, value: param.value } : p;
    });

    // if this is a reference to another action, execute that instead
    if (expression && expression !== name) {
      const value = this.evaluationService.evaluateExpression(
        expression,
        this.namespace(),
        this.params.valueType.value()
      );
      if (this.actionRegistry.has(value as string)) {
        const action = this.actionRegistry.get(value as string);
        action.init();
        return action.execute(mergedParams, options);
      } else {
        console.error(`[ACTION] No action registered with name: ${value}`);
        return;
      }
    }

    for (const action of this.actions.values()) {
      // Action components need to be manually initialised as ngOnInit is not called automatically
      action.init();

      if (action.condition() && (await action.execute(mergedParams, options)) === "cancelled") {
        return "cancelled";
      }
    }
  }

  public init(): void {
    if (this.actionInitialized()) {
      return;
    }

    super.init();

    // An action's expression should be its own name if not already set.
    // e.g it will execute itself by default otherwise it's a reference to another action.
    if (!this.expression()) {
      this.setExpression(this.name());
    }

    for (const row of this.row().rows ?? []) {
      const componentType = (REACTIVE_COMPONENT_MAP as any)[row.type];

      if (componentType) {
        const componentRef = createReactiveComponentRef(
          componentType,
          this.injector,
          this.elementInjector,
          row,
          this.namespace()
        );

        this.componentRefs.push(componentRef);

        const instance = componentRef.instance;

        if (row.type === "set_variable") {
          this.setVariableRows.set(row.name, instance as SetVariableComponent);
        }

        if (isAction(instance)) {
          this.actions.set(instance.name(), instance);
        }
      }
    }

    this.actionRegistry.register(this);
    this.actionInitialized.set(true);
  }

  public ngOnDestroy(): void {
    super.ngOnDestroy();

    this.actionRegistry.unregister(this.name());
    destroyComponentRefs(this.componentRefs);
  }
}
