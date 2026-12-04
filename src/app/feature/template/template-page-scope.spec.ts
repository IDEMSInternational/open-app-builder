import { Component, EnvironmentInjector, inject, input, ViewContainerRef } from "@angular/core";
import { ComponentFixture, fakeAsync, flushMicrotasks, TestBed } from "@angular/core/testing";
import { ActivatedRoute, Router } from "@angular/router";
import { By } from "@angular/platform-browser";
import { FlowTypes } from "packages/data-models";
import { EMPTY, of } from "rxjs";
import { createReactiveComponentRef } from "src/app/reactive-templates/reactive-components/reactive-component-host";
import { REACTIVE_COMPONENT_MAP } from "src/app/reactive-templates/reactive-components/components";
import { ReactiveTemplateComponent } from "src/app/reactive-templates/reactive-template/reactive-template.component";
import { ActionRegistry } from "src/app/reactive-templates/services/action.registry";
import { ActionService } from "src/app/reactive-templates/services/action.service";
import { SetGlobalActionService } from "src/app/reactive-templates/services/actions/set-global.action";
import { DebugService } from "src/app/reactive-templates/services/debug.service";
import { EvaluationService } from "src/app/reactive-templates/services/evaluation.service";
import { NavigationService } from "src/app/reactive-templates/services/navigation.service";
import { RowRegistry } from "src/app/reactive-templates/services/row.registry";
import { VariableStore } from "src/app/reactive-templates/stores/variable-store";
import { TemplateActionRegistry } from "src/app/shared/components/template/services/instance/template-action.registry";
import { TemplateMetadataService } from "src/app/shared/components/template/services/template-metadata.service";
import { TemplateLifecycleService } from "src/app/shared/components/template/services/template-lifecycle.service";
import { TemplateService } from "src/app/shared/components/template/services/template.service";
import { AppConfigService } from "src/app/shared/services/app-config/app-config.service";
import { AppDataService } from "src/app/shared/services/data/app-data.service";
import { AnalyticsService } from "src/app/shared/services/analytics";
import { DeploymentService } from "src/app/shared/services/deployment/deployment.service";
import { SettingsService } from "src/app/shared/services/settings.service";
import { DynamicDataService } from "src/app/shared/services/dynamic-data/dynamic-data.service";
import { TemplateTranslateService } from "src/app/shared/components/template/services/template-translate.service";
import { Config, IonicModule, IonRouterOutlet } from "@ionic/angular";
import { TemplatePage } from "./template.page";

@Component({ selector: "scope-probe", template: "" })
class ScopeProbeComponent {
  row = input<FlowTypes.TemplateRow>();
  namespace = input("");
  store = inject(VariableStore);
  viewContainer = inject(ViewContainerRef);
}

