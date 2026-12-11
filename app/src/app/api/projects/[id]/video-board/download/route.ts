import type { NextRequest } from "next/server";
import { z } from "zod";
import { writingApi, writingBody } from "@/services/screenplay/http";
import { downloadVideoBoardResults } from "@/services/video-board-download";
export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return writingApi(
    request,
    async (userId) => {
      const body = z
        .object({
          resultIds: z.array(z.string().min(1).max(160)).min(1).max(100),
        })
        .strict()
        .parse(await writingBody(request));
      return downloadVideoBoardResults(
        userId,
        (await params).id,
        body.resultIds
      );
    },
    "storyboard"
  );
}
