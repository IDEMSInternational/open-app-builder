/** Waits until the progress shown, its aria-valuenow, passes the check */
function expectProgress(name: string, check: (progress: number) => void) {
  return cy.getDataTest(name).should(($bar) => check(Number($bar.attr("aria-valuenow"))));
}

describe("progress_bar component", () => {
  beforeEach(() => {
    cy.visit("/template/test_progress_bar");
  });

  it("shows its value as a bar", () => {
    cy.getDataTest("progress_basic").should("have.attr", "aria-valuenow", "40");
    cy.getDataTest("progress_basic")
      .find(".fill")
      .should(($fill) => {
        expect($fill.outerWidth() / $fill.parent().outerWidth()).to.be.closeTo(0.4, 0.01);
      });
  });

  it("takes its colour from the row's style_list", () => {
    cy.getDataTest("progress_basic")
      .find(".fill")
      .then(($basic) => {
        cy.getDataTest("progress_colour")
          .find(".fill")
          .should("have.css", "background-color")
          .and("not.eq", $basic.css("background-color"));
      });
  });

  it("shows the percentage, hidden at 0 and a tick at 100", () => {
    cy.getDataTest("progress_percentage")
      .find(".percentage")
      .should("have.css", "visibility", "hidden");

    cy.getDataTest("set_percentage_50").click();
    cy.getDataTest("progress_percentage").should("have.attr", "aria-valuenow", "50");
    cy.getDataTest("progress_percentage")
      .find(".percentage")
      .should("have.css", "visibility", "visible")
      .contains("50%");

    cy.getDataTest("set_percentage_100").click();
    cy.getDataTest("progress_percentage")
      .find("ion-icon")
      .should("have.attr", "name", "checkmark-outline");
  });

  it("shows a wheel for the wheel variant", () => {
    cy.getDataTest("progress_wheel").should("have.class", "progress-wheel").contains("25%");
    cy.getDataTest("progress_wheel_complete")
      .find("ion-icon")
      .should("have.attr", "name", "checkmark-outline");
  });

  it("runs on_progress actions on reaching their percentage, and completed on reaching 100", () => {
    cy.getDataTest("set_actions_60").click();
    cy.getDataTest("progress_50_value").contains("Reached 50");
    // The bar opens at 30, past 20
    cy.getDataTest("progress_20_value").contains("Not reached");
    cy.getDataTest("completed_value").contains("Not completed");

    cy.getDataTest("set_actions_100").click();
    cy.getDataTest("completed_value").contains("Completed");
  });

  it("animates up to 100, then runs completed", () => {
    cy.getDataTest("progress_animated").should("have.attr", "aria-valuenow", "100");
    cy.getDataTest("animated_completed_value").contains("Completed");
  });

  it("pauses when auto_play turns false, and plays on from there", () => {
    expectProgress("progress_slow", (progress) => expect(progress).to.be.greaterThan(20));
    cy.getDataTest("pause_slow").click();
    cy.wait(200);
    cy.getDataTest("progress_slow")
      .invoke("attr", "aria-valuenow")
      .then((paused) => {
        cy.wait(600);
        cy.getDataTest("progress_slow").should("have.attr", "aria-valuenow", paused);

        cy.getDataTest("play_slow_button").click();
        expectProgress("progress_slow", (progress) =>
          expect(progress).to.be.greaterThan(Number(paused))
        );
      });
  });

  it("hides a row whose condition is false", () => {
    cy.getDataTest("progress_hidden").should("not.be.visible");
  });
});
