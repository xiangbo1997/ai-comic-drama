import type { ExportVerification } from "@/lib/export-verification";

export function ExportVerificationSummary({
  verification,
}: {
  verification?: ExportVerification | null;
}) {
  return (
    <div
      className="bg-secondary my-3 space-y-1 rounded-lg p-3 text-left text-xs"
      role="status"
    >
      <p className="font-medium">
        {verification?.technicalStatus === "passed"
          ? "编码文件技术检查通过"
          : verification?.technicalStatus === "failed"
            ? "编码文件技术检查失败"
            : "编码文件技术检查尚未确认"}
      </p>
      {verification?.checks.map((check) => (
        <p key={check.key}>
          {check.status === "passed"
            ? "已检查"
            : check.status === "failed"
              ? "有问题"
              : "未确认"}
          ：{check.message}
        </p>
      ))}
      <p>画面内容、全片听审、字幕和封面仍待独立复核。</p>
      {verification?.contentHash && (
        <p className="text-[10px] break-all">
          文件SHA256：{verification.contentHash}
        </p>
      )}
    </div>
  );
}
