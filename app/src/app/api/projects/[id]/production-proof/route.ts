import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";
import { createProductionProof } from "@/services/production-proof";

export const maxDuration = 180;

export async function POST(
  request: Request,
  { params }: { params: Promise<Record<string, string>> }
) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as {
      durationSec?: unknown;
    } | null;
    return NextResponse.json(
      await createProductionProof(session.user.id, id, {
        durationSec: body?.durationSec as number | undefined,
      })
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "制作证明生成失败" },
      { status: 400 }
    );
  }
}
