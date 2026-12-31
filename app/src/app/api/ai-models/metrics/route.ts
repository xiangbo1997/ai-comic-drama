import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { createLogger } from "@/lib/logger";
import { METRIC_DAYS, readProviderMetrics } from "@/services/provider-metrics";

const log = createLogger("api:ai-models:metrics");

// GET /api/ai-models/metrics?days=30 - 本账号各模型的真实结果
export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const value = Number(request.nextUrl.searchParams.get("days") ?? 30);
  const days = METRIC_DAYS.find((option) => option === value);
  if (!days)
    return NextResponse.json(
      { error: "统计范围只能选 7、30 或 90 天" },
      { status: 400 }
    );
  try {
    return NextResponse.json(await readProviderMetrics(session.user.id, days));
  } catch (error) {
    log.error("Read provider metrics failed:", error);
    return NextResponse.json(
      { error: "暂时无法读取模型表现" },
      { status: 500 }
    );
  }
}
