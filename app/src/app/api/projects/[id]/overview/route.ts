import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";
import { readProjectOverview } from "@/services/project-overview";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user?.id)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { id } = await params;
    const overview = await readProjectOverview(session.user.id, id);
    if (!overview)
      return NextResponse.json({ error: "项目不存在" }, { status: 404 });

    return NextResponse.json(overview, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "项目总览暂时无法读取，请稍后重试" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
