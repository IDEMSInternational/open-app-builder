import { signal } from "@angular/core";

/**
 * Moves a progress value up to 100, at the rate set by a duration: the time from 0 to 100.
 * The value changes in whole steps, once per animation frame at most.
 */
export class ProgressAnimation {
  /** The animated value, or null when there is none */
  public readonly value = signal<number | null>(null);

  private frameId?: number;

  /** Animate from `from` to 100, then call `onEnd` */
  public play(from: number, duration: number, onEnd: () => void) {
    this.cancelFrame();
    const startTime = performance.now();
    this.value.set(from);

    const step = (now: number) => {
      // A frame's time can be earlier than `startTime`
      const elapsed = Math.max(0, now - startTime);
      const progress = Math.min(100, from + (elapsed / duration) * 100);
      const rounded = Math.round(progress);
      if (rounded !== this.value()) this.value.set(rounded);
      if (progress < 100) {
        this.frameId = requestAnimationFrame(step);
        return;
      }
      this.frameId = undefined;
      onEnd();
    };
    this.frameId = requestAnimationFrame(step);
  }

  /** Stop animating, keeping the value reached */
  public pause() {
    this.cancelFrame();
  }

  /** Stop animating, and drop the value */
  public clear() {
    this.cancelFrame();
    this.value.set(null);
  }

  public get isPlaying() {
    return this.frameId !== undefined;
  }

  private cancelFrame() {
    if (this.frameId !== undefined) cancelAnimationFrame(this.frameId);
    this.frameId = undefined;
  }
}
