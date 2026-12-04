import {
  Component,
  computed,
  ElementRef,
  HostBinding,
  inject,
  InjectionToken,
  input,
  OnDestroy,
  OnInit,
  output,
  signal,
  Signal,
  WritableSignal,
} from "@angular/core";
import { FlowTypes } from "src/app/shared/model";
import { defineParameters, Parameter, Parameters } from "./parameters";

export type ValueType = "script" | "string" | "list";

export const defineBaseParameters = () =>
  defineParameters({
    valueType: new Parameter<ValueType>("value_type", "string"),
  });

export type BaseParameters = ReturnType<typeof defineBaseParameters>;
export type RowEmitEvent = { emitValue: string; emitData: any };

/** Merges component-specific params with BaseParameters, handling null (components with no params) */
export type MergeParams<TParams> = TParams extends null ? BaseParameters : TParams & BaseParameters;
import { NamespaceService } from "../services/namespace.service";
import { ActionService } from "../services/action.service";
import { Subscription } from "rxjs";
import { ActivatedRoute, NavigationEnd, Router } from "@angular/router";
import { EvaluationService } from "../services/evaluation.service";
import { IRow, RowRegistry } from "../services/row.registry";
import { StoreType } from "../stores/store";
import { VariableStore } from "../stores/variable-store";
import { ActionFilter } from "../services/action.service";
import { TemplateMetadataService } from "src/app/shared/components/template/services/template-metadata.service";

export const ROW_PARAMETERS = new InjectionToken<Parameters>("ROW_PARAMETERS");

export function navParamPrefix(url: string): string {
  return `navParam_${url}_`;
}

