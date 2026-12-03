import { computed, effect, inject, Injectable, Provider, signal, untracked } from "@angular/core";
import { ExtraOptions, ROUTER_CONFIGURATION, Router } from "@angular/router";
import { Config, IonRouterOutlet } from "@ionic/angular";
import { DeploymentService } from "src/app/shared/services/deployment/deployment.service";
import { ActionExecutionResult } from "./action.registry";

export function canLeaveReactiveTemplatePage(
  page: {
    useReactiveTemplates: boolean;
    canLeave(navigationInfo: unknown): Promise<boolean>;
  } | null
): boolean | Promise<boolean> {
  // No page yet when the app starts
  if (!page?.useReactiveTemplates) {
    return true;
  }
  return page.canLeave(inject(Router).currentNavigation()?.extras.info);
}

export function provideReactiveTemplateNavigation(routerOptions: ExtraOptions): Provider {
  return {
    provide: ROUTER_CONFIGURATION,
    useFactory: (): ExtraOptions =>
      inject(DeploymentService).config.useReactiveTemplates
        ? { ...routerOptions, canceledNavigationResolution: "computed" }
        : routerOptions,
  };
}

interface LeaveHandler {
  run: () => Promise<boolean>;
  /** Whether it can keep the user on the page */
  active: () => boolean;
}

@Injectable({ providedIn: "root" })
export class NavigationService {
  private readonly router = inject(Router);
  private readonly routerOutlet = inject(IonRouterOutlet, { optional: true });
  private readonly ionicConfig = inject(Config);
  /** Marks this service's navigations, whose leave check has already run */
  private readonly leaveChecked = Symbol("leave checked");
  private readonly leaveHandlers = signal<LeaveHandler[]>([]);
  private readonly canBlock = computed(() => this.leaveHandlers().some((h) => h.active()));
  private pendingCheck?: Promise<boolean>;
  private shown = false;
  private swipeBackOff = false;

  constructor() {
    // Follows on_leave conditions changing while the page is shown
    effect(() => {
      this.canBlock();
      untracked(() => this.updateSwipeBack());
    });
  }

  public registerLeaveHandler(
    run: () => Promise<boolean>,
    active: () => boolean = () => true
  ): () => void {
    const handler: LeaveHandler = { run, active };
    this.leaveHandlers.update((handlers) => [...handlers, handler]);
    this.updateSwipeBack();

    return () => {
      this.leaveHandlers.update((handlers) => handlers.filter((h) => h !== handler));
      this.updateSwipeBack();
    };
  }

  /** Runs the page's leave actions, then navigates; `cancelled` if one keeps the user on the page */
  public async navigate(
    commands: any[],
    beforeNavigate?: () => void
  ): Promise<ActionExecutionResult> {
    if (this.pendingCheck) {
      console.warn("[NavigationService] Ignoring navigation while a leave check is in progress");
      return;
    }
    if (!(await this.canLeave())) {
      return "cancelled";
    }
    beforeNavigate?.();
    await this.router.navigate(commands, { info: this.leaveChecked });
  }

  /** Runs the page's leave actions; a check started while one is pending shares its result */
  public canLeave(navigationInfo?: unknown): Promise<boolean> {
    if (navigationInfo === this.leaveChecked) {
      return Promise.resolve(true);
    }
    // Handlers start after the check is stored, so navigation they attempt is ignored
    this.pendingCheck ??= Promise.resolve()
      .then(() => this.runLeaveHandlers())
      .finally(() => {
        this.pendingCheck = undefined;
      });
    return this.pendingCheck;
  }

  /** Call when the page is shown and when it is hidden */
  public setShown(shown: boolean): void {
    this.shown = shown;
    this.updateSwipeBack();
  }

  private async runLeaveHandlers(): Promise<boolean> {
    for (const handler of this.leaveHandlers()) {
      // An earlier leave action may have removed it
      if (!this.leaveHandlers().includes(handler)) {
        continue;
      }
      try {
        if (!(await handler.run())) {
          return false;
        }
      } catch (error) {
        console.error("[NavigationService] Leave action failed", error);
      }
    }
    return true;
  }

  /** iOS swipe-back shows the previous page before leave actions run, so it's off while they can block */
  private updateSwipeBack(): void {
    const off = this.shown && this.canBlock();
    if (!this.routerOutlet || off === this.swipeBackOff) {
      return;
    }
    this.swipeBackOff = off;
    this.routerOutlet.swipeGesture =
      !off &&
      this.ionicConfig.getBoolean("swipeBackEnabled", this.routerOutlet.nativeEl.mode === "ios");
  }
}
