import { WritingPlanZ } from "./contracts";
type Plan = ReturnType<typeof WritingPlanZ.parse>;
type MovePreview = {
  plan?: Plan;
  exchange?: string;
  episodes: number[];
  checks: string[];
  error?: string;
};

// 预览与服务端保存共用计算。只移动现有事件，禁止客户端另交改写后的故事。
export function previewEventMove(
  input: unknown,
  eventId: string,
  to: string
): MovePreview {
  const plan = WritingPlanZ.safeParse(input).data;
  const empty = {
    episodes: [],
    checks: [],
    error: "请先核对当前规划和事件归属。",
  };
  if (
    !plan ||
    new Set(plan.units.map((u) => u.key)).size !== plan.units.length ||
    new Set(plan.events.map((e) => e.id)).size !== plan.events.length
  )
    return empty;
  const events = new Map(plan.events.map((e) => [e.id, e]));
  const event = events.get(eventId);
  const from = plan.units.find((u) => u.key === event?.unitKey);
  const target = plan.units.find((u) => u.key === to);
  if (
    !event ||
    !from ||
    !target ||
    from === target ||
    plan.units.some(
      (u) =>
        u.dramaticBeat && events.get(u.dramaticBeat.eventId)?.unitKey !== u.key
    )
  )
    return empty;
  const order = new Map(plan.units.map((u) => [u.key, u.order]));
  const at = (key: string) => order.get(key) ?? 0;
  const first = Math.min(from.order, target.order),
    last = Math.max(from.order, target.order);
  const impacted = new Set(
    plan.units
      .filter((u) => u.order >= first && u.order <= last + 1)
      .map((u) => u.order)
  );
  const only = plan.events.filter((e) => e.unitKey === from.key).length === 1;
  const selected = new Map([[eventId, to]]);
  const destination = plan.events.filter((e) => e.unitKey === to);
  let exchange: string | undefined;
  if (only || from.dramaticBeat?.eventId === eventId) {
    exchange =
      target.dramaticBeat?.eventId ??
      (destination.length === 1 ? destination[0].id : undefined);
    if (!exchange)
      return {
        ...empty,
        error:
          "目标集有多件事，尚未指定关键事件。请先在规划中确定要互换的场面。",
      };
    selected.set(exchange, from.key);
    const beat = from.dramaticBeat;
    delete from.dramaticBeat;
    if (target.dramaticBeat) from.dramaticBeat = target.dramaticBeat;
    delete target.dramaticBeat;
    if (beat) target.dramaticBeat = beat;
    if (only && destination.length === 1) {
      [from.summary, target.summary] = [target.summary, from.summary];
    }
  }
  const checks: string[] = [];
  const preview = () => ({
    episodes: Array.from(impacted).sort((a, b) => a - b),
    exchange,
    checks,
  });
  for (const record of plan.continuityRecords ?? []) {
    if (impacted.has(at(record.unitKey)) || selected.has(record.eventId)) {
      const moved = selected.get(record.eventId);
      checks.push(
        "第" +
          at(record.unitKey) +
          "集" +
          (moved ? "移至第" + at(moved) + "集" : "") +
          " · " +
          record.change
      );
    }
    record.unitKey = selected.get(record.eventId) ?? record.unitKey;
  }
  for (const e of plan.events) e.unitKey = selected.get(e.id) ?? e.unitKey;
  for (const e of plan.events)
    for (const cause of e.causedByEventIds ?? []) {
      const prior = events.get(cause);
      if (!prior || at(prior.unitKey) > at(e.unitKey))
        return {
          ...preview(),
          error:
            "移动会让第" +
            at(e.unitKey) +
            "集的结果早于前因，请先核对“" +
            e.action +
            "”。",
        };
      if (selected.has(cause)) impacted.add(at(e.unitKey));
    }
  for (const thread of plan.threads) {
    const key = thread.payoffEventId && selected.get(thread.payoffEventId);
    if (key) {
      thread.payoffUnitKey = key;
      impacted.add(at(thread.plantedUnitKey));
      if (at(key) < at(thread.plantedUnitKey))
        return {
          ...preview(),
          error: "伏笔“" + thread.promise + "”会在埋下之前回收，请调整目标集。",
        };
    }
  }
  for (const line of plan.storylines) {
    if (!line.eventIds.some((id) => selected.has(id))) continue;
    const referenced = line.eventIds
      .map((id) => events.get(id)?.unitKey)
      .filter((v): v is string => !!v);
    line.unitKeys = Array.from(new Set([...line.unitKeys, ...referenced])).sort(
      (a, b) => at(a) - at(b)
    );
  }
  if (
    !plan.storylines.some(
      (line) =>
        line.kind === "main" &&
        line.eventIds.some(
          (id) => at(events.get(id)?.unitKey ?? "") === plan.units.length
        )
    )
  )
    return { ...preview(), error: "主线在终集会失去结局事件，请保留终局。" };
  const byEpisode = (a: { unitKey: string }, b: { unitKey: string }) =>
    at(a.unitKey) - at(b.unitKey);
  for (const relationship of plan.relationships) {
    for (const change of relationship.changes)
      change.unitKey = selected.get(change.eventId) ?? change.unitKey;
    relationship.changes.sort(byEpisode);
  }
  plan.events.sort(byEpisode);
  return { ...preview(), plan };
}

