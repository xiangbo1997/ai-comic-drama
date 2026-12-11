import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import {
  readMarketGuidance,
  refreshMarketGuidance,
} from "@/services/market-guidance";
export const maxDuration = 120;
export async function GET() {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  return NextResponse.json({
    report: await readMarketGuidance(session.user.id),
  });
}
export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const limited = await rateLimiters.strictPerUser(request, session.user.id);
  if (!limited.success)
    return NextResponse.json(
      { error: "刷新过于频繁" },
      { status: 429, headers: rateLimitHeaders(limited) }
    );
  return NextResponse.json(await refreshMarketGuidance(session.user.id));
}