describe("reactive template page scope", () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      declarations: [TemplatePage],
      imports: [
        ScopeProbeComponent,
        ReactiveTemplateComponent,
        IonicModule.forRoot({ animated: false }),
      ],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { params: { templateName: "test" } } } },
        {
          provide: Router,
          useValue: {
            events: EMPTY,
            url: "/template/test",
            navigate: jasmine.createSpy().and.resolveTo(true),
          },
        },
        { provide: DebugService, useValue: { isEnabled: () => false } },
        { provide: TemplateMetadataService, useValue: { templateName: () => "test" } },
        {
          provide: TemplateLifecycleService,
          useValue: jasmine.createSpyObj("TemplateLifecycleService", [
            "setActivePage",
            "clearActivePage",
          ]),
        },
        { provide: AppDataService, useValue: {} },
        {
          provide: AppConfigService,
          useValue: {
            appConfig: () => ({ APP_HEADER_DEFAULTS: { collapse: false } }),
            changesWithInitialValue$: of({ APP_HEADER_DEFAULTS: { collapse: false } }),
          },
        },
        { provide: DeploymentService, useValue: { config: { useReactiveTemplates: true } } },
        { provide: SetGlobalActionService, useValue: {} },
        { provide: SettingsService, useValue: {} },
        { provide: AnalyticsService, useValue: {} },
        { provide: DynamicDataService, useValue: {} },
        { provide: TemplateTranslateService, useValue: { languageDirection: () => "ltr" } },
      ],
    });
    TestBed.overrideComponent(TemplatePage, { set: { template: "<scope-probe />" } });
  });

  it("does not initialise reactive navigation for legacy pages", () => {
    TestBed.overrideProvider(DeploymentService, {
      useValue: { config: { useReactiveTemplates: false } },
    });
    const createNavigation = jasmine
      .createSpy("create reactive navigation")
      .and.throwError("Legacy pages must not initialise reactive navigation");
    TestBed.overrideComponent(TemplatePage, {
      add: { providers: [{ provide: NavigationService, useFactory: createNavigation }] },
    });

    const fixture = createPage();
    fixture.componentInstance.ionViewDidEnter();
    fixture.componentInstance.ionViewWillLeave();
    fixture.destroy();

    expect(createNavigation).not.toHaveBeenCalled();
  });

  it("isolates page locals and reactive dependencies but shares global and system values", () => {
    const first = createPage().debugElement.injector;
    const second = createPage().debugElement.injector;
    const firstStore = first.get(VariableStore);
    const secondStore = second.get(VariableStore);
    const firstEvaluation = first.get(EvaluationService);
    const secondEvaluation = second.get(EvaluationService);
    const local = { type: "local" as const, name: "child.grandchild.answer" };
    const global = { type: "global" as const, name: "page_scope_test_global" };
    const system = { type: "system" as const, name: "page_scope_test_system" };
    const observed: unknown[] = [];

    const subscription = secondStore
      .watchMultiple(
        secondEvaluation.getDependencies("local.child.grandchild.answer", "", "script")
      )
      .subscribe((values) => observed.push(values[local.name]));

    firstStore.set(local, "first");
    expect(secondStore.get(local)).toBeUndefined();
    expect(observed).toEqual([undefined]);

    secondStore.set(local, "second");
    expect(firstEvaluation.evaluateExpression("local.child.grandchild.answer", "", "script")).toBe(
      "first"
    );
    expect(secondEvaluation.evaluateExpression("local.child.grandchild.answer", "", "script")).toBe(
      "second"
    );
    expect(observed).toEqual([undefined, "second"]);

    firstStore.set(global, "shared global");
    firstStore.set(system, "shared system");
    expect(secondStore.get(global)).toBe("shared global");
    expect(secondStore.get(system)).toBe("shared system");
    subscription.unsubscribe();
  });

  it("uses the page scope for dynamically created rows", () => {
    const fixture = createPage();
    const page = fixture.debugElement.injector;
    const nested = fixture.debugElement.query(By.directive(ScopeProbeComponent)).componentInstance;
    expect(nested.store).toBe(page.get(VariableStore));

    const component = createReactiveComponentRef(
      ScopeProbeComponent,
      TestBed.inject(EnvironmentInjector),
      page,
      { type: "text", name: "probe", value: "", _nested_name: "probe" },
      "loop.0"
    );

    expect(component.instance.store).toBe(page.get(VariableStore));
    component.destroy();
  });

  it("keeps nested template values visible to their parent within a page", async () => {
    TestBed.overrideComponent(TemplatePage, {
      set: { template: '<oab-reactive-template [templateName]="templateName" />' },
    });
    const templateService = jasmine.createSpyObj("TemplateService", ["getTemplateByName"]);
    templateService.getTemplateByName.and.callFake(async (name: string) =>
      name === "test"
        ? {
            rows: [
              { type: "template", name: "child", _nested_name: "child", value: "nested", rows: [] },
              {
                type: "set_variable",
                name: "parentValue",
                _nested_name: "parentValue",
                value: "@local.child.childValue",
              },
            ],
          }
        : {
            rows: [
              {
                type: "set_variable",
                name: "childValue",
                _nested_name: "childValue",
                value: "initial",
              },
            ],
          }
    );
    TestBed.overrideProvider(TemplateService, { useValue: templateService });

    const fixture = createPage();
    for (let i = 0; i < 4; i++) {
      await fixture.whenStable();
      fixture.detectChanges();
    }

    const registry = fixture.debugElement.injector.get(RowRegistry);
    const store = fixture.debugElement.injector.get(VariableStore);
    expect(store.get({ type: "local", name: "parentValue" })).toBe("initial");

    await registry.get("child.childValue").setExpression("updated");
    await fixture.whenStable();
    expect(store.get({ type: "local", name: "parentValue" })).toBe("updated");
  });

  it("dispatches local actions to the calling page's registries", async () => {
    const first = createPage().debugElement.injector;
    const second = createPage().debugElement.injector;
    const row = jasmine.createSpyObj("row", ["row"]);
    row.row.and.returnValue({
      name: "button",
      action_list: [{ trigger: "click", action_id: "set_local", args: ["answer", "changed"] }],
    });
    const firstAnswer = jasmine.createSpyObj("answer", ["name", "setExpression"]);
    const secondAnswer = jasmine.createSpyObj("answer", ["name", "setExpression"]);
    firstAnswer.name.and.returnValue("answer");
    secondAnswer.name.and.returnValue("answer");
    first.get(RowRegistry).register(firstAnswer);
    second.get(RowRegistry).register(secondAnswer);

    await first.get(ActionService).handleActions(row, "click", "");

    expect(firstAnswer.setExpression).toHaveBeenCalledWith("changed");
    expect(secondAnswer.setExpression).not.toHaveBeenCalled();
    expect(first.get(ActionRegistry)).not.toBe(second.get(ActionRegistry));
    expect(first.get(RowRegistry)).not.toBe(second.get(RowRegistry));

    const customHandler = jasmine.createSpy("customHandler").and.resolveTo();
    TestBed.inject(TemplateActionRegistry).register({ set_local: customHandler }, true);
    await first.get(ActionService).handleActions(row, "click", "");
    expect(customHandler).toHaveBeenCalled();
  });

  it("isolates leave handlers by page and unregisters them when the row is destroyed", async () => {
    const first = createPage().debugElement.injector;
    const second = createPage().debugElement.injector;
    const firstNavigation = first.get(NavigationService);
    const secondNavigation = second.get(NavigationService);
    const router = TestBed.inject(Router);
    const action = spyOn(REACTIVE_COMPONENT_MAP.update.prototype, "execute").and.callFake(
      async function (): Promise<any> {
        await Promise.resolve();
        return "cancelled";
      }
    );
    const leave = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.on_leave,
      TestBed.inject(EnvironmentInjector),
      first,
      {
        type: "on_leave",
        name: "leave",
        value: "",
        _nested_name: "leave",
        rows: [{ type: "update", name: "check", value: "", _nested_name: "check" }],
      },
      ""
    );
    leave.changeDetectorRef.detectChanges();

    expect(firstNavigation).not.toBe(secondNavigation);
    await secondNavigation.navigate(["/other"]);
    expect(action).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledTimes(1);

    await firstNavigation.navigate(["/blocked"]);
    expect(action).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledTimes(1);

    leave.destroy();
    await firstNavigation.navigate(["/allowed"]);
    expect(router.navigate).toHaveBeenCalledTimes(2);
  });

  it("runs eligible leave actions in order and stops when an action cancels", async () => {
    const page = createPage().debugElement.injector;
    const navigation = page.get(NavigationService);
    const router = TestBed.inject(Router);
    const executed: string[] = [];
    let cancel = true;
    spyOn(REACTIVE_COMPONENT_MAP.update.prototype, "execute").and.callFake(
      async function (): Promise<any> {
        executed.push(this.row().name);
        return cancel && this.row().name === "cancel" ? "cancelled" : undefined;
      }
    );
    const leave = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.on_leave,
      TestBed.inject(EnvironmentInjector),
      page,
      {
        type: "on_leave",
        name: "leave",
        value: "",
        _nested_name: "leave",
        rows: [
          { type: "update", name: "skipped", value: "", condition: false, _nested_name: "skipped" },
          { type: "update", name: "continue", value: "", _nested_name: "continue" },
          { type: "update", name: "cancel", value: "", _nested_name: "cancel" },
          { type: "update", name: "later", value: "", _nested_name: "later" },
        ],
      },
      ""
    );
    leave.changeDetectorRef.detectChanges();

    await navigation.navigate(["/blocked"]);
    expect(executed).toEqual(["continue", "cancel"]);
    expect(router.navigate).not.toHaveBeenCalled();

    cancel = false;
    await navigation.navigate(["/allowed"]);
    expect(executed).toEqual(["continue", "cancel", "continue", "cancel", "later"]);
    expect(router.navigate).toHaveBeenCalledWith(["/allowed"], jasmine.anything());

    leave.instance.condition.set(false);
    await navigation.navigate(["/disabled"]);
    expect(executed).toEqual(["continue", "cancel", "continue", "cancel", "later"]);
    expect(router.navigate).toHaveBeenCalledWith(["/disabled"], jasmine.anything());
    leave.destroy();
  });

  it("waits for a set_global to save its value before the next leave action", async () => {
    const page = createPage().debugElement.injector;
    const navigation = page.get(NavigationService);
    const store = page.get(VariableStore);
    const global = { type: "global" as const, name: "page_scope_test_leaving" };
    store.set(global, "no");
    const executed: string[] = [];
    spyOn(REACTIVE_COMPONENT_MAP.update.prototype, "execute").and.callFake(
      async function (): Promise<any> {
        executed.push(this.row().name);
      }
    );
    const leave = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.on_leave,
      TestBed.inject(EnvironmentInjector),
      page,
      {
        type: "on_leave",
        name: "leave",
        value: "",
        _nested_name: "leave",
        rows: [
          { type: "set_global", name: global.name, value: "yes", _nested_name: global.name },
          {
            type: "update",
            name: "after",
            value: "",
            condition: `global.${global.name} === "yes"`,
            _nested_name: "after",
          },
        ],
      },
      ""
    );
    leave.changeDetectorRef.detectChanges();

    try {
      await navigation.navigate(["/next"]);
      expect(executed).toEqual(["after"]);
    } finally {
      store.set(global, undefined);
      leave.destroy();
    }
  });

  it("ignores an on_leave row inside an action group", async () => {
    const page = createPage().debugElement.injector;
    const executed: string[] = [];
    spyOn(REACTIVE_COMPONENT_MAP.update.prototype, "execute").and.callFake(
      async function (): Promise<any> {
        executed.push(this.row().name);
      }
    );
    const group = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.action,
      TestBed.inject(EnvironmentInjector),
      page,
      {
        type: "action",
        name: "group",
        value: "",
        _nested_name: "group",
        rows: [
          {
            type: "on_leave",
            name: "leave",
            value: "",
            _nested_name: "leave",
            rows: [{ type: "update", name: "check", value: "", _nested_name: "check" }],
          },
          { type: "update", name: "after", value: "", _nested_name: "after" },
        ],
      },
      ""
    );
    group.instance.init();

    try {
      expect(await group.instance.execute()).toBeUndefined();
      expect(executed).toEqual(["after"]);
    } finally {
      group.destroy();
    }
  });

  it("runs leave handlers in order and logs a failing one without blocking navigation", async () => {
    const navigation = createPage().debugElement.injector.get(NavigationService);
    const router = TestBed.inject(Router);
    const error = spyOn(console, "error");
    const calls: string[] = [];
    navigation.registerLeaveHandler(async () => {
      await Promise.resolve();
      calls.push("first");
      return true;
    });
    navigation.registerLeaveHandler(async () => {
      calls.push("second");
      throw new Error("leave failed");
    });
    navigation.registerLeaveHandler(async () => {
      calls.push("third");
      return true;
    });

    expect(await navigation.navigate(["/allowed"])).toBeUndefined();
    expect(calls).toEqual(["first", "second", "third"]);
    expect(error).toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledOnceWith(["/allowed"], jasmine.anything());
  });

  it("shares a pending leave check and skips nav rows until it ends", async () => {
    const fixture = createPage();
    const navigation = fixture.debugElement.injector.get(NavigationService);
    const warning = spyOn(console, "warn");
    let resolve: (allowed: boolean) => void;
    const handler = jasmine
      .createSpy("leave")
      .and.callFake(() => new Promise<boolean>((done) => (resolve = done)));
    navigation.registerLeaveHandler(handler);

    const first = fixture.componentInstance.canLeave();
    const second = fixture.componentInstance.canLeave();
    // Skipped rather than cancelled, so the actions after the nav row still run
    expect(await navigation.navigate(["/ignored"])).toBeUndefined();
    expect(warning).toHaveBeenCalled();
    expect(handler).toHaveBeenCalledTimes(1);

    resolve!(false);
    expect(await first).toBeFalse();
    expect(await second).toBeFalse();
    handler.and.resolveTo(true);
    expect(await fixture.componentInstance.canLeave()).toBeTrue();
    expect(handler).toHaveBeenCalledTimes(2);
    expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
  });

  it("only updates nav parameters after all leave actions allow navigation", async () => {
    const page = createPage().debugElement.injector;
    const navigation = page.get(NavigationService);
    const router = TestBed.inject(Router);
    const key = "navParam_/template/destination_answer";
    sessionStorage.setItem(key, "old");
    const unregister = navigation.registerLeaveHandler(async () => false);
    const nav = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.nav,
      TestBed.inject(EnvironmentInjector),
      page,
      {
        type: "nav",
        name: "nav",
        value: "destination",
        _nested_name: "nav",
        rows: [{ type: "set_variable", name: "answer", value: "new", _nested_name: "answer" }],
      },
      ""
    );
    nav.instance.init();

    try {
      expect(await nav.instance.execute()).toBe("cancelled");
      expect(router.navigate).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(key)).toBe("old");

      unregister();
      expect(await nav.instance.execute()).toBeUndefined();
      expect(router.navigate).toHaveBeenCalledWith(["/template/destination"], jasmine.anything());
      expect(sessionStorage.getItem(key)).toBe("new");
    } finally {
      nav.destroy();
      sessionStorage.removeItem(key);
    }
  });

  it("only cancels the actions after a nav row when a leave action keeps the user on the page", async () => {
    const page = createPage().debugElement.injector;
    const router = TestBed.inject(Router);
    const nav = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.nav,
      TestBed.inject(EnvironmentInjector),
      page,
      { type: "nav", name: "nav", value: "test", _nested_name: "nav" },
      ""
    );
    nav.instance.init();

    try {
      // e.g. the current page, or a navigation another one replaced
      (router.navigate as jasmine.Spy).and.resolveTo(false);
      expect(await nav.instance.execute()).toBeUndefined();
      expect(router.navigate).toHaveBeenCalledTimes(1);

      page.get(NavigationService).registerLeaveHandler(async () => false);
      expect(await nav.instance.execute()).toBe("cancelled");
      expect(router.navigate).toHaveBeenCalledTimes(1);
    } finally {
      nav.destroy();
    }
  });

  it("evaluates nav parameters when the nav row runs, before leave actions", async () => {
    const page = createPage().debugElement.injector;
    const navigation = page.get(NavigationService);
    const store = page.get(VariableStore);
    const source = { type: "local" as const, name: "source" };
    const key = "navParam_/template/destination_answer";
    store.set(source, "before");
    navigation.registerLeaveHandler(async () => {
      store.set(source, "after");
      return true;
    });
    const nav = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.nav,
      TestBed.inject(EnvironmentInjector),
      page,
      {
        type: "nav",
        name: "nav",
        value: "destination",
        _nested_name: "nav",
        rows: [
          {
            type: "set_variable",
            name: "answer",
            value: "${local.source}",
            _nested_name: "answer",
          },
        ],
      },
      ""
    );
    nav.instance.init();

    try {
      await nav.instance.execute();
      expect(sessionStorage.getItem(key)).toBe("before");
    } finally {
      nav.destroy();
      sessionStorage.removeItem(key);
    }
  });

  it("turns iOS swipe-back off while an on_leave row on the shown page can block", () => {
    const outlet = stubRouterOutlet();
    const fixture = createPage();
    const page = fixture.componentInstance;
    const leave = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.on_leave,
      TestBed.inject(EnvironmentInjector),
      fixture.debugElement.injector,
      { type: "on_leave", name: "leave", value: "", _nested_name: "leave", rows: [] },
      ""
    );
    leave.changeDetectorRef.detectChanges();

    try {
      expect(outlet.swipeGesture).toBeUndefined();
      page.ionViewDidEnter();
      expect(outlet.swipeGesture).toBeFalse();

      leave.instance.condition.set(false);
      fixture.detectChanges();
      expect(outlet.swipeGesture).toBeTrue();
      leave.instance.condition.set(true);
      fixture.detectChanges();
      expect(outlet.swipeGesture).toBeFalse();

      page.ionViewWillLeave();
      expect(outlet.swipeGesture).toBeTrue();
      page.ionViewDidEnter();
      leave.destroy();
      expect(outlet.swipeGesture).toBeTrue();
    } finally {
      leave.destroy();
      fixture.destroy();
    }
  });

  it("lets the shown page decide iOS swipe-back when moving between pages", () => {
    const outlet = stubRouterOutlet();
    const [first, second, plain] = [createPage(), createPage(), createPage()];
    const block = async () => false;
    first.debugElement.injector.get(NavigationService).registerLeaveHandler(block);
    const unregisterSecond = second.debugElement.injector
      .get(NavigationService)
      .registerLeaveHandler(block);

    first.componentInstance.ionViewDidEnter();
    expect(outlet.swipeGesture).toBeFalse();

    // Ionic fires the leaving page's WillLeave before the entering page's DidEnter
    first.componentInstance.ionViewWillLeave();
    second.componentInstance.ionViewDidEnter();
    expect(outlet.swipeGesture).toBeFalse();

    // Back again, after which the second page is destroyed
    second.componentInstance.ionViewWillLeave();
    first.componentInstance.ionViewDidEnter();
    unregisterSecond();
    second.detectChanges();
    expect(outlet.swipeGesture).toBeFalse();

    first.componentInstance.ionViewWillLeave();
    plain.componentInstance.ionViewDidEnter();
    expect(outlet.swipeGesture).toBeTrue();
  });

  it("does not deadlock if a leave action attempts another navigation", async () => {
    const navigation = createPage().debugElement.injector.get(NavigationService);
    const router = TestBed.inject(Router);
    const warning = spyOn(console, "warn");
    navigation.registerLeaveHandler(async () => {
      await navigation.navigate(["/nested"]);
      return false;
    });

    await navigation.navigate(["/first"]);
    expect(warning).toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("renders a confirmation popup and waits for stay or leave", async () => {
    const fixture = createPage();
    const page = fixture.debugElement.injector;
    const host: ScopeProbeComponent = fixture.debugElement.query(
      By.directive(ScopeProbeComponent)
    ).componentInstance;
    const leave = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.on_leave,
      TestBed.inject(EnvironmentInjector),
      page,
      {
        type: "on_leave",
        name: "leave",
        value: "",
        _nested_name: "leave",
        rows: [
          {
            type: "popup",
            name: "confirm",
            value: "",
            _nested_name: "confirm",
            rows: [
              {
                type: "button",
                name: "stay",
                value: "Stay",
                _nested_name: "stay",
                action_list: [{ trigger: "click", action_id: "emit", args: ["cancelled"] }],
              },
              {
                type: "button",
                name: "go",
                value: "Leave",
                _nested_name: "go",
                action_list: [{ trigger: "click", action_id: "emit", args: ["completed"] }],
              },
            ],
          },
        ],
      },
      ""
    );
    host.viewContainer.insert(leave.hostView);
    fixture.detectChanges();
    const navigation = page.get(NavigationService);
    const router = TestBed.inject(Router);

    try {
      const first = navigation.navigate(["/first"]);
      const duplicate = navigation.navigate(["/second"]);
      await duplicate;
      const stay = await waitForElement('[data-test="stay"]', () => fixture.detectChanges());
      expect(router.navigate).not.toHaveBeenCalled();
      stay.click();
      fixture.detectChanges();
      await first;
      expect(router.navigate).not.toHaveBeenCalled();

      const next = navigation.navigate(["/next"]);
      const go = await waitForElement('[data-test="go"]', () => fixture.detectChanges());
      go.click();
      fixture.detectChanges();
      await next;
      expect(router.navigate).toHaveBeenCalledOnceWith(["/next"], jasmine.anything());

      const closeAttempt = navigation.navigate(["/close"]);
      await waitForElement('[data-test="stay"]', () => fixture.detectChanges());
      const close = await waitForElement("ion-modal .close-button", () => fixture.detectChanges());
      close.click();
      fixture.detectChanges();
      await closeAttempt;
      expect(router.navigate).toHaveBeenCalledTimes(1);

      const backdropAttempt = navigation.navigate(["/backdrop"]);
      await waitForElement('[data-test="stay"]', () => fixture.detectChanges());
      const modal = document.querySelector<HTMLIonModalElement>("ion-modal");
      expect(modal).not.toBeNull();
      await modal!.dismiss(undefined, "backdrop");
      fixture.detectChanges();
      await backdropAttempt;
      expect(router.navigate).toHaveBeenCalledTimes(1);

      const destroyedAttempt = navigation.navigate(["/destroyed"]);
      await waitForElement('[data-test="stay"]', () => fixture.detectChanges());
      leave.destroy();
      await destroyedAttempt;
      expect(router.navigate).toHaveBeenCalledTimes(1);
    } finally {
      leave.destroy();
      fixture.destroy();
    }
  });

  for (const wrapper of ["reference", "group", "loop"] as const) {
    it(`preserves rendered popup cancellation through an action ${wrapper}`, fakeAsync(() => {
      const fixture = createPage();
      const page = fixture.debugElement.injector;
      const host: ScopeProbeComponent = fixture.debugElement.query(
        By.directive(ScopeProbeComponent)
      ).componentInstance;
      const navigation = page.get(NavigationService);
      const router = TestBed.inject(Router);
      const executed: string[] = [];
      spyOn(REACTIVE_COMPONENT_MAP.update.prototype, "execute").and.callFake(async function () {
        executed.push(this.row().name);
      });
      const popup = createReactiveComponentRef(
        REACTIVE_COMPONENT_MAP.popup,
        TestBed.inject(EnvironmentInjector),
        page,
        { type: "popup", name: "confirm", value: "", _nested_name: "confirm" },
        ""
      );
      const onEmit = jasmine.createSpy("rendered popup event handler");
      popup.setInput("onEmit", onEmit);
      host.viewContainer.insert(popup.hostView);
      fixture.detectChanges();

      const reference: FlowTypes.TemplateRow = {
        type: "action",
        name: "reference",
        value: "confirm",
        _nested_name: "reference",
      };
      const after = (name: string): FlowTypes.TemplateRow => ({
        type: "update",
        name,
        value: "",
        _nested_name: name,
      });
      const children: FlowTypes.TemplateRow[] =
        wrapper === "reference"
          ? [reference]
          : [
              {
                type: "action",
                name: "group",
                value: "",
                _nested_name: "group",
                rows: [
                  ...(wrapper === "group"
                    ? [reference]
                    : [
                        {
                          type: "loop" as const,
                          name: "loop",
                          value: "[1, 2]",
                          _nested_name: "loop",
                          rows: [reference, after("afterIteration")],
                        },
                      ]),
                  after("afterGroup"),
                ],
              },
            ];
      const leave = createReactiveComponentRef(
        REACTIVE_COMPONENT_MAP.on_leave,
        TestBed.inject(EnvironmentInjector),
        page,
        {
          type: "on_leave",
          name: "leave",
          value: "",
          _nested_name: "leave",
          rows: [...children, after("afterLeave")],
        },
        ""
      );
      leave.changeDetectorRef.detectChanges();

      try {
        void navigation.navigate(["/stay"]);
        flushMicrotasks();
        expect(popup.instance.isOpen()).toBeTrue();
        popup.instance.onEmittedValue({ emitValue: "cancelled", emitData: undefined });
        popup.instance.onDidDismiss();
        flushMicrotasks();
        expect(onEmit).toHaveBeenCalledWith({ emitValue: "cancelled", emitData: undefined });
        expect(executed).toEqual([]);
        expect(popup.instance.isOpen()).toBeFalse();
        expect(router.navigate).not.toHaveBeenCalled();

        void navigation.navigate(["/dismiss"]);
        flushMicrotasks();
        expect(popup.instance.isOpen()).toBeTrue();
        popup.instance.dismiss();
        popup.instance.onDidDismiss();
        flushMicrotasks();
        expect(executed).toEqual([]);
        expect(popup.instance.isOpen()).toBeFalse();
        expect(router.navigate).not.toHaveBeenCalled();

        void navigation.navigate(["/leave"]);
        flushMicrotasks();
        for (let i = 0; i < (wrapper === "loop" ? 2 : 1); i++) {
          expect(popup.instance.isOpen()).toBeTrue();
          popup.instance.onEmittedValue({ emitValue: "completed", emitData: undefined });
          popup.instance.onDidDismiss();
          flushMicrotasks();
        }
        expect(executed).toEqual([
          ...(wrapper === "loop" ? ["afterIteration", "afterIteration"] : []),
          ...(wrapper !== "reference" ? ["afterGroup"] : []),
          "afterLeave",
        ]);
        expect(router.navigate).toHaveBeenCalledOnceWith(["/leave"], jasmine.anything());
      } finally {
        leave.destroy();
        fixture.destroy();
      }
    }));
  }

  it("only waits for a popup to close when asked to", async () => {
    const fixture = createPage();
    const popup = renderPopup(fixture);
    const onEmit = jasmine.createSpy("popup event handler");
    popup.setInput("onEmit", onEmit);
    const wait = () => popup.instance.execute(undefined, { waitForPopups: true });

    try {
      expect(await popup.instance.execute()).toBeUndefined();
      expect(popup.instance.isOpen()).toBeTrue();
      popup.instance.onDidDismiss();

      let settled = false;
      const left = wait().finally(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBeFalse();
      popup.instance.onEmittedValue({ emitValue: "completed", emitData: undefined });
      expect(popup.instance.isOpen()).toBeFalse();
      popup.instance.onDidDismiss();
      expect(await left).toBeUndefined();

      const stayed = wait();
      popup.instance.onEmittedValue({ emitValue: "cancelled", emitData: undefined });
      expect(popup.instance.isOpen()).toBeFalse();
      popup.instance.onDidDismiss();
      expect(await stayed).toBe("cancelled");

      const closed = wait();
      popup.instance.dismiss();
      popup.instance.onDidDismiss();
      expect(await closed).toBe("cancelled");
      expect(onEmit.calls.allArgs()).toEqual([
        [{ emitValue: "completed", emitData: undefined }],
        [{ emitValue: "cancelled", emitData: undefined }],
      ]);

      const destroyed = wait();
      popup.destroy();
      expect(await destroyed).toBe("cancelled");
    } finally {
      popup.destroy();
      fixture.destroy();
    }
  });

  it("only waits for a rendered popup, even one whose row is hidden", async () => {
    const fixture = createPage();
    const detached = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.popup,
      TestBed.inject(EnvironmentInjector),
      fixture.debugElement.injector,
      { type: "popup", name: "detached", value: "", _nested_name: "detached" },
      ""
    );
    detached.instance.init();
    const hidden = renderPopup(fixture, {
      name: "hidden",
      _nested_name: "hidden",
      condition: false,
    });

    try {
      expect(await detached.instance.execute(undefined, { waitForPopups: true })).toBeUndefined();

      // Ionic moves an open modal to the app root, so it shows although its row is hidden
      let settled = false;
      const closed = hidden.instance
        .execute(undefined, { waitForPopups: true })
        .finally(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBeFalse();
      hidden.instance.dismiss();
      hidden.instance.onDidDismiss();
      expect(await closed).toBe("cancelled");
    } finally {
      detached.destroy();
      hidden.destroy();
      fixture.destroy();
    }
  });

  it("runs the rest of an action group while its popup is open", async () => {
    const fixture = createPage();
    const popup = renderPopup(fixture);
    const executed: string[] = [];
    spyOn(REACTIVE_COMPONENT_MAP.update.prototype, "execute").and.callFake(async function () {
      executed.push(this.row().name);
    });
    const group = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.action,
      TestBed.inject(EnvironmentInjector),
      fixture.debugElement.injector,
      {
        type: "action",
        name: "group",
        value: "",
        _nested_name: "group",
        rows: [
          { type: "action", name: "open", value: "confirm", _nested_name: "open" },
          { type: "update", name: "after", value: "", _nested_name: "after" },
        ],
      },
      ""
    );
    group.instance.init();

    try {
      expect(await group.instance.execute()).toBeUndefined();
      expect(popup.instance.isOpen()).toBeTrue();
      expect(executed).toEqual(["after"]);
    } finally {
      group.destroy();
      popup.destroy();
      fixture.destroy();
    }
  });

  it("does not wait for a popup inside an action group when leaving", async () => {
    const fixture = createPage();
    const page = fixture.debugElement.injector;
    const navigation = page.get(NavigationService);
    const leave = createReactiveComponentRef(
      REACTIVE_COMPONENT_MAP.on_leave,
      TestBed.inject(EnvironmentInjector),
      page,
      {
        type: "on_leave",
        name: "leave",
        value: "",
        _nested_name: "leave",
        rows: [
          {
            type: "action",
            name: "group",
            value: "",
            _nested_name: "group",
            rows: [{ type: "popup", name: "inline", value: "", _nested_name: "inline" }],
          },
        ],
      },
      ""
    );
    leave.changeDetectorRef.detectChanges();

    try {
      await navigation.navigate(["/next"]);
      expect(TestBed.inject(Router).navigate).toHaveBeenCalledOnceWith(
        ["/next"],
        jasmine.anything()
      );
    } finally {
      leave.destroy();
      fixture.destroy();
    }
  });
});

