describe("video component", () => {
  beforeEach(() => {
    cy.visit("/template/test_video");
  });

  it("plays the video asset", () => {
    cy.getDataTest("video_basic")
      .find("video")
      .should("have.attr", "src")
      .and("include", "video/test_video.mp4");
  });

  it("fills the width up to the video maximum width", () => {
    cy.getDataTest("video_basic").find("video").invoke("outerWidth").should("eq", 600);
  });

  it("adds subtitles from subtitles_asset", () => {
    cy.getDataTest("video_subtitles")
      .find("track")
      .should("have.attr", "src")
      .and("include", "video/test_video.vtt");
    cy.getDataTest("video_basic").find("track").should("not.exist");
  });

  it("centres the video", () => {
    cy.getDataTest("video_basic").should(($container) => {
      const container = $container[0].getBoundingClientRect();
      const video = $container.find("video")[0].getBoundingClientRect();
      expect(video.left).to.be.greaterThan(container.left);
      expect(video.left - container.left).to.be.closeTo(container.right - video.right, 1);
    });
  });

  it("can be aligned by a column display group", () => {
    cy.getDataTest("video_left_group").should(($group) => {
      const group = $group[0].getBoundingClientRect();
      const video = $group.find("video")[0].getBoundingClientRect();
      expect(video.width).to.eq(600);
      expect(video.left).to.be.closeTo(group.left, 1);
    });
  });

  it("removes a video whose condition is false", () => {
    cy.getDataTest("video_basic").should("exist");
    cy.getDataTest("video_hidden").should("not.exist");
  });
});
