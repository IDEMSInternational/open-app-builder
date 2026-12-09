import { ProgressAnimation } from "./progress-animation";

describe("ProgressAnimation", () => {
  let frames: Map<number, FrameRequestCallback>;
  let now: number;
  let animation: ProgressAnimation;
  let onEnd: jasmine.Spy;

  /** Run the waiting animation frame at `time` ms */
  function frameAt(time: number) {
    now = time;
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach((callback) => callback(time));
  }

  beforeEach(() => {
    frames = new Map();
    now = 0;
    let nextId = 1;
    spyOn(performance, "now").and.callFake(() => now);
    spyOn(window, "requestAnimationFrame").and.callFake((callback) => {
      frames.set(nextId, callback);
      return nextId++;
    });
    spyOn(window, "cancelAnimationFrame").and.callFake((id) => frames.delete(id));
    animation = new ProgressAnimation();
    onEnd = jasmine.createSpy("onEnd");
  });

  it("has no value until it plays", () => {
    expect(animation.value()).toBeNull();
    expect(animation.isPlaying).toBeFalse();
  });

  it("moves from a value up to 100, at the rate set by the time from 0 to 100, then ends", () => {
    animation.play(40, 1000, onEnd);
    expect(animation.value()).toBe(40);
    expect(animation.isPlaying).toBeTrue();

    frameAt(100);
    expect(animation.value()).toBe(50);

    frameAt(600);
    expect(animation.value()).toBe(100);
    expect(animation.isPlaying).toBeFalse();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
  });

  it("doesn't go below its starting value for a frame timed before it started", () => {
    now = 100;
    animation.play(40, 100, onEnd);

    frameAt(84);
    expect(animation.value()).toBe(40);
  });

  it("moves in whole steps", () => {
    animation.play(0, 1000, onEnd);

    frameAt(4);
    expect(animation.value()).toBe(0);

    frameAt(6);
    expect(animation.value()).toBe(1);
  });

  it("pauses at the value reached, and clears it", () => {
    animation.play(0, 1000, onEnd);
    frameAt(250);

    animation.pause();
    frameAt(500);
    expect(animation.value()).toBe(25);
    expect(animation.isPlaying).toBeFalse();

    animation.clear();
    expect(animation.value()).toBeNull();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("starts again from a new value when played again", () => {
    animation.play(0, 1000, onEnd);
    frameAt(100);

    animation.play(50, 1000, onEnd);
    expect(frames.size).toBe(1);

    frameAt(200);
    expect(animation.value()).toBe(60);
  });
});
