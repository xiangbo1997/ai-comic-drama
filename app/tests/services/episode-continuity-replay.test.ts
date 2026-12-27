import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { timedSpeechDelivery } from "@/lib/timed-storyboard";
import type { TimedDirectionState } from "@/lib/timed-storyboard-direction";
import { videoBoardCardSchema, type VideoBoardCard } from "@/lib/video-board";
import {
  continuityBlockers,
  reviewVideoBoardContinuity,
} from "@/lib/video-board-continuity";
import { resolveIdentity } from "@/lib/episode-identity";

// 下列边界是人工将冲突抽象成的最小状态对。普通 CI 不需要私有剧本或数据库。
const cast = ["甲", "乙"].map((name, i) => ({
  name,
  id: "test-role-" + (i + 1),
  aliases: [] as string[],
}));
const space = { locationId: "test-room", continuityGroupId: "test-take" };
function startState(): TimedDirectionState {
  return {
    ...space,
    background: "窗边",
    light: "日光",
    characters: cast.map(({ name, id }, i) => ({
      name,
      characterId: id,
      anchorId: "point-" + i,
      screenSide: i ? "right" : "left",
      position: i ? "窗侧" : "床侧",
      pose: "两手分开",
      facing: "相对",
      gaze: "看向对方",
    })),
    props: [],
  };
}
function sequence(states: TimedDirectionState[], crossScene: boolean) {
  return states.map((state, i) =>
    videoBoardCardSchema.parse({
      id: "test-card-" + i,
      title: "结构化边界",
      prompt: "",
      duration: 2,
      aspectRatio: "9:16",
      references: [],
      sourceSceneIds: [],
      shotSources: [
        {
          shotId: "S" + i,
          episodeId: "1",
          sceneId: String(crossScene ? i : 0),
          segmentId: "G" + i,
          revisionId: "test",
          startMs: i * 2000,
          endMs: (i + 1) * 2000,
        },
      ],
      direction: {
        shots: [
          {
            seconds: 2,
            axis: "A",
            stateBefore: state,
            stateAfter: state,
            cues: {
              audio: {
                delivery: "silent",
                ambient: "环境声",
                sfx: "无",
                music: "无",
              },
            },
            continuityPlan: {
              version: 1,
              previousShotId: i ? "S" + (i - 1) : undefined,
              cast,
              ...space,
              visible: cast.map((a) => a.name),
              props: state.props.map((p) => p.name),
            },
          },
        ],
      },
    })
  );
}
const conflicts = [
  {
    title: "同一空间跨场同轴，画面左右反转",
    expected: ["画面方位"],
    before: startState(),
    crossScene: true,
    change(s: TimedDirectionState) {
      s.characters[0].screenSide = "right";
      s.characters[1].screenSide = "left";
    },
  },
  {
    title: "前镜松手，后镜开场仍交握",
    expected: ["姿态"],
    before: startState(),
    crossScene: false,
    change(s: TimedDirectionState) {
      s.characters[0].pose = "与乙握手";
      s.characters[1].pose = "与甲握手";
    },
  },
  {
    title: "共持纸张复位且已合拢的册子重新打开",
    expected: ["持有人", "开合"],
    before: {
      ...startState(),
      props: [
        {
          instanceId: "paper",
          name: "单据",
          position: "两人之间",
          state: "平整",
          holder: null,
          holders: cast.map((c) => ({ name: c.name, hand: "right" as const })),
        },
        {
          instanceId: "book",
          name: "册子",
          position: "旁边",
          state: "完好",
          holder: null,
          hand: "none" as const,
          isOpen: false,
        },
      ],
    },
    crossScene: false,
    change(s: TimedDirectionState) {
      s.props[0].holders = [];
      s.props[0].position = "床侧";
      s.props[1].isOpen = true;
    },
  },
  {
    title: "放下的凭证没有取回动作就出现在手中",
    expected: ["持有人", "位置"],
    outOfFrame: true,
    before: {
      ...startState(),
      props: [
        {
          instanceId: "receipt",
          name: "凭证",
          holder: null,
          hand: "none" as const,
          position: "柜上",
          state: "已缴",
        },
      ],
    },
    crossScene: false,
    change(s: TimedDirectionState) {
      Object.assign(s.props[0], {
        holder: "乙",
        hand: "left",
        position: "掌中",
      });
    },
  },
];
it.each(conflicts)(
  "人工标注前后状态 · $title",
  ({ before, crossScene, change, expected, outOfFrame }) => {
    const next = structuredClone(before);
    const states = outOfFrame ? [before, startState(), next] : [before, next];
    const check = () =>
      reviewVideoBoardContinuity(sequence(states, crossScene));
    expect(check().map((r) => r.status)).toEqual(states.map(() => "PASS"));
    change(next);
    const report = check();
    expect(report.map((r) => r.status)).toEqual(
      states.map((s) => (s === next ? "FAIL" : "PASS"))
    );
    const issues = report.at(-1)!.issues;
    expect(issues.some((x) => x.previousShotId === "S0")).toBe(true);
    const reasons = issues
      .filter((item) => item.status === "FAIL")
      .map((item) => item.message)
      .join(" ");
    for (const word of expected) expect(reasons).toContain(word);
  }
);
it("明确画外标注不因角色可见而变成画内声", () => {
  expect(timedSpeechDelivery("甲（画外音）", "收到。", ["乙"])).toBe(
    "offscreen"
  );
  expect(timedSpeechDelivery("甲（画外音）", "收到。", ["甲"])).toBe(
    "offscreen"
  );
  expect(timedSpeechDelivery("甲", "收到。", ["甲"])).toBe("onscreen");
});

