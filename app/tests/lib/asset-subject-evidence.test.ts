import { describe, expect, it } from "vitest";
import { buildAssetDecisions } from "@/lib/assets/asset-extraction-decisions";
import {
  locationIdentity,
  characterShotEvidence,
  visibleSpeakerName,
} from "@/lib/assets/subject-evidence";

const person = { kind: "character", name: "许师傅" } as const;
const room = { kind: "location", name: "旧宅客厅", id: "room" } as const;
const afternoon = { ...room, name: "旧宅客厅（午后）", id: "pm" };

describe("角色与空间的镜头证据", () => {
  it("保留同空间时段别名和镜头，不把门外合并到室内", () => {
    const shots = [
      { id: "a", location: "旧宅客厅", text: "旧宅客厅里坐着两人。" },
      { id: "b", location: afternoon.name, text: "午后斜光投在地板上。" },
      { id: "c", location: "旧宅门外", text: "旧宅客厅门打开，特写钥匙。" },
      { id: "d", location: "内 夜 旧宅客厅", text: "客厅的灯熄了。" },
    ];
    const decisions = buildAssetDecisions(
      [afternoon, room, { kind: "location", name: "旧宅门外" }],
      shots
    );
    expect(decisions.filter((item) => item.selected)).toMatchObject([
      { assetId: "room", occurrences: 3, shots: ["a", "b", "d"] },
    ]);
    expect(decisions.find((item) => item.assetId === "pm")).toMatchObject({
      selected: false,
      shots: ["b"],
      reason: expect.stringContaining("午后"),
    });
    expect(decisions.find((item) => item.name === "旧宅门外")).toMatchObject({
      selected: false,
      occurrences: 1,
    });
    expect(shots[1].location).toBe(afternoon.name);
    expect(locationIdentity("内 日 旧宅客厅（午后）")).toEqual({
      name: "旧宅客厅",
      period: "午后",
    });
    expect(locationIdentity("夜 内 旧宅客厅")).toEqual({
      name: "旧宅客厅",
      period: "夜",
    });
    expect(locationIdentity("旧宅 内 院")).toEqual({ name: "旧宅 内 院" });
    expect(locationIdentity("旧宅客厅·深夜")).toEqual({
      name: "旧宅客厅",
      period: "深夜",
    });
    expect(locationIdentity("旧宅客厅（门外）").name).toContain("门外");
    expect(locationIdentity("白日梦餐厅").name).toBe("白日梦餐厅");
  });
  it("地点没有借用同镜的人物或物件特写，同镜重复只计一次", () => {
    for (const text of [
      "特写旧宅客厅里许师傅的脸。",
      "旧宅客厅特写桌上的钥匙。",
      "旧宅客厅内，房产证清晰可见。",
    ]) {
      const shot = { id: "a", text, location: room.name };
      expect(buildAssetDecisions([room], [shot, shot])[0]).toMatchObject({
        selected: false,
        occurrences: 1,
      });
    }
    expect(
      buildAssetDecisions(
        [room],
        [{ text: "镜头聚焦旧宅客厅的布局。", location: room.name }]
      )[0].selected
    ).toBe(true);
  });
  it("优先使用绑定的真实演员名单。职业称呼可对应演员，台词、电话、姓名、收据均不算出镜", () => {
    const shots = [
      { id: "a", text: "工匠打开工具箱。", characters: ["许师傅"] },
      {
        id: "b",
        text: "工匠跨出门槛。",
        speaker: "许师傅",
        characters: ["许师傅"],
      },
      { id: "c", text: "阿宁拨通许师傅。", characters: ["阿宁"] },
      { id: "d", text: "阿宁：许师傅回来了吗？", speaker: "阿宁" },
      { id: "e", text: "阿宁向大家提起许师傅。" },
      { id: "f", text: "收据可辨「收款人 许师傅」。" },
      { id: "g", text: "阿宁说给电话里的许师傅听。" },
      { id: "h", text: "许师傅的名字响起，阿宁回头。" },
      { id: "i", text: "许师傅：别等我。", speaker: "许师傅（电话）" },
      { id: "j", text: "阿宁给许师傅打了个电话。" },
      { id: "k", text: "许师傅站在门口。", characters: [] },
    ];
    expect(buildAssetDecisions([person], shots)[0]).toMatchObject({
      selected: true,
      occurrences: 2,
      shots: ["a", "b"],
    });
    expect(visibleSpeakerName("许师傅（电话）")).toBe("");
    expect(visibleSpeakerName("许师傅（紧张）")).toBe("许师傅");
    expect(
      characterShotEvidence("阿宁", { text: "阿宁拿起手机拨打许师傅的电话。" })
        .visible
    ).toBe(true);
  });
  it("手工保留的角色不会被自动筛选覆盖", () => {
    const shot = {
      id: "a",
      text: "空镜",
      characters: [],
      manualCharacters: ["路人甲"],
    };
    expect(
      buildAssetDecisions([{ kind: "character", name: "路人甲" }], [shot])[0]
    ).toMatchObject({
      selected: true,
      shots: ["a"],
      reason: expect.stringContaining("手工"),
    });
    expect(
      buildAssetDecisions([{ ...person, manual: true }], [])[0]
    ).toMatchObject({ selected: true, occurrences: 0 });
  });
});
