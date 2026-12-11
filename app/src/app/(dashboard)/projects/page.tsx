"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { Plus, Loader2, Clapperboard, Wand2, Search } from "lucide-react";
import { Suspense, useState } from "react";
import type { CursorPage, ProjectListItem, SeriesSummary } from "@/types";
import { useDebounce } from "@/hooks/use-debounce";
import { CardGridSkeleton, ErrorState } from "@/components/ui/query-state";
import { useToast } from "@/components/ui/toast";
import { ProjectCard } from "./components/ProjectCard";
import { SeriesSection } from "./components/SeriesSection";
import { CreateSeriesDialog } from "./components/CreateSeriesDialog";
import { ProducerWizardDialog } from "./components/ProducerWizardDialog";

/** 列表页单页条数（服务端上限 100） */
const PROJECTS_PAGE_SIZE = 24;

/**
 * 拉取一页项目。显式带 `limit` 走分页形状 `{ items, nextCursor }`；
 * 搜索交给服务端 `q`（标题 contains 不区分大小写），避免为了过滤把全表拉下来。
 */
async function fetchProjectsPage(
  cursor: string | null,
  q: string
): Promise<CursorPage<ProjectListItem>> {
  const params = new URLSearchParams({ limit: String(PROJECTS_PAGE_SIZE) });
  if (cursor) params.set("cursor", cursor);
  if (q) params.set("q", q);
  const res = await fetch(`/api/projects?${params.toString()}`);
  if (!res.ok) {
    if (res.status === 401) return { items: [], nextCursor: null };
    throw new Error("Failed to fetch projects");
  }
  return res.json();
}

async function fetchSeries(): Promise<SeriesSummary[]> {
  const res = await fetch("/api/series");
  if (!res.ok) {
    if (res.status === 401) return [];
    throw new Error("Failed to fetch series");
  }
  return res.json();
}

async function createProject() {
  const res = await fetch("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "未命名项目" }),
  });
  if (!res.ok) throw new Error("Failed to create project");
  return res.json();
}

