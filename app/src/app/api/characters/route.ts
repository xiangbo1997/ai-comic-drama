import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import {
  parseCursor,
  parsePageLimit,
  sliceCursorPage,
} from "@/types/pagination";

import { createLogger } from "@/lib/logger";
import { AssetStoreError, createAssetRecord } from "@/services/assets/store";
import { assetApi, assetJsonResponse } from "@/services/assets/http";
const log = createLogger("api:characters");

/**
 * 获取用户的角色列表。
 *
 * 双形状契约（向后兼容，见 types/pagination.ts）：
 *  - 不带 `limit` → 旧版全量裸数组 `CharacterListItem[]`（编辑器角色选择器等
 *    需要「项目全部角色」的调用方继续走这条路径，零回归）；
 *  - 带 `limit`   → `{ items: CharacterListItem[], nextCursor: string | null }`。
 *
 * 查询参数：`?cursor=<characterId>&limit=<1..100>&search=<名称关键词>&tags=<tagId,...>`。
 * `search` / `tags` 一直是服务端过滤，分页只是在其之上再切页。
 */
export async function GET(request: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search");
    const tags = searchParams.get("tags"); // tagId 列表，逗号分隔
    const limit = parsePageLimit(searchParams.get("limit"));
    const cursor = parseCursor(searchParams.get("cursor"));

    const tagIds = tags?.split(",").filter(Boolean) ?? [];

    // 构建查询条件（用 Prisma 生成的 WhereInput，避免 any 绕过类型）
    const where: Prisma.CharacterWhereInput = {
      userId: session.user.id,
      // 搜索关键词（匹配名称）
      ...(search?.trim()
        ? { name: { contains: search.trim(), mode: "insensitive" as const } }
        : {}),
      // Tag 筛选
      ...(tagIds.length > 0
        ? { tags: { some: { tagId: { in: tagIds } } } }
        : {}),
    };
    if (searchParams.get("unlinked") === "1") {
      const links = await prisma.libraryAssetLegacyLink.findMany({
        where: { userId: session.user.id, legacyType: "character" },
        select: { legacyId: true },
      });
      where.id = { notIn: links.map((link) => link.legacyId) };
    }

    const rows = await prisma.character.findMany({
      where,
      ...(limit === null
        ? {}
        : {
            take: limit + 1,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          }),
      include: {
        tags: {
          include: {
            tag: true,
          },
        },
        appearance: true,
        // 三视图等参考资产（供独立三联展示与生视频多参考）
        referenceAssets: {
          orderBy: { createdAt: "desc" },
        },
      },
      // updatedAt 可能重复，叠加 id 保证游标序确定
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    });

    if (limit === null) return NextResponse.json(rows);
    return NextResponse.json(sliceCursorPage(rows, limit));
  } catch (error) {
    log.error("Get characters error:", error);
    return NextResponse.json(
      { error: "Failed to get characters" },
      { status: 500 }
    );
  }
}

