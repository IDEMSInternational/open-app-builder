import { TestBed } from "@angular/core/testing";
import { FlowTypes } from "packages/data-models";
import { TemplateActionRegistry } from "src/app/shared/components/template/services/instance/template-action.registry";
import { ActionContextService } from "./action-context.service";
import { ActionHandler } from "./action.handler";
import { ActionRegistry } from "./action.registry";
import { ActionService } from "./action.service";
import { SetGlobalActionService } from "./actions/set-global.action";
import { CoreActionsService } from "./core-actions.service";
import { EvaluationService } from "./evaluation.service";
import { RowRegistry } from "./row.registry";

describe("ActionService", () => {
  let service: ActionService;
  let triggered: FlowTypes.TemplateRowAction[];

  beforeEach(() => {
    triggered = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: TemplateActionRegistry,
          useValue: { trigger: async (action) => triggered.push(action) },
        },
        { provide: EvaluationService, useValue: { evaluateExpression: (value) => value } },
        { provide: CoreActionsService, useValue: {} },
        { provide: ActionHandler, useValue: {} },
        { provide: SetGlobalActionService, useValue: {} },
        { provide: ActionRegistry, useValue: {} },
        { provide: RowRegistry, useValue: {} },
        { provide: ActionContextService, useValue: { set: () => {} } },
      ],
    });
    service = TestBed.inject(ActionService);
  });

  const rowWithActions = (action_list: FlowTypes.TemplateRowAction[]): any => ({
    row: () => ({ type: "test", name: "test_row", action_list }),
  });

  const actions: FlowTypes.TemplateRowAction[] = [
    { trigger: "on_progress", trigger_args: ["50"], action_id: "set_local", args: ["a", "1"] },
    { trigger: "on_progress", trigger_args: ["100"], action_id: "set_local", args: ["b", "1"] },
    { trigger: "click", action_id: "set_local", args: ["c", "1"] },
  ];

  it("runs a trigger's actions", async () => {
    await service.handleActions(rowWithActions(actions), "on_progress", "");

    expect(triggered.map((a) => a.args[0])).toEqual(["a", "b"]);
  });

  it("runs only the actions that a filter chooses, e.g. by their trigger arguments", async () => {
    await service.handleActions(
      rowWithActions(actions),
      "on_progress",
      "",
      (action) => action.trigger_args?.[0] === "100"
    );

    expect(triggered.map((a) => a.args[0])).toEqual(["b"]);
  });
});
