import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { currentMembership } from "@/lib/subscription";

const log = createLogger("api:user:subscription");

// 当前会员状态和剩余天数
export async function GET() {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const rows = await prisma.subscription.findMany({
      where: { userId: session.user.id },
      orderBy: { currentPeriodEnd: "desc" },
      select: {
        planId: true,
        planName: true,
        status: true,
        currentPeriodStart: true,
        currentPeriodEnd: true,
      },
    });
    return NextResponse.json({ membership: currentMembership(rows) });
  } catch (error) {
    log.error("Read membership failed:", error);
    return NextResponse.json(
      { error: "暂时无法读取会员状态" },
      { status: 500 }
    );
  }
}
