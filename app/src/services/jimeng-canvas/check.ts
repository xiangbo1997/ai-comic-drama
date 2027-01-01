import { jimengCliAccessIssue } from "@/lib/jimeng-cli-settings";
import {
  planJimengCanvas,
  type JimengCanvasCheck,
} from "@/lib/jimeng-canvas-plan";
import {
  readVideoBoardWorkspace,
  validateVideoBoardReferences,
} from "@/services/video-board-store";

/**
 * 导入前核对已保存的画板。只读数据库，不调用即梦命令，也不扣积分。
 * 服务器上的即梦登录只属于一个账号，其他用户看不到入口。
 */
export async function checkJimengCanvas(
  userId: string,
  projectId: string
): Promise<JimengCanvasCheck> {
  if (jimengCliAccessIssue(userId)) return { available: false };
  const board = await readVideoBoardWorkspace(
    userId,
    projectId,
    undefined,
    false
  );
  const plan = planJimengCanvas(
    board.document,
    Number(board.episodeSource?.episodeId) || 1
  );
  // 图片审核和权限由画板统一核对，导入不另设一套规则。
  const invalid = await validateVideoBoardReferences(
    userId,
    projectId,
    board.document
  );
  const clips = plan.clips.map(({ cardId, title, key, duration, ...clip }) => {
    const issues = [...clip.issues];
    for (const { message, referenceId } of invalid.filter(
      (item) => item.cardId === cardId
    )) {
      // 没选素材的引用和缺图已由导入核对给出更具体的说明；音色不导入。
      const reference = board.document.cards
        .find((card) => card.id === cardId)
        ?.references.find((ref) => ref.id === referenceId);
      if (reference?.type === "image" && reference.mediaId)
        issues.push({ level: "block", message });
    }
    return {
      cardId,
      title,
      key,
      duration,
      references: clip.references.length,
      issues,
    };
  });
  return {
    available: true,
    version: board.version,
    clips,
    ready:
      clips.length > 0 &&
      clips.every((clip) => clip.issues.every((i) => i.level !== "block")),
  };
}
