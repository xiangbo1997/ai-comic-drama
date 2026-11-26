import { safeFetch, isAllowlistedInternalUrl } from "@/lib/url-guard";
import { XMLParser } from "fast-xml-parser";
import {
  MemeDirectionEvidenceZ,
  type MemeDirectionEvidence,
} from "@/lib/short-video/meme-direction";

const normalize = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");
import { titleOnlyMemeEvidence } from "@/lib/short-video/meme-brief";
export { titleOnlyMemeEvidence } from "@/lib/short-video/meme-brief";
function contentURL(raw: string) {
  try {
    const u = new URL(raw);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !isAllowlistedInternalUrl(raw) &&
      !/(?:^|\/)(?:search|hot|trending|rank|ranking)(?:\/|$)/i.test(
        u.pathname
      ) &&
      !/(?:^|[?&])(?:q|keyword|search_query)=/i.test(u.search)
    );
  } catch {
    return false;
  }
}
async function readContent(url: string) {
  const r = await safeFetch(url, {
    signal: AbortSignal.timeout(8000),
    redirect: "error",
    headers: { Accept: "text/html,text/plain" },
  });
  if (
    !r.ok ||
    !r.body ||
    !/^(?:text\/html|text\/plain)(?:;|$)/i.test(
      r.headers.get("content-type") || ""
    )
  )
    throw Error("content unavailable");
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 262144) {
        await reader.cancel();
        throw Error("content limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  // 仅提取普通正文；不执行JS/CSS，不把隐藏元素、模板或标题当玩法证据。
  // HTML脚本内允许裸<，须先去掉原始文本元素，避免XML兼容解析把后续body吞进script。
  const html = Buffer.concat(chunks)
    .toString("utf8")
    .replace(
      /<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      " "
    );
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    allowBooleanAttributes: true,
    processEntities: false,
    unpairedTags: [
      "br",
      "img",
      "meta",
      "link",
      "input",
      "hr",
      "source",
      "area",
      "base",
      "embed",
      "param",
      "track",
      "wbr",
    ],
  });
  const ignored = new Set([
    "script",
    "style",
    "noscript",
    "head",
    "title",
    "h1",
    "template",
    "svg",
    "nav",
    "footer",
  ]);
  const walk = (nodes: Record<string, unknown>[], depth = 0): string => {
    if (depth > 80) throw Error("content depth");
    return nodes
      .map((node) => {
        const attrs = (node[":@"] || {}) as Record<string, unknown>;
        const style = String(attrs["@_style"] || "");
        if (
          "@_hidden" in attrs ||
          String(attrs["@_aria-hidden"]).toLowerCase() === "true" ||
          /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(style)
        )
          return "";
        return Object.entries(node)
          .map(([tag, value]) => {
            if (tag === "#text") return String(value);
            if (tag === ":@" || ignored.has(tag.toLowerCase())) return "";
            return Array.isArray(value)
              ? walk(value as Record<string, unknown>[], depth + 1)
              : "";
          })
          .join(" ");
      })
      .join(" ");
  };
  return normalize(
    walk(parser.parse(html))
      .replace(/&nbsp;|&#160;/g, " ")
      .replace(/&amp;/g, "&")
  );
}

/** 模型引用只是候选；同一次搜索后有限抓正文核对，不新增收费模型请求。 */
export async function verifyMemeResearch(
  ai: { answer: string; sources: { url: string; title?: string }[] },
  topicTitle: string
): Promise<MemeDirectionEvidence> {
  const fallback = titleOnlyMemeEvidence(topicTitle);
  try {
    const block = /```meme-research\s*\n([\s\S]*?)\n```/.exec(ai.answer)?.[1];
    if (!block) return fallback;
    const result = MemeDirectionEvidenceZ.safeParse(JSON.parse(block));
    if (!result.success) return fallback;
    const candidate = result.data;
    if (
      candidate.topicTitle !== topicTitle ||
      candidate.mechanismStatus !== "VERIFIED" ||
      candidate.evidence.length < 1 ||
      candidate.evidence.length > 2 ||
      candidate.recognitionAnchors.length < 2
    )
      return fallback;
    const cited = new Set(ai.sources.map((s) => s.url));
    if (
      !candidate.mechanism ||
      normalize(candidate.mechanism).length < 12 ||
      !candidate.evidence.some((e) =>
        normalize(e.excerpt).includes(normalize(candidate.mechanism!))
      )
    )
      return fallback;
    if (
      candidate.evidence.some(
        (e) =>
          !cited.has(e.url) ||
          !contentURL(e.url) ||
          normalize(e.excerpt).length < 24
      )
    )
      return fallback;
    if (
      candidate.recognitionAnchors.some(
        (a) =>
          !candidate.evidence.some(
            (e) =>
              e.url === a.evidenceUrl &&
              normalize(e.excerpt).includes(normalize(a.visibleCue))
          )
      )
    )
      return fallback;
    const checks = await Promise.allSettled(
      candidate.evidence.map(async (e) =>
        (await readContent(e.url)).includes(normalize(e.excerpt))
      )
    );
    if (checks.some((c) => c.status !== "fulfilled" || !c.value))
      return fallback;
    return candidate;
  } catch {
    return fallback;
  }
}

export function buildMemeResearchRequest() {
  return [
    "在回答末尾附一个```meme-research代码块，内容为单个JSON：",
    JSON.stringify({
      topicTitle: "唯一首推话题的原文标题",
      mechanismStatus: "VERIFIED或TITLE_ONLY",
      mechanism:
        "逐字复制excerpt中解释玩法的一句连续原文12—200字，不写自由总结；未知为null",
      evidence: [
        {
          url: "必须有原生引用的具体内容页HTTPS链接",
          excerpt:
            "该页正文连续原文24—200字，须实际解释玩法，不能只引用标题或热榜",
        },
      ],
      recognitionAnchors: [
        {
          id: "anchor1",
          description: "原梗可见的道具/情境",
          visibleCue: "正文摘录里的2—20字可见线索",
          evidenceUrl: "对应内容页链接",
        },
        {
          id: "anchor2",
          description: "另一个能认出原梗的线索",
          visibleCue: "正文中的另一条可见线索",
          evidenceUrl: "对应内容页链接",
        },
      ],
      adaptationBoundary:
        "哪些玩法是来源描述，哪些是本片原创，未核实起源则明说",
    }),
    "evidence最多2页，每条excerpt最多200字。榜单/搜索页只能证明标题出现，不能证明梗机制；至少一个正文解释玩法且有两个可见锚点才报VERIFIED，这只代表玩法页面可核对，不代表最早起源已核实。找不到请用TITLE_ONLY、mechanism:null、evidence:[]、recognitionAnchors:[]，不要编摘录。排名和观看量不等价。原生引用必须覆盖JSON里的来源链接。",
  ].join("\n");
}