type Finding = {
  kind: "number" | "action" | "hook";
  episodes: number[];
  quotes: string[];
  advice: string;
};
const norm = (s: string) => s.normalize("NFKC").replace(/[\p{P}\s]/gu, "");
function numberToken(s: string) {
  const digits = s.replace(/[零〇一二两三四五六七八九]/gu, (c) =>
    String(
      "零一二三四五六七八九".indexOf(c === "两" ? "二" : c === "〇" ? "零" : c)
    )
  );
  if (/^\d+$/u.test(digits)) return digits.replace(/^0+(?=\d)/u, "");
  const ten = digits.match(/^(\d?)十(\d?)$/u);
  return ten ? String(Number(ten[1] || 1) * 10 + Number(ten[2] || 0)) : s;
}
// 标出可查的原文对。只有同一主体、同一上下文和计量单位才比较，时间推进等交给审稿判断。
export function checkEpisodes(input: unknown): Finding[] {
  const plan = WritingPlanZ.safeParse(input).data;
  if (!plan || plan.units.length < 2) return [];
  const order = new Map(plan.units.map((u) => [u.key, u.order]));
  const groups = new Map<string, Map<number, string>>();
  const numbers = new Map<
    string,
    Map<string, { episode: number; quote: string }>
  >();
  const findings: Finding[] = [];
  const sorted = plan.events
    .slice()
    .sort((a, b) => (order.get(a.unitKey) ?? 0) - (order.get(b.unitKey) ?? 0));
  for (const event of sorted) {
    const episode = order.get(event.unitKey);
    if (!episode) continue;
    const key = JSON.stringify([event.actorId, norm(event.action)]);
    const group = groups.get(key) ?? new Map<number, string>();
    group.set(episode, event.action);
    groups.set(key, group);
    for (const quote of [event.action, event.outcome]) {
      const line = quote.normalize("NFKC").replace(/\s+/gu, "");
      for (const m of line.matchAll(
        /([0-9零〇一二两三四五六七八九十]+)(个月|月|天|年|万元|元|岁|日|万|人)/gu
      )) {
        const context = JSON.stringify([
          event.actorId,
          norm(line.slice(0, m.index)),
          m[2],
          norm(line.slice(m.index + m[0].length)),
        ]);
        const values =
          numbers.get(context) ??
          new Map<string, { episode: number; quote: string }>();
        const value = numberToken(m[1]);
        if (!values.has(value)) values.set(value, { episode, quote });
        numbers.set(context, values);
      }
    }
  }
  for (const values of numbers.values()) {
    const entries = Array.from(values.values());
    if (new Set(entries.map((x) => x.episode)).size < 2) continue;
    findings.push({
      kind: "number",
      episodes: entries.map((x) => x.episode),
      quotes: entries.map((x) => x.quote),
      advice:
        "数字不同。核对时间经过和实际增减，无变化依据时统一到已确认的事实。",
    });
  }
  for (const group of groups.values())
    if (group.size >= 3)
      findings.push({
        kind: "action",
        episodes: [...group.keys()],
        quotes: [...group.values()],
        advice:
          "同一人物反复使用相同手段。核对每次后果，合并重复争执或改变下一次的选择。",
      });
  const units = plan.units.slice().sort((a, b) => a.order - b.order);
  for (const [i, u] of units.entries()) {
    const prev = units[i - 1],
      before = prev?.dramaticBeat?.hook,
      after = u.dramaticBeat?.hook;
    if (
      before &&
      after &&
      prev.order + 1 === u.order &&
      norm(before) === norm(after)
    )
      findings.push({
        kind: "hook",
        episodes: [prev.order, u.order],
        quotes: [before, after],
        advice: "相邻两集留下同一个问题。先兑现上一集，再给人物新的选择。",
      });
  }
  return findings;
}
