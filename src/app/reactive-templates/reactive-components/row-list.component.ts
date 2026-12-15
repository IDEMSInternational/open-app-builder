import { NgComponentOutlet } from "@angular/common";
import { Component, computed, inject, input, output, Type } from "@angular/core";
import { FlowTypes } from "packages/data-models";
import { REACTIVE_COMPONENT_MAP } from "./components";
import { DebugService } from "../services/debug.service";
import { RowDebuggerComponent } from "./debug/row-debugger/row-debugger.component";
import { RowBaseComponent, RowEmitEvent } from "./row-base.component";

/** Unknown row types already reported, so each is only logged once */
const warnedUnknownTypes = new Set<string>();

@Component({
  selector: "oab-row-list",
  template: `
    @for (row of renderableRows(); track i; let i = $index) {
      @let component = getComponent(row);
      @let outletInputs = getOutletInputs(row, i);

      @if (debug.isEnabled()) {
        <oab-row-debugger>
          <ng-container *ngComponentOutlet="component; inputs: outletInputs" />
        </oab-row-debugger>
      } @else {
        <ng-container *ngComponentOutlet="component; inputs: outletInputs" />
      }
    }
  `,
  imports: [NgComponentOutlet, RowDebuggerComponent],
})
export class RowListComponent {
  public debug = inject(DebugService);

  public namespace = input("");
  public rows = input<FlowTypes.TemplateRow[]>([]);
  public emittedValue = output<RowEmitEvent>();

  /** Rows with a known component type. Rows of unknown type are skipped (with a single warning per type) */
  public readonly renderableRows = computed(() =>
    this.rows().filter((row) => {
      if (row.type in REACTIVE_COMPONENT_MAP) return true;
      if (!warnedUnknownTypes.has(row.type)) {
        warnedUnknownTypes.add(row.type);
        console.warn(
          `[RowListComponent] Unknown row type "${row.type}" (row "${row.name}"), rows of this type will be ignored`
        );
      }
      return false;
    })
  );

  public readonly initialised = computed(() => {
    // Initially zero rows will be reported we will
    // assume that a list with no rows is not initialised
    if (this.renderableRows().length === 0) {
      return false;
    }

    return this.rowsInitialised.size === this.renderableRows().length;
  });

  private rowsInitialised = new Set<number>();

  public getOutletInputs(row: FlowTypes.TemplateRow, index: number) {
    return {
      row,
      namespace: this.namespace(),
      onInitialised: this.onRowInit(index),
      onEmit: (event: RowEmitEvent) => this.onEmittedValue(event),
    };
  }

  public onEmittedValue(event: RowEmitEvent) {
    this.emittedValue.emit(event);
  }

  public getComponent(row: FlowTypes.TemplateRow): Type<RowBaseComponent<any>> {
    return REACTIVE_COMPONENT_MAP[row.type as keyof typeof REACTIVE_COMPONENT_MAP] as Type<
      RowBaseComponent<any>
    >;
  }

  /* 
    Each row will call this method when it is finished initialising.
    This allows us to override child variables after all rows are initialised.
    So that override values take precedence.

    Ideally this would be done by computing a signal 'initialised' field on each RowBaseComponent
    however it's not easy to do that with ngComponentOutlet.

    An alternative solution could be to create a 'RowHost' directive to expose the RowBaseComponent
  */
  public onRowInit(index: number) {
    this.rowsInitialised.add(index);
  }
}
