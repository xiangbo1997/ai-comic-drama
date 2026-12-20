import { describe, it, expect } from "vitest";
import { chooseContinuityAssets } from "@/lib/assets/importance";
import { propContinuity } from "@/lib/assets/prop-continuity";
import {
  mergeContinuityProps,
  mentionedProductionProps,
  productionShotEvidence,
} from "@/lib/assets/production-shot-evidence";

const props = (...names: string[]) =>
  names.map((name, i) => ({ id: String(i), kind: "prop" as const, name }));
const scenes = (...lines: string[]) =>
  lines.map((text, i) => ({ text, id: `1/${i}` }));

describe("道具连戏取证", () => {
  it("特写只归属焦点主体，同镜他物或同集普通递放都不提权", () => {
    const assets = props("复诊单", "录音笔", "档案袋", "婚戒");
    const shots = scenes(
      "她放下复诊单，拉开档案袋。",
      "特写手指压住录音笔，随后把复诊单递给她。",
      "镜头聚焦婚戒，档案袋收回。"
    );
    expect(
      chooseContinuityAssets(assets, shots).map(({ name }) => name)
    ).toEqual(["婚戒"]);
    expect(propContinuity("录音笔", shots)).toMatchObject({
      focused: false,
      priority: 0,
      count: 1,
    });
  });
  it("显式特写清单保留全部主体，不覆盖清单外的道具", () => {
    const candidates = props("笔0", "笔1", "笔10", "钟表");
    expect(
      chooseContinuityAssets(
        candidates,
        scenes("特写：笔0、笔10，钟表放在右边。")
      ).map(({ name }) => name)
    ).toEqual(["笔0", "笔10"]);
  });
  it("屏内内容和字幕不作为独立实物，单据原件仍可单独取证", () => {
    const shots = scenes(
      "手机显示「核对入账凭证」。",
      "点开入账凭证。",
      "入账凭证仍在屏上。",
      "她核对入账凭证。"
    );
    expect(propContinuity("入账凭证", shots)).toMatchObject({
      shots: ["1/3"],
      focused: true,
    });
    expect(propContinuity("手机", shots)).toMatchObject({
      shots: ["1/0"],
      focused: true,
    });
  });
  it("同镜去重，跨集普通袋子仍不提取，关键状态和显著外观保留", () => {
    const candidates = props("票据袋", "移交单", "铜钥匙", "摆件");
    const a = { id: "1/1", text: "她取出票据袋，卸下铜钥匙，拿起摆件。" };
    const shots = [
      a,
      a,
      { id: "2/1", text: "铜钥匙由母亲持有。票据袋收回。移交单上盖章。" },
    ];
    expect(
      chooseContinuityAssets(candidates, shots).map(({ name }) => name)
    ).toEqual(["移交单", "铜钥匙"]);
    expect(propContinuity("摆件", shots).count).toEqual(1);
  });
  it("只合并确有对应出镜的一种颜色，不从库里的备选名称借用颜色", () => {
    const candidates = props("记事本", "黑色记事本", "黑记事本", "蓝色工具袋");
    const merged = new Map<string, string>();
    const result = mergeContinuityProps(
      candidates,
      scenes("记事本摊在桌上。", "她拿起黑记事本。"),
      merged
    );
    expect(result.map(({ name }) => name)).toEqual(["黑记事本", "蓝色工具袋"]);
    expect(merged.get("记事本")).toEqual("黑记事本");
    const hits = mentionedProductionProps(
      result,
      "她拿起记事本，工具袋放回去。"
    );
    expect([...hits.values()].map(({ asset }) => asset.name)).toEqual([
      "黑记事本",
    ]);
  });
  it("不同单据、并置的同名物件及相互冲突的颜色不能合并", () => {
    for (const [candidates, shots] of [
      [
        props("回单", "红回单", "买方回单", "退款回单"),
        scenes("红回单在手边。", "另一张回单留在口袋。"),
      ],
      [
        props("记事本", "黑记事本"),
        scenes("记事本在黑记事本旁。", "记事本被拿走了。"),
      ],
      [
        props("记事本", "黑记事本"),
        scenes("黑记事本在右手。", "蓝记事本在左手。", "他递回记事本。"),
      ],
    ] as const)
      expect(mergeContinuityProps(candidates, shots)).toEqual(candidates);
  });
  it("时间码不截断后续动作，场次清单不算出镜", () => {
    const shot = productionShotEvidence({
      description: "道具为墨镜、工具袋。时间 08:45。她接过铜钥匙。",
    });
    expect(shot.text).toContain("铜钥匙");
    expect(shot.text).not.toContain("墨镜");
  });
});
