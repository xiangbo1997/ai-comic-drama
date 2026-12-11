"use client";

import Link from "next/link";
import { assetLibraryHref, ASSET_LIBRARIES } from "@/lib/assets/library";
import { assetRequest } from "@/components/assets/asset-api";
import type { AssetImageRatio } from "@/lib/assets/image-options";
import type { AssetSnapshot } from "@/lib/assets/types";
import { useState, useCallback, useMemo, useRef, useEffect } from "react";
import {
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { Plus, Settings, Loader2 } from "lucide-react";
import type { CursorPage, CharacterListItem, Tag } from "@/types";
import { useDebounce } from "@/hooks/use-debounce";
import {
  toAppearanceFormData,
  isAppearanceEmpty,
} from "@/components/appearance-editor";
import {
  createCharacter,
  updateCharacter,
  deleteCharacter,
  fetchCharacterUsage,
  generateReference,
  pollReferenceGeneration,
  fetchReferenceGenerations,
  selectReference,
  generateThreeViews,
  generateExpressions,
  fetchTags,
  generateDescription,
  type CharacterFormData,
  type GenerateOptions,
  type ReferenceCandidate,
} from "./components/constants";
import { toFriendlyError } from "@/lib/error-copy";
import { ErrorState, LoadingState } from "@/components/ui/query-state";
import { SearchAndFilter } from "./components/SearchAndFilter";
import { CharacterCard } from "./components/CharacterCard";
import { CreateCharacterModal } from "./components/CreateCharacterModal";
import { TagManagerModal } from "./components/TagManagerModal";
import {
  GenerateReferenceModal,
  type CharacterGenerationKind,
} from "./components/GenerateReferenceModal";
import { ReferenceCandidateGallery } from "./components/ReferenceCandidateGallery";
import { useToast } from "@/components/ui/toast";

/** 角色库单页条数（服务端上限 100） */
const CHARACTERS_PAGE_SIZE = 24;

export default function CharacterLibrary({
  initialSearch = "",
  initialProjectId,
}: {
  initialSearch?: string;
  initialProjectId?: string;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [uploadingBaseImageId, setUploadingBaseImageId] = useState<
    string | null
  >(null);
  const [showTagManager, setShowTagManager] = useState(false);

  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [generationKind, setGenerationKind] =
    useState<CharacterGenerationKind>("reference");
  // 同角色不同类型允许并行；同步锁仅防止同类任务在状态更新前重复提交。
  const generationLocks = useRef(new Set<string>());
  const recoveredReferenceTasks = useRef(new Set<string>());
  const [generateModalCharacterId, setGenerateModalCharacterId] = useState<
    string | null
  >(null);
  const [generateOptions, setGenerateOptions] = useState<GenerateOptions>({
    source: "none",
    customPrompt: "",
    uploadedImage: null,
    imageConfigId: undefined,
    count: 1,
  });

  // 多候选画廊（批次 2 · 1.4B）：生成完成弹候选，点选一张入库。
  // gallery 与 generateModal 独立，用生成的角色 ID 定位入库目标。
  // 并发生成后多个角色可能先后出候选，改用队列依次弹出，避免后到者覆盖前者丢掉已扣费候选。
  const [candidateQueue, setCandidateQueue] = useState<
    {
      characterId: string;
      characterName: string;
      candidates: ReferenceCandidate[];
    }[]
  >([]);
  const [selectingUrl, setSelectingUrl] = useState<string | null>(null);

  // 改定妆锚进行中的图片 URL，按角色 ID 记录（批 5 · H1）。
  // 与 generatingIds 同模式按角色隔离：A 角色改锚不该禁掉 B 角色的按钮。
  const [settingCanonicalUrls, setSettingCanonicalUrls] = useState<
    Record<string, string>
  >({});

  // 按角色 ID 记录进行中的生成任务，多路并发互不阻塞
  //（此前全局 isPending 一人生成、整个角色库按钮全禁用）
  const [generatingIds, setGeneratingIds] = useState<Set<string>>(new Set());
  const [threeViewsGeneratingIds, setThreeViewsGeneratingIds] = useState<
    Set<string>
  >(new Set());
  const [expressionsGeneratingIds, setExpressionsGeneratingIds] = useState<
    Set<string>
  >(new Set());

  const [currentImageIndices, setCurrentImageIndices] = useState<
    Record<string, number>
  >({});
  const [showAppearanceEditor, setShowAppearanceEditor] = useState(false);
  const [formData, setFormData] = useState<CharacterFormData>({
    name: "",
    gender: "female",
    age: "",
    description: "",
    voiceId: "",
    voiceProvider: "volcano",
    tagIds: [],
    appearance: toAppearanceFormData(null),
  });

  const handleNextImage = useCallback(
    (characterId: string, totalImages: number) => {
      setCurrentImageIndices((prev) => ({
        ...prev,
        [characterId]:
          ((prev[characterId] ?? totalImages - 1) + 1) % totalImages,
      }));
    },
    []
  );

  const handlePrevImage = useCallback(
    (characterId: string, totalImages: number) => {
      setCurrentImageIndices((prev) => ({
        ...prev,
        [characterId]:
          ((prev[characterId] ?? totalImages - 1) - 1 + totalImages) %
          totalImages,
      }));
    },
    []
  );

  const handleDeleteImage = useCallback(
    async (characterId: string, imageIndex: number) => {
      const ok = await toast.confirm("确定要删除这张图片吗？");
      if (!ok) return;
      try {
        const res = await fetch(
          `/api/characters/${characterId}/images?index=${imageIndex}`,
          {
            method: "DELETE",
          }
        );
        if (!res.ok) {
          const error = await res.json();
          throw new Error(error.error || "删除失败");
        }
        setCurrentImageIndices((prev) => {
          const newIndices = { ...prev };
          delete newIndices[characterId];
          return newIndices;
        });
        queryClient.invalidateQueries({ queryKey: ["characters"] });
        toast.success("图片已删除");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "删除失败");
      }
    },
    [toast, queryClient]
  );

  const openGenerateModal = useCallback(
    (
      characterId: string,
      defaultSource: "none" | "upload" | "existing" = "none"
    ) => {
      setGenerateModalCharacterId(characterId);
      setGenerationKind("reference");
      setGenerateOptions({
        source: defaultSource,
        customPrompt: "",
        uploadedImage: null,
        imageConfigId: undefined,
        count: 1,
      });
      setShowGenerateModal(true);
    },
    []
  );

  const openGenerateSheet = useCallback(
    (
      characterId: string,
      kind: Exclude<CharacterGenerationKind, "reference">
    ) => {
      openGenerateModal(characterId);
      setGenerationKind(kind);
    },
    [openGenerateModal]
  );

  const closeGenerateModal = () => {
    setShowGenerateModal(false);
    setGenerateModalCharacterId(null);
    setGenerateOptions({
      source: "none",
      customPrompt: "",
      uploadedImage: null,
      imageConfigId: undefined,
      count: 1,
    });
  };

  const handleGenerate = (aspectRatio?: AssetImageRatio) => {
    if (!generateModalCharacterId) return;
    const lockKey = `${generationKind}:${generateModalCharacterId}`;
    if (generationLocks.current.has(lockKey)) return;
    generationLocks.current.add(lockKey);
    if (generationKind !== "reference") {
      const mutation =
        generationKind === "threeViews"
          ? generateThreeViewsMutation
          : generateExpressionsMutation;
      mutation.mutate({
        id: generateModalCharacterId,
        imageConfigId: generateOptions.imageConfigId,
        customPrompt: generateOptions.customPrompt.trim() || undefined,
      });
      closeGenerateModal();
      return;
    }
    const options: {
      baseImage?: string;
      customPrompt?: string;
      useExistingImage?: boolean;
      existingImageIndex?: number;
      imageConfigId?: string;
      count?: number;
      aspectRatio?: AssetImageRatio;
    } = { aspectRatio };
    if (generateOptions.customPrompt.trim()) {
      options.customPrompt = generateOptions.customPrompt.trim();
    }
    if (generateOptions.imageConfigId) {
      options.imageConfigId = generateOptions.imageConfigId;
    }
    if (generateOptions.source === "upload" && generateOptions.uploadedImage) {
      options.baseImage = generateOptions.uploadedImage;
    } else if (generateOptions.source === "existing") {
      options.useExistingImage = true;
      options.existingImageIndex =
        currentImageIndices[generateModalCharacterId] ??
        Math.max(
          0,
          (characters?.find((c) => c.id === generateModalCharacterId)
            ?.referenceImages.length ?? 0) - 1
        );
    }
    // 多候选档位（缺省 1，零回归）
    options.count = generateOptions.count ?? 1;
    generateMutation.mutate({ id: generateModalCharacterId, options });
    closeGenerateModal();
  };

  const { data: tags = [] } = useQuery({
    queryKey: ["tags"],
    queryFn: fetchTags,
  });

  const tagsByCategory = useMemo(
    () =>
      tags.reduce(
        (acc, tag) => {
          const category = tag.category || "other";
          if (!acc[category]) acc[category] = [];
          acc[category].push(tag);
          return acc;
        },
        {} as Record<string, Tag[]>
      ),
    [tags]
  );

  // 搜索框每次按键都会触发一次角色列表请求（queryKey 直接吃 searchQuery）。
  // 用防抖值喂 queryKey，输入本身仍即时受控，只延后触发查询（ux P2-2）。
  const debouncedSearchQuery = useDebounce(searchQuery, 300);

  // 游标分页：每次只取 24 个角色（含 tags/referenceAssets 的行较重，
  // 此前一次性拉全表，角色库一大首屏就卡）。搜索/标签筛选仍由服务端完成。
  const {
    data: characterPages,
    isLoading,
    // 后台刷新失败时保留已有卡片，不能隐藏刚从保存响应同步的新图。
    isLoadingError: isError,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    // queryKey 含搜索词 + 标签 + 分页（游标由 pageParam 承载，无需入 key）
    queryKey: ["characters", debouncedSearchQuery, selectedTagIds],
    queryFn: async ({ pageParam }): Promise<CursorPage<CharacterListItem>> => {
      const params = new URLSearchParams({
        limit: String(CHARACTERS_PAGE_SIZE),
      });
      if (debouncedSearchQuery.trim())
        params.set("search", debouncedSearchQuery.trim());
      if (selectedTagIds.length > 0)
        params.set("tags", selectedTagIds.join(","));
      if (pageParam) params.set("cursor", pageParam);
      const res = await fetch(`/api/characters?${params.toString()}`);
      if (!res.ok) {
        if (res.status === 401) return { items: [], nextCursor: null };
        throw new Error("获取角色列表失败");
      }
      return res.json();
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    staleTime: 30_000,
  });
  const characters = characterPages?.pages.flatMap((page) => page.items);

  const resetForm = () => {
    setFormData({
      name: "",
      gender: "female",
      age: "",
      description: "",
      voiceId: "",
      voiceProvider: "volcano",
      tagIds: [],
      appearance: toAppearanceFormData(null),
    });
    setShowAppearanceEditor(false);
  };

  // CRUD 三 mutation 补 onError：此前失败完全静默，弹窗关闭 + loading 结束，
  // 用户误以为成功——「欺骗性成功」比报错更糟（ux-config P1-4）
  const createMutation = useMutation({
    mutationFn: createCharacter,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["characters"] });
      setShowCreateModal(false);
      resetForm();
    },
    onError: (error) => {
      toast.error(toFriendlyError(error, "创建角色失败").message);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) =>
      updateCharacter(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["characters"] });
      setEditingId(null);
    },
    onError: (error) => {
      toast.error(toFriendlyError(error, "保存角色失败").message);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteCharacter,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["characters"] });
    },
    onError: (error) => {
      toast.error(toFriendlyError(error, "删除角色失败").message);
    },
  });

  // 点选一张候选入库（批次 2 · 1.4B）：不扣费，成功后刷新角色列表
  const selectMutation = useMutation({
    mutationFn: ({ id, imageUrl }: { id: string; imageUrl: string }) =>
      selectReference(id, imageUrl),
    onSuccess: (data, { id, imageUrl }) => {
      const savedCharacter = data.character;
      const images =
        savedCharacter?.referenceImages ??
        characters?.find((character) => character.id === id)?.referenceImages;
      const imageIndex = images?.indexOf(imageUrl) ?? -1;
      // 新图追加在末尾：先同步已保存的图片列表，再把轮播切到这张，避免继续显示旧图。
      if (savedCharacter) {
        queryClient.setQueryData<InfiniteData<CursorPage<CharacterListItem>>>(
          ["characters", debouncedSearchQuery, selectedTagIds],
          (old) =>
            old && {
              ...old,
              pages: old.pages.map((page) => ({
                ...page,
                items: page.items.map((character) =>
                  character.id === id
                    ? { ...character, ...savedCharacter }
                    : character
                ),
              })),
            }
        );
      }
      if (imageIndex >= 0) {
        setCurrentImageIndices((prev) => ({ ...prev, [id]: imageIndex }));
      }
      queryClient.invalidateQueries({ queryKey: ["characters"] });
      queryClient.invalidateQueries({
        queryKey: ["character-reference-generations"],
      });
      setCandidateQueue((prev) =>
        prev.filter(
          (batch) =>
            batch.characterId !== id ||
            !batch.candidates.some(
              (candidate) => candidate.imageUrl === imageUrl
            )
        )
      );
      toast.success("参考图已保存");
    },
    onError: (error) => {
      toast.error(toFriendlyError(error, "保存参考图失败").message);
    },
    onSettled: () => {
      setSelectingUrl(null);
    },
  });

  // 把某张已在库的参考图设为定妆照（批 5 · H1）：不扣费，只改锚。
  // 服务端经 lib/canonical-anchor 在同一事务里同步 Character.canonicalImageUrl
  // 与 CharacterReferenceAsset.isCanonical 两处，避免手动/自动出图路径锚到不同图。
  const setCanonicalMutation = useMutation({
    mutationFn: ({ id, imageUrl }: { id: string; imageUrl: string }) =>
      selectReference(id, imageUrl, { setCanonical: true }),
    onMutate: ({ id, imageUrl }) => {
      setSettingCanonicalUrls((prev) => ({ ...prev, [id]: imageUrl }));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["characters"] });
      toast.success("已设为定妆照，后续出图以这张为长相基准");
    },
    onError: (error) => {
      toast.error(toFriendlyError(error, "设置定妆照失败").message);
    },
    onSettled: (_data, _error, { id }) => {
      setSettingCanonicalUrls((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
  });

  const handleSetCanonical = useCallback(
    (characterId: string, imageUrl: string) => {
      setCanonicalMutation.mutate({ id: characterId, imageUrl });
    },
    [setCanonicalMutation]
  );

  const generateMutation = useMutation({
    mutationFn: ({
      id,
      options,
      taskId,
    }: {
      id: string;
      taskId?: string;
      options?: {
        baseImage?: string;
        customPrompt?: string;
        useExistingImage?: boolean;
        existingImageIndex?: number;
        imageConfigId?: string;
        count?: number;
        aspectRatio?: AssetImageRatio;
      };
    }) =>
      taskId
        ? pollReferenceGeneration(id, taskId)
        : generateReference(id, options || {}),
    onMutate: ({ id }) => {
      setGeneratingIds((prev) => new Set(prev).add(id));
    },
    onSuccess: (data, { id }) => {
      recoveredReferenceTasks.current.add(data.taskId);
      const candidates = data.candidates ?? [];
      if (candidates.length === 0) {
        toast.error("未生成任何候选参考图，请重试");
        return;
      }
      // 单张（count=1，零回归）：自动入库，不弹画廊
      if (candidates.length === 1) {
        setSelectingUrl(candidates[0].imageUrl);
        selectMutation.mutate({ id, imageUrl: candidates[0].imageUrl });
        return;
      }
      // 多张：入队候选画廊供点选（并发时依次弹出）
      const characterName =
        characters?.find((c) => c.id === id)?.name ?? "角色";
      setCandidateQueue((prev) => [
        ...prev,
        { characterId: id, characterName, candidates },
      ]);
    },
    onError: (error) => {
      // 积分不足附「去充值」出口（消息已含差额），不足时不再是死胡同
      const fe = toFriendlyError(error, "生成参考图失败");
      toast.error(fe.message, fe.cta);
    },
    onSettled: (_data, _error, { id }) => {
      generationLocks.current.delete(`reference:${id}`);
      setGeneratingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setUploadingBaseImageId(null);
    },
  });

  const referenceRecovery = useQuery({
    queryKey: ["character-reference-generations"],
    queryFn: fetchReferenceGenerations,
    refetchOnWindowFocus: false,
  });
  const { mutate: resumeReferenceGeneration } = generateMutation;
  useEffect(() => {
    for (const task of referenceRecovery.data?.tasks ?? []) {
      const lockKey = `reference:${task.characterId}`;
      if (
        recoveredReferenceTasks.current.has(task.taskId) ||
        generationLocks.current.has(lockKey)
      )
        continue;
      recoveredReferenceTasks.current.add(task.taskId);
      generationLocks.current.add(lockKey);
      resumeReferenceGeneration({ id: task.characterId, taskId: task.taskId });
    }
  }, [referenceRecovery.data, generatingIds, resumeReferenceGeneration]);

  // 一键三视图（正/侧/背，防生成崩坏）
  const generateThreeViewsMutation = useMutation({
    mutationFn: ({
      id,
      imageConfigId,
      customPrompt,
    }: {
      id: string;
      imageConfigId?: string;
      customPrompt?: string;
    }) => generateThreeViews(id, { imageConfigId, customPrompt }),
    onMutate: ({ id }) => {
      setThreeViewsGeneratingIds((prev) => new Set(prev).add(id));
    },
    onSuccess: (data, { id }) => {
      queryClient.invalidateQueries({ queryKey: ["characters"] });
      toast.success("三视图生成成功");

      // 锚点升级确认（批 5 · H2）：服务端判定「当前定妆锚不是本次三视图之一」时
      // 建议换成正面图。刻意问一次而不是静默替换——用户可能有意挑了别的图当锚。
      const suggestedCanonicalUrl = data.suggestedCanonicalUrl;
      if (data.suggestCanonicalUpgrade && suggestedCanonicalUrl) {
        // Radix 模态弹窗会阻止外部确认框接收点击；先关闭本次生成弹窗。
        if (showGenerateModal) closeGenerateModal();
        void toast
          .confirm(
            "当前定妆照不是这次生成的三视图。\n" +
              "正面三视图是单人、单视角的干净参考图，作为定妆照比多格设定图更稳（模型不会搞错该复现哪个视角）。\n" +
              "要把定妆照换成这次的正面图吗？"
          )
          .then((ok) => {
            if (ok) {
              setCanonicalMutation.mutate({
                id,
                imageUrl: suggestedCanonicalUrl,
              });
            }
          });
      }
    },
    onError: (error) => {
      const fe = toFriendlyError(error, "生成三视图失败");
      toast.error(fe.message, fe.cta);
    },
    onSettled: (_data, _error, { id }) => {
      generationLocks.current.delete(`threeViews:${id}`);
      setThreeViewsGeneratingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    },
  });

  // 一键表情集（6 种表情，锁跨镜头五官画法）
  const generateExpressionsMutation = useMutation({
    mutationFn: ({
      id,
      imageConfigId,
      customPrompt,
    }: {
      id: string;
      imageConfigId?: string;
      customPrompt?: string;
    }) => generateExpressions(id, { imageConfigId, customPrompt }),
    onMutate: ({ id }) => {
      setExpressionsGeneratingIds((prev) => new Set(prev).add(id));
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["characters"] });
      toast.success(`表情集生成成功（${data.expressions.length} 张）`);
    },
    onError: (error) => {
      const fe = toFriendlyError(error, "生成表情集失败");
      toast.error(fe.message, fe.cta);
    },
    onSettled: (_data, _error, { id }) => {
      generationLocks.current.delete(`expressions:${id}`);
      setExpressionsGeneratingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    },
  });

  const generateDescriptionMutation = useMutation({
    mutationFn: generateDescription,
    onSuccess: (data) => {
      setFormData((prev) => ({ ...prev, description: data.description }));
    },
    onError: (error) => {
      const fe = toFriendlyError(error, "生成描述失败");
      toast.error(fe.message, fe.cta);
    },
  });

  const handleCreate = () => {
    if (!formData.name.trim()) return;
    const payload = {
      ...formData,
      appearance: isAppearanceEmpty(formData.appearance)
        ? undefined
        : formData.appearance,
    };
    createMutation.mutate(payload);
  };

  const handleDelete = useCallback(
    async (id: string) => {
      // 删除前查询引用情况，把「相关分镜将失去该角色」的级联后果讲清楚。
      // API 删除时会 array_remove 清理各分镜引用，此前确认框对此只字未提
      // （ux-config P0-3）。查询失败时降级为通用文案，不阻塞删除。
      const usage = await fetchCharacterUsage(id).catch(() => null);
      const parts: string[] = [];
      if (usage && usage.projectCount > 0)
        parts.push(`${usage.projectCount} 个项目`);
      if (usage && usage.sceneCount > 0)
        parts.push(`${usage.sceneCount} 个分镜`);
      const ok = await toast.confirm(
        parts.length > 0
          ? `该角色正被 ${parts.join("、")} 使用。\n删除后相关分镜将移除该角色（影响后续出图一致性），且无法恢复。确定删除？`
          : "确定要删除这个角色吗？删除后无法恢复。"
      );
      if (ok) {
        deleteMutation.mutate(id);
      }
    },
    [toast, deleteMutation]
  );

  const startEdit = useCallback((character: CharacterListItem) => {
    setEditingId(character.id);
    const appearanceData = toAppearanceFormData(character.appearance);
    setFormData({
      name: character.name,
      gender: character.gender || "female",
      age: character.age || "",
      description: character.description || "",
      voiceId: character.voiceId || "",
      voiceProvider: character.voiceProvider || "volcano",
      tagIds: character.tags?.map(({ tag }) => tag.id) || [],
      appearance: appearanceData,
    });
    setShowAppearanceEditor(!isAppearanceEmpty(appearanceData));
  }, []);

  const handleUpdate = useCallback(() => {
    if (!editingId || !formData.name.trim()) return;
    const payload = {
      ...formData,
      appearance: isAppearanceEmpty(formData.appearance)
        ? null
        : formData.appearance,
    };
    updateMutation.mutate({ id: editingId, data: payload });
  }, [editingId, formData, updateMutation]);

  // 稳定这两个 setter 回调，避免每次渲染生成新引用击穿 CharacterCard 的 memo
  const prepareLooks = useMutation({
    mutationFn: (characterId: string) =>
      assetRequest<AssetSnapshot>("/api/assets/legacy-character", {
        characterId,
      }),
    onSuccess: (asset) => {
      window.location.assign(
        assetLibraryHref("character", {
          assetId: asset.id,
          projectId: initialProjectId,
          q: searchQuery,
        })
      );
    },
  });

  const toggleAppearanceEditor = useCallback(
    () => setShowAppearanceEditor((v) => !v),
    []
  );
  const cancelEdit = useCallback(() => setEditingId(null), []);

  return (
    <div className="container mx-auto max-w-7xl px-4 py-7 sm:px-6">
      <nav
        aria-label="资产子库"
        className="border-border bg-card mb-6 grid grid-cols-3 gap-1 rounded-xl border p-1"
      >
        {ASSET_LIBRARIES.map((entry) => (
          <Link
            key={entry.kind}
            href={assetLibraryHref(entry.kind, { projectId: initialProjectId })}
            aria-current={entry.kind === "character" ? "page" : undefined}
            className={`hover:bg-secondary rounded-lg px-2 py-2 text-center text-sm ${entry.kind === "character" ? "bg-secondary font-medium" : ""}`}
          >
            {entry.label}
          </Link>
        ))}
      </nav>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-foreground text-2xl font-bold">角色库</h1>
          <p className="text-muted-foreground mt-1">
            管理你的角色，确保生成时保持一致性
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            className="border-border hover:bg-secondary rounded-lg border px-4 py-2"
            href={assetLibraryHref("character", {
              view: "looks",
              projectId: initialProjectId,
            })}
          >
            角色资产与造型
          </Link>
          <button
            onClick={() => setShowTagManager(true)}
            className="border-border text-foreground hover:bg-secondary flex items-center gap-2 rounded-lg border px-4 py-2 transition"
          >
            <Settings size={18} />
            管理标签
          </button>
          <button
            onClick={() => setShowCreateModal(true)}
            className="bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition"
          >
            <Plus size={20} />
            创建角色
          </button>
        </div>
      </div>

      <SearchAndFilter
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        selectedTagIds={selectedTagIds}
        onSelectedTagIdsChange={setSelectedTagIds}
        tagsByCategory={tagsByCategory}
      />

      {referenceRecovery.isError && (
        <ErrorState
          message="生成记录恢复失败，请重试"
          onRetry={() => void referenceRecovery.refetch()}
        />
      )}

      {isLoading && <LoadingState />}

      {/* 补 error 分支：此前加载失败页面直接空白，用户误判"没数据"且无重试
          入口（ux-crosscut P1-5） */}
      {!isLoading && isError && (
        <ErrorState
          message="角色列表加载失败，请重试"
          onRetry={() =>
            queryClient.invalidateQueries({ queryKey: ["characters"] })
          }
        />
      )}

      {!isLoading && !isError && characters?.length === 0 && (
        <div className="py-20 text-center">
          <div className="mb-4 text-6xl">👤</div>
          <h2 className="text-foreground mb-2 text-xl font-semibold">
            还没有角色
          </h2>
          <p className="text-muted-foreground mb-6">
            创建角色卡，让 AI 生成时保持角色一致性
          </p>
          <button
            onClick={() => setShowCreateModal(true)}
            className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-2 rounded-lg px-6 py-3 font-medium transition"
          >
            <Plus size={20} />
            创建角色
          </button>
        </div>
      )}

      {!isLoading && !isError && characters && characters.length > 0 && (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {characters.map((character) => (
            <CharacterCard
              key={character.id}
              character={character}
              onPrepareLooks={() => prepareLooks.mutate(character.id)}
              preparingLooks={
                prepareLooks.isPending &&
                prepareLooks.variables === character.id
              }
              prepareLooksDisabled={prepareLooks.isPending}
              prepareLooksError={
                prepareLooks.variables === character.id
                  ? prepareLooks.error?.message
                  : undefined
              }
              isEditing={editingId === character.id}
              formData={formData}
              onFormDataChange={setFormData}
              showAppearanceEditor={showAppearanceEditor}
              onToggleAppearanceEditor={toggleAppearanceEditor}
              tags={tags}
              currentImageIndex={
                currentImageIndices[character.id] ??
                Math.max(0, character.referenceImages.length - 1)
              }
              onNextImage={handleNextImage}
              onPrevImage={handlePrevImage}
              onDeleteImage={handleDeleteImage}
              onStartEdit={startEdit}
              onCancelEdit={cancelEdit}
              onUpdate={handleUpdate}
              onDelete={handleDelete}
              onOpenGenerateModal={openGenerateModal}
              uploadingBaseImageId={uploadingBaseImageId}
              isGenerating={generatingIds.has(character.id)}
              onOpenGenerateSheet={openGenerateSheet}
              threeViewsPending={threeViewsGeneratingIds.has(character.id)}
              expressionsPending={expressionsGeneratingIds.has(character.id)}
              onSetCanonical={handleSetCanonical}
              settingCanonicalUrl={settingCanonicalUrls[character.id] ?? null}
              updateMutationPending={updateMutation.isPending}
              generateDescriptionMutation={generateDescriptionMutation}
            />
          ))}

          <button
            onClick={() => setShowCreateModal(true)}
            className="border-border bg-card/50 hover:border-primary flex aspect-[3/4] flex-col items-center justify-center rounded-xl border-2 border-dashed transition"
          >
            <Plus size={40} className="text-muted-foreground mb-2" />
            <span className="text-muted-foreground">添加角色</span>
          </button>
        </div>
      )}

      {/* 游标分页：还有下一页时露出「加载更多」 */}
      {!isLoading && !isError && hasNextPage && (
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

      {showCreateModal && (
        <CreateCharacterModal
          formData={formData}
          onFormDataChange={setFormData}
          showAppearanceEditor={showAppearanceEditor}
          onToggleAppearanceEditor={() => setShowAppearanceEditor((v) => !v)}
          tags={tags}
          onClose={() => {
            setShowCreateModal(false);
            resetForm();
          }}
          onCreate={handleCreate}
          createPending={createMutation.isPending}
          generateDescriptionMutation={generateDescriptionMutation}
          importHref={
            initialProjectId
              ? `/assets/import-script?projectId=${encodeURIComponent(initialProjectId)}`
              : "/assets/import-script"
          }
        />
      )}

      {showTagManager && (
        <TagManagerModal
          tags={tags}
          tagsByCategory={tagsByCategory}
          onClose={() => setShowTagManager(false)}
        />
      )}

      {showGenerateModal && generateModalCharacterId && characters && (
        <GenerateReferenceModal
          kind={generationKind}
          characterId={generateModalCharacterId}
          characters={characters}
          generateOptions={generateOptions}
          onOptionsChange={setGenerateOptions}
          currentImageIndex={
            currentImageIndices[generateModalCharacterId] ??
            Math.max(
              0,
              (characters.find((c) => c.id === generateModalCharacterId)
                ?.referenceImages.length ?? 0) - 1
            )
          }
          onClose={closeGenerateModal}
          onGenerate={handleGenerate}
          generatePending={(generationKind === "reference"
            ? generatingIds
            : generationKind === "threeViews"
              ? threeViewsGeneratingIds
              : expressionsGeneratingIds
          ).has(generateModalCharacterId)}
        />
      )}

      {/* 多候选画廊（批次 2 · 1.4B）：≥2 张时点选一张入库；并发生成时按队列依次弹出 */}
      {candidateQueue.length > 0 && (
        <ReferenceCandidateGallery
          characterName={candidateQueue[0].characterName}
          candidates={candidateQueue[0].candidates}
          selectingUrl={selectingUrl}
          onSelect={(imageUrl) => {
            setSelectingUrl(imageUrl);
            selectMutation.mutate({
              id: candidateQueue[0].characterId,
              imageUrl,
            });
          }}
          onClose={() => setCandidateQueue((prev) => prev.slice(1))}
        />
      )}
    </div>
  );
}
