"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Box,
  ChevronRight,
  ImageIcon,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AssetKind, AssetSnapshot } from "@/lib/assets/types";
import { AssetDefinitionFields } from "./AssetDefinitionFields";
import { LibraryAssetCard } from "./LibraryAssetCard";
import { assetCardAction, type AssetCardAction } from "@/lib/assets/authoring";
import { ProjectAssetSetActions } from "./ProjectAssetSetActions";
import { projectAssetsHref } from "@/lib/assets/sets";
import { AssetDetail } from "./AssetDetail";
import { AssetFileActions } from "./AssetFileActions";
import { ASSET_LIBRARIES, assetLibraryHref } from "@/lib/assets/library";
import {
  LegacyCharacters,
  LibraryCharacterCreation,
} from "./LibraryCharacterCreation";
import {
  ASSET_INPUT,
  ASSET_LABEL,
  ASSET_PANEL,
  assetRequest,
  assetUrl,
  fetchAssetProjects,
  selectedAssetMedia,
} from "./asset-api";

interface AssetList {
  items: AssetSnapshot[];
  total: number;
  page: number;
  pageSize: number;
}

export function AssetsWorkspace({
  initialAssetId,
  initialProjectId,
  initialKind,
  initialSearch = "",
  initialVariantId,
  initialAction,
  projectWorkspace,
  creationWorkspace = false,
  onCreationLocationChange,
  onCreationEditingChange,
  storyboard,
}: {
  initialAssetId?: string;
  initialProjectId?: string;
  initialKind?: AssetKind;
  initialSearch?: string;
  initialVariantId?: string;
  initialAction?: string;
  projectWorkspace?: { id: string; title: string };
  creationWorkspace?: boolean;
  onCreationLocationChange?: (kind: AssetKind, assetId?: string) => void;
  onCreationEditingChange?: (editing: boolean) => void;
  storyboard?: { scope: string; version?: number; episodeId?: string };
}) {
  const client = useQueryClient();
  const [selectedId, setSelectedId] = useState(initialAssetId ?? "");
  const [kind, setKind] = useState<AssetKind | "all">(
    initialKind ?? (projectWorkspace ? "character" : "all")
  );
  const [projectId, setProjectId] = useState(
    projectWorkspace?.id ?? initialProjectId ?? ""
  );
  const [search, setSearch] = useState(initialSearch);
  const [query, setQuery] = useState(initialSearch);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState<AssetKind | null>(null);
  const [createDirty, setCreateDirty] = useState(false);
  const [createPending, setCreatePending] = useState(false);
  const [createCloseNotice, setCreateCloseNotice] = useState(false);
  const [dirty, setDirty] = useState(false);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const detailHeading = useRef<HTMLElement>(null);
  const blocked = dirty || createDirty || createPending;
  useEffect(
    () => onCreationEditingChange?.(blocked),
    [blocked, onCreationEditingChange]
  );
  const [notice, setNotice] = useState("");
  const [startMedia, setStartMedia] = useState(
    Boolean(initialKind && initialAssetId && !creationWorkspace)
  );
  const [requestedVariantId, setRequestedVariantId] =
    useState(initialVariantId);
  const [cardAction, setCardAction] = useState<AssetCardAction | undefined>(
    assetCardAction(initialAction)
  );
  const activeKind = kind === "all" ? "character" : kind;
  const standalone = creationWorkspace && !projectWorkspace;
  const importHref = projectWorkspace
    ? `/assets/import-script?workspaceProjectId=${encodeURIComponent(projectWorkspace.id)}`
    : projectId
      ? `/assets/import-script?projectId=${encodeURIComponent(projectId)}`
      : "/assets/import-script";
  const projects = useQuery({
    queryKey: ["asset-projects"],
    queryFn: fetchAssetProjects,
    enabled: !standalone,
    retry: false,
  });
  const list = useQuery({
    queryKey: ["assets", kind, projectId, query, page, !!projectWorkspace],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: "18",
      });
      if (kind !== "all") params.set("kind", kind);
      if (projectId) params.set("projectId", projectId);
      if (projectWorkspace) params.set("scope", "project");
      if (query) params.set("q", query);
      return assetRequest<AssetList>(`/api/assets?${params}`);
    },
    enabled: creationWorkspace || !selectedId,
    refetchInterval: (query) =>
      query.state.data?.items.some((item) =>
        item.plans.some((plan) =>
          ["queued", "running"].includes(plan.status.toLowerCase())
        )
      )
        ? 5000
        : false,
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["asset", selectedId, projectWorkspace?.id, standalone],
    queryFn: async () => {
      const asset = await assetRequest<AssetSnapshot>(assetUrl(selectedId));
      if (
        (projectWorkspace && asset.projectId !== projectWorkspace.id) ||
        (standalone && asset.projectId)
      )
        throw new Error("该资产不在当前资产库。");
      return asset;
    },
    enabled: !!selectedId,
    refetchInterval: selectedId ? 5000 : false,
    retry: false,
  });
  useEffect(() => {
    if (!dirty && !createDirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty, createDirty]);
  const writeLocation = (
    id: string,
    type: AssetKind,
    project: string,
    match: string,
    action?: AssetCardAction,
    variantId?: string
  ) => {
    if (projectWorkspace || standalone) {
      if (creationWorkspace) {
        const url = new URL(window.location.href);
        url.searchParams.set("kind", type);
        if (id) url.searchParams.set("assetId", id);
        else url.searchParams.delete("assetId");
        history.replaceState(null, "", url);
        onCreationLocationChange?.(type, id || undefined);
        return;
      }
      if (!projectWorkspace) return;
      const params = new URLSearchParams({ kind: type });
      if (id) params.set("assetId", id);
      history.replaceState(
        null,
        "",
        `${projectAssetsHref(projectWorkspace.id)}?${params}`
      );
      return;
    }
    if (!initialKind) return;
    const href = assetLibraryHref(type, {
      assetId: id,
      projectId: project,
      q: match,
      action,
      variant: variantId,
      view: type === "character" ? "looks" : undefined,
    });
    if (location.pathname + location.search !== href)
      history.pushState(null, "", href);
  };
  useEffect(() => {
    if (!initialKind || projectWorkspace || standalone) return;
    const restore = () => {
      const url = new URL(location.href);
      const entry = ASSET_LIBRARIES.find(
        (entry) => url.pathname === assetLibraryHref(entry.kind)
      );
      if (!entry && url.pathname !== "/assets") return;
      const search = url.searchParams.get("q") ?? "";
      setKind(entry?.kind ?? initialKind);
      setSelectedId(url.searchParams.get("assetId") ?? "");
      setProjectId(url.searchParams.get("projectId") ?? "");
      setSearch(search);
      setQuery(search);
      setPage(1);
      setCardAction(
        assetCardAction(url.searchParams.get("action") ?? undefined)
      );
      setStartMedia(url.searchParams.has("assetId"));
      setRequestedVariantId(url.searchParams.get("variant") ?? undefined);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [initialKind, projectWorkspace, standalone]);
  const select = (id: string, action?: AssetCardAction, variantId?: string) => {
    if (blocked) {
      setNotice("请先保存或放弃当前修改，再切换资产。");
      return;
    }
    setNotice("");
    const nextKind = detail.data?.kind ?? activeKind;
    if (initialKind) setKind(nextKind);
    setStartMedia(
      Boolean(
        (initialKind || projectWorkspace) &&
        id &&
        (!creationWorkspace || action)
      )
    );
    setRequestedVariantId(variantId);
    setCardAction(action);
    setSelectedId(id);
    writeLocation(id, nextKind, projectId, query, action, variantId);
    if (creationWorkspace) {
      requestAnimationFrame(() => {
        (id ? detailHeading.current : listHeading.current)?.focus();
      });
    }
  };
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["asset", selectedId] }),
      client.invalidateQueries({ queryKey: ["assets"] }),
    ]);
  };
  const created = (asset: AssetSnapshot) => {
    client.setQueryData(
      ["asset", asset.id, projectWorkspace?.id, standalone],
      asset
    );
    setDirty(false);
    setCreating(null);
    setCreateDirty(false);
    setCreateCloseNotice(false);
    const nextId = projectWorkspace && !creationWorkspace ? "" : asset.id;
    setSelectedId(nextId);
    setKind(asset.kind);
    setStartMedia(!!initialKind);
    setCardAction(undefined);
    setRequestedVariantId(undefined);
    writeLocation(nextId, asset.kind, projectId, query);
    void client.invalidateQueries({ queryKey: ["assets"] });
    void client.invalidateQueries({ queryKey: ["characters"] });
  };
  const currentAsset =
    detail.data &&
    (!projectWorkspace || detail.data.projectId === projectWorkspace.id)
      ? detail.data
      : undefined;
  const displayedKind = currentAsset?.kind ?? activeKind;
  useEffect(() => {
    if (
      !initialKind ||
      projectWorkspace ||
      standalone ||
      !detail.data ||
      !selectedId
    )
      return;
    const href = assetLibraryHref(detail.data.kind, {
      assetId: selectedId,
      projectId,
      q: query,
      variant: requestedVariantId,
      action: cardAction,
      view: detail.data.kind === "character" ? "looks" : undefined,
    });
    if (location.pathname + location.search !== href)
      history.replaceState(null, "", href);
  }, [
    initialKind,
    projectWorkspace,
    standalone,
    detail.data,
    selectedId,
    projectId,
    query,
    requestedVariantId,
    cardAction,
  ]);
  const possibleKinds = creationWorkspace
    ? [ASSET_LIBRARIES[0], ASSET_LIBRARIES[2], ASSET_LIBRARIES[1]]
    : ASSET_LIBRARIES;
  const kindNavigation = (
    <nav
      aria-label="资产子库"
      className={
        creationWorkspace
          ? "bg-muted/50 grid min-w-0 grid-cols-3 gap-1 rounded-xl p-1 sm:w-72"
          : "border-border bg-card grid grid-cols-3 gap-1 rounded-xl border p-1"
      }
    >
      {possibleKinds.map((entry) => (
        <Button
          key={entry.kind}
          asChild
          variant={displayedKind === entry.kind ? "secondary" : "ghost"}
        >
          <Link
            href={
              standalone
                ? `?kind=${entry.kind}`
                : projectWorkspace
                  ? creationWorkspace
                    ? `?projectId=${encodeURIComponent(projectWorkspace.id)}&kind=${entry.kind}`
                    : `${projectAssetsHref(projectWorkspace.id)}?kind=${entry.kind}`
                  : assetLibraryHref(entry.kind, { projectId })
            }
            aria-current={displayedKind === entry.kind ? "page" : undefined}
            onClick={(event) => {
              if (projectWorkspace || standalone || !initialKind || blocked) {
                event.preventDefault();
                if (blocked) {
                  setNotice("请先完成操作，或保存、放弃当前修改。");
                  return;
                }
                setNotice("");
                setKind(entry.kind);
                setSelectedId("");
                if (projectWorkspace || standalone)
                  writeLocation("", entry.kind, projectId, query);
                setPage(1);
              }
            }}
          >
            {creationWorkspace ? entry.noun : entry.label}
          </Link>
        </Button>
      ))}
    </nav>
  );
  const noticePanel = notice && (
    <p
      role="alert"
      className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-500"
    >
      {notice}
    </p>
  );
  const searchForm = (
    <form
      className={
        creationWorkspace ? "flex min-w-0 gap-2" : "flex min-w-48 flex-1 gap-2"
      }
      onSubmit={(event) => {
        event.preventDefault();
        writeLocation(selectedId, activeKind, projectId, search.trim());
        setQuery(search.trim());
        setPage(1);
      }}
    >
      <input
        className={ASSET_INPUT}
        aria-label="搜索资产"
        placeholder="搜索名称"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        maxLength={120}
      />
      <Button type="submit" variant="outline" aria-label="搜索">
        <Search size={16} />
      </Button>
    </form>
  );
  const detailPanel = detail.isPending ? (
    <p className="text-muted-foreground p-8" role="status">
      正在读取资产…
    </p>
  ) : !currentAsset ? (
    <div className="space-y-2">
      <p role="alert" className="text-destructive">
        {detail.error?.message ?? "该资产不属于当前剧。"}
      </p>
      <Button variant="outline" onClick={() => void detail.refetch()}>
        重新读取资产
      </Button>
    </div>
  ) : (
    <AssetDetail
      key={currentAsset.id}
      asset={currentAsset}
      projects={projectWorkspace ? [projectWorkspace] : (projects.data ?? [])}
      initialProjectId={projectId}
      initialMediaTab={creationWorkspace || startMedia}
      initialAction={cardAction}
      onActionComplete={() => setCardAction(undefined)}
      requestedVariantId={requestedVariantId}
      onVariantChange={initialKind ? setRequestedVariantId : undefined}
      creationWorkspace={creationWorkspace}
      onDirty={setDirty}
      onRefresh={refresh}
    />
  );
  const creationList = (
    <aside
      aria-label="资产列表"
      className={`${ASSET_PANEL} min-w-0 space-y-3 ${selectedId ? "hidden lg:block" : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 ref={listHeading} tabIndex={-1} className="font-semibold">
          {possibleKinds.find((entry) => entry.kind === activeKind)?.noun}
          {list.data && (
            <span className="text-muted-foreground ml-2 text-sm font-normal">
              {list.data.total}
            </span>
          )}
        </h2>
        <Button size="sm" onClick={() => setCreating(activeKind)}>
          <Plus size={16} /> 新建
          {possibleKinds.find((entry) => entry.kind === activeKind)?.noun}
        </Button>
      </div>
      {searchForm}
      {list.isPending ? (
        <p role="status" className="text-muted-foreground py-4 text-sm">
          正在读取资产…
        </p>
      ) : list.error ? (
        <div className="space-y-2">
          <p role="alert" className="text-destructive text-sm">
            {list.error.message}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void list.refetch()}
          >
            重试读取列表
          </Button>
        </div>
      ) : !list.data?.items.length ? (
        <p className="text-muted-foreground py-5 text-sm">
          {query
            ? "没有符合搜索条件的资产。"
            : "暂无资产。可手动新建，或从分镜导入。"}
        </p>
      ) : (
        <>
          <ul className="space-y-1.5">
            {list.data.items.map((item) => (
              <CreationAssetRow
                key={item.id}
                asset={item}
                selected={selectedId === item.id}
                onSelect={() => select(item.id)}
              />
            ))}
          </ul>
          {list.data.total > list.data.pageSize && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <Button
                size="sm"
                variant="outline"
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
              >
                上一页
              </Button>
              <span>第 {page} 页</span>
              <Button
                size="sm"
                variant="outline"
                disabled={page * list.data.pageSize >= list.data.total}
                onClick={() => setPage((p) => p + 1)}
              >
                下一页
              </Button>
            </div>
          )}
        </>
      )}
    </aside>
  );
  return (
    <div
      className={
        creationWorkspace
          ? "min-w-0 space-y-4"
          : "container mx-auto max-w-7xl space-y-6 px-4 py-7 sm:px-6"
      }
    >
      {creationWorkspace ? (
        <>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            {kindNavigation}
            {projectWorkspace ? (
              <ProjectAssetSetActions
                projectId={projectWorkspace.id}
                storyboard={storyboard}
                secondary
              />
            ) : (
              <AssetFileActions asset={currentAsset} disabled={blocked} />
            )}
          </div>
          {noticePanel}
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(15rem,18rem)_minmax(0,1fr)]">
            {creationList}
            <section
              ref={detailHeading}
              tabIndex={-1}
              aria-label="当前资产"
              className="min-w-0 space-y-3"
            >
              {selectedId ? (
                <>
                  <Button
                    className="lg:hidden"
                    variant="ghost"
                    onClick={() => select("")}
                  >
                    <ArrowLeft size={16} /> 返回资产列表
                  </Button>
                  {detailPanel}
                </>
              ) : (
                <div
                  className={`${ASSET_PANEL} hidden min-h-56 place-items-center border-dashed text-center lg:grid`}
                >
                  <div className="text-muted-foreground">
                    <ImageIcon size={26} className="mx-auto mb-3" />
                    <p className="text-sm">选择一项资产，查看设定与参考图。</p>
                  </div>
                </div>
              )}
            </section>
          </div>
        </>
      ) : (
        <>
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Box className="text-primary" size={25} />
                <h1 className="text-2xl font-bold">
                  {projectWorkspace
                    ? creationWorkspace
                      ? "制作参考图与音色"
                      : `${projectWorkspace.title} · 剧内资产`
                    : "资产库"}
                </h1>
              </div>
              <p className="text-muted-foreground mt-2 text-sm">
                {projectWorkspace
                  ? creationWorkspace
                    ? "可在卡片上生成参考图，打开角色设定可调整音色。"
                    : "从剧本提取角色、场景和道具，生成参考图后将整套资产入库。"
                  : "统一准备人物、场景和道具，让每个镜头使用明确的视觉版本。"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() =>
                  void (selectedId ? detail.refetch() : list.refetch())
                }
              >
                <RefreshCw size={15} />
                刷新状态
              </Button>
              {projectWorkspace && (
                <Button asChild variant="ghost">
                  <Link href="/assets">总资产库</Link>
                </Button>
              )}
              {!selectedId && !creationWorkspace && (
                <Button asChild variant="secondary">
                  <Link href={importHref}>从剧本导入</Link>
                </Button>
              )}
            </div>
          </header>
          {projectWorkspace && !selectedId && (
            <ProjectAssetSetActions
              projectId={projectWorkspace.id}
              storyboard={storyboard}
            />
          )}
          {kindNavigation}
          {noticePanel}
          {selectedId ? (
            <>
              <Button variant="ghost" onClick={() => select("")}>
                返回资产列表
              </Button>
              {detailPanel}
            </>
          ) : (
            <>
              <section className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">
                  {
                    ASSET_LIBRARIES.find((entry) => entry.kind === activeKind)
                      ?.label
                  }
                </h2>
                {(initialKind || kind !== "all"
                  ? [activeKind]
                  : ASSET_LIBRARIES.map((entry) => entry.kind)
                ).map((k) => (
                  <Button key={k} onClick={() => setCreating(k)}>
                    <Plus size={15} />
                    新建
                    {ASSET_LIBRARIES.find((entry) => entry.kind === k)?.noun}
                  </Button>
                ))}
              </section>
              <section className="flex flex-wrap items-end gap-3">
                {!projectWorkspace && (
                  <label className="text-muted-foreground min-w-40 flex-1 text-xs">
                    作品范围
                    <select
                      className={`${ASSET_INPUT} text-foreground mt-1`}
                      aria-label="作品范围"
                      value={projectId}
                      onChange={(e) => {
                        writeLocation("", activeKind, e.target.value, query);
                        setProjectId(e.target.value);
                        setPage(1);
                      }}
                    >
                      <option value="">我的全部资产</option>
                      {projects.data?.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {searchForm}
              </section>
              {projects.error && (
                <p role="alert" className="text-destructive text-sm">
                  作品列表读取失败：{projects.error.message}
                </p>
              )}
              {list.isPending ? (
                <p className="text-muted-foreground p-12 text-center">
                  正在读取资产…
                </p>
              ) : list.error ? (
                <p role="alert" className="text-destructive">
                  {list.error.message}
                </p>
              ) : !list.data?.items.length ? (
                <div
                  className={`${ASSET_PANEL} border-dashed py-16 text-center`}
                >
                  <ImageIcon
                    className="text-muted-foreground mx-auto mb-3"
                    size={32}
                  />
                  <p>还没有符合条件的资产</p>
                  <p className="text-muted-foreground mt-2 text-sm">
                    {creationWorkspace
                      ? "识别上方分镜或手动新建资产。"
                      : "新建设定或从已保存剧本提取，再生成并审核参考图。"}
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {list.data.items.map((asset) => (
                      <LibraryAssetCard
                        key={asset.id}
                        asset={asset}
                        quickGenerate={Boolean(projectWorkspace)}
                        onOpen={(action, variantId) =>
                          select(asset.id, action, variantId)
                        }
                      />
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-muted-foreground">
                      共 {list.data.total} 项
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={page === 1}
                        onClick={() => setPage((p) => p - 1)}
                      >
                        上一页
                      </Button>
                      <span>第 {page} 页</span>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={page * list.data.pageSize >= list.data.total}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        下一页
                      </Button>
                    </div>
                  </div>
                </>
              )}
              {initialKind && activeKind === "character" && !projectId && (
                <LegacyCharacters
                  key={query}
                  search={query}
                  onPrepared={created}
                />
              )}
            </>
          )}
        </>
      )}
      {creating === "character" && !projectWorkspace && !standalone && (
        <LibraryCharacterCreation
          importHref={importHref}
          onSaved={created}
          onDirty={setCreateDirty}
          onClose={() => {
            setCreating(null);
            setCreateDirty(false);
          }}
        />
      )}
      <Dialog
        open={
          !!creating &&
          (creating !== "character" || !!projectWorkspace || standalone)
        }
        onOpenChange={(open) => {
          if (!open && !createPending) {
            if (createDirty) setCreateCloseNotice(true);
            else setCreating(null);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              创建{creating ? ASSET_LABEL[creating] : "资产"}
            </DialogTitle>
            <DialogDescription>
              先保存文字身份与视觉设定，再单独准备参考图片。
            </DialogDescription>
          </DialogHeader>
          {creating &&
            (creating !== "character" || projectWorkspace || standalone) && (
              <CreateAssetForm
                key={creating}
                kind={creating}
                projectId={projectId}
                scoped={Boolean(projectWorkspace)}
                onPending={setCreatePending}
                onSaved={created}
                onDirty={setCreateDirty}
                onCancel={() => {
                  setCreating(null);
                  setCreateDirty(false);
                  setCreateCloseNotice(false);
                }}
              />
            )}
          {createCloseNotice && (
            <p role="alert" className="text-xs text-amber-500">
              新建内容尚未保存。请先保存，或点击「放弃新建」。
            </p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CreationAssetRow({
  asset,
  selected,
  onSelect,
}: {
  asset: AssetSnapshot;
  selected: boolean;
  onSelect: () => void;
}) {
  const base =
    asset.revision.variants.find((variant) => variant.role === "base") ??
    asset.revision.variants[0];
  const reference = selectedAssetMedia(base);
  const preview =
    reference ??
    base?.media.find(
      (image) => image.technicalStatus === "valid" && !image.lateCandidate
    );
  const states = asset.plans.map(({ status }) => status.toUpperCase());
  const status = states.includes("UNKNOWN")
    ? "结果待核对"
    : states.some((state) => state === "QUEUED" || state === "RUNNING")
      ? "参考图生成中"
      : reference
        ? "已选主图"
        : preview
          ? "有候选图"
          : "待准备参考图";
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-label={`打开${asset.name}`}
        aria-current={selected ? "true" : undefined}
        className={`hover:bg-muted/60 flex min-h-16 w-full min-w-0 items-center gap-3 rounded-lg border px-2 py-1.5 text-left ${selected ? "border-primary/40 bg-primary/5" : "border-transparent"}`}
      >
        <span className="bg-muted text-muted-foreground grid size-12 shrink-0 place-items-center overflow-hidden rounded-md">
          {preview ? (
            <img
              src={preview.contentUrl}
              alt=""
              loading="lazy"
              className="size-full object-contain"
            />
          ) : (
            <ImageIcon size={18} />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium break-words">{asset.name}</span>
          <span className="text-muted-foreground block text-xs">{status}</span>
        </span>
        <ChevronRight size={14} className="text-muted-foreground shrink-0" />
      </button>
    </li>
  );
}

function CreateAssetForm({
  kind,
  onSaved,
  onDirty,
  onCancel,
  projectId,
  onPending,
  scoped,
}: {
  kind: AssetKind;
  scoped: boolean;
  projectId: string;
  onPending: (pending: boolean) => void;
  onSaved: (asset: AssetSnapshot) => void;
  onDirty: (dirty: boolean) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [joinProject, setJoinProject] = useState(false);
  const [createdAsset, setCreatedAsset] = useState<AssetSnapshot>();
  const locked = Boolean(createdAsset);
  const [description, setDescription] = useState("");
  const [style, setStyle] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [quote, setQuote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [operationId] = useState(() => crypto.randomUUID());
  const [aiSuggested, setAiSuggested] = useState(false);
  const assist = useMutation({
    mutationFn: () =>
      assetRequest<{ description: string }>(
        "/api/characters/generate-description",
        {
          name: name.trim(),
          kind,
          description: description.slice(0, 4000),
        }
      ),
    onSuccess: (result) => {
      setDescription(result.description);
      setAiSuggested(true);
      onDirty(true);
    },
  });
  const savingRef = useRef(false);
  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    onPending(true);
    setError("");
    try {
      const asset =
        createdAsset ??
        (await assetRequest<AssetSnapshot>("/api/assets", {
          kind,
          ...(scoped ? { projectId } : {}),
          name: name.trim(),
          definition: {
            description: description.trim(),
            style: style.trim(),
            ...Object.fromEntries(
              Object.entries(fields).filter(([, value]) => value.trim())
            ),
          },
          source: {
            kind: "manual",
            ...(aiSuggested
              ? { descriptionOrigin: "creative-suggestion" }
              : {}),
            ...(quote.trim() ? { quote: quote.trim() } : {}),
          },
          operationId,
        }));
      if (joinProject && projectId) {
        setCreatedAsset(asset);
        await assetRequest(`${assetUrl(asset.id)}/adopt`, {
          projectId,
          revisionId: asset.currentRevisionId,
          name: asset.name,
          operationId,
        });
        const updated = await assetRequest<AssetSnapshot>(assetUrl(asset.id));
        onSaved(updated);
      } else {
        onSaved(asset);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请保留输入");
    } finally {
      savingRef.current = false;
      setSaving(false);
      onPending(false);
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="space-y-4"
      onChange={() => onDirty(true)}
    >
      <label className="block text-sm">
        资产名称
        <input
          aria-label="资产名称"
          className={`${ASSET_INPUT} mt-1`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
          disabled={saving || locked}
          required
        />
      </label>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="library-asset-description" className="text-sm">
          视觉设定
        </label>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={
            saving ||
            locked ||
            assist.isPending ||
            !name.trim() ||
            name.trim().length > 100
          }
          onClick={() => assist.mutate()}
        >
          {assist.isPending ? "补全视觉设定中…" : "AI 补全视觉设定"}
        </Button>
      </div>
      <div>
        <textarea
          id="library-asset-description"
          aria-label="视觉设定"
          className={`${ASSET_INPUT} mt-1 min-h-32`}
          placeholder={
            kind === "location"
              ? "门窗、出入口、主要陈设与空间关系"
              : "轮廓、材质、颜色、尺寸依据与关键标记"
          }
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={16000}
          disabled={saving || locked || assist.isPending}
          required
        />
        {assist.error && (
          <p role="alert" className="text-destructive text-xs">
            {assist.error.message}
          </p>
        )}
      </div>
      {kind !== "character" && (
        <AssetDefinitionFields
          kind={kind}
          value={fields}
          disabled={saving || locked}
          onChange={(key, value) =>
            setFields((previous) => ({ ...previous, [key]: value }))
          }
        />
      )}
      <label className="block text-sm">
        画风
        <input
          className={`${ASSET_INPUT} mt-1`}
          value={style}
          onChange={(e) => setStyle(e.target.value)}
          maxLength={200}
          disabled={saving || locked}
        />
      </label>
      <label className="block text-sm">
        来源原句（可选）
        <textarea
          className={`${ASSET_INPUT} mt-1`}
          value={quote}
          onChange={(e) => setQuote(e.target.value)}
          maxLength={4000}
          disabled={saving || locked}
        />
      </label>
      {projectId && !scoped && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={joinProject}
            disabled={saving || locked}
            onChange={(event) => setJoinProject(event.target.checked)}
          />
          同时加入当前作品
        </label>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <Button
        className="w-full"
        type="submit"
        disabled={
          saving || assist.isPending || !name.trim() || !description.trim()
        }
      >
        {locked
          ? saving
            ? "正在加入当前作品…"
            : "重试加入当前作品"
          : saving
            ? `创建${ASSET_LABEL[kind]}中…`
            : joinProject
              ? `创建${ASSET_LABEL[kind]}并加入作品`
              : `创建${ASSET_LABEL[kind]}`}
      </Button>
      <Button
        className="w-full"
        type="button"
        variant="ghost"
        disabled={saving}
        onClick={() => (createdAsset ? onSaved(createdAsset) : onCancel())}
      >
        {locked ? "查看已保存资产" : "放弃新建"}
      </Button>
    </form>
  );
}
