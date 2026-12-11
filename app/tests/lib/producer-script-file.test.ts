import { expect, it } from "vitest";
import {
  readProducerScriptFile,
  validateScriptText,
} from "@/lib/producer-script-file";
it("读取UTF8脚本且保留空白和台词", async () => {
  expect(
    await readProducerScriptFile(new File(["场一\nAlex：你好\n"], "script.txt"))
  ).toBe("场一\nAlex：你好\n");
});
it.each([
  new File([new Uint8Array([255, 254, 0])], "s.txt"),
  new File(["\0binary"], "s.md"),
  new File(["a"], "s.exe"),
  new File(["a".repeat(128 * 1024 + 1)], "s.txt"),
])("拒绝不合法文件%j", async (file) => {
  await expect(readProducerScriptFile(file)).rejects.toThrow();
});
it("超长和空白脚本不被静默截断", () => {
  expect(() => validateScriptText("a".repeat(20001))).toThrow("20000");
  expect(() => validateScriptText("  \n")).toThrow();
});
