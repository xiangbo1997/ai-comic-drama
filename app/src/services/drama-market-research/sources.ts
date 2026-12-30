import { createHash } from "node:crypto";
import { z } from "zod";
import { safeFetch } from "@/lib/url-guard";
import { searchAssistantWeb } from "@/services/assistant-web-search";
import { searchDramaNews } from "./news";
import { searchWebWithModel } from "@/services/ai/web-search";
import type { AIServiceConfig } from "@/types";
import { stableHash } from "@/lib/stable-hash";
import {
  DramaResearchInputZ,
  isDataEyeUrl,
  type DramaResearchInput,
  type DramaResearchSource,
  type DramaMarketResearch,
} from "@/lib/drama-market-research";

export const DATAEYE_RANKING_URL =
  "https://adxray-app.dataeye.com/api/app/playlet/listHotRanking";
export const DATAEYE_BOARD_URL =
  "https://adxray-app.dataeye.com/rank/playlet-popularity";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
export function dramaResearchFingerprint(input: DramaResearchInput): string {
  return stableHash(DramaResearchInputZ.parse(input));
}

// 字段依据官网公开JS的dataSource/columns；未知结构不做猜测映射。
const RankingResponseZ = z.object({
  content: z
    .array(
      z.object({
        ranking: z.number().int().positive(),
        playletName: z.string().min(1).max(200),
        consumeNum: z.union([z.string(), z.number()]).nullish(),
        playletTags: z.array(z.string()).optional(),
        playletId: z.union([z.string(), z.number()]).optional(),
      })
    )
    .min(1),
});
export function parseDataEyeRanking(
  raw: unknown,
  requestedDate: string
): DramaMarketResearch["ranking"] {
  const base = {
    url: DATAEYE_BOARD_URL,
    boardName: "剧查查短剧热力榜",
    metric: "DataEye短剧热力值（不等于播放量）" as const,
    requestedDate,
    updatedAt: null,
    entries: [],
  };
  if (
    raw &&
    typeof raw === "object" &&
    "statusCode" in raw &&
    (raw.statusCode === 401 || raw.statusCode === 403)
  ) {
    return {
      ...base,
      status: "AUTH_REQUIRED",
      reason: "官方热榜接口需要剧查查授权；未取得榜单数据",
    };
  }
  if (
    !raw ||
    typeof raw !== "object" ||
    !("statusCode" in raw) ||
    raw.statusCode !== 200
  )
    return {
      ...base,
      status: "UNAVAILABLE",
      reason: "官方接口未返回明确成功状态，不使用错误响应中的残留数据",
    };
  const parsed = RankingResponseZ.safeParse(raw);
  if (!parsed.success)
    return {
      ...base,
      status: "UNAVAILABLE",
      reason: "未取得符合官网字段合同的榜单，空榜或未知结构不算读取成功",
    };
  return {
    ...base,
    status: "AVAILABLE",
    reason: "按请求日期取得官方接口数据；来源未提供独立更新时间",
    entries: parsed.data.content.slice(0, 50).map((row) => ({
      rank: row.ranking,
      title: row.playletName,
      heat: row.consumeNum ?? null,
      genres: row.playletTags ?? [],
      url:
        row.playletId !== undefined
          ? `https://adxray-app.dataeye.com/playlet/${encodeURIComponent(String(row.playletId))}`
          : null,
    })),
  };
}