@Component({
  selector: "oab-row-base",
  template: ``, // template is empty, to be overridden by child components
  standalone: false,
})
export abstract class RowBaseComponent<TParams extends Parameters | null>
  implements OnInit, OnDestroy, IRow
{
  public row = input.required<FlowTypes.TemplateRow>();
  public namespace = input("");
  public emittedValue = output<RowEmitEvent>();
  public onEmit = input<((event: RowEmitEvent) => void) | undefined>(undefined);

  public name = computed(() =>
    this.namespaceService.getFullName(this.namespace(), this.row().name)
  );

  /**
   * The current evaluated value of the row, based on its expression with tokens replaced.
   * This may not be the same as the value stored in the variable store if further processing is needed (e.g. executing a data query).
   */
  public value!: Signal<any>;

  /**
   * The current 'raw' expression of the row, used to calculate its value.
   */
  private _expression: WritableSignal<string | number | boolean> = signal("");
  public expression = this._expression.asReadonly();

  public condition = signal(true);
  public params: MergeParams<TParams> = {
    ...(inject(ROW_PARAMETERS) ?? {}),
    ...defineBaseParameters(),
  } as MergeParams<TParams>;
  public onInitialised = input<(() => void) | undefined>(undefined);
  public initialised = signal(false);

  protected variableStore: VariableStore = inject(VariableStore);
  protected evaluationService = inject(EvaluationService);
  protected namespaceService = inject(NamespaceService);
  protected actionService = inject(ActionService);
  protected rowRegistry = inject(RowRegistry);
  protected route = inject(ActivatedRoute);
  protected router = inject(Router);
  protected storeType: StoreType = "local";
  protected elementRef = inject(ElementRef<HTMLElement>);
  protected templateMetadataService: TemplateMetadataService = inject(TemplateMetadataService);

  private valueDependencySubscriptions: Subscription[] = [];
  private conditionDependencySubscriptions: Subscription[] = [];
  private paramsDependencySubscriptions: Subscription[] = [];

  private navigationEndSubscription?: Subscription;
  private pageTemplate: string = "";
  private storeValueVersion = 0;

  @HostBinding("style.display")
  get displayStyle() {
    return this.condition() ? "" : "none";
  }

  /** Default row box, see `row-base.component.global.scss` */
  @HostBinding("class.oab-row") readonly rowClass = true;

  /**
   * All RowBaseComponent implementations should call this method (`super.ngOnInit();`) in their ngOnInit lifecycle hook.
   */
  ngOnInit(): void {
    this.init();

    this.applyStyles();

    this.watchParamDependencies();
    this.watchConditionDependencies();
    this.watchValueDependencies();

    // Set default value
    this.storeValue().then(() => {
      this.onInitialised()?.();
    });
  }

  // Due to the use of <ion-router-outlet> in templates, components may not be destroyed on navigation.
  // To ensure that the variable store is updated with the latest value when navigating back to a template,
  // we subscribe to NavigationEnd events and store the value on navigation end if we are on the currently active template.
  protected onNavigationEnd(event: NavigationEnd): void {
    const activeTemplate = this.templateMetadataService.templateName() ?? "";
    if (activeTemplate === this.pageTemplate) {
      this.storeValue();
    }
  }

  public init(): void {
    if (this.initialised()) {
      return;
    }

    const row = this.row();

    this.value = this.variableStore.asSignal({ name: this.name(), type: this.storeType });
    this.pageTemplate = this.templateMetadataService.templateName() ?? "";

    // This could be a performance problem if there are a lot of rows on the same page.
    this.navigationEndSubscription = this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.onNavigationEnd(event);
      }
    });

    // If there is a value in session storage that matches this row's name, use that to override the expression
    let url = this.router.url.split("?")[0];
    if (url.endsWith("/")) {
      url = url.slice(0, -1);
    }
    const paramKey = `${navParamPrefix(url)}${this.name()}`;
    const sessionValue = sessionStorage.getItem(paramKey);

    this._expression.set(sessionValue ?? row.value);
    this.condition.set(
      this.evaluationService.evaluateExpression(
        row.condition ?? true,
        this.namespace(),
        "script" // conditions are always evaluated as script to allow for complex expressions with logical operators
      )
    );

    this.setParams();

    if (!this.rowRegistry.has(this.name())) {
      this.rowRegistry.register(this);
    }

    this.initialised.set(true);
  }

  public onEmittedValue(event: RowEmitEvent) {
    const emit = this.onEmit();
    if (emit) {
      emit(event);
      return;
    }

    this.emittedValue.emit(event);
  }

  /*
   * Sets the rows expression value and updates the variable store.
   */
  public async setExpression(expression: any): Promise<void> {
    this._expression.set(expression);
    this.watchValueDependencies();

    await this.storeValue();
  }

  public async evaluate() {
    await this.storeValue();
  }

  /**
   * Run the row's actions for a trigger. `filter` chooses some of them,
   * e.g. by their trigger arguments (`on_progress: 50`)
   */
  public triggerActions(trigger: string, filter: ActionFilter = () => true) {
    this.actionService.handleActions(this, trigger, this.namespace(), filter);
    const emitActions = this.row().action_list?.filter(
      (a) => a.trigger === trigger && a.action_id === "emit" && filter(a)
    );

    for (const action of emitActions ?? []) {
      this.onEmittedValue({
        emitValue: action.args[0],
        emitData: action.args[1],
      });
    }
  }

  // Override to transform the value before storing in variable store.
  // e.g. To execute a data query and store the results as the value
  protected async preEvaluation(value: any): Promise<any> {
    return value;
  }

  // Override to replace the default evaluation of the value
  protected async evaluation(value: any): Promise<any> {
    return this.evaluationService.evaluateExpression(
      value,
      this.namespace(),
      this.params.valueType.value()
    );
  }

  // Override to transform the value after the default evaluation.
  protected async postEvaluation(value: any): Promise<any> {
    return value;
  }

  // Store the evaluated value of the row in the variable store.
  protected async storeValue() {
    // Latest call wins: a slower, older evaluation must not overwrite a newer result.
    const version = ++this.storeValueVersion;
    const preEvaluated = await this.preEvaluation(this.expression());

    const value = await this.evaluation(preEvaluated);

    const postEvaluated = await this.postEvaluation(value);

    if (version !== this.storeValueVersion) {
      return;
    }

    this.variableStore.set({ name: this.name(), type: this.storeType }, postEvaluated);
  }

  // Apply styles defined in the template sheet to the host element
  // This can be overridden by child components if they need to apply styles to a different element.
  protected applyStyles() {
    const styles = this.row().style_list || [];

    styles.forEach((style) => {
      const separatorIndex = style.indexOf(":");

      if (separatorIndex === -1) {
        return;
      }

      const key = style.slice(0, separatorIndex).trim();
      const value = style.slice(separatorIndex + 1).trim();

      if (!key || !value) {
        return;
      }

      this.elementRef.nativeElement.style.setProperty(key, value);
    });
  }

  private setParams() {
    const rowParams = this.row().parameter_list;

    const applyParams = (params: Parameters) => {
      Object.keys(params).forEach((key) => {
        const param = params[key];
        if (rowParams && rowParams.hasOwnProperty(param.name)) {
          const paramExpression = rowParams[param.name];
          const value = param.isBooleanText(paramExpression)
            ? paramExpression
            : this.evaluationService.evaluateExpression(
                paramExpression,
                this.namespace(),
                param.valueType
              );
          params[key].setValue(value);
        }
      });
    };

    if (this.params) applyParams(this.params);
  }

  protected watchValueDependencies() {
    this.unsubscribeValueDependencies();

    const dependencies = this.evaluationService
      .getDependencies(this.expression(), this.namespace(), this.params.valueType.value())
      .filter((d) => d.name !== this.name());

    if (!dependencies || !dependencies.length) {
      return;
    }

    const watcher = this.evaluationService.hasDynamicIndexer(
      this.expression(),
      this.namespace(),
      this.params.valueType.value()
    )
      ? this.variableStore.watchMultipleWithDescendants(dependencies, this.namespace())
      : this.variableStore.watchMultiple(dependencies);

    const sub = watcher.subscribe(async () => {
      await this.storeValue();
    });

    this.valueDependencySubscriptions.push(sub);
  }

  protected watchConditionDependencies() {
    this.unsubscribeConditionDependencies();

    const condition = this.row().condition;

    if (condition === null || condition === undefined) {
      return;
    }

    const dependencies = this.evaluationService.getDependencies(
      condition,
      this.namespace(),
      "script"
    );

    if (!dependencies || !dependencies.length) {
      return;
    }

    const sub = this.variableStore.watchMultiple(dependencies).subscribe(() => {
      this.condition.set(
        this.evaluationService.evaluateExpression(
          condition,
          this.namespace(),
          "script" // conditions are always evaluated as script to allow for complex expressions with logical operators
        )
      );
    });
    this.conditionDependencySubscriptions.push(sub);
  }

  protected watchParamDependencies() {
    this.unsubscribeParamDependencies();
    const rowParams = this.row().parameter_list;

    if (!rowParams) return;

    const params = this.params as Parameters;

    let dependencies = Object.keys(params).flatMap((key) => {
      const param = params[key];

      if (!Object.prototype.hasOwnProperty.call(rowParams, param.name)) {
        return [];
      }

      return this.evaluationService.getDependencies(
        rowParams[param.name],
        this.namespace(),
        param.valueType
      );
    });

    if (!dependencies || !dependencies.length) {
      return;
    }

    const sub = this.variableStore.watchMultiple(dependencies).subscribe(() => {
      this.setParams();
      this.storeValue();
    });
    this.paramsDependencySubscriptions.push(sub);
  }

  private unsubscribeValueDependencies() {
    this.valueDependencySubscriptions.forEach((subscription) => {
      subscription.unsubscribe();
    });
  }

  private unsubscribeConditionDependencies() {
    this.conditionDependencySubscriptions.forEach((subscription) => {
      subscription.unsubscribe();
    });
  }

  private unsubscribeParamDependencies() {
    this.paramsDependencySubscriptions.forEach((subscription) => {
      subscription.unsubscribe();
    });
  }

  public ngOnDestroy(): void {
    this.unsubscribeValueDependencies();
    this.unsubscribeConditionDependencies();
    this.unsubscribeParamDependencies();
    this.navigationEndSubscription?.unsubscribe();
    this.rowRegistry.unregister(this.name());
  }
}