// 创建新角色
export async function POST(request: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const {
      name,
      gender,
      age,
      description,
      voiceId,
      voiceProvider,
      referenceImages,
      tagIds,
      appearance,
      producerProjectId,
      libraryOperationId,
    } = body;

    if (typeof name !== "string" || !name.trim() || name.length > 100) {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }
    if (
      libraryOperationId !== undefined &&
      (typeof libraryOperationId !== "string" ||
        !/^[a-f0-9-]{36}$/.test(libraryOperationId) ||
        producerProjectId !== undefined ||
        (tagIds !== undefined &&
          (!Array.isArray(tagIds) ||
            tagIds.length > 100 ||
            tagIds.some((id: unknown) => typeof id !== "string"))) ||
        referenceImages !== undefined ||
        [gender, age, voiceId, voiceProvider].some(
          (value) =>
            value !== undefined &&
            (typeof value !== "string" || value.length > 160)
        ) ||
        (description !== undefined &&
          (typeof description !== "string" || description.length > 16000)))
    ) {
      return NextResponse.json({ error: "角色创建参数无效" }, { status: 400 });
    }
    if (
      producerProjectId !== undefined &&
      (typeof producerProjectId !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(producerProjectId))
    )
      return NextResponse.json(
        { error: "producerProjectId无效" },
        { status: 400 }
      );

    const createCharacter = (
      client: Prisma.TransactionClient | typeof prisma
    ) =>
      client.character.create({
        data: {
          name: producerProjectId || libraryOperationId ? name.trim() : name,
          gender: gender || null,
          age: age || null,
          description: description || null,
          voiceId: voiceId || null,
          voiceProvider: voiceProvider || null,
          referenceImages: referenceImages || [],
          userId: session.user.id,
          ...(tagIds &&
            tagIds.length > 0 && {
              tags: {
                create: tagIds.map((tagId: string) => ({
                  tagId,
                })),
              },
            }),
          ...(appearance && {
            appearance: {
              create: {
                hairStyle: appearance.hairStyle || null,
                hairColor: appearance.hairColor || null,
                faceShape: appearance.faceShape || null,
                eyeColor: appearance.eyeColor || null,
                bodyType: appearance.bodyType || null,
                height: appearance.height || null,
                skinTone: appearance.skinTone || null,
                accessories: appearance.accessories || null,
                freeText: appearance.freeText || null,
                // 美术工业一致性 6 项：漏写会让表单填的值静默丢失（与 clothingPresets 同类根因）
                defaultOutfit: appearance.defaultOutfit || null,
                outfitDetails: appearance.outfitDetails || null,
                headToBodyRatio: appearance.headToBodyRatio || null,
                hairParting: appearance.hairParting || null,
                eyeHighlight: appearance.eyeHighlight || null,
                asymmetry: appearance.asymmetry || null,
                // 换装预设：前端 appearance-editor 收集、下游出图/换装消费，
                // 此前漏写导致用户手填/AI 起草的服装预设静默丢失（A1 根因）。
                // 空数组存 []（非 JsonNull），与消费侧 toAppearanceFormData / character-look
                // 统一按空数组处理，避免 null/[] 语义分裂。
                clothingPresets: Array.isArray(appearance.clothingPresets)
                  ? appearance.clothingPresets
                  : [],
              },
            },
          }),
        },
        include: {
          tags: {
            include: {
              tag: true,
            },
          },
          appearance: true,
        },
      });

    if (libraryOperationId) {
      return assetApi(request, async (userId) => {
        const result = await prisma.$transaction(async (tx) => {
          const operationId = `role-create:${libraryOperationId}`;
          const ids: string[] = [...new Set<string>(tagIds ?? [])];
          if (
            ids.length &&
            (await tx.tag.count({
              where: { id: { in: ids }, OR: [{ userId }, { isSystem: true }] },
            })) !== ids.length
          )
            throw new AssetStoreError("请选择自己的角色标签", 400);
          const assetId = await createAssetRecord(tx, userId, {
            kind: "character",
            name: name.trim(),
            operationId,
            source: { kind: "manual" },
            definition: {
              description: description ?? "",
              gender: gender ?? "",
              age: age ?? "",
              appearance: appearance ?? {},
              voiceId: voiceId ?? "",
              voiceProvider: voiceProvider ?? "",
              tagIds: ids,
            },
          });
          const existing = await tx.libraryAssetLegacyLink.findFirst({
            where: { userId, legacyType: "character", assetId },
            select: { legacyId: true },
          });
          if (existing) return { assetId, id: existing.legacyId };
          const character = await createCharacter(tx);
          await tx.libraryAssetLegacyLink.create({
            data: {
              userId,
              legacyType: "character",
              legacyId: character.id,
              assetId,
              snapshot: { legacyId: character.id },
            },
          });
          return { assetId, id: character.id };
        });
        return assetJsonResponse(result, 201);
      });
    }
    if (producerProjectId) {
      const result = await prisma.$transaction(async (tx) => {
        const project = await tx.project.findFirst({
          where: { id: producerProjectId, userId: session.user.id },
          select: { id: true },
        });
        if (!project) return null;
        // 按用户与姓名锁定，而非前端步骤锁；不同标签页同时建同名也只能建一档。
        const normalizedName = name.trim().toLocaleLowerCase("en-US");
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`producer-character:${session.user.id}:${normalizedName}`}, 0))`;
        const include = {
          tags: { include: { tag: true } },
          appearance: true,
        } as const;
        const where = {
          userId: session.user.id,
          name: { equals: name.trim(), mode: "insensitive" as const },
        };
        const linked = await tx.character.findFirst({
          where: {
            ...where,
            projects: { some: { projectId: producerProjectId } },
          },
          include,
          orderBy: { createdAt: "asc" },
        });
        const existing =
          linked ??
          (await tx.character.findFirst({
            where,
            include,
            orderBy: { createdAt: "asc" },
          }));
        const character = existing ?? (await createCharacter(tx));
        await tx.projectCharacter.upsert({
          where: {
            projectId_characterId: {
              projectId: producerProjectId,
              characterId: character.id,
            },
          },
          create: { projectId: producerProjectId, characterId: character.id },
          update: {},
        });
        return { character, reused: Boolean(existing) };
      });
      if (!result)
        return NextResponse.json(
          { error: "Project not found" },
          { status: 404 }
        );
      return NextResponse.json(result.character, {
        status: result.reused ? 200 : 201,
      });
    }
    const character = await createCharacter(prisma);
    return NextResponse.json(character, { status: 201 });
  } catch (error) {
    log.error("Create character error:", error);
    return NextResponse.json(
      { error: "Failed to create character" },
      { status: 500 }
    );
  }
}