async function createEpisode(seriesId: string) {
  const res = await fetch(`/api/series/${seriesId}/episodes`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Failed to create episode");
  return res.json();
}

async function deleteProject(id: string) {
  const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Failed to delete project");
  return res.json();
}

async function dissolveSeries(id: string) {
  const res = await fetch(`/api/series/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Failed to dissolve series");
  return res.json();
}

export default function ProjectsPage() {
  return (
    <Suspense fallback={<CardGridSkeleton count={4} />}>
      <ProjectsWorkspace />
    </Suspense>
  );
}

function ProjectsWorkspace() {
  const router = useRouter();
  const runId = useSearchParams().get("producerRun");
  const linkedProducerRunId =
    runId && /^[A-Za-z0-9_-]{1,128}$/.test(runId) ? runId : undefined;
  const [initialProducerRunId, setInitialProducerRunId] =
    useState(linkedProducerRunId);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [showCreateSeries, setShowCreateSeries] = useState(false);
  const [showProducerWizard, setShowProducerWizard] =
    useState(!!initialProducerRunId);
  const [creatingEpisodeSeriesId, setCreatingEpisodeSeriesId] = useState<
    string | null
  >(null);
  const [dissolvingSeriesId, setDissolvingSeriesId] = useState<string | null>(
    null
  );

  // 搜索走服务端（?q=），按键防抖 300ms 后才进 queryKey 触发请求
  const debouncedSearch = useDebounce(searchQuery, 300);
  const trimmedSearch = debouncedSearch.trim();

  const {
    data: projectPages,
    isLoading,
    error,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    // queryKey 必须含搜索词，否则不同关键词会命中同一份缓存
    queryKey: ["projects", trimmedSearch],
    queryFn: ({ pageParam }) => fetchProjectsPage(pageParam, trimmedSearch),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    // 有项目在生成中时轻量轮询：此前列表页不自动刷新，"生成中"看起来
    // 与已完成一样静止（ux-onboarding P2-10）
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) =>
        page.items.some((p) => p.status === "PROCESSING")
      )
        ? 8000
        : false,
  });
  const projects = projectPages?.pages.flatMap((page) => page.items);

  const { data: seriesList } = useQuery({
    queryKey: ["series"],
    queryFn: fetchSeries,
  });

  const createMutation = useMutation({
    mutationFn: createProject,
    onSuccess: (project) => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      router.push(`/editor/${project.id}`);
    },
    onError: () => {
      toast.error("新建项目失败，请重试");
    },
  });

  const createEpisodeMutation = useMutation({
    mutationFn: createEpisode,
    onSuccess: (project) => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["series"] });
      setCreatingEpisodeSeriesId(null);
      router.push(`/editor/${project.id}`);
    },
    onError: () => {
      setCreatingEpisodeSeriesId(null);
      toast.error("新建一集失败，请重试");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteProject,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["series"] });
      setDeletingId(null);
      toast.success("项目已删除");
    },
    onError: () => {
      setDeletingId(null);
      toast.error("删除失败，请重试");
    },
  });

  const dissolveMutation = useMutation({
    mutationFn: dissolveSeries,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["series"] });
      setDissolvingSeriesId(null);
      toast.success("系列已解散，各集已变为独立项目");
    },
    onError: () => {
      setDissolvingSeriesId(null);
      toast.error("解散失败，请重试");
    },
  });

  // 删除确认带上项目名 + 级联后果：项目下已生成的媒体资产会一并销毁，
  // 此前「此操作不可恢复」未说清用户花积分生成的作品也会蒸发（ux P1）
  const handleDelete = async (
    e: React.MouseEvent,
    project: ProjectListItem
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const ok = await toast.confirm(
      `确定删除「${project.title}」吗？\n项目下的 ${project.scenesCount} 个分镜及已生成的全部图片、视频、配音将一并永久删除，无法恢复。`
    );
    if (ok) {
      setDeletingId(project.id);
      deleteMutation.mutate(project.id);
    }
  };

  const handleCreateEpisode = (seriesId: string) => {
    setCreatingEpisodeSeriesId(seriesId);
    createEpisodeMutation.mutate(seriesId);
  };

  const handleDissolve = async (series: SeriesSummary) => {
    const ok = await toast.confirm(
      `确定解散系列「${series.title}」吗？\n各集会变为独立项目，分镜与已生成的内容不会删除。`
    );
    if (ok) {
      setDissolvingSeriesId(series.id);
      dissolveMutation.mutate(series.id);
    }
  };

  // 按系列分组：seriesId → 该系列的集；无 seriesId 的为独立项目。
  // 注：分组只覆盖「已加载的页」，某系列的后续集会随「加载更多」逐步补齐。
  const episodesBySeries = new Map<string, ProjectListItem[]>();
  const standaloneProjects: ProjectListItem[] = [];
  for (const p of projects ?? []) {
    if (p.seriesId) {
      episodesBySeries.set(p.seriesId, [
        ...(episodesBySeries.get(p.seriesId) ?? []),
        p,
      ]);
    } else {
      standaloneProjects.push(p);
    }
  }
  const hasSeries = (seriesList?.length ?? 0) > 0;
  const isSearching = trimmedSearch.length > 0;
  // 搜索无结果 ≠ 账号没项目：首跑引导空态只在无搜索词时展示
  const isEmpty =
    !isLoading &&
    !error &&
    projects?.length === 0 &&
    !hasSeries &&
    !isSearching;
  const isSearchEmpty =
    !isLoading && !error && isSearching && projects?.length === 0;

  return (
    <div className="container mx-auto px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 sm:mb-8">
        <div>
          <h1 className="text-foreground text-2xl font-bold">视频创作</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            打开项目后可导入分镜并关联资产。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* 一键 AI 制片人（3.1）：一句话点子 → 完整草稿 → 审阅 → 出图 */}
          <button
            onClick={() => setShowProducerWizard(true)}
            className="border-agent/50 text-agent hover:bg-agent/10 flex items-center gap-2 rounded-lg border px-4 py-2 font-medium transition"
          >
            <Wand2 size={18} />
            一键 AI 制片人
          </button>
          <button
            onClick={() => setShowCreateSeries(true)}
            className="border-primary/50 text-primary hover:bg-primary/10 flex items-center gap-2 rounded-lg border px-4 py-2 font-medium transition"
          >
            <Clapperboard size={18} />
            新建系列
          </button>
          <button
            onClick={() => createMutation.mutate()}
            disabled={createMutation.isPending}
            className="bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition disabled:opacity-50"
          >
            {createMutation.isPending ? (
              <Loader2 size={20} className="animate-spin" />
            ) : (
              <Plus size={20} />
            )}
            {createMutation.isPending ? "正在新建项目…" : "新建项目"}
          </button>
        </div>
      </div>

      {/* 标题搜索（服务端 ?q= 过滤，配合游标分页；防抖 300ms） */}
      <div className="relative mb-6">
        <Search
          size={18}
          className="text-muted-foreground absolute top-1/2 left-3 -translate-y-1/2"
        />
        <input
          type="text"
          placeholder="搜索项目标题..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="border-border bg-card w-full rounded-lg border py-2 pr-4 pl-10 transition focus:border-blue-500 focus:outline-none"
        />
      </div>

      {/* Loading State：骨架卡片替代孤零转圈（ux-onboarding P1-5） */}
      {isLoading && <CardGridSkeleton count={4} />}

      {/* 搜索无结果：与「还没有项目」区分，不重复首跑引导 */}
      {isSearchEmpty && (
        <p className="text-muted-foreground py-16 text-center">
          没有匹配「{trimmedSearch}」的项目
        </p>
      )}

      {/* Error State */}
      {error && (
        <ErrorState
          onRetry={() =>
            queryClient.invalidateQueries({ queryKey: ["projects"] })
          }
        />
      )}

      {/* Empty State */}
      {isEmpty && (
        <div className="py-20 text-center">
          <div className="mb-4 text-6xl">🎬</div>
          <h2 className="text-foreground mb-2 text-xl font-semibold">
            还没有项目
          </h2>
          <p className="text-muted-foreground mb-6">
            创建你的第一个漫剧项目吧；要拍多集连载，可以直接「新建系列」
          </p>
          <button
            onClick={() => createMutation.mutate()}
            disabled={createMutation.isPending}
            className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-2 rounded-lg px-6 py-3 font-medium transition"
          >
            <Plus size={20} />
            新建项目
          </button>

          {/* 首跑三步指引：空态是首跑教育的黄金位置。生成依赖用户自配
              API Key，把这一前提在撞墙前讲清（ux-onboarding P1-6） */}
          <div className="mx-auto mt-10 max-w-md text-left">
            <p className="text-foreground mb-4 text-center text-sm font-medium">
              三步开始创作
            </p>
            <ol className="space-y-3">
              <li className="flex items-start gap-3">
                <span className="bg-primary/20 text-primary flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold">
                  1
                </span>
                <span className="text-muted-foreground text-sm">
                  在{" "}
                  <Link
                    href="/settings/ai-models"
                    className="text-primary hover:underline"
                  >
                    设置 › AI 模型配置
                  </Link>{" "}
                  中填入你的 API Key（如
                  DeepSeek），生成能力依赖你自己的模型账号
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="bg-primary/20 text-primary flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold">
                  2
                </span>
                <span className="text-muted-foreground text-sm">
                  新建项目，粘贴小说片段或故事大纲
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="bg-primary/20 text-primary flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold">
                  3
                </span>
                <span className="text-muted-foreground text-sm">
                  一键拆解分镜，逐步生成图片、视频与配音，最后导出成片
                </span>
              </li>
            </ol>
          </div>
        </div>
      )}

      {/* 系列分组（每个系列一个区块，含"新建一集"入口） */}
      {!isLoading &&
        !error &&
        seriesList?.map((series) => (
          <SeriesSection
            key={series.id}
            series={series}
            episodes={episodesBySeries.get(series.id) ?? []}
            deletingId={deletingId}
            creatingEpisode={creatingEpisodeSeriesId === series.id}
            dissolving={dissolvingSeriesId === series.id}
            onDeleteProject={handleDelete}
            onCreateEpisode={handleCreateEpisode}
            onDissolve={handleDissolve}
          />
        ))}

      {/* 独立项目网格 */}
      {!isLoading && !error && standaloneProjects.length > 0 && (
        <section>
          {hasSeries && (
            <h2 className="text-foreground mb-4 text-lg font-semibold">
              独立项目
            </h2>
          )}
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {standaloneProjects.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                deleting={deletingId === project.id}
                onDelete={handleDelete}
              />
            ))}

            {/* New Project Card */}
            <button
              onClick={() => createMutation.mutate()}
              disabled={createMutation.isPending}
              className="border-border bg-card/50 hover:border-primary flex aspect-video flex-col items-center justify-center rounded-xl border-2 border-dashed transition disabled:opacity-50"
            >
              {createMutation.isPending ? (
                <Loader2
                  size={40}
                  className="text-muted-foreground mb-2 animate-spin"
                />
              ) : (
                <Plus size={40} className="text-muted-foreground mb-2" />
              )}
              <span className="text-muted-foreground">创建新项目</span>
            </button>
          </div>
        </section>
      )}

      {/* 游标分页：还有下一页时露出「加载更多」 */}
      {!isLoading && !error && hasNextPage && (
        <div className="mt-8 flex justify-center">
          <button
            onClick={() => fetchNextPage()}
            disabled={isFetchingNextPage}
            className="border-border text-foreground hover:bg-secondary flex items-center gap-2 rounded-lg border px-6 py-2 transition disabled:opacity-50"
          >
            {isFetchingNextPage && (
              <Loader2 size={16} className="animate-spin" />
            )}
            {isFetchingNextPage ? "加载中..." : "加载更多"}
          </button>
        </div>
      )}

      {showCreateSeries && (
        <CreateSeriesDialog
          onClose={() => setShowCreateSeries(false)}
          onCreated={() => setShowCreateSeries(false)}
        />
      )}

      {showProducerWizard && (
        <ProducerWizardDialog
          initialRunId={initialProducerRunId}
          onClose={() => {
            setShowProducerWizard(false);
            setInitialProducerRunId(undefined);
          }}
        />
      )}
    </div>
  );
}
