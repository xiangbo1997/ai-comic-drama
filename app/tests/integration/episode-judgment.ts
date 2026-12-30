import { vi, expect } from "vitest";
import { chatCompletion } from "@/services/ai";
import { readEpisodeSource } from "@/services/assets/episode-source";
import { judgeEpisode } from "@/services/assets/episode-list";
import type { EpisodeItem } from "@/lib/assets/episode-list";
export async function seedJudgment(
  userId: string,
  workspace: string,
  episode: number,
  rows: [EpisodeItem["kind"], string, EpisodeItem["method"]][]
) {
  const source = await readEpisodeSource(userId, workspace, episode);
  const items = rows.map(([kind, name, method]) => {
    const shot = source.shots.find((s) => s.visible.includes(name));
    if (!shot) throw Error("缺少出镜依据 " + name);
    return {
      kind,
      name,
      method,
      reason: "按本集剧情核对" + name + "的连续性",
      appearances: [{ shot: shot.key, quote: name }],
    };
  });
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify({ items }));
  expect(
    (
      await judgeEpisode(userId, source, {
        model: "mock",
      } as import("@/types").AIServiceConfig)
    ).status
  ).toBe("ready");
}
