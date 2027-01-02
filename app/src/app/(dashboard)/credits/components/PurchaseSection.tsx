import { Button } from "@/components/ui/button";
import type { PaymentInfo, SelectedProduct } from "./constants";

interface PurchaseSectionProps {
  info: PaymentInfo;
  onPurchase: (product: SelectedProduct) => void;
}

/** 商品全部来自接口，和下单时用的是同一份。 */
export function PurchaseSection({ info, onPurchase }: PurchaseSectionProps) {
  const groups = [
    { type: "credits" as const, title: "积分包", items: info.packages },
    { type: "subscription" as const, title: "会员", items: info.plans },
  ];
  return (
    <section
      id="buy"
      aria-label="充值"
      className="bg-card scroll-mt-20 rounded-xl p-5"
    >
      <h2 className="font-semibold">充值</h2>
      {groups.map(({ type, title, items }) => (
        <div
          key={type}
          id={type === "subscription" ? "membership-plans" : undefined}
          className="mt-4 scroll-mt-20"
        >
          <h3 className="text-muted-foreground mb-2 text-sm">
            {title}
            {type === "subscription" && "，积分付款后一次到账，到期不自动续费"}
          </h3>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {items.map(({ id, name, price, credits }) => (
              <div
                key={id}
                className="border-border flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div className="min-w-0">
                  <p className="text-muted-foreground text-sm">{name}</p>
                  <p className="font-semibold">{credits} 积分</p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 shrink-0"
                  aria-label={`购买${name}，${price} 元`}
                  onClick={() => onPurchase({ type, id, name, price, credits })}
                >
                  ¥{price}
                </Button>
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
