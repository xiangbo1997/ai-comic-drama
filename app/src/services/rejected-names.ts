import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import type { CreationBrief } from "@/lib/creation-agent";
import {
  activeRejections,
  nameSwaps,
  rejectedNames,
  swapNamesDeep,
  swapStoryNames,
} from "@/lib/screenplay/rejected-names";

const log = createLogger("rejected-names");
/** 更长的多半是贴进来的剧本或小说，台词里的“别叫某某”不是作者的要求。 */
const MAX_MESSAGE = 3000;

/**
 * 作者在所有创作对话里说过不要、之后也没有改口的名字。
 * 每次都从原话读，不另存一份。读不到时不拦写作。
 */
export async function readRejectedNames(
  userId: string,
  current: string[] = []
): Promise<string[]> {
  let said: string[] = [];
  try {
    const rows = await prisma.$queryRaw<Array<{ message: string }>>(Prisma.sql`
      SELECT input->>'message' AS message FROM "GenerationTask"
      WHERE type = 'SCRIPT_PARSE'
        AND input->>'kind' = 'creation_conversation_turn'
        AND input->>'userId' = ${userId}
        AND length(input->>'message') <= ${MAX_MESSAGE}
        AND input->>'message' ~ '叫|名|换掉|改成|改为|换成|继续用|改回'
      ORDER BY "createdAt" DESC, id DESC LIMIT 500`);
    if (Array.isArray(rows)) said = rows.map((r) => r.message).reverse();
  } catch (error) {
    log.warn("没有读到作者不要的名字", {
      error: error instanceof Error ? error.name : "unknown",
    });
  }
  return rejectedNames([
    ...said,
    ...current.filter((m) => m.length <= MAX_MESSAGE),
  ]);
}

/** 对话里可以直接换掉的名字。own 是作者自己写的内容和已有正文，里面在用的不换。 */
export async function unwantedNames(
  userId: string,
  seed: string,
  own: string[] = [],
  current: string[] = []
) {
  const names = activeRejections(await readRejectedNames(userId, current), own);
  return { names, swaps: nameSwaps(names, seed, own.join("\n")) };
}

/** 新作品的需求里不带作者不要的名字，并写明规则，后面每一步都能看到。 */
export async function withoutRejectedNames<T extends CreationBrief>(
  userId: string,
  seed: string,
  brief: T,
  own: string[]
): Promise<T> {
  const { names, swaps } = await unwantedNames(userId, seed, own);
  if (!names.length) return brief;
  const requirements = swapStoryNames(brief.requirements, swaps);
  const stated = rejectedNames([requirements]);
  const rules = names
    .filter((name) => !stated.includes(name))
    .map((name) => `名字不用${name}。`)
    .join("");
  return {
    ...brief,
    title: swapNamesDeep(brief.title, swaps),
    ...(brief.story && { story: swapNamesDeep(brief.story, swaps) }),
    requirements: rules ? requirements + "\n\n" + rules : requirements,
  };
}
