import { ComponentFixture, TestBed, waitForAsync } from "@angular/core/testing";
import { IonicModule } from "@ionic/angular";

import { TmplTextBoxComponent } from "./text-box.component";
import { TemplateTranslateService } from "../../services/template-translate.service";
import { MockTemplateTranslateService } from "../../services/template-translate.service.spec";
import { FlowTypes } from "packages/data-models";

const MOCK_ROW: FlowTypes.TemplateRow = { _nested_name: "", name: "", type: "text_box" };

describe("TmplTextBoxComponent", () => {
  let component: TmplTextBoxComponent;
  let fixture: ComponentFixture<TmplTextBoxComponent>;

  beforeEach(waitForAsync(async () => {
    TestBed.configureTestingModule({
      declarations: [TmplTextBoxComponent],
      imports: [IonicModule.forRoot()],
      providers: [
        { provide: TemplateTranslateService, useValue: new MockTemplateTranslateService() },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TmplTextBoxComponent);
    component = fixture.componentInstance;
  }));

  async function render(row: Partial<FlowTypes.TemplateRow>) {
    fixture.componentRef.setInput("row", { ...MOCK_ROW, ...row });
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it("renders a single-line input by default", async () => {
    const el = await render({ parameter_list: { placeholder: "Name" } });
    expect(el.querySelector("ion-input")).toBeTruthy();
    expect(el.querySelector("ion-textarea")).toBeNull();
  });

  it("renders a textarea with the placeholder when wrap is true", async () => {
    const el = await render({ parameter_list: { placeholder: "Name", wrap: "true" } });
    expect(el.querySelector("ion-input")).toBeNull();
    expect(el.querySelector("ion-textarea")).toBeTruthy();
    expect(el.querySelector(".placeholder").textContent).toEqual("Name");
    expect(el.querySelector(".placeholder").classList).not.toContain("hidden");
  });

  it("hides the placeholder when there is a value", async () => {
    const el = await render({
      value: "Ana",
      parameter_list: { placeholder: "Name", wrap: "true" },
    });
    expect(el.querySelector(".placeholder").classList).toContain("hidden");
  });

  it("replaces line breaks with spaces when wrap is true", async () => {
    await render({ value: "Line one\nLine two", parameter_list: { wrap: "true" } });
    expect(component.inputValue()).toEqual("Line one Line two");
  });

  it("blurs on Enter instead of adding a line break", async () => {
    await render({ parameter_list: { wrap: "true" } });
    const target = document.createElement("textarea");
    spyOn(target, "blur");
    const event = { key: "Enter", isComposing: false, target, preventDefault: jasmine.createSpy() };
    component.handleKeydown(event as unknown as KeyboardEvent);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(target.blur).toHaveBeenCalled();
  });

  it("ignores Enter while composing text", async () => {
    await render({ parameter_list: { wrap: "true" } });
    const target = document.createElement("textarea");
    spyOn(target, "blur");
    const event = { key: "Enter", isComposing: true, target, preventDefault: jasmine.createSpy() };
    component.handleKeydown(event as unknown as KeyboardEvent);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(target.blur).not.toHaveBeenCalled();
  });
});
