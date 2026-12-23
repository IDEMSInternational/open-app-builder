describe("round_button component", () => {
  beforeEach(() => {
    cy.visit("/template/test_round_button");
  });

  it("triggers its click action", () => {
    cy.getDataTest("round_icon").click();
    cy.getDataTest("round_click_value").contains("Clicked!");
  });

  it("shows an ion-icon by name, or an icon asset with text", () => {
    cy.getDataTest("round_icon").find("ion-icon").should("have.prop", "name", "arrow-back");
    cy.getDataTest("round_asset_icon")
      .find("ion-icon")
      .should("have.prop", "src")
      .and("include", "images/test_icon.svg");
    cy.getDataTest("round_asset_icon").should("contain.text", "Start");
  });

  it("applies the primary, secondary and no_background variants", () => {
    cy.getDataTest("round_icon").should("have.attr", "data-variant", "primary");
    cy.getDataTest("round_secondary").should("have.attr", "data-variant", "secondary");
    cy.getDataTest("round_icon").then(($primary) => {
      cy.getDataTest("round_secondary")
        .should("have.css", "background-image")
        .and("not.eq", $primary.css("background-image"));
    });
    cy.getDataTest("round_no_background")
      .should("have.css", "background-color", "rgba(0, 0, 0, 0)")
      .and("have.css", "background-image", "none")
      .and("have.css", "box-shadow", "none");
  });

  it("doesn't trigger its click action when disabled", () => {
    cy.getDataTest("round_disabled").should("have.prop", "disabled", true);
    cy.getDataTest("round_disabled").click({ force: true });
    cy.getDataTest("disabled_click_value").contains("Not clicked yet");
  });

  it("doesn't pass its click to a button it is in", () => {
    cy.getDataTest("child_round_button").click();
    cy.getDataTest("child_click_value").contains("Clicked!");
    cy.getDataTest("parent_click_value").contains("Not clicked yet");

    cy.getDataTest("parent_button").click("left");
    cy.getDataTest("parent_click_value").contains("Clicked!");
  });

  it("sits next to other round buttons in a display group", () => {
    cy.getDataTest("round_back").then(($back) => {
      const back = $back[0].getBoundingClientRect();
      cy.getDataTest("round_help").then(($help) => {
        const help = $help[0].getBoundingClientRect();
        expect(help.top).to.eq(back.top);
        expect(help.left).to.be.closeTo(back.right, 16);
      });
    });
  });

  it("hides a row whose condition is false", () => {
    cy.getDataTest("round_hidden").should("not.be.visible");
  });
});
