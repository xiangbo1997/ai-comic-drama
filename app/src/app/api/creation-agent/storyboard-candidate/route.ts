import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { readCandidate } from "@/services/creation-storyboard-revision";
export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const id = request.nextUrl.searchParams.get("id");
  if (!id || !/^[a-zA-Z0-9_-]{1,100}$/u.test(id))
    return NextResponse.json({ error: "候选编号无效" }, { status: 400 });
  try {
    const data = await readCandidate(session.user.id, id);
    if (!data)
      return NextResponse.json(
        { error: "未找到候选或原始版本，请刷新对话。" },
        { status: 404 }
      );
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "暂时无法读取分镜，请重试。" },
      { status: 503 }
    );
  }
}
