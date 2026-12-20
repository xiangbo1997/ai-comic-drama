import { NextRequest, NextResponse } from "next/server";

/** 保留旧地址以返回可操作的迁移提示，新模块不会读取内部来源。 */
export function GET(_request: NextRequest) {
  return NextResponse.json(
    { error: "跨模块来源已停用，请上传时间分镜 JSON 或 ZIP 文件。" },
    { status: 410, headers: { "Cache-Control": "private, no-store" } }
  );
}