// 仅当本地显式给出两份文件时回放。样本和编辑意见不参与默认测试，也不写入仓库。
const frozenPath = process.env.DIRECTOR_P0_FROZEN;
const auditPath = process.env.DIRECTOR_P0_AUDIT;

// CSV 含跨行的原动作，禁止按物理行号或相邻顺序拼回镜头。
function auditRows(path: string) {
  const raw = readFileSync(path, "utf8").trim() + "\n";
  const rows: string[][] = [];
  let row: string[] = [];
  const pattern = /("(?:[^"]|"")*"|[^,"\r\n]*)(,|\r?\n)/gy;
  while (pattern.lastIndex < raw.length) {
    const cell = pattern.exec(raw);
    if (!cell) throw new Error("核对表字段损坏");
    row.push(
      cell[1].startsWith('"')
        ? cell[1].slice(1, -1).replaceAll('""', '"')
        : cell[1]
    );
    if (cell[2] !== ",") {
      rows.push(row);
      row = [];
    }
  }
  const [header, ...data] = rows;
  const byShot = new Map<string, Record<string, string>>();
  for (const values of data) {
    expect(values.length).toBe(header.length);
    const fields = Object.fromEntries(header.map((key, i) => [key, values[i]]));
    expect(byShot.has(fields.原镜ID)).toBe(false);
    byShot.set(fields.原镜ID, fields);
  }
  return byShot;
}

function frozenCards(path: string) {
  const unique = new Map<string, VideoBoardCard>();
  const lines = readFileSync(path, "utf8").trim().split(/\r?\n/u);
  for (const line of lines) {
    const { snapshot } = JSON.parse(line);
    expect(snapshot.boardVersion).toBe(2);
    const card = videoBoardCardSchema.parse(snapshot.card);
    const previous = unique.get(card.id);
    // 同一张卡可能有重复候选，只有冻结内容相同时才可折叠。
    if (previous)
      expect(JSON.stringify(previous) === JSON.stringify(card)).toBe(true);
    unique.set(card.id, card);
  }
  return [...unique.values()].sort(
    (a, b) => a.shotSources![0].startMs - b.shotSources![0].startMs
  );
}

