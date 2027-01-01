import { Copy, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";

interface InviteCardProps {
  reward: number | undefined;
  inviteData:
    | {
        inviteLink?: string;
        stats?: { completed: number; totalEarned: number };
      }
    | undefined;
}

export function InviteCard({ inviteData, reward }: InviteCardProps) {
  const toast = useToast();
  const link = inviteData?.inviteLink;
  const stats = inviteData?.stats;

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast.success("邀请链接已复制");
    } catch {
      toast.error("没能自动复制，请长按链接复制");
    }
  };

  const share = async () => {
    if (!link) return;
    try {
      await navigator.share({ title: "AI 漫剧工作台邀请", url: link });
    } catch (error) {
      // 自己关掉分享面板不算失败
      if ((error as Error).name !== "AbortError") await copy();
    }
  };

  return (
    <section aria-label="邀请好友" className="bg-card rounded-xl p-5">
      <h2 className="font-semibold">邀请好友</h2>
      <p className="text-muted-foreground mt-1 text-sm">
        {reward === undefined
          ? "好友用你的链接注册后，两个人都能拿到积分。"
          : `好友用你的链接注册后，你们各得 ${reward} 积分。`}
        {stats &&
          stats.completed > 0 &&
          `已邀请 ${stats.completed} 人，得到 ${stats.totalEarned} 积分。`}
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          readOnly
          aria-label="邀请链接"
          value={link ?? "正在读取…"}
          onFocus={(event) => event.target.select()}
          className="bg-secondary text-foreground h-11 w-full min-w-0 rounded-lg px-3 text-sm sm:flex-1"
        />
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11 flex-1"
            disabled={!link}
            onClick={copy}
          >
            <Copy />
            复制链接
          </Button>
          {typeof navigator !== "undefined" && "share" in navigator && (
            <Button
              type="button"
              variant="outline"
              className="h-11 flex-1"
              disabled={!link}
              onClick={share}
            >
              <Share2 />
              分享
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
