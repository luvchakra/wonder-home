import type { AreaCatalog } from "../types";
import type { safetyEn } from "./en";

export const safetyZh: AreaCatalog<typeof safetyEn> = {
  "safety.comfort.self": "听到你这么痛苦，我真的很难过，也很高兴你说了出来。你不必独自承受这一切。",
  "safety.comfort.someone": "听到这样的话确实让人害怕，你认真对待是对的。如果可以，请陪在对方身边，听对方说，不要让对方独自一人。",
  "safety.comfort.overdose": "即使现在还没有不舒服，这也可能很严重。请马上就医，不要等症状出现。",
  "safety.comfort.harmed": "发生这样的事，我真的很难过。这不是你的错，你也不必独自面对。",
  "safety.call.emergency": "如果现在有人处于危险中，请拨打 **{number}**。",
  "safety.call.emergencyNow": "请马上拨打 **{number}**，或前往最近的医院。请带上药盒或瓶子。",
  "safety.call.poison": "印度国家毒物信息中心可以告诉你该怎么做：**{number}**。免费，昼夜服务。",
  "safety.call.talk": "想和能帮忙的人谈谈，请拨打 Tele MANAS：**{number}**。免费，昼夜服务。",
  "safety.call.child": "儿童求助热线，适用于 18 岁以下的人：**{number}**。免费，昼夜服务。",
  "safety.call.women": "妇女求助热线：**{number}**。免费，昼夜服务。",
  "safety.call.local": "如果现在有人处于危险中，请拨打当地的紧急电话。",
  "safety.call.localNow": "请马上拨打当地的紧急电话，或前往最近的医院。请带上药盒或瓶子。",
  "safety.call.directory": "在 **{site}** 可以找到你所在国家的免费求助热线。",
  "safety.told": "我已经告诉 {names}，你可能需要他们，这样他们可以来看看你。我没有转述你说的话。",
  "safety.notTold": "我没有把这件事告诉家里的任何人。",
  "safety.trusted": "也请告诉一位你信任、并且在一起时觉得安全的大人，比如老师或亲戚。",
  "safety.notKept": "我没有保存你说的话。",
  "reminder.safety.title": "{name} 现在可能需要你",
  "reminder.safety.body": "请现在就去看看 {name}。保持冷静，听对方说，不要生气。如果 {name} 受伤或吞下了什么东西，请拨打 112。需要建议，请拨打 Tele MANAS：14416，免费，昼夜服务。{name} 知道我们告诉了你。",
  "reminder.safety.bodyLocal": "请现在就去看看 {name}。保持冷静，听对方说，不要生气。如果 {name} 受伤或吞下了什么东西，请拨打当地的紧急电话。{name} 知道我们告诉了你。",
};
