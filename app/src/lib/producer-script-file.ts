export const MAX_SCRIPT_CHARS = 20000;
export function validateScriptText(text: string): string {
  if (
    !text.trim() ||
    text.includes("\0") ||
    /[\x01-\x08\x0b\x0c\x0e-\x1f]/.test(text)
  )
    throw new Error("请选择有效的纯文本脚本");
  if (text.length > MAX_SCRIPT_CHARS)
    throw new Error("脚本最多20000字，请按单集分批导入");
  return text.replace(/^\uFEFF/, "");
}
export async function readProducerScriptFile(file: File): Promise<string> {
  if (!/\.(txt|md)$/i.test(file.name) || file.size > 128 * 1024)
    throw new Error("仅支持128KiB以内的UTF-8 .txt或.md文件");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer()
    );
  } catch {
    throw new Error("文本不是有效UTF-8编码，请另存为UTF-8后导入");
  }
  return validateScriptText(text);
}
