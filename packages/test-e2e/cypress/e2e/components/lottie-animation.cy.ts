/** The animated layer's transform at three moments, 200ms apart */
function sampleLayerTransforms(name: string) {
  return cy.getDataTest(name).then(async ($container) => {
    const read = () => $container.find("svg > g > g").attr("transform");
    const transforms: string[] = [];
    for (let i = 0; i < 3; i++) {
      transforms.push(read());
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return transforms;
  });
}

describe("lottie_animation component", () => {
  beforeEach(() => {
    cy.visit("/template/test_lottie_animation");
  });

  it("plays the animation asset, also from a variable", () => {
    for (const name of ["lottie_basic", "lottie_dynamic"]) {
      cy.getDataTest(name)
        .find("svg path")
        .should(($path) => {
          expect($path[0].getBoundingClientRect().width).to.be.greaterThan(0);
        });
    }
  });

  it("loops, unless loop is false", () => {
    // The test animation lasts 2 seconds
    cy.getDataTest("lottie_no_loop").find("svg").should("exist");
    cy.wait(2500);
    sampleLayerTransforms("lottie_basic").then((transforms) => {
      expect(new Set(transforms).size).to.be.greaterThan(1);
    });
    sampleLayerTransforms("lottie_no_loop").then((transforms) => {
      expect(new Set(transforms).size).to.eq(1);
    });
  });

  it("applies the row's style_list", () => {
    cy.getDataTest("lottie_max_width").parent().invoke("outerWidth").should("eq", 120);
  });

  it("takes the size a display group gives it", () => {
    // The group has `child_sizing: equal` and two rows
    cy.getDataTest("lottie_in_group").should(($container) => {
      const groupWidth = $container.closest(".display-group").outerWidth();
      expect($container.parent().outerWidth()).to.eq(groupWidth / 2);
    });
  });

  it("shows nothing when its value is unset", () => {
    cy.getDataTest("lottie_basic").find("svg").should("exist");
    cy.getDataTest("lottie_unset").find("ng-lottie").should("not.exist");
  });

  it("hides a row whose condition is false", () => {
    cy.getDataTest("lottie_hidden").should("not.be.visible");
  });
});
