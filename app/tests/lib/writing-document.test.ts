import { expect, it } from "vitest";
import {
  createWritingDocx,
  selectWritingExport,
  writingExportText,
} from "@/lib/screenplay/document";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { readScreenplayStoryboardSource } from "@/lib/screenplay/storyboard-source";
import { parseTraditionalScript } from "@/lib/timed-storyboard";
const snapshot = {
  title: "老字号",
  version: 4,
  units: [
    { key: "ep-1", order: 1, title: "开门", unitType: "episode" },
    { key: "ep-3", order: 3, title: "回家", unitType: "episode" },
  ],
  artifacts: [
    {
      id: "a",
      kind: "script",
      unitKey: "ep-3",
      revisionId: "r3",
      contentHash: "hash3",
      text: "第三集\n3-1 内 日\n△开门。",
      content: {},
      confirmed: false,
      stale: false,
      review: null,
    },
  ],
} as WritingSnapshot;
it("partial export freezes actual revision manifest and never invents missing episodes", () => {
  const result = selectWritingExport(snapshot);
  expect(result.manifest).toHaveLength(1);
  expect(result.manifest[0].revisionId).toBe("r3");
  const text = writingExportText(snapshot);
  expect(text).toContain("已有1个正文单元");
  expect(text).not.toContain("第2集");
  expect(text).toContain("未人工确认");
  expect(selectWritingExport(snapshot, "ep-1").artifacts).toHaveLength(0);
});
it("Word export is actual OOXML zip with Unicode, escaped text and dialogue style", async () => {
  const doc = await createWritingDocx(
    "第一集\n1-1 内 日 厨房\n△门上写着 <老号>&字样。\n林秀兰：我回来了。"
  );
  expect(doc.readUInt32LE(0)).toBe(0x04034b50);
  const readable = doc.toString("utf8");
  expect(readable).toContain("[Content_Types].xml");
  expect(readable).toContain("word/document.xml");
  expect(readable).toContain("&lt;老号&gt;&amp;");
  expect(readable).toContain("林秀兰：我回来了。");
  expect(readable).toContain('w:val="2563EB"');
});
it("失败虚拟候选与非当前规划正文不计入导出", () => {
  const changed = structuredClone(snapshot);
  changed.artifacts.push({
    ...changed.artifacts[0],
    id: "failed",
    unitKey: "ep-1",
    revisionId: "",
    text: "",
    candidate: { revisionId: "candidate", text: "未通过候选", content: {} },
  });
  changed.artifacts.push({
    ...changed.artifacts[0],
    id: "historical",
    unitKey: "ep-99",
    text: "旧规划正文",
  });
  expect(selectWritingExport(changed).artifacts.map((a) => a.id)).toEqual([
    "a",
  ]);
  expect(writingExportText(changed)).toContain("已有1个正文单元");
  expect(writingExportText(changed)).not.toContain("旧规划正文");
});

it("剧本下载再导入分镜时保留单集和全集集号、场次、对白", () => {
  const full = structuredClone(snapshot);
  full.artifacts.push({
    ...full.artifacts[0],
    id: "a1",
    revisionId: "r1",
    unitKey: "ep-1",
    text: "# 第一集\n1-1 内 日 老店\n△她拿起钥匙。\n林秀兰：开门。",
  });
  const parse = (text: string) =>
    parseTraditionalScript(readScreenplayStoryboardSource(text));
  const storyboardSource = readScreenplayStoryboardSource(
    writingExportText(full)
  );
  expect(storyboardSource).not.toContain("# 第一集");
  const fromText = parseTraditionalScript(storyboardSource);
  expect(fromText.issues).toEqual([]);
  expect(
    fromText.episodes.map(({ id, scenes }) => [
      id,
      scenes.map((scene) => scene.id),
    ])
  ).toEqual([
    ["1", ["1-1"]],
    ["3", ["3-1"]],
  ]);
  expect(fromText.episodes[0].scenes[0].lines.map(({ text }) => text)).toEqual([
    "她拿起钥匙。",
    "开门。",
  ]);
  expect(
    parse(writingExportText(full, "ep-3")).episodes.map(({ id }) => id)
  ).toEqual(["3"]);
  expect(
    parse(
      JSON.stringify({
        schemaVersion: 1,
        artifacts: selectWritingExport(full).artifacts,
      })
    ).episodes.map(({ id }) => id)
  ).toEqual(["1", "3"]);
});