function createPage() {
  const fixture = TestBed.createComponent(TemplatePage);
  fixture.detectChanges();
  return fixture;
}

/** One iOS router outlet shared by the pages created afterwards */
function stubRouterOutlet() {
  const outlet: { nativeEl: { mode: string }; swipeGesture?: boolean } = {
    nativeEl: { mode: "ios" },
  };
  TestBed.overrideComponent(TemplatePage, {
    add: {
      providers: [
        { provide: IonRouterOutlet, useValue: outlet },
        { provide: Config, useValue: { getBoolean: (_: string, fallback: boolean) => fallback } },
      ],
    },
  });
  return outlet;
}

/** Renders a popup on the page, named `confirm` unless overridden */
function renderPopup(
  fixture: ComponentFixture<TemplatePage>,
  row: Partial<FlowTypes.TemplateRow> = {}
) {
  const host: ScopeProbeComponent = fixture.debugElement.query(
    By.directive(ScopeProbeComponent)
  ).componentInstance;
  const popup = createReactiveComponentRef(
    REACTIVE_COMPONENT_MAP.popup,
    TestBed.inject(EnvironmentInjector),
    fixture.debugElement.injector,
    { type: "popup", name: "confirm", value: "", _nested_name: "confirm", ...row },
    ""
  );
  host.viewContainer.insert(popup.hostView);
  fixture.detectChanges();
  return popup;
}

async function waitForElement(selector: string, detectChanges: () => void): Promise<HTMLElement> {
  for (let i = 0; i < 100; i++) {
    detectChanges();
    const element = document.querySelector<HTMLElement>(selector);
    if (element) {
      return element;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${selector}`);
}
