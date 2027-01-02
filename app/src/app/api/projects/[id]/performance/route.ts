import { auth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { performanceInputSchema } from "@/lib/performance-review";
import {
  listPerformance,
  removePerformance,
  savePerformance,
} from "@/services/performance-review";

type Context = { params: Promise<Record<string, string>> };
const missing = () =>
  NextResponse.json({ error: "作品不存在" }, { status: 404 });

export async function GET(_request: NextRequest, { params }: Context) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const reviews = await listPerformance(session.user.id, (await params).id);
  return reviews ? NextResponse.json({ reviews }) : missing();
}

export async function POST(request: NextRequest, { params }: Context) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = performanceInputSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return NextResponse.json(
      {
        error:
          parsed.error.issues.find(({ code }) => code === "custom")?.message ??
          "填写的数据超出范围，请检查后重试",
      },
      { status: 400 }
    );
  const review = await savePerformance(
    session.user.id,
    (await params).id,
    parsed.data
  );
  return review ? NextResponse.json({ review }) : missing();
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const removed = await removePerformance(
    session.user.id,
    (await params).id,
    request.nextUrl.searchParams.get("id") ?? ""
  );
  return removed ? NextResponse.json({ ok: true }) : missing();
}
