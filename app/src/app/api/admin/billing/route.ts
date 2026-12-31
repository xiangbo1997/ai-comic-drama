/**
 * 积分与供应商账单对账
 *
 * GET  /api/admin/billing?view=attention|unknown|all&q&offset → BillingReport
 * GET  /api/admin/billing?view=count → { count }，待核对数量
 * POST /api/admin/billing → 查询原任务、登记供应商账单、核对结果不明的任务
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { requestIp } from "@/lib/admin-audit";
import { billingActionSchema } from "@/lib/billing";
import { createLogger } from "@/lib/logger";
import {
  applyBillingAction,
  BillingError,
  countBillingIssues,
  readBillingReport,
} from "@/services/billing-ledger";
import { WritingHttpError } from "@/services/screenplay/errors";

const log = createLogger("api:admin:billing");
const VIEWS = ["attention", "unknown", "all"] as const;

export async function GET(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate.response) return gate.response;
  const params = new URL(request.url).searchParams;
  try {
    if (params.get("view") === "count")
      return NextResponse.json({ count: await countBillingIssues() });
    const offset = Number(params.get("offset") ?? 0);
    return NextResponse.json(
      await readBillingReport({
        view: VIEWS.find((view) => view === params.get("view")) ?? "attention",
        q: params.get("q")?.trim().slice(0, 200) || undefined,
        offset: Number.isInteger(offset) && offset > 0 ? offset : 0,
      })
    );
  } catch (error) {
    log.error("读取账单对账失败", { error: String(error) });
    return NextResponse.json({ error: "读取账单对账失败" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate.response) return gate.response;
  const parsed = billingActionSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "请求参数不正确" },
      { status: 400 }
    );
  try {
    return NextResponse.json(
      await applyBillingAction(
        { id: gate.admin.id, ip: requestIp(request) },
        parsed.data
      )
    );
  } catch (error) {
    if (error instanceof BillingError || error instanceof WritingHttpError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    log.error("处理账单核对失败", { error: String(error) });
    return NextResponse.json(
      { error: "没有处理完成，请刷新后核对状态" },
      { status: 500 }
    );
  }
}
