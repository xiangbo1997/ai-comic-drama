import { NextRequest } from "next/server";
import { z } from "zod";
import { assetApi } from "@/services/assets/http";
import { requireAssetImageConfig } from "@/services/assets/generation";
import {
  assetImageCapability,
  assetImageOptions,
} from "@/services/assets/generation-provider";

const Config = z.string().min(1).max(160);

export function GET(request: NextRequest) {
  return assetApi(request, async (userId) => {
    const config = await requireAssetImageConfig(
      userId,
      Config.parse(request.nextUrl.searchParams.get("configId")),
      Config.parse(request.nextUrl.searchParams.get("modelId"))
    );
    return {
      options: assetImageOptions(config),
      maxReferences:
        request.nextUrl.searchParams.get("usage") === "character-reference"
          ? null
          : assetImageCapability(config).maxReferences,
    };
  });
}
