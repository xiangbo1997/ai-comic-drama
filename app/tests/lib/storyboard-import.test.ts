import { describe, expect, it } from "vitest";
import {
  detectStoryboardFormat,
  importedStoryboard,
  readStoryboardUpload,
} from "@/lib/timed-storyboard-import";
import {
  readWritingScriptFile,
  splitScriptEpisodes,
} from "@/lib/screenplay/script-file";
import { emptyTimedDocument } from "@/lib/timed-storyboard";

const interactive = JSON.stringify({
  start: "a",
  nodes: [{ id: "a", script: "1-1 店里\n△她开门。", choices: [] }],
});
const csv =
  "集,场次,场景,开始,结束,画面\n1,1-1,店里,0,3,她开门。\n1,1-1,店里,3,6,她坐下。";

describe("上传时自动认格式", () => {
  it.each([
    ["script", "第1集 开门\n1-1 店里\n△她开门。"],
    ["script", "【片头】\n△她开门。"],
    ["script", '{"schemaVersion":1,"artifacts":[]}'],
    ["interactive", interactive],
    ["table", csv],
    ["table", '{"boards":[]}'],
    ["table", "[]"],
  ])("%s", (mode, text) => expect(detectStoryboardFormat(text)).toBe(mode));

  it.each([
    ["互动.json", interactive, "interactive", 0],
    ["分镜.csv", csv, "table", 1],
    ["剧本.txt", "第1集 开门\n1-1 店里\n△她开门。", "script", 0],
  ])("%s 能直接做成分镜文档", async (name, text, mode, boards) => {
    const upload = await readStoryboardUpload(new File([text], name));
    const document = importedStoryboard(emptyTimedDocument, upload);
    expect(document.mode).toBe(mode);
    expect(document.boards).toHaveLength(boards);
  });

  it("没有可拍内容或读不了的文件说明原因", async () => {
    await expect(
      readStoryboardUpload(new File(["x"], "a.pdf"))
    ).rejects.toThrow("读不了这个文件");
    expect(() =>
      importedStoryboard(emptyTimedDocument, {
        mode: "script",
        source: "第1集 空",
        filename: "a.txt",
      })
    ).toThrow("没有读到可以拍的内容");
  });
});

describe("外来剧本按集拆开", () => {
  it("中文和数字集号都认，前面的人物表单独存", async () => {
    const script = await readWritingScriptFile(
      new File(
        [
          "老字号\n人物小传：林秀兰，店主。\n第一集 开门\n1-1 店里\n△她开门。\n第二集：还钱\n△他放下钱。\n第十二集\n△关门。",
        ],
        "老字号.txt"
      )
    );
    expect(script.units).toEqual([
      { order: 1, title: "开门", text: "1-1 店里\n△她开门。" },
      { order: 2, title: "还钱", text: "△他放下钱。" },
      { order: 12, title: "第 12 集", text: "△关门。" },
    ]);
    expect(script.specification).toMatchObject({ episodeCount: 12 });
    expect(script.notes).toBe("老字号\n人物小传：林秀兰，店主。");
  });
  it("集号重复、只有一集或标题前已经开拍时不拆", () => {
    expect(splitScriptEpisodes("第1集\n△开门。")).toBeNull();
    expect(splitScriptEpisodes("第1集\n△a\n第1集\n△b")).toBeNull();
    expect(splitScriptEpisodes("△先拍这个\n第1集\n△a\n第2集\n△b")).toBeNull();
  });
});
