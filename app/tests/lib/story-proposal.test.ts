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

it("把全剧卖点和情感承诺交给写作，旧方案从人物和结尾衔接", () => {
  const focus = {
    sellingPoint: "母亲攒足了路费，女儿却把自己的车票也买了。",
    emotionalPromise: "从一次次空等到真的有人一起走。",
    angle: {
      world: ["都市亲情"],
      conflict: ["失约"],
      payoff: ["母女同车"],
      avoid: [],
      source: "director",
    },
  };
  const result = readStoryProposal(
    JSON.stringify({ ...story, ...focus }),
    1,
    "normal"
  );
  expect(storyFields(result)).toMatchObject({
    sellingPoints: focus.sellingPoint,
    emotionalPromise: focus.emotionalPromise,
  });
  expect(presentStory(result)).toContain(focus.emotionalPromise);
  expect(result).toMatchObject(focus);
  const old = storyFields(
    readStoryProposal(JSON.stringify(story), 1, "normal")
  );
  expect(old.sellingPoints).toBe(story.logline);
  expect(old.emotionalPromise).toContain("错过团圆");
  expect(old.emotionalPromise).toContain(story.ending);
});
it("不把分秒表或同一段话当成人物处境和冲突", () => {
  for (const situation of [
    "0—12秒：她出门。12—45秒：她回来。",
    story.conflict + "。",
  ])
    expect(() =>
      readStoryProposal(JSON.stringify({ ...story, situation }), 1, "normal")
    ).toThrow();
});

import { readStoryOptions } from "@/lib/story-proposal";
it("作者要几种方向时拒绝只有片名和角色名字不同的方案", () => {
  const rename = {
    ...story,
    title: "别走",
    characters: [{ ...story.characters[0], name: "赵敏" }],
  };
  const read = (other: typeof story) =>
    readStoryOptions(
      JSON.stringify({ options: [story, other] }),
      2,
      1,
      "normal",
      45
    );
  expect(() => read(rename)).toThrow();
  expect(
    read({
      ...rename,
      conflict: "女儿瞒着母亲已经卖了老房",
      ending: "母亲把行李箱交给邻居",
    })
  ).toHaveLength(2);
});
