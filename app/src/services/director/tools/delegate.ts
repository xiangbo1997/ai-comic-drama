import { estimateSpeechSeconds } from "@/lib/shot-timing";
import type { SourceScene } from "@/lib/timed-storyboard";
import { sceneProductionFacts } from "@/lib/screenplay/production-manifest";

// 助手只接收场次原文和实测时间点，无数据库、模型配置、写入工具或授权。
export async function delegate(
  scenes: SourceScene[],
  points?: { second: number; percent: number }[]
) {
  const [reading, continuity, drops] = await Promise.all([
    Promise.resolve().then(() =>
      scenes.map((scene, index) => {
        const { audio, characters } = sceneProductionFacts(scene);
        const speech = audio.filter((a) => a.channel !== "sound");
        const seconds = speech.reduce(
          (s, a) => s + estimateSpeechSeconds(a.text),
          0
        );
        return {
          scene: index + 1,
          characters,
          speakers: [...new Set(speech.map((a) => a.speaker))],
          speechSeconds: Math.ceil(seconds),
          actions: scene.lines.filter((l) => l.kind === "action").length,
        };
      })
    ),
    Promise.resolve().then(() =>
      scenes.slice(1).map((scene, i) => ({
        between: [i + 1, i + 2],
        out: scenes[i].lines
          .findLast((l) => l.kind === "action")
          ?.text.slice(0, 160),
        in: scene.lines.find((l) => l.kind === "action")?.text.slice(0, 160),
      }))
    ),
    Promise.resolve().then(() =>
      points
        ?.slice(1)
        .map((p, i) => ({
          from: points[i].second,
          to: p.second,
          loss: points[i].percent - p.percent,
        }))
        .filter((p) => p.loss > 0)
        .sort((a, b) => b.loss - a.loss)
        .slice(0, 3)
    ),
  ]);
  return { reading, continuity, drops };
}
