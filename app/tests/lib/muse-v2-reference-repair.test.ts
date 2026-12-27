import { expect, it } from "vitest";
import type { VideoBoardCard } from "@/lib/video-board";
import {
  isMuseV2PilotCard,
  museV2PilotScope,
} from "@/lib/muse-v2-card-adapter";
const sources = Array.from({ length: 9 }, (_, i) => ({
  episodeId: "1",
  sceneId: "1-1",
  shotId: "1-1/S" + (i + 1),
}));
const cards = sources.map((x) => ({ shotSources: [x] }) as VideoBoardCard);
const other = {
  shotSources: [{ ...sources[0], sceneId: "1-2", shotId: "1-2/S1" }],
} as VideoBoardCard;
it("按原始镜号限定首场九镜，不以片段数量或整集代替", () => {
  const grouped = [
    ...cards.slice(0, 4),
    { shotSources: sources.slice(4, 6) } as VideoBoardCard,
    ...cards.slice(6),
  ];
  expect(museV2PilotScope([...grouped, other])).toBe("complete");
  expect(museV2PilotScope([other])).toBe("none");
  expect(museV2PilotScope(cards.slice(1))).toBe("incomplete");
  expect(museV2PilotScope([...cards, cards[0]])).toBe("incomplete");
  expect(
    museV2PilotScope([
      ...cards.slice(1),
      { shotSources: [sources[0], ...other.shotSources!] } as VideoBoardCard,
    ])
  ).toBe("incomplete");
  expect(
    isMuseV2PilotCard({
      shotSources: [{ ...sources[0], shotId: "1-1/S10" }],
    } as VideoBoardCard)
  ).toBe(false);
  expect(
    isMuseV2PilotCard({
      shotSources: [{ ...sources[0], episodeId: "2" }],
    } as VideoBoardCard)
  ).toBe(false);
});
