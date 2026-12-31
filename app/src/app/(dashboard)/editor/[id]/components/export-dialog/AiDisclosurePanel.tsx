"use client";

import {
  DEFAULT_AI_DISCLOSURE,
  DISCLOSURE_TEXT_MAX_LEN,
  DISCLOSURE_HEAD_SEC_MIN,
  DISCLOSURE_HEAD_SEC_MAX,
  DISCLOSURE_FONT_SCALE_MIN,
  DISCLOSURE_FONT_SCALE_MAX,
  DISCLOSURE_OPACITY_MIN,
  type DisclosurePosition,
  type DisclosureMode,
  type ResolvedAiDisclosure,
} from "@/lib/ai-disclosure";
import type { TitleCardCredentials } from "@/lib/title-cards";
import { ToggleRow } from "./CollapsibleSection";

/** 位置下拉的展示标签（与 DISCLOSURE_POSITIONS 一一对应） */
const POSITION_LABELS: Record<DisclosurePosition, string> = {
  tl: "左上角",
  tr: "右上角",
  bl: "左下角",
  br: "右下角",
  top: "顶部居中",
  bottom: "底部居中",
};

/** 显示时长模式的展示标签 */
const MODE_LABELS: Record<DisclosureMode, string> = {
  always: "全片显示",
  head: "仅片头显示",
};

/**
 * 合规面板：AI 生成内容提示标识 + 片头信息位编号。
 *
 * 法规依据（《微短剧管理办法》，国家广播电视总局令第 16 号，2026-09-01 施行）：
 * - 第三十四条：AI 生成、制作的微短剧应当「在每集明显位置添加提示标识」；
 * - 第二十七条：片头应「在明显位置标注剧名、许可证号、批准文件编号、节目编号」。
 *
 * 字号和时长下限来自 GB 45438-2025 第 5.4 条，由 lib/ai-disclosure 保证。
 */
