import { Component, inject } from "@angular/core";
import {
  navParamPrefix,
  ROW_PARAMETERS,
  RowBaseComponent,
  ValueType,
} from "../../row-base.component";
import { defineParameters } from "../../parameters";
import {
  ActionExecutionResult,
  IAction,
  IActionParameter,
} from "src/app/reactive-templates/services/action.registry";
import { NavigationService } from "src/app/reactive-templates/services/navigation.service";

const parameters = () => defineParameters({});

@Component({
  selector: "oab-nav",
  template: "",
  providers: [{ provide: ROW_PARAMETERS, useFactory: parameters }],
})
export class NavComponent
  extends RowBaseComponent<ReturnType<typeof parameters>>
  implements IAction
{
  private readonly navigationService = inject(NavigationService);

  public async execute(params?: IActionParameter[]): Promise<ActionExecutionResult> {
    const templateName = this.evaluationService.evaluateExpression(
      this.row().value,
      this.namespace(),
      this.params.valueType.value()
    );
    const url = "/template/" + templateName;
    const values = (this.row().rows ?? []).map((row) => {
      const expression = params?.find((p) => p.name === row.name)?.value ?? row.value;
      const value = this.evaluationService.evaluateExpression<string>(
        expression,
        this.namespace(),
        row.parameter_list?.value_type as ValueType
      );
      return { name: row.name, value };
    });

    return this.navigationService.navigate([url], () => {
      // Only replace destination parameters once navigation has been allowed.
      Object.keys(sessionStorage).forEach((key) => {
        if (key.startsWith(navParamPrefix(url))) {
          sessionStorage.removeItem(key);
        }
      });

      for (const { name, value } of values) {
        if (value) {
          sessionStorage.setItem(`${navParamPrefix(url)}${name}`, value.toString());
        }
      }
    });
  }
}
