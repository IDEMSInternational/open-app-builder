import { createEnvironmentInjector, EnvironmentInjector } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { ExtraOptions, ROUTER_CONFIGURATION, Router } from "@angular/router";
import { DeploymentService } from "src/app/shared/services/deployment/deployment.service";
import {
  canLeaveReactiveTemplatePage,
  NavigationService,
  provideReactiveTemplateNavigation,
} from "./navigation.service";

describe("reactive template navigation hooks", () => {
  const routerOptions: ExtraOptions = { anchorScrolling: "enabled", useHash: false };
  let currentNavigation: jasmine.Spy;

  beforeEach(() => {
    currentNavigation = jasmine.createSpy("currentNavigation").and.returnValue(null);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Router,
          useValue: { currentNavigation, navigate: jasmine.createSpy().and.resolveTo(true) },
        },
        { provide: DeploymentService, useValue: { config: { useReactiveTemplates: true } } },
        provideReactiveTemplateNavigation(routerOptions),
      ],
    });
  });

  function guard(page: Parameters<typeof canLeaveReactiveTemplatePage>[0]) {
    return TestBed.runInInjectionContext(() => canLeaveReactiveTemplatePage(page));
  }

  it("bypasses legacy pages without consulting the router or running leave actions", () => {
    const page = {
      useReactiveTemplates: false,
      canLeave: jasmine.createSpy().and.resolveTo(false),
    };

    expect(guard(page)).toBeTrue();
    expect(page.canLeave).not.toHaveBeenCalled();
    expect(TestBed.inject(Router).currentNavigation).not.toHaveBeenCalled();
  });

  it("allows navigation before a page is shown", () => {
    expect(guard(null)).toBeTrue();
  });

  for (const trigger of ["popstate", "imperative"] as const) {
    it(`waits for the page's leave check on ${trigger} navigation`, async () => {
      currentNavigation.and.returnValue({ trigger, extras: {} });
      const page = {
        useReactiveTemplates: true,
        canLeave: jasmine.createSpy().and.resolveTo(false),
      };

      expect(await guard(page)).toBeFalse();
      page.canLeave.and.resolveTo(true);
      expect(await guard(page)).toBeTrue();
      expect(page.canLeave).toHaveBeenCalledTimes(2);
      expect(page.canLeave).toHaveBeenCalledWith(undefined);
    });
  }

  it("only skips the leave check of the page whose nav row started the navigation", async () => {
    const [own, other] = [1, 2].map(() =>
      createEnvironmentInjector([NavigationService], TestBed.inject(EnvironmentInjector)).get(
        NavigationService
      )
    );
    const ownCheck = jasmine.createSpy("own leave check").and.resolveTo(true);
    const otherCheck = jasmine.createSpy("other leave check").and.resolveTo(false);
    own.registerLeaveHandler(ownCheck);
    other.registerLeaveHandler(otherCheck);

    await own.navigate(["/next"]);
    expect(ownCheck).toHaveBeenCalledTimes(1);
    const [, extras] = (TestBed.inject(Router).navigate as jasmine.Spy).calls.mostRecent().args;
    currentNavigation.and.returnValue({ trigger: "imperative", extras });

    const pageOf = (navigation: NavigationService) => ({
      useReactiveTemplates: true,
      canLeave: (info: unknown) => navigation.canLeave(info),
    });
    expect(await guard(pageOf(own))).toBeTrue();
    expect(ownCheck).toHaveBeenCalledTimes(1);
    expect(await guard(pageOf(other))).toBeFalse();
    expect(otherCheck).toHaveBeenCalledTimes(1);
  });

  it("restores cancelled history navigation only in reactive mode, preserving other router options", () => {
    expect(TestBed.inject(ROUTER_CONFIGURATION)).toEqual({
      ...routerOptions,
      canceledNavigationResolution: "computed",
    });
  });

  it("preserves the original router configuration in legacy mode", () => {
    TestBed.overrideProvider(DeploymentService, {
      useValue: { config: { useReactiveTemplates: false } },
    });

    expect(TestBed.inject(ROUTER_CONFIGURATION)).toBe(routerOptions);
  });
});
