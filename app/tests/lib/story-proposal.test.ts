import { it, expect } from "vitest";
import {
  readStoryProposal,
  presentStory,
  storyFields,
} from "@/lib/story-proposal";
const story = {
  title: "末班车",
  logline: "女儿要拦住执意离家的妈妈",
  audience: "家庭",
  style: "温情",
  seconds: 45,
  situation: "妈妈拎包等车",
  conflict: "女儿想她留下，妈妈怕她再次失约",
  ending: "妈妈把车票折成小船",
  characters: [
    {
      name: "林静",
      aliases: ["女儿"],
      relation: "女儿",
      wants: "留住妈妈",
      fears: "错过团圆",
      pressure: "车马上开了",
    },
  ],
  beats: [
    {
      from: 0,
      to: 45,
      action: "林静按住包",
      keyLines: ["女儿：能陪我吃碗面吗？"],
      change: "妈妈没上车",
    },
  ],
  assumptions: [{ text: "车站有面摊", reason: "让她能当场守约" }],
};
it("方案保留人物别名、动机与可追溯对白", () => {
  const result = readStoryProposal(JSON.stringify(story), 1, "normal", 45);
  expect(presentStory(result)).toContain("女儿：能陪我吃碗面吗？");
  expect(storyFields(result)).toMatchObject({
    protagonistGoal: "留住妈妈",
    opposingForce: "车马上开了",
    endingDirection: story.ending,
  });
});
it("漏集、时间断开、漏对白和重复身份都不能直接开写", () => {
  for (const patch of [
    { beats: [] },
    { beats: [{ ...story.beats[0], from: 2 }] },
    { beats: [{ ...story.beats[0], keyLines: [] }] },
    {
      characters: [
        ...story.characters,
        { ...story.characters[0], name: "小静" },
      ],
    },
  ]) {
    expect(() =>
      readStoryProposal(JSON.stringify({ ...story, ...patch }), 1, "normal")
    ).toThrow();
  }
  expect(() => readStoryProposal(JSON.stringify(story), 2, "normal")).toThrow();
  expect(() => readStoryProposal(JSON.stringify(story), 1, "silent")).toThrow();
  expect(() =>
    readStoryProposal(
      JSON.stringify({
        ...story,
        beats: [{ ...story.beats[0], keyLines: [] }],
      }),
      1,
      "silent"
    )
  ).not.toThrow();
});
