import { CUSTOM_ELEMENTS_SCHEMA, Pipe, PipeTransform } from "@angular/core";
import { ComponentFixture, TestBed, waitForAsync } from "@angular/core/testing";

import { PlhLessonCtaComponent } from "./lesson-cta.component";

@Pipe({ name: "plhAsset", standalone: false })
class MockPlhAssetPipe implements PipeTransform {
  transform(value: string) {
    return value;
  }
}

describe("LessonCtaComponent", () => {
  let component: PlhLessonCtaComponent;
  let fixture: ComponentFixture<PlhLessonCtaComponent>;

  function setParams(parameter_list: Record<string, string> = {}) {
    fixture.componentRef.setInput("row", {
      type: "plh_lesson_cta",
      name: "lesson_cta",
      parameter_list,
    });
    fixture.detectChanges();
  }

  function getBadgeText() {
    return (fixture.nativeElement as HTMLElement).querySelector(".badge-text");
  }

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [PlhLessonCtaComponent, MockPlhAssetPipe],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();

    fixture = TestBed.createComponent(PlhLessonCtaComponent);
    component = fixture.componentInstance;
    setParams();
  }));

  it("should create", () => {
    expect(component).toBeTruthy();
  });

  it("should show the badge when it has text", () => {
    setParams({ badge_text: "Continue" });
    expect(getBadgeText()?.textContent).toContain("Continue");
  });

  it("should not show the badge when its text is empty", () => {
    setParams({ badge_text: "" });
    expect(getBadgeText()).toBeNull();
  });

  describe("pill at large text sizes", () => {
    afterEach(() => {
      document.documentElement.style.fontSize = "";
    });

    /** Sets the card width and the root font size, then waits for the resize observer */
    async function layout(width: number, rootFontSize = 16) {
      document.documentElement.style.fontSize = `${rootFontSize}px`;
      const host = fixture.nativeElement as HTMLElement;
      host.style.display = "block";
      host.style.width = `${width}px`;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }

    function isPill() {
      const container = (fixture.nativeElement as HTMLElement).querySelector(
        ".lesson-cta-container"
      );
      return container!.classList.contains("pill");
    }

    it("keeps the round button on a card wider than 280px at the default text size", async () => {
      await layout(400);
      expect(isPill()).toBeFalse();
    });

    it("makes the button a pill on a card narrower than 280px times the text scale", async () => {
      await layout(400, 24);
      expect(isPill()).toBeTrue();
    });

    it("limits the text scale to the largest supported (2)", async () => {
      await layout(600, 48);
      expect(isPill()).toBeFalse();
      await layout(500, 48);
      expect(isPill()).toBeTrue();
    });
  });
});
