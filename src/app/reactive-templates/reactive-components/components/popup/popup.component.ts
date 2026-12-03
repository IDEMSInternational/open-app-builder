import { Component, forwardRef, inject, signal } from "@angular/core";
import { NgTemplateOutlet } from "@angular/common";
import { IonicModule } from "@ionic/angular";
import { defineParameters, Parameter } from "../../parameters";
import { ROW_PARAMETERS, RowBaseComponent, RowEmitEvent } from "../../row-base.component";
import { RowListComponent } from "../../row-list.component";
import {
  ActionExecutionResult,
  ActionRegistry,
  IAction,
  IActionExecuteOptions,
  IActionParameter,
} from "src/app/reactive-templates/services/action.registry";
import { NestedTemplateComponent } from "../nested-template/nested-template.component";

const parameters = () =>
  defineParameters({
    showCloseButton: new Parameter("show_close_button", true, "script"),
    fullscreen: new Parameter("fullscreen", false, "script"),
  });

@Component({
  templateUrl: "./popup.component.html",
  styleUrls: ["./popup.component.scss"],
  imports: [
    forwardRef(() => RowListComponent),
    IonicModule,
    NgTemplateOutlet,
    NestedTemplateComponent,
  ],
  providers: [{ provide: ROW_PARAMETERS, useFactory: parameters }],
})
/**
 * When opening a template as a popup, provide a minimal interface and load
 * the template directly as a regular template-container element
 */
export class PopupComponent
  extends RowBaseComponent<ReturnType<typeof parameters>>
  implements IAction
{
  private readonly actionRegistry = inject(ActionRegistry);

  public isOpen = signal(false);
  /** Whether the popup is rendered in a view, so it can be shown */
  private rendered = false;
  private pendingClose?: {
    result: Promise<ActionExecutionResult>;
    resolve: (result: ActionExecutionResult) => void;
    completed: boolean;
  };

  public override ngOnInit(): void {
    super.ngOnInit();
    this.rendered = true;
  }

  public execute(
    params?: IActionParameter[],
    options?: IActionExecuteOptions
  ): Promise<ActionExecutionResult> {
    this.isOpen.set(true);
    if (!options?.waitForPopups || !this.rendered || !this.condition()) {
      return Promise.resolve();
    }
    if (!this.pendingClose) {
      let resolve!: (result: ActionExecutionResult) => void;
      const result = new Promise<ActionExecutionResult>((r) => (resolve = r));
      this.pendingClose = { result, resolve, completed: false };
    }
    return this.pendingClose.result;
  }

  public init(): void {
    super.init();

    this.actionRegistry.register(this);
  }

  public dismissOnBackdrop(e: Event) {
    const el = e.target as HTMLElement;
    if (el.classList.contains("popup-backdrop")) {
      this.dismiss();
    }
  }

  public dismiss(value?: { emitValue: string; emitData: any }) {
    this.isOpen.set(false);
  }

  public override onEmittedValue(event: RowEmitEvent) {
    super.onEmittedValue(event);

    if (this.pendingClose && event.emitValue === "completed") {
      this.pendingClose.completed = true;
    }

    if (
      ["completed", "uncompleted"].includes(event.emitValue) ||
      (this.pendingClose && event.emitValue === "cancelled")
    ) {
      this.dismiss(event);
    }
  }

  public onDidDismiss(): void {
    this.isOpen.set(false);
    this.endWait(this.pendingClose?.completed ? undefined : "cancelled");
  }

  private endWait(result: ActionExecutionResult): void {
    this.pendingClose?.resolve(result);
    this.pendingClose = undefined;
  }

  public override ngOnDestroy(): void {
    this.endWait("cancelled");
    if (this.actionRegistry.has(this.name()) && this.actionRegistry.get(this.name()) === this) {
      this.actionRegistry.unregister(this.name());
    }
    super.ngOnDestroy();
  }
}
