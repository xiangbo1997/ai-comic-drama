import type { ExportVerification } from "@/lib/export-verification";

export function ExportVerificationSummary({
  verification,
}: {
  verification?: ExportVerification | null;
}) {
  const metrics = verification?.metrics;
  const findings = verification?.findings ?? [];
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
      {verification?.technicalStatus === "unknown" && (
        <p className="font-medium">
          检测未完成，请先保留草稿，待检测工具恢复后重新导出核对。
        </p>
      )}
      {metrics && (
        <>
          {verification?.observed?.hasAudio !== false && (
            <p className="tabular-nums">
              综合响度{" "}
              {metrics.integratedLufs == null
                ? "未测得"
                : metrics.integratedLufs.toFixed(1) + " LUFS"}
              {" · "}真峰值{" "}
              {metrics.truePeakDbtp == null
                ? "未测得"
                : metrics.truePeakDbtp.toFixed(1) + " dBTP"}
            </p>
          )}
          {metrics.dialogueCheck === "unverified" && (
            <p>对白内容和口型尚未核对，请对照剧本试听。</p>
          )}
        </>
      )}
      {findings.length > 0 && (
        <section className="my-2 space-y-1">
          <p className="font-medium">需复核 {findings.length} 项</p>
          <ol
            className="max-h-52 space-y-2 overflow-y-auto rounded-md border p-2"
            aria-label="成片复核时段"
          >
            {findings.map((finding, index) => (
              <li key={finding.code + "-" + index}>
                <p className="font-medium tabular-nums">
                  {finding.severity} ·{" "}
                  {finding.endMs > finding.startMs
                    ? (finding.startMs / 1000).toFixed(3) +
                      "–" +
                      (finding.endMs / 1000).toFixed(3) +
                      " 秒"
                    : "全片"}
                </p>
                <p>{finding.description}</p>
                <p className="text-muted-foreground">{finding.suggestion}</p>
              </li>
            ))}
          </ol>
        </section>
      )}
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
