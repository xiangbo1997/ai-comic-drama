import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { getSystemConfig } from "@/lib/system-config";

import { createLogger } from "@/lib/logger";
const log = createLogger("api:user:invite");

// 获取邀请信息
export async function GET() {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 获取用户邀请码
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { inviteCode: true },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // 列表只取最近 20 条，人数要按全部邀请统计
    const where = { inviterId: session.user.id };
    const [invitations, total, completedCount, pending] = await Promise.all([
      prisma.invitation.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
      prisma.invitation.count({ where }),
      prisma.invitation.count({ where: { ...where, status: "COMPLETED" } }),
      prisma.invitation.count({ where: { ...where, status: "PENDING" } }),
    ]);
    // 邀请奖励额度走系统配置（与 lib/auth.ts 发放时读同一个键）
    const inviteReward = await getSystemConfig("INVITE_REWARD");
    const totalEarned = completedCount * inviteReward;

    return NextResponse.json({
      inviteCode: user.inviteCode,
      inviteLink: `${process.env.NEXTAUTH_URL || ""}/login?invite=${user.inviteCode}`,
      stats: {
        total,
        completed: completedCount,
        pending,
        totalEarned,
      },
      recentInvitations: invitations.map((i) => ({
        id: i.id,
        email: i.inviteeEmail.replace(/(.{2}).*(@.*)/, "$1***$2"), // 隐藏部分邮箱
        status: i.status,
        credits: i.credits,
        createdAt: i.createdAt,
        completedAt: i.completedAt,
      })),
    });
  } catch (error) {
    log.error("Get invite info error:", error);
    return NextResponse.json(
      { error: "Failed to get invite info" },
      { status: 500 }
    );
  }
}

// 验证邀请码
export async function POST(request: NextRequest) {
  try {
    const { inviteCode } = await request.json();

    if (!inviteCode) {
      return NextResponse.json(
        { error: "Invite code is required" },
        { status: 400 }
      );
    }

    // 查找邀请人
    const inviter = await prisma.user.findUnique({
      where: { inviteCode },
      select: { id: true, name: true, email: true },
    });

    if (!inviter) {
      return NextResponse.json(
        { error: "Invalid invite code" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      valid: true,
      inviter: {
        name: inviter.name || inviter.email?.split("@")[0] || "用户",
      },
      reward: await getSystemConfig("INVITE_REWARD"),
    });
  } catch (error) {
    log.error("Validate invite code error:", error);
    return NextResponse.json(
      { error: "Failed to validate invite code" },
      { status: 500 }
    );
  }
}
