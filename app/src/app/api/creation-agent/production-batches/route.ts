import type { NextRequest } from "next/server";
import {
  BatchConfirmationZ,
  confirmProductionBatches,
} from "@/services/creation-batches";
import { writingApi, writingBody } from "@/services/screenplay/http";

export async function POST(request: NextRequest) {
  return writingApi(request, async (userId) =>
    confirmProductionBatches(
      userId,
      BatchConfirmationZ.parse(await writingBody(request, 2048))
    )
  );
}
