export type BeatGrid = {
  bpm: number;
  periodMs: number;
  firstMs: number;
  confidence: number;
  analyzedMs: number;
};
// 对每 10ms 的短时能量上升沿做自相关。只提示有周期证据的节奏，静音或自由速度段不推断拍点。
export function estimateBeatGrid(energy: number[]): BeatGrid | null {
  if (energy.length < 800) return null;
  const onset = energy.map((value, i) =>
    Math.max(0, value - (energy[i - 1] ?? value))
  );
  const norm = onset.reduce((sum, n) => sum + n * n, 0);
  if (!Number.isFinite(norm) || norm <= 0) return null;
  let best = 0,
    period = 0;
  for (let lag = 34; lag <= 100; lag++) {
    let sum = 0;
    for (let i = lag; i < onset.length; i++) sum += onset[i] * onset[i - lag];
    if (sum / norm > best) {
      best = sum / norm;
      period = lag;
    }
  }
  if (best < 0.18) return null;
  const phase = Array<number>(period).fill(0);
  onset.forEach((v, i) => {
    phase[i % period] += v;
  });
  const firstMs = phase.indexOf(Math.max(...phase)) * 10;
  return {
    bpm: Math.round(6000 / period),
    periodMs: period * 10,
    firstMs,
    confidence: Math.round(best * 100) / 100,
    analyzedMs: energy.length * 10,
  };
}
export function nearestBeat(grid: BeatGrid, timeMs: number) {
  const beat =
    grid.firstMs +
    Math.round((timeMs - grid.firstMs) / grid.periodMs) * grid.periodMs;
  return beat >= 0 && beat < grid.analyzedMs && Math.abs(beat - timeMs) <= 120
    ? beat
    : null;
}
