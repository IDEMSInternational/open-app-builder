import { ButtonComponent } from "./button/button.component";
import { NestedTemplateComponent } from "./nested-template/nested-template.component";
import { DropdownComponent } from "./dropdown/dropdown.component";
import { SetVariableComponent } from "./set-variable/set-variable.component";
import { TextBoxComponent } from "./text-box/text-box.component";
import { TextComponent } from "./text/text.component";
import { TitleComponent } from "./title/title.component";
import { ToggleBarComponent } from "./toggle-bar/toggle-bar";
import { QueryComponent } from "./query/query.component";
import { LoopComponent } from "./loop/loop.component";
import { LottieAnimationComponent } from "./lottie-animation/lottie-animation.component";
import { ActionComponent } from "./action/action.component";
import { NavComponent } from "./nav/nav.component";
import { SetGlobalComponent } from "./set-global/set-global.component";
import { DisplayGroupComponent } from "./display-group/display-group.component";
import { UpdateComponent } from "./update/update.component";
import { ExpressionBuilderComponent } from "./expression-builder/expression-builder.component";
import { RadioListComponent } from "./radio-list/radio-list.component";
import { TextBubbleComponent } from "./text-bubble/text-bubble.component";
import { RadioButtonGridComponent } from "./radio-button-grid/radio-button-grid.component";
import { RoundButtonComponent } from "./round-button/round-button.component";
import { PopupComponent } from "./popup/popup.component";
import { ProgressBarComponent } from "./progress-bar/progress-bar.component";
import { AccordionComponent } from "./accordion/accordion.component";
import { AccordionSectionComponent } from "./accordion/accordion-section/accordion-section.component";
import { ImageComponent } from "./image/image.component";
import { VideoComponent } from "./video/video.component";
import { YoutubeComponent } from "./youtube/youtube.component";
import { PLH_REACTIVE_COMPONENT_MAP } from "../plh";

export const REACTIVE_COMPONENT_MAP = {
  accordion: AccordionComponent,
  accordion_section: AccordionSectionComponent,
  action: ActionComponent,
  button: ButtonComponent,
  display_group: DisplayGroupComponent,
  dropdown: DropdownComponent,
  expression_builder: ExpressionBuilderComponent,
  image: ImageComponent,
  loop: LoopComponent,
  lottie_animation: LottieAnimationComponent,
  popup: PopupComponent,
  progress_bar: ProgressBarComponent,
  nav: NavComponent,
  radio_list: RadioListComponent,
  radio_button_grid: RadioButtonGridComponent,
  round_button: RoundButtonComponent,
  set_global: SetGlobalComponent,
  set_variable: SetVariableComponent,
  template: NestedTemplateComponent,
  text: TextComponent,
  text_bubble: TextBubbleComponent,
  text_box: TextBoxComponent,
  title: TitleComponent,
  toggle_bar: ToggleBarComponent,
  query: QueryComponent,
  update: UpdateComponent,
  video: VideoComponent,
  youtube: YoutubeComponent,
  ...PLH_REACTIVE_COMPONENT_MAP,
};
