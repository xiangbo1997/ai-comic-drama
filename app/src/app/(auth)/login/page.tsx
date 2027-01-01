import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import { getSystemConfig } from "@/lib/system-config";
import { LoginForm } from "./LoginForm";

// 赠送积分由后台设置，打开页面时读取当前值
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const initialCredits = await getSystemConfig("INITIAL_CREDITS");
  return (
    <div className="bg-background flex min-h-screen items-center justify-center px-4 py-8">
      <Suspense
        fallback={
          <Loader2 size={32} className="text-muted-foreground animate-spin" />
        }
      >
        <LoginForm initialCredits={initialCredits} />
      </Suspense>
    </div>
  );
}
