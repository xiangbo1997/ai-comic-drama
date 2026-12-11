import net from "node:net";
import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { isPrivateOrReservedIp, safeFetch } from "@/lib/url-guard";
import { createLogger } from "@/lib/logger";

const log = createLogger("services:drama-research-news");
const GOOGLE = "https://news.google.com";
const RPC = `${GOOGLE}/_/DotsSplashUi/data/batchexecute?rpcids=Fbv4je`;

async function read(url: string, limit: number, init?: RequestInit) {
  const response = await safeFetch(url, {
    ...init,
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok || !response.body) throw new Error("公开新闻检索暂时不可用");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("公开新闻响应超过读取上限");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

function intermediate(raw: unknown): URL | null {
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    if (
      url.origin !== GOOGLE ||
      url.username ||
      url.password ||
      url.hash ||
      !/^\/rss\/articles\/[A-Za-z0-9_-]{8,512}$/.test(url.pathname) ||
      [...url.searchParams].some(
        ([key, value]) => key !== "oc" || value !== "5"
      )
    )
      return null;
    return url;
  } catch {
    return null;
  }
}

function publisherUrl(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 2000)
    throw new Error("媒体链接无效");
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.hostname === "news.google.com" ||
    url.hostname === "localhost" ||
    url.hostname.endsWith(".localhost") ||
    !url.hostname.includes(".") ||
    (net.isIP(url.hostname.replace(/^\[|\]$/g, "")) &&
      isPrivateOrReservedIp(url.hostname.replace(/^\[|\]$/g, "")))
  )
    throw new Error("媒体链接无效");
  return url.toString();
}

async function resolvePublisher(url: URL): Promise<string> {
  // 固定语言参数避免Google正常地区补全302；safeFetch仍拒绝任何重定向。
  url.searchParams.set("hl", "zh-CN");
  url.searchParams.set("gl", "CN");
  url.searchParams.set("ceid", "CN:zh-Hans");
  const html = await read(url.toString(), 750_000);
  const element = html.match(/<[^>]+\bdata-n-a-id=["'][^"']+["'][^>]*>/)?.[0];
  const attribute = (key: string) =>
    element?.match(new RegExp(`\\b${key}=["']([^"']+)["']`))?.[1];
  const id = attribute("data-n-a-id");
  const timestamp = attribute("data-n-a-ts");
  const signature = attribute("data-n-a-sg");
  if (
    id !== url.pathname.split("/").at(-1) ||
    !/^\d{9,12}$/.test(timestamp ?? "") ||
    !/^[A-Za-z0-9_-]{8,256}$/.test(signature ?? "")
  )
    throw new Error("公开新闻文章页结构已变化");

  // Google正常公开文章跳转使用此RPC；仅传当页公开字段，不读取Cookie或账号凭据。
  const payload = [
    "garturlreq",
    [
      [
        "X",
        "X",
        ["X", "X"],
        null,
        null,
        1,
        1,
        "US:en",
        null,
        1,
        null,
        null,
        null,
        null,
        null,
        0,
        1,
      ],
      "X",
      "X",
      1,
      [1, 1, 1],
      1,
      0,
      "655000234",
      0,
      0,
      null,
      0,
    ],
    id,
    Number(timestamp),
    signature,
  ];
  const text = await read(RPC, 256_000, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    },
    body: new URLSearchParams({
      "f.req": JSON.stringify([
        [["Fbv4je", JSON.stringify(payload), null, "generic"]],
      ]),
    }).toString(),
  });
  const frames: unknown = JSON.parse(text.replace(/^\)\]\}'\s*/, ""));
  if (!Array.isArray(frames)) throw new Error("公开新闻跳转响应无效");
  for (const frame of frames) {
    if (
      !Array.isArray(frame) ||
      frame[0] !== "wrb.fr" ||
      frame[1] !== "Fbv4je" ||
      typeof frame[2] !== "string"
    )
      continue;
    const result: unknown = JSON.parse(frame[2]);
    if (Array.isArray(result) && result[0] === "garturlres")
      return publisherUrl(result[1]);
  }
  throw new Error("公开新闻未提供媒体原链接");
}

function plain(raw: unknown, limit: number): string {
  return typeof raw === "string"
    ? raw
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, limit)
    : "";
}

export async function searchDramaNews(query: string): Promise<{
  query: string;
  retrievedAt: string;
  results: Array<{
    title: string;
    url: string;
    snippet: string;
    publishedAt?: string;
  }>;
}> {
  query = z.string().trim().min(1).max(300).parse(query);
  const search = new URL(`${GOOGLE}/rss/search`);
  search.search = new URLSearchParams({
    q: query,
    hl: "zh-CN",
    gl: "CN",
    ceid: "CN:zh-Hans",
  }).toString();
  const xml = await read(search.toString(), 256_000);
  const data = new XMLParser({
    processEntities: false,
    ignoreAttributes: true,
  }).parse(xml);
  if (data?.rss?.channel == null) throw new Error("公开新闻未返回有效RSS");
  const raw = data.rss.channel.item ?? [];
  const seen = new Set<string>();
  const items = (Array.isArray(raw) ? raw : [raw])
    .flatMap((item: Record<string, unknown>) => {
      const url = intermediate(item?.link);
      const title = plain(item?.title, 300);
      if (!url || !title || seen.has(url.pathname)) return [];
      seen.add(url.pathname);
      return [{ item, url, title }];
    })
    .slice(0, 4);
  const resolved = await Promise.allSettled(
    items.map(async ({ item, url, title }) => {
      const publisher = await resolvePublisher(url);
      const date =
        typeof item.pubDate === "string" ? Date.parse(item.pubDate) : NaN;
      return {
        title,
        url: publisher,
        snippet: plain(item.description, 1000),
        ...(Number.isFinite(date)
          ? { publishedAt: new Date(date).toISOString() }
          : {}),
      };
    })
  );
  const failed = resolved.filter((item) => item.status === "rejected").length;
  if (failed)
    log.warn("部分公开新闻原链接解析失败", { failed, attempted: items.length });
  const results = resolved
    .flatMap((item) => (item.status === "fulfilled" ? [item.value] : []))
    .filter(
      (item, index, all) =>
        all.findIndex((other) => other.url === item.url) === index
    );
  if (items.length && !results.length)
    throw new Error("未能解析公开新闻的媒体原链接，不能视为已读原文");
  return { query, retrievedAt: new Date().toISOString(), results };
}
