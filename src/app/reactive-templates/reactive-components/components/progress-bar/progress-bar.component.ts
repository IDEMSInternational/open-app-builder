import { Component, computed, effect, OnDestroy, signal, untracked } from "@angular/core";
import { NgTemplateOutlet } from "@angular/common";
import { IonicModule } from "@ionic/angular";
import {
  selectCompleted,
  selectOnProgressActions,
} from "packages/components/plh/progress-bar/progress-bar.logic";
import { defineParameters, Parameter } from "../../parameters";
import { ROW_PARAMETERS, RowBaseComponent } from "../../row-base.component";
import { ProgressAnimation } from "./progress-animation";

const parameters = () =>
  defineParameters({
    variant: Parameter.oneOf("variant", ["bar", "wheel"], "bar"),
    /** Show the percentage, replaced by a tick at 100 */
    showPercentage: new Parameter("show_percentage", false),
    /** Time in ms to animate from 0 to 100. The animation starts from the row's value */
    duration: new Parameter("duration", 0),
    /** Play the animation; false pauses it */
    autoPlay: new Parameter("auto_play", false),
  });

/** A value as a percentage from 0 to 100, or 0 if it isn't a number */
const toPercentage = (value: unknown) => {
  const number = Number(value);
  return isNaN(number) ? 0 : Math.min(100, Math.max(0, number));
};

/** Radius of the wheel in its 36 x 36 view box */
const WHEEL_RADIUS = 16;

/** The row's value (0 to 100) as a bar or a wheel, which can animate up to 100 */
@Component({
  selector: "oab-progress-bar",
  templateUrl: "./progress-bar.component.html",
  styleUrls: ["./progress-bar.component.scss"],
  imports: [IonicModule, NgTemplateOutlet],
  providers: [{ provide: ROW_PARAMETERS, useFactory: parameters }],
})
export class ProgressBarComponent
  extends RowBaseComponent<ReturnType<typeof parameters>>
  implements OnDestroy
{
  private animation = new ProgressAnimation();

  /** The animated value while there is one, otherwise the row's value */
  public progress = computed(() => toPercentage(this.animation.value() ?? this.value()));

  public isComplete = computed(() => this.progress() >= 100);

  /** Whole percentage, kept within 1 to 99 so that only the tick stands for 100 */
  public percentage = computed(() => Math.min(99, Math.max(1, Math.round(this.progress()))));

  public wheelCircumference = 2 * Math.PI * WHEEL_RADIUS;
  public wheelOffset = computed(() => this.wheelCircumference * (1 - this.progress() / 100));

  /** Set once the row's value is stored, so that the value it opens with doesn't run actions */
  private valueStored = signal(false);

  private handledThresholds = new Set<number>();
  private previousProgress: number | null = null;
  private completedEmitted = false;

  constructor() {
    super();
    effect(() => {
      if (!this.valueStored()) return;
      const play = this.condition() && this.params.autoPlay.value();
      const duration = this.params.duration.value();
      untracked(() => this.updateAnimation(duration, play));
    });
    effect(() => {
      if (!this.valueStored()) return;
      if (!this.condition()) {
        this.resetProgressActions();
        return;
      }
      const progress = this.progress();
      untracked(() => this.triggerProgressActions(progress));
    });
  }

  public ngOnDestroy() {
    super.ngOnDestroy();
    this.animation.clear();
  }

  protected async storeValue() {
    await super.storeValue();
    this.valueStored.set(true);
  }

  /** Play while shown with `auto_play` set and a duration; otherwise keep the value reached */
  private updateAnimation(duration: number, play: boolean) {
    if (play && duration > 0) {
      if (this.progress() < 100) {
        this.animation.play(this.progress(), duration, () => this.storeProgress(100));
      }
    } else if (this.animation.isPlaying) {
      this.animation.pause();
      this.storeProgress(this.progress());
    }
  }

  /** Store an animated value as the row's value, which is then shown in its place */
  private async storeProgress(value: number) {
    await this.setExpression(value);
    if (!this.animation.isPlaying && this.animation.value() === value) {
      this.animation.clear();
    }
  }

  /** Run `on_progress: <percentage>` actions on first reaching that percentage, and `completed` on first reaching 100 */
  private triggerProgressActions(progress: number) {
    const previousProgress = this.previousProgress;
    const onProgress = selectOnProgressActions({
      progress,
      previousProgress,
      actions: this.row().action_list ?? [],
      handledThresholds: this.handledThresholds,
    });
    this.previousProgress = onProgress.previousProgress;
    const completed = selectCompleted({
      progress,
      previousProgress,
      completedEmitted: this.completedEmitted,
    });
    this.completedEmitted = completed.completedEmitted;

    if (onProgress.toFire.length > 0) {
      this.triggerActions("on_progress", (action) => onProgress.toFire.includes(action));
    }
    if (completed.emit) this.triggerActions("completed");
  }

  /** Start afresh, so that the value next shown runs no actions */
  private resetProgressActions() {
    this.previousProgress = null;
    this.handledThresholds.clear();
    this.completedEmitted = false;
  }
}