function emitReport(path: string, rows: string[][]) {
  // 输出仅含镜号、原署名、局部测试编号和检查结论，不导出原文、生产标识或媒体。
  const quote = (value: string) =>
    '"' +
    (/^[\t\r\n =+\-@]/u.test(value) ? "'" : "") +
    value.replaceAll('"', '""') +
    '"';
  const csv = rows.map((row) => row.map(quote).join(",")).join("\r\n");
  writeFileSync(path, "\ufeff" + csv + "\r\n", { flag: "wx", mode: 0o600 });
}

it.skipIf(
  !frozenPath || !auditPath || !existsSync(frozenPath) || !existsSync(auditPath)
)("隔离回放 · 原冻结输入、身份投影及人工证据分列", () => {
  const cards = frozenCards(frozenPath!);
  const rows = auditRows(auditPath!);
  expect(cards).toHaveLength(12);
  expect(rows.size).toBe(77);
  const sources = cards.flatMap((c) => c.shotSources!);
  expect(sources).toHaveLength(77);
  expect(new Set(sources.map((s) => s.shotId)).size).toBe(77);
  expect(new Set(sources.map((s) => s.sceneId)).size).toBe(5);
  expect(new Set(sources.map((s) => s.revisionId)).size).toBe(1);
  expect(sources.at(-1)?.endMs).toBe(220342);
  const frozen = reviewVideoBoardContinuity(cards);
  expect(continuityBlockers(cards).size).toBe(12);
  expect(frozen.map((r) => r.shotId)).toEqual(sources.map((s) => s.shotId));
  expect(
    frozen.every((r) => r.status === "PENDING" && r.issues.length > 0)
  ).toBe(true);

  // 只使用本批已绑定的角色素材。别名取自已核对的表列，不从画面描述猜测。
  const byAsset = new Map<string, string>();
  for (const ref of cards.flatMap((c) => c.references)) {
    if (ref.kind !== "character") continue;
    if (!ref.assetId) throw new Error("角色缺资产编号");
    expect(byAsset.get(ref.assetId) ?? ref.name).toBe(ref.name);
    byAsset.set(ref.assetId, ref.name);
  }
  expect(byAsset.size).toBe(4);
  const identities = [...byAsset.values()].map((name, i) => ({
    id: "test-role-" + (i + 1),
    name,
    aliases: [
      ...new Set(
        [...rows.values()]
          .filter((r) => r.档案匹配名 === name && r.署名 && r.署名 !== name)
          .map((r) => r.署名)
      ),
    ],
  }));
  const mapped: VideoBoardCard[] = [];
  const actorIds = new Map(
    [...byAsset.keys()].map((assetId, index) => [assetId, identities[index].id])
  );
  const assets = [
    ...new Set(cards.flatMap((c) => c.references.map((r) => r.assetId))),
  ];
  expect(assets).toHaveLength(7);
  expect(cards.flatMap((c) => c.references)).toHaveLength(65);
  const detail = new Map<string, string[]>();
  const aliasIds: string[] = [];
  let lines = 0;
  for (const [i, card] of cards.entries()) {
    expect(card.shotSources!.length).toBe(card.direction!.shots.length);
    // 保留图位和原镜的关联，不携带媒体、云端 ID 或内容哈希。
    const indices = new Map(
      card.references.map((r, j) => [r.id, "slot-" + i + "-" + j])
    );
    const references = card.references.map(
      ({ id, type, name, kind, assetId }) => ({
        id: indices.get(id),
        type,
        name,
        kind,
        alias: "@" + indices.get(id),
        assetId:
          actorIds.get(assetId!) ?? "test-asset-" + assets.indexOf(assetId),
      })
    );
    const shots = card.direction!.shots.map((shot, j) => {
      const src = card.shotSources![j];
      const record = rows.get(src.shotId)!;
      expect([
        Number(record.原卡序),
        Number(record.原起ms),
        Number(record.原止ms),
      ]).toEqual([i + 1, src.startMs, src.endMs]);
      expect(record.剧本修订ID === src.revisionId).toBe(true);
      expect(record.声源原值).toBe(shot.cues!.audio!.delivery);
      expect(shot.stateBefore ?? shot.stateAfter).toBeUndefined();
      const speaker = record.署名 || undefined;
      const dialogue = record.原句 || undefined;
      const visible = record.原导演出镜称谓.split("、").filter(Boolean);
      const person = speaker ? resolveIdentity(speaker, identities) : undefined;
      if (dialogue) {
        lines++;
        expect(card.prompt.includes(speaker + "：" + dialogue)).toBe(true);
        expect(person?.name).toBe(record.档案匹配名);
        if (person?.name !== speaker) aliasIds.push(person!.id);
      }
      expect(visible.every((label) => resolveIdentity(label, identities))).toBe(
        true
      );
      const expected = timedSpeechDelivery(
        speaker,
        dialogue,
        visible,
        identities
      );
      expect(expected).toBe(dialogue ? "onscreen" : "silent");
      detail.set(src.shotId, [
        String(i + 1),
        src.shotId,
        record.分镜源行,
        speaker ?? "",
        person?.id ?? "",
        record.声源原值,
        expected,
      ]);
      return {
        seconds: shot.seconds,
        referenceIds: shot.referenceIds?.map((id) => indices.get(id)),
        axis: shot.axis,
        cues: { audio: shot.cues!.audio },
        continuityPlan: {
          version: 1,
          sourceLine: Number(record.分镜源行),
          cast: identities,
          visible,
          props: record.原导演道具栏.split("、").filter(Boolean),
          speaker,
          speakerId: person?.id,
          dialogue,
          action: record.原镜动作 || undefined,
        },
      };
    });
    mapped.push(
      videoBoardCardSchema.parse({
        id: "card-" + (i + 1),
        title: "回放",
        prompt: "",
        aspectRatio: card.aspectRatio,
        duration: card.duration,
        references,
        sourceSceneIds: [],
        shotSources: card.shotSources!.map((source) => ({
          ...source,
          revisionId: "test-revision",
        })),
        direction: { shots },
      })
    );
  }
  expect(lines).toBe(32);
  expect(aliasIds).toHaveLength(4);
  expect(new Set(aliasIds).size).toBe(1);
  const projected = reviewVideoBoardContinuity(mapped);
  expect(continuityBlockers(mapped).size).toBe(12);
  expect(projected.map((r) => r.shotId)).toEqual(frozen.map((r) => r.shotId));
  expect(
    projected.filter((r) => r.status === "FAIL").map((r) => r.shotId)
  ).toEqual(["1-1/S4"]);
  expect(projected.filter((r) => r.status === "PENDING")).toHaveLength(76);
  const conflict = projected.find((r) => r.status === "FAIL")!;
  expect(
    conflict.issues.some(
      (issue) => issue.status === "FAIL" && issue.message.includes("声源")
    )
  ).toBe(true);
  // 仅在副本中改正声源。未补首尾状态的镜头仍不能通过。
  const corrected = structuredClone(mapped);
  corrected[0].direction!.shots[3].cues!.audio!.delivery = "onscreen";
  expect(
    reviewVideoBoardContinuity(corrected).filter((r) => r.status === "PENDING")
  ).toHaveLength(77);
  const report = process.env.DIRECTOR_P0_REPORT;
  if (!report) return;
  emitReport(report, [
    [
      "卡序",
      "镜号",
      "分镜源行",
      "原署名",
      "角色ID（仅回放）",
      "原声源",
      "期望声源",
      "冻结检查",
      "冻结原因",
      "身份映射后检查",
      "映射后原因",
      "人工证据与复核意见（独立于检查）",
    ],
    ...projected.map((r, i) => [
      ...detail.get(r.shotId)!,
      frozen[i].status,
      frozen[i].issues.map((issue) => issue.message).join(" / "),
      r.status,
      r.issues.map((issue) => issue.message).join(" / "),
      rows.get(r.shotId)!["定向复核意见（空项仍待看片）"],
    ]),
  ]);
});
