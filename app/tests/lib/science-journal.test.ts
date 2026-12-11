import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ModelJournal,
  frozenPrompt,
} from "../../scripts/science-daily/journal";
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});
async function journal() {
  const dir = await mkdtemp(path.join(tmpdir(), "science-journal-test-"));
  dirs.push(dir);
  return { dir, j: await ModelJournal.open(path.join(dir, "model.json")) };
}
describe("日更模型调用不会重复计费", () => {
  it("恢复优先读取原提示，不覆盖原指纹", async () => {
    const { dir } = await journal();
    const file = path.join(dir, "prompt.txt");
    const build = vi.fn(() => "new prompt");
    await writeFile(file, "original prompt");
    expect(await frozenPrompt(file, build)).toBe("original prompt");
    expect(build).not.toHaveBeenCalled();
    expect(await frozenPrompt(path.join(dir, "first.txt"), build)).toBe(
      "new prompt"
    );
    expect(
      await frozenPrompt(path.join(dir, "first.txt"), () => "changed")
    ).toBe("new prompt");
  });
  it("重启后读取成功结果，不再次请求模型", async () => {
    const { dir, j } = await journal();
    const call = vi.fn(async () => ({ answer: "result" }));
    expect(await j.call("search", "same-input", call)).toEqual({
      answer: "result",
    });
    const restarted = await ModelJournal.open(path.join(dir, "model.json"));
    expect(await restarted.call("search", "same-input", call)).toEqual({
      answer: "result",
    });
    expect(call).toHaveBeenCalledTimes(1);
    await expect(
      restarted.call("search", "changed-input", call)
    ).rejects.toThrow();
  });
  it("超时或未知结果持久阻断重投", async () => {
    const { dir, j } = await journal();
    await expect(
      j.call("search", "same", async () => {
        throw Error("timeout");
      })
    ).rejects.toThrow();
    const call = vi.fn(async () => "new");
    const restarted = await ModelJournal.open(path.join(dir, "model.json"));
    await expect(restarted.call("search", "same", call)).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
  });
  it("每天最多三次搜索/写稿/独立审核调用", async () => {
    const { j } = await journal();
    for (const key of ["search", "write", "review"])
      await j.call(key, "input", async () => "ok");
    const call = vi.fn(async () => "extra");
    await expect(j.call("extra", "input", call)).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
  });
  it("显式恢复额度最多七次，重启复用修稿和复审，不重投未知结果", async () => {
    const { dir } = await journal();
    const file = path.join(dir, "recovery.json");
    const j = await ModelJournal.open(file, 7);
    const keys = [
      "search",
      "write",
      "review",
      "repair-1",
      "review-1",
      "repair-2",
      "review-2",
    ];
    const request = vi.fn(async () => "receipt");
    for (const key of keys) await j.call(key, key, request);
    const restarted = await ModelJournal.open(file, 7);
    for (const key of keys) await restarted.call(key, key, request);
    await expect(restarted.call("extra", "extra", request)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(7);
  });
});
