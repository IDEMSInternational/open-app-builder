import { Injectable } from "@angular/core";
import { FlowTypes } from "packages/data-models";
import { TemplateActionRegistry } from "src/app/shared/components/template/services/instance/template-action.registry";
import { CoreActionsService } from "./core-actions.service";
import { EvaluationService } from "./evaluation.service";
import { RowBaseComponent } from "../reactive-components/row-base.component";
import { ActionHandler } from "./action.handler";
import { SetGlobalActionService } from "./actions/set-global.action";
import { ActionRegistry } from "./action.registry";
import { RowRegistry } from "./row.registry";
import { ActionContextService } from "./action-context.service";

/** Chooses which of a trigger's actions run, e.g. by their `trigger_args` */
export type ActionFilter = (action: FlowTypes.TemplateRowAction) => boolean;

@Injectable({
  providedIn: "root",
})
export class ActionService {
  constructor(
    private templateActionRegistry: TemplateActionRegistry,
    private evaluationService: EvaluationService,
    // Not used directly: injecting these runs their constructors, which register the reactive
    // action handlers. Don't move this to APP_INITIALIZER without checking useReactiveTemplates:
    // TemplateActionRegistry is shared with legacy templates, and these would take precedence there.
    private coreActionsService: CoreActionsService,
    private actionHandler: ActionHandler,
    private setGlobalActionService: SetGlobalActionService,
    private actionRegistry: ActionRegistry,
    private rowRegistry: RowRegistry,
    private actionContext: ActionContextService
  ) {}

  public async handleActions(
    rowComponent: RowBaseComponent<any>,
    trigger: string,
    namespace: string,
    filter: ActionFilter = () => true
  ) {
    const actions = rowComponent
      .row()
      .action_list?.filter((a) => a.trigger === trigger && filter(a));

    if (!actions || !actions.length) return;

    const name = rowComponent.row().name;

    const actionArgs = actions
      .map((a) => {
        return {
          ...a,
          // We replace "this.value" with the actual field name, so that it can be evaluated in context
          // this.value is a hack used in the old templates to refer to the current field value
          //
          args: a.args.map((arg) =>
            typeof arg === "string" ? arg.replace("this.value", `@local.${name}`) : arg
          ),
        };
      })
      .map((a) => {
        return {
          ...a,
          args: a.args.map((arg) => this.evaluationService.evaluateExpression(arg, namespace)),
          rawArgs: a.args,
          namespace,
        };
      });

    await Promise.all(actionArgs.map((action) => this.handleAction(action)));
  }

  private async handleAction(action: FlowTypes.TemplateRowAction) {
    this.actionContext.set(action, this.actionRegistry, this.rowRegistry);
    return this.templateActionRegistry.trigger(action);
  }
}
