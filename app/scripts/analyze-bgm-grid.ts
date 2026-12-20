import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { BGM_TRACKS } from "../src/lib/bgm-library";
import { estimateBeatGrid, type BeatGrid } from "../src/lib/video-beat-grid";

// 离线预分析随项目发布的曲库，只读头两分钟，不解析用户上传或远程地址。
const grids: Record<string, BeatGrid> = {};
for (const track of BGM_TRACKS) {
  const pcm = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-threads",
      "1",
      "-i",
      "public" + track.url,
      "-t",
      "120",
      "-ac",
      "1",
      "-ar",
      "8000",
      "-f",
      "s16le",
      "-",
    ],
    { maxBuffer: 3_000_000 }
  );
  const energy = [];
  for (let frame = 0; frame + 160 <= pcm.length; frame += 160) {
    let sum = 0;
    for (let i = 0; i < 160; i += 2) sum += pcm.readInt16LE(frame + i) ** 2;
    energy.push(Math.sqrt(sum / 80));
  }
  const grid = estimateBeatGrid(energy);
  if (grid) grids[track.id] = grid;
}
writeFileSync(
  "src/lib/video-bgm-grids.json",
  JSON.stringify(grids, null, 2) + "\n"
);
