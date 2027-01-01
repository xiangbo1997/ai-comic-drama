/**
 * 发布前内容预检（E6）。
 *
 * 这层只检查可以从当前标题和分镜文字稳定判断的风险，不能代替平台审核、
 * 版权核对或实际成片的画面/声音复看。故事里的冲突本身不判违规，只提示
 * 可能需要人工确认的表达。
 */
import { resolveAiDisclosure, type AiDisclosure } from "@/lib/ai-disclosure";

export type PublishPreflightStatus = "ok" | "warn" | "bad";

export type PublishPreflightSuggestion = {
  sceneId?: string;
  sceneOrder?: number;
  text: string;
};

export type PublishPreflightResult = {
  status: PublishPreflightStatus;
  lines: string[];
  suggestions: PublishPreflightSuggestion[];
};

export type PublishPreflightScene = {
  id: string;
  order: number;
  description?: string | null;
  dialogue?: string | null;
  narration?: string | null;
};

export type PublishPreflightInput = {
  title?: string | null;
  scenes: readonly PublishPreflightScene[];
  aiDisclosure?: AiDisclosure | null;
  /** 计划成片时长。缺省时不检查 */
  durationSec?: number;
  /** 片头版本。只有送审版和发布版按短剧审核要求提醒 */
  edition?: "plain" | "review" | "publish";
};

type Rule = {
  pattern: RegExp;
  message: string;
  action: string;
};

// 这些词只产生“建议看一眼”，不直接否定剧情。真人冒充、医疗/理财承诺和
// 特殊题材需要结合完整上下文与投放平台规则人工确认。
const REVIEW_RULES: readonly Rule[] = [
  {
    pattern: /真实事件|真人真事|监控实拍|纪实拍摄/u,
    message: "出现“真实事件/监控实拍”等表述，可能让观众误以为内容是真实记录。",
    action: "确认确为虚构故事，必要时在标题或简介中改成“剧情虚构”。",
  },
  {
    pattern: /恶婆婆|毒儿媳|男人天生|女人天生|某类人天生/u,
    message: "出现把家庭冲突归因于某类人天生如此的表达。",
    action: "保留具体人物的选择和后果，避免把一类人写成天生的坏人。",
  },
  {
    pattern: /国家安全|外交|军事|军队|政治|宗教|民族|公安|司法/u,
    message: "涉及政治、军事、外交、宗教、民族、公安或司法等特殊题材。",
    action: "按投放平台要求核对特殊题材管理和是否需要额外报审。",
  },
  {
    pattern: /保证治愈|包治|稳赚|零风险|高收益|理财推荐|贷款推荐|投资建议/u,
    message: "出现医疗效果或理财借贷承诺，可能被理解为现实建议。",
    action: "删除或改成明确的虚构情节，并避免给出可照做的现实建议。",
  },
  {
    pattern: /身份证号|二维码|真实电话|电话[：:]?\s*1[3-9]\d{9}/u,
    message: "出现身份证、二维码或疑似真实联系方式。",
    action: "改用虚构信息，确认画面和字幕没有暴露真实个人资料。",
  },
];

/** 走短剧审核时，视频号对过短的 AI 短剧可能不予上架。只提醒，不阻止导出。 */
export function shortFilmNotice(durationSec: number | undefined) {
  if (!durationSec || durationSec >= 60) return null;
  return `成片约 ${Math.round(durationSec)} 秒，不足 1 分钟。视频号对过短的 AI 短剧可能不予上架，请以平台后台要求为准。`;
}

export function buildPublishPreflight(
  input: PublishPreflightInput
): PublishPreflightResult {
  const lines: string[] = ["本地检查规则核对日期 2026-12-30。"];
  const suggestions: PublishPreflightSuggestion[] = [];
  let warn = false;
  let bad = false;

  const disclosure = resolveAiDisclosure(input.aiDisclosure ?? null);
  if (disclosure.enabled) {
    lines.push(`AI 生成提示标识已开启（${disclosure.text}）。`);
  } else {
    bad = true;
    lines.push("AI 生成提示标识已关闭，发布前必须开启并在成片中复核可见性。");
    suggestions.push({
      text: "在导出设置中开启 AI 生成提示标识，再重新跑发布前检查。",
    });
  }

  const short =
    input.edition === "review" || input.edition === "publish"
      ? shortFilmNotice(input.durationSec)
      : null;
  if (short) {
    warn = true;
    lines.push(short);
  }
  if (input.edition === "plain")
    suggestions.push({
      text: "按普通视频发布时，请在平台发布页选择“含 AI 生成内容”。",
    });
  if (input.edition === "review")
    suggestions.push({
      text: "本次为送审版。平台审核通过并拿到节目编号后，请把片头改成发布版重新导出，再上架。",
    });

  const sources = [
    input.title ?? "",
    ...input.scenes.map((scene) =>
      [scene.description, scene.dialogue, scene.narration]
        .filter(Boolean)
        .join("\n")
    ),
  ];
  for (const [index, source] of sources.entries()) {
    const scene = index === 0 ? undefined : input.scenes[index - 1];
    for (const rule of REVIEW_RULES) {
      if (!rule.pattern.test(source)) continue;
      const required =
        !scene &&
        /真实事件|真人真事|监控实拍|纪实拍摄|恶婆婆|毒儿媳/u.test(source) &&
        !/(?:并非|不是|非)真实事件/u.test(source);
      if (required) bad = true;
      else warn = true;
      const where = scene ? `第 ${scene.order + 1} 镜` : "标题";
      lines.push(`${where}：${rule.message}`);
      suggestions.push({
        ...(scene && { sceneId: scene.id, sceneOrder: scene.order + 1 }),
        text: `${where}${required ? "必须修改" : "需要人工核对"}。${rule.action}`,
      });
    }
  }

  if (!warn && !bad)
    lines.push(
      "标题和分镜文字未命中本地发布风险提示，仍需按平台要求复核完整成片。"
    );
  lines.push(
    "本次未检查实际画面、字幕可读性、音乐版权、封面和平台后台材料，请在导出后继续人工复看。"
  );

  return {
    status: bad ? "bad" : warn ? "warn" : "ok",
    lines: [...new Set(lines)],
    suggestions,
  };
}