export function AiDisclosurePanel({
  disclosure,
  credentials,
  onDisclosureChange,
  onCredentialsChange,
  showCredentials = true,
}: {
  /** 已解析的标识配置（含缺省填充，直接用于表单显示） */
  disclosure: ResolvedAiDisclosure;
  /** 片头信息位编号（第二十七条）；缺省为全空 */
  credentials: TitleCardCredentials;
  onDisclosureChange: (next: ResolvedAiDisclosure) => void;
  onCredentialsChange: (next: TitleCardCredentials) => void;
  showCredentials?: boolean;
}) {
  const patch = (part: Partial<ResolvedAiDisclosure>) =>
    onDisclosureChange({ ...disclosure, ...part });

  return (
    <div className="space-y-4">
      {/* ── AI 生成提示标识（第三十四条）── */}
      <div className="space-y-2">
        <ToggleRow
          label="AI 生成提示标识（法定要求）"
          checked={disclosure.enabled}
          onChange={(v) => patch({ enabled: v })}
        />
        <p className="text-muted-foreground text-[11px] leading-relaxed">
          《微短剧管理办法》（广电总局令第 16 号，2026-09-01
          施行）第三十四条要求 AI 生成制作的微短剧在每集明显位置添加提示标识。
          默认开启；关闭后画面不带标识，合规责任由发布方承担，文件信息里仍会注明
          AI 生成。
        </p>

        {disclosure.enabled && (
          <div className="space-y-3 pl-1">
            <div>
              <label className="text-muted-foreground mb-1 block text-sm">
                提示文案
              </label>
              <input
                type="text"
                value={disclosure.text}
                maxLength={DISCLOSURE_TEXT_MAX_LEN}
                placeholder={DEFAULT_AI_DISCLOSURE.text}
                onChange={(e) => patch({ text: e.target.value })}
                className="bg-secondary focus:ring-primary w-full rounded-lg px-3 py-2 text-sm focus:ring-2 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-muted-foreground mb-1 block text-sm">
                  位置
                </label>
                <select
                  value={disclosure.position}
                  aria-label="标识位置"
                  onChange={(e) =>
                    patch({ position: e.target.value as DisclosurePosition })
                  }
                  className="bg-secondary focus:ring-primary w-full rounded-lg px-3 py-2 text-sm focus:ring-2 focus:outline-none"
                >
                  {(Object.keys(POSITION_LABELS) as DisclosurePosition[]).map(
                    (p) => (
                      <option key={p} value={p}>
                        {POSITION_LABELS[p]}
                      </option>
                    )
                  )}
                </select>
                {/* 右侧两档会撞竖屏平台的竖排互动按钮区（点赞/评论/分享），
                    标识被盖住即等同未添加 —— 选中时显式提示风险。 */}
                {(disclosure.position === "tr" ||
                  disclosure.position === "br") && (
                  <p className="mt-1 text-[11px] text-amber-400">
                    右侧可能被抖音/快手的点赞评论按钮遮挡，建议改为左上
                  </p>
                )}
              </div>
              <div>
                <label className="text-muted-foreground mb-1 block text-sm">
                  显示时长
                </label>
                <select
                  value={disclosure.mode}
                  onChange={(e) =>
                    patch({ mode: e.target.value as DisclosureMode })
                  }
                  className="bg-secondary focus:ring-primary w-full rounded-lg px-3 py-2 text-sm focus:ring-2 focus:outline-none"
                >
                  {(Object.keys(MODE_LABELS) as DisclosureMode[]).map((m) => (
                    <option key={m} value={m}>
                      {MODE_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="text-muted-foreground text-sm">
                字号：{Math.round(disclosure.fontScale * 100)}%
                <input
                  aria-label="标识字号"
                  type="range"
                  min={DISCLOSURE_FONT_SCALE_MIN}
                  max={DISCLOSURE_FONT_SCALE_MAX}
                  step={0.01}
                  value={disclosure.fontScale}
                  onChange={(e) => patch({ fontScale: Number(e.target.value) })}
                  className="mt-2 w-full"
                />
              </label>
              <label className="text-muted-foreground text-sm">
                不透明度：{Math.round(disclosure.opacity * 100)}%
                <input
                  aria-label="标识不透明度"
                  type="range"
                  min={DISCLOSURE_OPACITY_MIN}
                  max={1}
                  step={0.01}
                  value={disclosure.opacity}
                  onChange={(e) => patch({ opacity: Number(e.target.value) })}
                  className="mt-2 w-full"
                />
              </label>
            </div>

            <p className="text-muted-foreground text-[11px] leading-relaxed">
              国家标准要求标识文字高度不低于画面短边的
              5%。字号调得更小时，成片按这个下限显示。
            </p>

            {disclosure.mode === "head" && (
              <div>
                <label className="text-muted-foreground mb-1 block text-sm">
                  片头显示秒数：{disclosure.headSec}s
                </label>
                <input
                  type="range"
                  min={DISCLOSURE_HEAD_SEC_MIN}
                  max={DISCLOSURE_HEAD_SEC_MAX}
                  step={1}
                  value={disclosure.headSec}
                  onChange={(e) => patch({ headSec: Number(e.target.value) })}
                  className="w-full"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── 片头信息位编号（第二十七条）── */}
      {showCredentials && (
        <div className="border-border space-y-2 border-t pt-3">
          <p className="text-sm font-medium">片头信息位（选填）</p>
          <p className="text-muted-foreground text-[11px] leading-relaxed">
            第二十七条要求片头标注剧名、许可证号、批准文件编号、节目编号。剧名取自项目名自动标注；
            节目编号在平台审核通过后取得，其余编号由持证方向主管部门取得，填写后会显示在片头标题卡（需开启片头卡），留空则不显示。
          </p>
          <div className="space-y-2 pl-1">
            <CredentialInput
              label="许可证号"
              value={credentials.licenseNo ?? ""}
              onChange={(licenseNo) =>
                onCredentialsChange({ ...credentials, licenseNo })
              }
            />
            <CredentialInput
              label="批准文件编号"
              value={credentials.approvalNo ?? ""}
              onChange={(approvalNo) =>
                onCredentialsChange({ ...credentials, approvalNo })
              }
            />
            <CredentialInput
              label="节目编号"
              value={credentials.programNo ?? ""}
              onChange={(programNo) =>
                onCredentialsChange({ ...credentials, programNo })
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** 单条编号输入行（三项结构一致，抽出避免重复） */
function CredentialInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="text-muted-foreground mb-1 block text-xs">
        {label}
      </label>
      <input
        type="text"
        value={value}
        maxLength={64}
        onChange={(e) => onChange(e.target.value)}
        className="bg-secondary focus:ring-primary w-full rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:outline-none"
      />
    </div>
  );
}