function plainText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}
export function extractResearchArticle(
  url: string,
  html: string,
  accessedAt: string
): DramaResearchSource {
  const title = plainText(
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? url
  ).slice(0, 300);
  const publishedAt =
    html.match(
      /<meta\b[^>]*(?:property|name)=["'](?:article:published_time|datePublished|publishdate)["'][^>]*content=["']([^"']+)["']/i
    )?.[1] ?? null;
  const main =
    html.match(
      /<(?:article|main)\b[^>]*>([\s\S]*?)<\/(?:article|main)>/i
    )?.[1] ?? html;
  const text = plainText(main).slice(0, 16000);
  return {
    id: sha(url).slice(0, 16),
    title,
    url,
    provider: isDataEyeUrl(url) ? "DATAEYE" : "SECONDARY",
    scope: "ARTICLE_TEXT",
    publishedAt,
    accessedAt,
    text,
    contentHash: sha(text),
  };
}

async function readBounded(
  response: Response,
  maxBytes = 750_000
): Promise<string> {
  if (!response.ok || !response.body)
    throw new Error(`HTTP ${response.status}`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("来源响应超出读取上限");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function fetchDataEyeRanking(
  date: string
): Promise<DramaMarketResearch["ranking"]> {
  try {
    const response = await safeFetch(DATAEYE_RANKING_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Request-With": "XMLHttpRequest",
        "Content-Language": "zh-cn",
      },
      body: new URLSearchParams({
        day: date,
        searchKey: "",
        pageId: "1",
        pageSize: "50",
      }).toString(),
      signal: AbortSignal.timeout(12_000),
    });
    if ([401, 403].includes(response.status))
      return parseDataEyeRanking({ statusCode: response.status }, date);
    return parseDataEyeRanking(JSON.parse(await readBounded(response)), date);
  } catch {
    return {
      ...parseDataEyeRanking(null, date),
      reason: "官方榜单请求失败或返回内容不可读，未取得实时排名",
    };
  }
}

export async function collectDramaResearchSources(
  raw: DramaResearchInput,
  searchConfig?: AIServiceConfig
): Promise<Omit<DramaMarketResearch, "analysis">> {
  const input = DramaResearchInputZ.parse(raw);
  const now = new Date();
  const retrievedAt = now.toISOString();
  const requestedDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  // 不把私有世界观发给搜索引擎；检索只用题材、媒介与公开榜单关键词。
  const medium = /real|真人|写实/i.test(input.style) ? "短剧" : "漫剧 短剧";
  const previousMonth = new Date(
    Date.UTC(
      Number(requestedDate.slice(0, 4)),
      Number(requestedDate.slice(5, 7)) - 2,
      1
    )
  );
  const monthlyQuery = `DataEye ${previousMonth.getUTCMonth() + 1}月 百强榜`;
  const queries = [
    `site:dataeye.com 剧查查 ${medium} ${input.genre} 热力榜`,
    monthlyQuery,
  ];
  const [ranking, searches] = await Promise.all([
    fetchDataEyeRanking(requestedDate),
    Promise.all(
      queries.map(async (query, index) => {
        try {
          if (index === 0 && searchConfig) {
            const result = await searchWebWithModel(
              searchConfig,
              `${query}\n${monthlyQuery}\n实际查找DataEye/剧查查最近公开月榜和官方API授权文档，优先原文。每项提供可读来源链接、榜期与指标口径；没有实时榜如实说明，不编名次/剧情/观看记录。`
            );
            return {
              query,
              result: {
                query,
                retrievedAt: result.retrievedAt,
                results: result.sources.slice(0, 5).map((source) => ({
                  title: source.title,
                  url: source.url,
                  snippet: "已执行联网搜索，正文仍需单独读取核实",
                })),
              },
              reason: `搜索模型完成了 ${result.toolCalls} 次搜索，引用链接仍须核对正文。`,
              native: {
                model: result.model,
                toolCalls: result.toolCalls,
                responseId: result.responseId,
                sourceUrls: result.sources.map((source) => source.url),
                usage: result.usage,
              },
            };
          }
          return {
            query,
            result:
              index === 1
                ? await searchDramaNews(query)
                : await searchAssistantWeb(query),
            reason: "",
          };
        } catch {
          return {
            query,
            result: null,
            reason:
              index === 0 && searchConfig
                ? "搜索模型请求失败，请在「AI 模型配置 → 搜索模型」中重新测试。"
                : "公开网页搜索不可用",
          };
        }
      })
    ),
  ]);
  const sources: DramaResearchSource[] = [];
  if (ranking.status === "AVAILABLE") {
    const text = JSON.stringify(ranking);
    sources.push({
      id: "dataeye-ranking",
      title: ranking.boardName,
      url: ranking.url,
      provider: "DATAEYE",
      scope: "BOARD_DATA",
      publishedAt: null,
      accessedAt: retrievedAt,
      text,
      contentHash: sha(text),
    });
  }
  const candidates = searches
    .flatMap((search) => search.result?.results ?? [])
    .filter((item, index, all) => {
      try {
        const u = new URL(item.url);
        return (
          u.protocol === "https:" &&
          !u.username &&
          !u.password &&
          !u.port &&
          all.findIndex((other) => other.url === item.url) === index
        );
      } catch {
        return false;
      }
    })
    .sort((a, b) => {
      const date = (item: typeof a) =>
        "publishedAt" in item && typeof item.publishedAt === "string"
          ? Date.parse(item.publishedAt) || 0
          : 0;
      return date(b) - date(a);
    })
    .slice(0, 6);
  const fetched = await Promise.all(
    candidates.map(async (item) => {
      try {
        // 该媒体的正常完整文章路径；不跟随未知重定向，不改变来源域名。
        const articleUrl = new URL(item.url);
        if (
          (articleUrl.hostname === "lmtw.com" ||
            articleUrl.hostname.endsWith(".lmtw.com")) &&
          /^\/mzw\/content\/detail\/id\/\d+\/?$/.test(articleUrl.pathname)
        )
          articleUrl.pathname =
            articleUrl.pathname.replace(/\/$/, "") + "/keyword_id/-1";
        const response = await safeFetch(articleUrl.toString(), {
          signal: AbortSignal.timeout(10_000),
          headers: { Accept: "text/html" },
        });
        // safeFetch拒绝重定向；不能沿用搜索结果身份给另一个落地站背书。
        const source = extractResearchArticle(
          articleUrl.toString(),
          await readBounded(response),
          retrievedAt
        );
        if (
          !source.publishedAt &&
          "publishedAt" in item &&
          typeof item.publishedAt === "string"
        )
          source.publishedAt = item.publishedAt;
        if (
          !/DataEye/i.test(source.text) ||
          !/(短剧|漫剧)/.test(source.text) ||
          !/(热力榜|百强|TOP\s*\d|排行榜)/i.test(source.text)
        )
          return null;
        return source;
      } catch {
        const text = `${item.title}\n${item.snippet}`.slice(0, 16000);
        if (
          !/DataEye/i.test(text) ||
          !/(短剧|漫剧)/.test(text) ||
          !/(热力榜|百强|TOP\s*\d|排行榜)/i.test(text)
        )
          return null;
        return {
          id: sha(item.url).slice(0, 16),
          title: item.title,
          url: item.url,
          provider: isDataEyeUrl(item.url) ? "DATAEYE" : "SECONDARY",
          scope: "SEARCH_SNIPPET",
          publishedAt: null,
          accessedAt: retrievedAt,
          text,
          contentHash: sha(text),
        } satisfies DramaResearchSource;
      }
    })
  );
  sources.push(
    ...fetched.filter((source): source is DramaResearchSource => !!source)
  );
  return {
    version: 1,
    inputFingerprint: dramaResearchFingerprint(input),
    input,
    retrievedAt,
    ranking,
    sources,
    searches: searches.map((search) => ({
      query: search.query,
      status: search.result ? "AVAILABLE" : "UNAVAILABLE",
      reason:
        search.reason ||
        (search.result?.results.length
          ? "搜索条目不等于原文或实时榜单"
          : "搜索返回空结果"),
      ...("native" in search ? search.native : {}),
    })),
  };
}
