import { useQuery } from "@tanstack/react-query";
import { fetchPrices, type Prices } from "./constants";

/** 每项写清按什么算，数字全部来自后台当前单价。 */
function rows({ pricing: p }: Prices) {
  return [
    ["图片", `${p.COST_IMAGE_NORMAL} 到 ${p.COST_IMAGE_WITH_REF}`, "每张"],
    ["视频", `${p.COST_VIDEO_TIER_5S}`, "每 5 秒"],
    ["配音", `${p.COST_TTS_PER_100_CHARS}`, "每 100 字"],
    ["人物三视图", `${Number(p.COST_THREE_VIEWS_PER_VIEW) * 3}`, "每套 3 张"],
  ];
}

export function PriceList() {
  const { data } = useQuery({ queryKey: ["prices"], queryFn: fetchPrices });
  if (!data) return null;
  return (
    <section aria-label="每次大约花多少" className="bg-card rounded-xl p-5">
      <h2 className="font-semibold">每次大约花多少</h2>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {rows(data).map(([name, price, unit]) => (
          <div key={name} className="bg-secondary/50 rounded-lg p-3">
            <dt className="text-muted-foreground text-sm">{name}</dt>
            <dd className="mt-1">
              <span className="text-lg font-semibold">{price}</span> 积分
              <span className="text-muted-foreground block text-xs">
                {unit}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground mt-3 text-sm">
        不同模型价格不同，以生成前显示的为准。和导演聊天、写剧本不花积分。
      </p>
    </section>
  );
}
