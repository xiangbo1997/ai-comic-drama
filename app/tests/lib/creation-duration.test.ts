import { expect, it } from "vitest";
import { episodeTiming, applyEpisodeTiming } from "@/lib/creation-duration";
const flexible = { seconds: 75, secondsRange: { min: 60, max: 90 } };
it.each([
  "每集时长区间60-90s",
  "单集 60 至 90 秒，合理可超过",
  "一集我之前给的信息区间60-90s",
  "每集６０～９０秒",
  "60—90秒弹性控制（推荐）",
])("保存单集建议范围 %s", (message) =>
  expect(episodeTiming(message)).toEqual(flexible)
);
it("只认提交的时长答案，题目、无关选择与未提交的范围不作数", () => {
  const card =
    "我的创作选择\n目标年龄？ 60-100\n每集确定为多长？请从60至100秒中选一个具体时长。 60-90";
  expect(episodeTiming(card, true)).toEqual(flexible);
  expect(episodeTiming("我的创作选择\n每集时长 60至90秒", true)).toEqual(
    flexible
  );
  expect(episodeTiming("我的创作选择\n单集预算？ 60-90", true)).toBeUndefined();
  expect(
    episodeTiming("我的创作选择\n单镜时长？ 60-90秒", true)
  ).toBeUndefined();
  expect(episodeTiming(card)).toBeUndefined();
  expect(
    episodeTiming(
      "我的创作选择\n单集时长按什么标准控制？ 60—90秒弹性控制（推荐）",
      true
    )
  ).toEqual(flexible);
  expect(
    episodeTiming("我的创作选择\n单集时长要60至100秒吗？ 暂不决定", true)
  ).toBeUndefined();
  expect(
    episodeTiming("我的创作选择\n单集时长要60至100秒吗？ 80秒", true)
  ).toEqual({ seconds: 80 });
  expect(
    applyEpisodeTiming(flexible, episodeTiming("改为每集固定85秒"))
  ).toEqual({ seconds: 85 });
});
it.each([
  "不要每集60-90秒",
  "每集60-90秒可以吗",
  "给60-90岁观众看",
  "镜头60-90秒",
  "第1集时长为75秒，目标90秒",
  "每集90-60秒",
  "每集30-900秒",
  "每集60-90或80-100秒",
  "每集60-90秒还是每集50-80秒？",
])("避免误读 %s", (message) => expect(episodeTiming(message)).toBeUndefined());
