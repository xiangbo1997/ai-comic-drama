"use client";

import { useState, useEffect } from "react";
import {
  Wand2,
  Plus,
  Loader2,
  ChevronDown,
  ChevronUp,
  ChevronsLeft,
  ChevronsRight,
  FileText,
  Settings,
  User,
  Users,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { ProjectDetail } from "@/types";
import { toFriendlyError } from "@/lib/error-copy";

/** 创作面板折叠态持久化 key */
const COLLAPSE_STORAGE_KEY = "editor-script-panel-collapsed";

/** 探测用户是否已配置可用的大语言模型（与 ModelSelector 共享 ["ai-configs"] 缓存） */
function useHasLLMConfig() {
  const { data } = useQuery({
    queryKey: ["ai-configs"],
    queryFn: async () => {
      const res = await fetch("/api/ai-models/configs");
      if (!res.ok) throw new Error("获取配置失败");
      return res.json() as Promise<{
        configs: Array<{ isEnabled: boolean; provider: { category: string } }>;
      }>;
    },
    staleTime: 30000,
  });
  return {
    // 未加载完成时返回 null，避免引导卡在数据到达前闪烁
    hasLLMConfig: data
      ? data.configs.some((c) => c.isEnabled && c.provider.category === "LLM")
      : null,
  };
}

interface ScriptPanelProps {
  inputText: string;
  onInputChange: (text: string) => void;
  onParse: () => void;
  isParsing: boolean;
  parseError: Error | null;
  project: ProjectDetail;
  showCharacterPanel: boolean;
  onToggleCharacterPanel: () => void;
  onManageCharacters: () => void;
  /** Agent 全自动模式 */
  onStartWorkflow?: () => void;
  isWorkflowRunning?: boolean;
  /** 世界观创作区（DramaScriptPanel），由上层注入，置于输入文本上方 */
  dramaScriptSlot?: React.ReactNode;
}

export function ScriptPanel({
  inputText,
  onInputChange,
  onParse,
  isParsing,
  parseError,
  project,
  showCharacterPanel,
  onToggleCharacterPanel,
  onManageCharacters,
  onStartWorkflow,
  isWorkflowRunning,
  dramaScriptSlot,
}: ScriptPanelProps) {
  const { hasLLMConfig } = useHasLLMConfig();
  // 解析失败映射为可行动文案；未配模型/积分不足附跳转出口，
  // 替代此前一行无跳转的裸红字（ux-onboarding P0-1）
  const parseFriendly = parseError
    ? toFriendlyError(parseError, "解析失败，请重试")
    : null;

  // 创作面板折叠态：服务端与首帧统一渲染展开态（collapsed=false），mounted 后
  // 才从 localStorage 读回，避免 SSR hydration mismatch。此处在 effect 内读取
  // 持久化 UI 状态是 React 官方允许的场景（首帧后同步外部持久化），故按规则例外处理。
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 首帧后读回持久化折叠态，避免 SSR mismatch
    setCollapsed(localStorage.getItem(COLLAPSE_STORAGE_KEY) === "1");
  }, []);
  const toggleCollapsed = (next: boolean) => {
    setCollapsed(next);
    localStorage.setItem(COLLAPSE_STORAGE_KEY, next ? "1" : "0");
  };

  // 桌面折叠偏好不能隐藏手机创作内容；两种布局共用同一个常挂载的输入区。
  return (
    <>
      <div
        className={
          collapsed
            ? "border-border hidden w-12 shrink-0 flex-col items-center gap-1 border-r py-2 md:flex"
            : "hidden"
        }
      >
        <button
          onClick={() => toggleCollapsed(false)}
          className="text-muted-foreground hover:bg-secondary hover:text-foreground rounded p-2 transition"
          title="展开创作面板"
        >
          <ChevronsRight size={16} />
        </button>
        <button
          onClick={() => toggleCollapsed(false)}
          className="text-muted-foreground hover:bg-secondary hover:text-foreground rounded p-2 transition"
          title="世界观创作"
        >
          <Wand2 size={16} />
        </button>
        <button
          onClick={() => toggleCollapsed(false)}
          className="text-muted-foreground hover:bg-secondary hover:text-foreground rounded p-2 transition"
          title="输入文本"
        >
          <FileText size={16} />
        </button>
        <button
          onClick={() => toggleCollapsed(false)}
          className="text-muted-foreground hover:bg-secondary hover:text-foreground relative rounded p-2 transition"
          title="项目角色"
        >
          <Users size={16} />
          {project.characters.length > 0 && (
            <span className="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none">
              {project.characters.length}
            </span>
          )}
        </button>
      </div>
      <div
        className={`border-border flex min-h-0 w-full flex-col overflow-y-auto border-r ${collapsed ? "md:hidden" : "md:w-[24%] md:min-w-[200px] lg:w-[22%] lg:min-w-[256px]"}`}
      >
        {/* slim 头部行：展示标题 + 收起按钮 */}
        <div className="border-border flex h-8 items-center justify-between border-b px-3">
          <span className="text-muted-foreground text-xs">创作面板</span>
          <button
            onClick={() => toggleCollapsed(true)}
            className="text-muted-foreground hover:bg-secondary hover:text-foreground hidden rounded p-1 transition md:block"
            title="收起创作面板"
          >
            <ChevronsLeft size={16} />
          </button>
        </div>
        {/* AI 配置墙前置引导：平台默认无兜底 Key，未配 LLM 时任何解析都会失败。
          此前无任何主动提示，新用户必撞墙后才能从报错里摸索出路 */}
        {hasLLMConfig === false && (
          <div className="border-primary/30 bg-primary/10 m-3 rounded-lg border p-3">
            <div className="flex items-start gap-2">
              <Settings size={16} className="text-primary mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-foreground text-sm font-medium">
                  开始创作前，请先配置 AI 模型
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  平台使用你自己的 API Key 生成内容。请先配置大语言模型（如
                  DeepSeek），否则无法拆解分镜。
                </p>
                <Link
                  href="/settings/ai-models"
                  className="text-primary mt-2 inline-block text-xs font-medium hover:underline"
                >
                  前往配置模型 →
                </Link>
              </div>
            </div>
          </div>
        )}
        {dramaScriptSlot && (
          <div className="border-border border-b">{dramaScriptSlot}</div>
        )}
        <div className="border-border border-b p-4">
          <h2 className="mb-2 font-semibold">输入文本</h2>
          <p className="text-muted-foreground text-sm">
            粘贴小说片段或故事大纲
          </p>
        </div>
        <div className="min-h-48 flex-1 p-4">
          <textarea
            value={inputText}
            onChange={(e) => onInputChange(e.target.value)}
            placeholder={`在这里粘贴你的小说文本...

例如：
林萧匆匆走进公司大楼，今天是她入职的第一天。电梯门打开的瞬间，她与一个西装革履的男人撞了个满怀。

"对不起！"她慌忙道歉。

男人冷冷地看了她一眼，没有说话，径直走进了电梯。

林萧不知道的是，这个男人就是她即将面对的顶头上司——陆景琛。`}
            className="bg-card focus:ring-primary h-full w-full resize-none rounded-lg p-4 text-sm focus:ring-2 focus:outline-none"
          />
        </div>
        <div className="border-border space-y-2 border-t p-4">
          <button
            onClick={onParse}
            disabled={!inputText.trim() || isParsing || isWorkflowRunning}
            className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-secondary flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 transition disabled:cursor-not-allowed"
          >
            {isParsing ? (
              <Loader2 size={20} className="animate-spin" />
            ) : (
              <Wand2 size={20} />
            )}
            {isParsing ? "解析中..." : "智能拆解分镜"}
          </button>
          {onStartWorkflow && (
            <button
              onClick={onStartWorkflow}
              disabled={!inputText.trim() || isParsing || isWorkflowRunning}
              className="bg-agent text-agent-foreground disabled:bg-secondary disabled:text-foreground flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm transition hover:opacity-90 disabled:cursor-not-allowed"
            >
              {isWorkflowRunning ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <Zap size={18} />
              )}
              {isWorkflowRunning ? "Agent 管线运行中..." : "Agent 全自动生成"}
            </button>
          )}
          {parseFriendly && (
            <div className="bg-destructive/10 mt-2 rounded-lg p-3 text-center">
              <p className="text-destructive text-sm">
                {parseFriendly.message}
              </p>
              {parseFriendly.cta && (
                <Link
                  href={parseFriendly.cta.href}
                  className="text-primary mt-1 inline-block text-sm font-medium hover:underline"
                >
                  {parseFriendly.cta.label} →
                </Link>
              )}
            </div>
          )}
        </div>

        {/* 项目角色侧边栏 */}
        <div className="border-border border-t">
          <button
            onClick={onToggleCharacterPanel}
            className="hover:bg-card/50 flex w-full items-center justify-between px-4 py-2 text-sm transition"
          >
            <div className="flex items-center gap-2">
              <Users size={16} className="text-muted-foreground" />
              <span className="text-foreground">项目角色</span>
              {project.characters.length > 0 && (
                <span className="text-muted-foreground text-xs">
                  ({project.characters.length})
                </span>
              )}
            </div>
            {showCharacterPanel ? (
              <ChevronDown size={16} className="text-muted-foreground" />
            ) : (
              <ChevronUp size={16} className="text-muted-foreground" />
            )}
          </button>

          {showCharacterPanel && (
            <div className="bg-card/30 p-3">
              {project.characters.length > 0 ? (
                <div className="space-y-2">
                  {project.characters.map(({ character }) => (
                    <div
                      key={character.id}
                      className="bg-card/50 hover:bg-secondary/50 flex cursor-pointer items-center gap-2 rounded-lg p-2 transition"
                      title={character.description || character.name}
                    >
                      {character.referenceImages?.[0] ? (
                        <img
                          src={character.referenceImages[0]}
                          alt={character.name}
                          className="ring-border h-8 w-8 rounded-full object-cover ring-2"
                        />
                      ) : (
                        <div className="bg-secondary flex h-8 w-8 items-center justify-center rounded-full">
                          <User size={14} className="text-muted-foreground" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">
                          {character.name}
                        </div>
                        {character.description && (
                          <div className="text-muted-foreground truncate text-xs">
                            {character.description}
                          </div>
                        )}
                      </div>
                      {character.referenceImages?.length > 0 && (
                        <div
                          className="h-2 w-2 rounded-full bg-green-500"
                          title="有参考图"
                        />
                      )}
                    </div>
                  ))}
                  <button
                    onClick={onManageCharacters}
                    className="text-muted-foreground hover:bg-secondary/50 hover:text-foreground flex w-full items-center justify-center gap-1 rounded px-2 py-1.5 text-xs transition"
                  >
                    <Plus size={12} />
                    管理角色
                  </button>
                </div>
              ) : (
                <div className="py-4 text-center">
                  <Users
                    size={24}
                    className="text-muted-foreground mx-auto mb-2"
                  />
                  <p className="text-muted-foreground mb-2 text-xs">
                    暂无关联角色
                  </p>
                  <button
                    onClick={onManageCharacters}
                    className="text-primary hover:text-primary/80 text-xs transition"
                  >
                    + 添加角色
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
