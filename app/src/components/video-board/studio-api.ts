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

export type ClipQuote = {
  id: string;
  title: string;
  number: number;
  seconds: number;
  /** 空表示还不能拍，原因在 issue。 */
  credits: number | null;
  issue?: string;
  /** 不拦着拍，但同意前要看到的提醒。 */
  notes: string[];
};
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
  const general = preflight.blockers.find(({ shotId }) => !shotId)?.message;
  return {
    balance: credits.credits,
    rows: cards.map(({ id, title, number, duration }) => {
      const own = preflight.blockers.filter(({ shotId }) => shotId === id);
      const plain = (message: string) =>
        message.startsWith(`${title}：`)
          ? message.slice(title.length + 1)
          : message;
      const pending = own.filter(({ message }) => /连戏待确认/u.test(message));
      // 拍过旧版、上次没拍成，都不影响再拍一条。
      const stops = own.filter(
        (item) =>
          !pending.includes(item) &&
          !["STALE_RESULT", "GENERATION_FAILED"].includes(item.code)
      );
      const price = preflight.estimatedCreditsByShot[id] ?? null;
      const issue =
        general ??
        (stops[0] && plain(stops[0].message)) ??
        (price === null ? "价钱没算出来，请检查视频模型的设置。" : undefined);
      return {
        id,
        title,
        number,
        seconds: duration,
        credits: issue ? null : price,
        ...(issue && { issue }),
        notes: [
          ...(pending.length
            ? ["人物站位和机位还没核对，会按现在的写法拍。"]
            : []),
          ...(preflight.cards.find((card) => card.id === id)?.wordingNotes ??
            []),
        ],
      };
    }),
  };
}
