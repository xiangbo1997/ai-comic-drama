import {
  episodePlan,
  pendingPlan,
  type PlanAction,
} from "../assets/episode-plan";
import type { AssetDecision } from "@/lib/assets/importance";
import type { CreationRun } from "@/lib/creation-agent";
export type AssetExtractionPlan = {
  decisions: AssetDecision[];
  selectedAssetIds: string[];
  summary: string;
  ready?: boolean;
  suggestions?: { label: string; message: string }[];
  sources?: import("../assets/episode-plan").EpisodeQuoteSource[];
};

export { buildAssetDecisions } from "@/lib/assets/asset-extraction-decisions";
export async function planCreationAssets(
  userId: string,
  run: CreationRun,
  productionProjectIds?: string[],
  request?: PlanAction
): Promise<AssetExtractionPlan> {
  if (!run.result && !run.writingWorkspaceId)
    return {
      decisions: [],
      selectedAssetIds: [],
      ready: false,
      summary: "剧本尚未保存，暂时没有可分析的镜头。",
    };
  try {
    if (productionProjectIds && !productionProjectIds.length)
      return pendingPlan;
    return await episodePlan(userId, run, request, productionProjectIds);
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 409)
      return { ...pendingPlan, summary: error.message };
    return pendingPlan;
  }
}
