import { it, expect } from "vitest";
import { checkEpisodes, previewEventMove } from "@/lib/screenplay/plan-checks";
import { dramaticBeat } from "../fixtures/screenplay-craft";

function story() {
  const units = [1, 2, 3, 4, 5].map((order) => ({
    key: "e" + order,
    order,
    title: "店铺" + order,
    unitType: "episode",
    parentKey: null,
    summary: "摘要" + order,
    dramaticBeat: {
      ...dramaticBeat,
      eventId: "ev" + order,
      hook: order <= 2 ? "钥匙交给谁？" : "牵挂" + order,
    },
  }));
  const events = units.map(({ key, order }) => ({
    id: "ev" + order,
    unitKey: key,
    actorId: "a",
    characterIds: ["a"],
    object: "小店",
    props: ["钥匙"],
    action: order % 2 ? "拒绝供货" : "查看货单" + order,
    outcome:
      order === 1
        ? "店里欠薪三个月。"
        : order === 4
          ? "店里欠薪5个月！"
          : "没有新订单",
    evidence: "",
    causedByEventIds: [] as string[],
  }));
  return {
    title: "小店",
    ending: "重新开张",
    parts: [{ id: "p", title: "重开", start: 1, end: 5, goal: "开门" }],
    units,
    events,
    storylines: [
      {
        id: "l",
        kind: "main",
        title: "重开",
        start: "关店",
        turns: [],
        ending: "开门",
        unitKeys: units.map((u) => u.key),
        eventIds: events.map((e) => e.id),
      },
    ],
    threads: [
      {
        id: "t",
        promise: "查清供货方",
        plantedUnitKey: "e1",
        payoffUnitKey: "e4",
        payoffEventId: "ev4",
        status: "resolved",
        reason: "",
      },
    ],
    relationships: [
      {
        id: "r",
        characterIds: ["a", "b"],
        start: "误会",
        changes: [{ eventId: "ev4", unitKey: "e4", change: "知情" }],
        ending: "和解",
      },
    ],
    continuityRecords: [
      {
        id: "c",
        eventId: "ev4",
        unitKey: "e4",
        kind: "knowledge",
        change: "店主得知实情",
      },
      {
        id: "d",
        eventId: "ev3",
        unitKey: "e3",
        kind: "knowledge",
        change: "店主尚未得知实情",
      },
    ],
  };
}
it("多集核对标出手段、相邻结尾和不同数字的两处原文，允许不同人物与等值数字", () => {
  const plan = story(),
    findings = checkEpisodes(plan);
  expect(findings).toContainEqual(
    expect.objectContaining({ kind: "action", episodes: [1, 3, 5] })
  );
  expect(findings).toContainEqual(
    expect.objectContaining({ kind: "hook", episodes: [1, 2] })
  );
  expect(findings).toContainEqual(
    expect.objectContaining({
      kind: "number",
      episodes: [1, 4],
      quotes: ["店里欠薪三个月。", "店里欠薪5个月！"],
    })
  );
  plan.events[3].outcome = "店里欠薪３个月！";
  plan.events[2].actorId = "b";
  expect(checkEpisodes(plan)).not.toContainEqual(
    expect.objectContaining({ kind: "number" })
  );
  expect(checkEpisodes(plan)).not.toContainEqual(
    expect.objectContaining({ kind: "action" })
  );
  expect(checkEpisodes({})).toEqual([]);
});
it("跨集调换先预览，保留事件编号并同步关键场面、关系、伏笔和知情记录", () => {
  const plan = story();
  const preview = previewEventMove(plan, "ev4", "e2");
  expect(preview.episodes).toEqual([1, 2, 3, 4, 5]); // 第1集还埋了该伏笔。
  expect(preview.exchange).toBe("ev2");
  expect(preview.checks.join("")).toContain("店主尚未得知实情");
  expect(preview.plan?.units[1].dramaticBeat?.eventId).toBe("ev4");
  expect(preview.plan?.events.find((e) => e.id === "ev2")?.unitKey).toBe("e4");
  expect(preview.plan?.threads[0].payoffUnitKey).toBe("e2");
  expect(preview.plan?.relationships[0].changes[0].unitKey).toBe("e2");
  expect(preview.plan?.continuityRecords?.[0].unitKey).toBe("e2");
  expect(plan).toEqual(story());
});
it("普通事件单独移动。跨过前因、提前回收、来源失效不允许写入", () => {
  const plan = story();
  plan.events.push({ ...plan.events[3], id: "ex" });
  const preview = previewEventMove(plan, "ex", "e2");
  expect(preview.exchange).toBeUndefined();
  expect(preview.plan?.events.find((e) => e.id === "ex")?.unitKey).toBe("e2");
  expect(previewEventMove(plan, "ex", "e4").plan).toBeUndefined();
  expect(previewEventMove(plan, "ghost", "e2").plan).toBeUndefined();
  plan.events[3].causedByEventIds = ["ev3"];
  expect(previewEventMove(plan, "ev4", "e2").error).toMatch(/前因/);
  plan.events[3].causedByEventIds = [];
  plan.threads[0].plantedUnitKey = "e3";
  expect(previewEventMove(plan, "ev4", "e2").error).toMatch(/伏笔/);
});
