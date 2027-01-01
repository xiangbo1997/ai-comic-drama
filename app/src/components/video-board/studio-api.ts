import { clipQuotes, type ClipQuote } from "@/lib/clip-quote";
import type { QualityData } from "@/lib/video-quality";
import type { VideoCompositionPreflight } from "@/lib/video-composition-preflight";
import type { VideoPage } from "@/lib/video-page";
import { assetRequest } from "@/components/assets/asset-api";

export const boardApi = (projectId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/video-board`;
export const readVideoPage = () => assetRequest<VideoPage>("/api/video-page");
export const readQualityData = (projectId: string) =>
  assetRequest<QualityData>(boardApi(projectId) + "/quality");
export const readCredits = () =>
  assetRequest<{ credits?: number }>("/api/user/credits");

export async function quoteClips(
  projectId: string,
  cards: { id: string; title: string; number: number; duration: number }[]
): Promise<{ rows: ClipQuote[]; balance?: number }> {
  const [{ preflight }, credits] = await Promise.all([
    assetRequest<{ preflight: VideoCompositionPreflight }>(
      boardApi(projectId) + "/preflight"
    ),
    readCredits().catch(() => ({ credits: undefined })),
  ]);
  return {
    balance: credits.credits,
    rows: clipQuotes(preflight, cards),
  };
}
