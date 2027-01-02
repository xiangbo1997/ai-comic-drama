"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect, useRef } from "react";
import { useToast } from "@/components/ui/toast";
import { toFriendlyError } from "@/lib/error-copy";
import {
  fetchCredits,
  fetchCheckinStatus,
  fetchInviteInfo,
  doCheckin,
  fetchPaymentMethods,
  fetchPrices,
  createPayment,
  checkOrderStatus,
  type SelectedProduct,
  type PaymentResult,
} from "./components/constants";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BalanceCard } from "./components/BalanceCard";
import { PriceList } from "./components/PriceList";
import { CreditTransactionsCard } from "./components/CreditTransactionsCard";
import { MembershipCard } from "./components/MembershipCard";
import { RecentOrdersCard } from "./components/RecentOrdersCard";
import { InviteCard } from "./components/InviteCard";
import { PurchaseSection } from "./components/PurchaseSection";
import { PaymentModal } from "./components/PaymentModal";

export default function CreditsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [selectedProduct, setSelectedProduct] =
    useState<SelectedProduct | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<string>("");
  const [paymentResult, setPaymentResult] = useState<PaymentResult | null>(
    null
  );
  // 从支付平台跳回时地址里带着订单号，继续核对那一笔是否到账
  const [pollingOrder, setPollingOrder] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    return params.get("payment") === "success" ? params.get("order") : null;
  });
  // 支付终态提示（过期/取消/失败/确认超时）——此前轮询只判断成功，
  // 其余状态永远停在「等待支付...」（ux-config P0-1）
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const pollCountRef = useRef(0);

  const {
    data: creditsData,
    isLoading: creditsLoading,
    isError: creditsError,
  } = useQuery({
    queryKey: ["credits"],
    queryFn: fetchCredits,
  });

  const { data: checkinData } = useQuery({
    queryKey: ["checkin"],
    queryFn: fetchCheckinStatus,
  });

  const { data: inviteData } = useQuery({
    queryKey: ["invite"],
    queryFn: fetchInviteInfo,
  });

  const checkinMutation = useMutation({
    mutationFn: doCheckin,
    onSuccess: (data: { creditsEarned: number }) => {
      toast.success(`签到成功，得到 ${data.creditsEarned} 积分`);
      queryClient.invalidateQueries({ queryKey: ["credits"] });
      queryClient.invalidateQueries({ queryKey: ["checkin"] });
      queryClient.invalidateQueries({ queryKey: ["credit-transactions"] });
    },
    onError: (error) => {
      toast.error(toFriendlyError(error, "签到失败，请稍后重试").message);
    },
  });

  const { data: prices } = useQuery({
    queryKey: ["prices"],
    queryFn: fetchPrices,
  });

  const { data: paymentInfo } = useQuery({
    queryKey: ["paymentMethods"],
    queryFn: fetchPaymentMethods,
  });

  const paymentMutation = useMutation({
    mutationFn: createPayment,
    onSuccess: (data) => {
      setPaymentResult({
        orderNo: data.orderNo,
        qrCode: data.qrCode,
        paymentUrl: data.paymentUrl,
      });
      // 如果有支付链接，跳转
      if (data.paymentUrl) {
        window.open(data.paymentUrl, "_blank");
      }
      // 开始轮询订单状态
      setPollingOrder(data.orderNo);
    },
  });

  // 轮询订单状态：成功 / 终态（过期、取消、失败）/ 超时三路出口，
  // 不再只判断 isPaid 导致其余情况永远转圈
  useEffect(() => {
    if (!pollingOrder) return;
    pollCountRef.current = 0;
    const MAX_POLLS = 100; // 3s × 100 = 5 分钟确认上限

    // OrderStatus enum 只有 PENDING/PAID/CANCELLED/REFUNDED/EXPIRED，后端从不写
    // FAILED——原 FAILED 键是幽灵态，永远命中不到，故移除。轮询终态只判过期/取消。
    const TERMINAL_MESSAGES: Record<string, string> = {
      EXPIRED: "订单已过期，未扣款，请重新下单",
      CANCELLED: "订单已取消，如需购买请重新下单",
    };

    const interval = setInterval(async () => {
      pollCountRef.current += 1;
      try {
        const order = await checkOrderStatus(pollingOrder);
        if (order.isPaid) {
          setPollingOrder(null);
          setShowPaymentModal(false);
          setPaymentResult(null);
          setSelectedProduct(null);
          queryClient.invalidateQueries({ queryKey: ["credits"] });
          queryClient.invalidateQueries({ queryKey: ["credit-transactions"] });
          queryClient.invalidateQueries({ queryKey: ["recent-orders"] });
          queryClient.invalidateQueries({ queryKey: ["membership"] });
          toast.success(`支付成功！获得 ${order.credits} 积分`);
          return;
        }
        const terminalMessage = TERMINAL_MESSAGES[order.status as string];
        if (terminalMessage) {
          // 回到支付方式选择视图并给出明确文案 + 重新下单出口
          setPollingOrder(null);
          setPaymentResult(null);
          setPaymentError(terminalMessage);
          return;
        }
      } catch {
        // 单次查询失败不终止轮询（网络抖动容忍）；持续失败由超时计数兜底
      }
      if (pollCountRef.current >= MAX_POLLS) {
        setPollingOrder(null);
        setPaymentResult(null);
        setPaymentError("未确认到支付结果，若已扣款请稍后刷新或联系客服");
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [pollingOrder, queryClient, toast]);

  const canBuy = Boolean(paymentInfo?.methods.length);

  const handlePurchase = (product: SelectedProduct) => {
    setSelectedProduct(product);
    setSelectedMethod(paymentInfo?.methods[0]?.id || "");
    setPaymentResult(null);
    setPaymentError(null);
    setShowPaymentModal(true);
  };

  const handleConfirmPayment = () => {
    if (!selectedProduct || !selectedMethod) return;
    setPaymentError(null);
    paymentMutation.mutate({
      type: selectedProduct.type,
      productId: selectedProduct.id,
      paymentMethod: selectedMethod,
    });
  };

  const handleCloseModal = () => {
    setShowPaymentModal(false);
    setPaymentResult(null);
    setSelectedProduct(null);
    setPollingOrder(null);
    setPaymentError(null);
  };

  return (
    <div className="container mx-auto max-w-4xl space-y-4 px-4 py-6 sm:px-6 sm:py-8">
      <h1 className="text-2xl font-bold">积分</h1>
      <BalanceCard
        credits={creditsData?.credits}
        isLoading={creditsLoading}
        isError={creditsError}
        checkin={checkinData}
        checkingIn={checkinMutation.isPending}
        onCheckin={() => checkinMutation.mutate()}
        canBuy={canBuy}
      />
      <MembershipCard canRenew={canBuy} />
      {paymentInfo &&
        (canBuy ? (
          <PurchaseSection info={paymentInfo} onPurchase={handlePurchase} />
        ) : (
          <p className="text-muted-foreground px-1 text-sm">
            现在还不能在线充值，可以每天签到或邀请好友得积分。
          </p>
        ))}
      <PriceList />
      <InviteCard
        inviteData={inviteData}
        reward={prices?.credits.INVITE_REWARD}
      />
      <section aria-label="积分记录" className="bg-card rounded-xl p-5">
        <Tabs defaultValue="records">
          <TabsList className="h-11!">
            <TabsTrigger value="records">积分明细</TabsTrigger>
            <TabsTrigger value="orders">充值订单</TabsTrigger>
          </TabsList>
          <TabsContent value="records" className="mt-3">
            <CreditTransactionsCard />
          </TabsContent>
          <TabsContent value="orders" className="mt-3">
            <RecentOrdersCard />
          </TabsContent>
        </Tabs>
      </section>

      {/* Payment Modal */}
      {showPaymentModal && selectedProduct && (
        <PaymentModal
          selectedProduct={selectedProduct}
          paymentInfo={paymentInfo}
          selectedMethod={selectedMethod}
          onSelectMethod={setSelectedMethod}
          paymentResult={paymentResult}
          pollingOrder={pollingOrder}
          paymentError={paymentError}
          isPending={paymentMutation.isPending}
          isError={paymentMutation.isError}
          errorMessage={paymentMutation.error?.message}
          onConfirm={handleConfirmPayment}
          onClose={handleCloseModal}
        />
      )}
    </div>
  );
}
