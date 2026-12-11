import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

export async function atomicJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = file + ".tmp-" + process.pid;
  await writeFile(temp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  await rename(temp, file);
}
export async function loadJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return fallback;
  }
}
type Entry = {
  key: string;
  fingerprint: string;
  status: "SUBMITTING" | "COMPLETED" | "UNKNOWN";
  startedAt: string;
  completedAt?: string;
  result?: unknown;
};
export class ModelJournal {
  private constructor(
    private file: string,
    private entries: Entry[],
    private maxCalls: number
  ) {}
  static async open(file: string, maxCalls = 3) {
    if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 7)
      throw Error("模型请求额度须为1—7次");
    return new ModelJournal(file, await loadJson<Entry[]>(file, []), maxCalls);
  }
  async call<T>(
    key: string,
    input: string,
    request: () => Promise<T>
  ): Promise<T> {
    const fingerprint = createHash("sha256").update(input).digest("hex");
    const old = this.entries.find((entry) => entry.key === key);
    if (old) {
      if (old.fingerprint !== fingerprint)
        throw Error("模型输入已变化，不能复用或覆盖原请求");
      if (old.status !== "COMPLETED")
        throw Error("原模型请求结果需核对，不自动重新调用");
      return old.result as T;
    }
    if (this.entries.length >= this.maxCalls)
      throw Error("达到每日模型请求上限");
    const entry: Entry = {
      key,
      fingerprint,
      status: "SUBMITTING",
      startedAt: new Date().toISOString(),
    };
    this.entries.push(entry);
    await atomicJson(this.file, this.entries);
    try {
      const result = await request();
      Object.assign(entry, {
        status: "COMPLETED",
        completedAt: new Date().toISOString(),
        result,
      });
      await atomicJson(this.file, this.entries);
      return result;
    } catch (error) {
      entry.status = "UNKNOWN";
      await atomicJson(this.file, this.entries);
      throw error;
    }
  }
}

/** 恢复复用提交时的真实输入，提示升级不能覆盖原请求或改变指纹。 */
export async function frozenPrompt(file: string, build: () => string) {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const input = build();
  await writeFile(file, input, { mode: 0o600, flag: "wx" });
  return input;
}
