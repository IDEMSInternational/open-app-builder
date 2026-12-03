import {
  Component,
  ComponentRef,
  computed,
  EnvironmentInjector,
  forwardRef,
  inject,
  Injector,
  OnDestroy,
} from "@angular/core";
import { defineParameters, Parameter } from "../../parameters";
import { ROW_PARAMETERS, RowBaseComponent } from "../../row-base.component";
import { RowListComponent } from "../../row-list.component";
import {
  ActionExecutionResult,
  IAction,
  IActionExecuteOptions,
  IActionParameter,
  isAction,
} from "src/app/reactive-templates/services/action.registry";
import { REACTIVE_COMPONENT_MAP } from "..";
import { createReactiveComponentRef, destroyComponentRefs } from "../../reactive-component-host";

const parameters = () =>
  defineParameters({
    index: new Parameter<string | null>("index", null),
  });

@Component({
  selector: "oab-loop",
  templateUrl: "./loop.component.html",
  styleUrls: ["./loop.component.scss"],
  imports: [forwardRef(() => RowListComponent)],
  providers: [{ provide: ROW_PARAMETERS, useFactory: parameters }],
})
export class LoopComponent
  extends RowBaseComponent<ReturnType<typeof parameters>>
  implements IAction, OnDestroy
{
  public rows = computed(() => this.row().rows || []);
  public index = this.params.index.value;
  public hasCustomIndex = computed(() => this.params.index.value() !== null);
  private injector = inject(EnvironmentInjector);
  private elementInjector = inject(Injector);

  constructor() {
    super();
    // override the default value type to "script" since loop expressions are typically JavaScript expressions that return arrays
    this.params.valueType.setValue("script");
  }

  private readonly componentRefs: ComponentRef<any>[] = [];

  public getLoopIndex(item: any, index: number): any {
    const customIndex = this.index();
    return customIndex !== null ? item[customIndex] : index;
  }

  public getName(item: any, index: number): string {
    return `${this.name()}.${this.getLoopIndex(item, index)}`;
  }

  public async execute(
    params?: IActionParameter[],
    options?: IActionExecuteOptions
  ): Promise<ActionExecutionResult> {
    if (!this.condition()) {
      return;
    }
    destroyComponentRefs(this.componentRefs);
    await this.storeValue();
    let index = 0;
    for (const item of this.value() ?? []) {
      for (const row of this.row().rows ?? []) {
        const componentType = (REACTIVE_COMPONENT_MAP as any)[row.type];
        if (!componentType) {
          continue;
        }

        const condition = this.evaluationService.evaluateExpression(
          row.condition ?? true,
          this.getName(item, index),
          "script"
        );
        if (!condition) {
          continue;
        }

        const componentRef = createReactiveComponentRef(
          componentType,
          this.injector,
          this.elementInjector,
          row,
          this.getName(item, index)
        );
        this.componentRefs.push(componentRef);

        const instance = componentRef.instance;
        if (isAction(instance)) {
          instance.init();
          if (instance.condition() && (await instance.execute(params, options)) === "cancelled") {
            return "cancelled";
          }
        }
      }
      index++;
    }
  }

  /**
   * After storing the updated loop value, re-evaluate all child rows so that
   * expressions using @item / @index tokens reflect the latest item data.
   * Child rows have no @local.xxx dependency on the loop variable, so they
   * can't subscribe themselves — the loop component pushes the update instead.
   */
  protected override async storeValue(): Promise<void> {
    await super.storeValue();
    const prefix = `${this.name()}.`;

    await Promise.all(
      this.rowRegistry
        .getAllNames()
        .filter((name) => name.startsWith(prefix))
        .map((name) => this.rowRegistry.get(name).evaluate())
    );
  }

  public ngOnDestroy(): void {
    super.ngOnDestroy();
    destroyComponentRefs(this.componentRefs);
  }
}
