import { z } from "zod";
import type { AIServiceConfig } from "@/types";
import { safeFetch } from "@/lib/url-guard";
import { observeLLM } from "@/lib/observability/langfuse";
import { openAIUsage, recordModelCall } from "@/services/ai/model-call";
import {
  validWebSearchSetting,
  webSearchTransport,
  WebSearchResultZ,
} from "@/lib/ai-web-search";

import {
  checkGatewayLinks,
  readSearchResponse,
  searchHttpFailure,
  SearchResponseError,
} from "./search-response";

const NativeResponseZ = z.object({
  id: z.string().optional(),
  status: z.string(),
  model: z.string().optional(),
  output: z.array(
    z.object({
      type: z.string(),
      status: z.string().optional(),
      role: z.string().optional(),
      content: z
        .array(
          z.object({
            type: z.string(),
            text: z.string().optional(),
            annotations: z
              .array(
                z.object({
                  type: z.string(),
                  url: z.string().optional(),
                  title: z.string().optional(),
                })
              )
              .optional(),
          })
        )
        .optional(),
    })
  ),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      total_tokens: z.number().optional(),
    })
    .nullish(),
});

export async function searchWebWithModel(
  config: AIServiceConfig,
  query: string
) {
  z.string().trim().min(1).max(16000).parse(query);
  if (
    config.protocol !== "openai" ||
    !validWebSearchSetting(config.extraConfig) ||
    webSearchTransport(config.extraConfig) !== "responses"
  )
    throw new SearchResponseError(
      "请在「AI 模型配置 → 搜索模型」启用并测试联网搜索。"
    );
  const model = config.model;
  const inlineSources =
    new URL(config.baseUrl).origin === "https://chatgpt2api.cloudsentryai.com";
  return observeLLM(
    {
      name: "model_web_search",
      model,
      input: query,
      metadata: { transport: "responses", retries: 0 },
      tags: ["llm", "web-search"],
    },
    () =>
      recordModelCall(
        {
          purpose: "web_search",
          config,
          model,
          maxTokens: 9000,
          timeoutMs: 180000,
          inputChars: query.length,
        },
        async (report) => {
          // 原生工具记录和引用均需真实返回；普通对话中的链接不算已执行搜索。
          const response = await safeFetch(
            config.baseUrl.replace(/\/+$/, "") + "/responses",
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${config.apiKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                model,
                input: [
                  {
                    role: "user",
                    content: inlineSources
                      ? query +
                        "\n请在正文附上本次实际检索到的完整 HTTPS 原文链接，链接单独成行。"
                      : query,
                  },
                ],
                tools: [{ type: "web_search" }],
                stream: false,
                ...(["low", "medium", "high"].includes(
                  config.extraConfig?.webSearchReasoningEffort || ""
                )
                  ? {
                      reasoning: {
                        effort: config.extraConfig!.webSearchReasoningEffort,
                      },
                    }
                  : {}),
                max_output_tokens: 9000,
              }),
              signal: AbortSignal.timeout(180000),
            }
          );
          if (!response.ok) return searchHttpFailure(response);
          report({ responded: true });
          const data = NativeResponseZ.parse(
            JSON.parse(await readSearchResponse(response))
          );
          // 网关异常回显鉴权内容时，拒绝把它写入结果或通过来源链接继续发送。
          if (
            config.apiKey.length >= 8 &&
            JSON.stringify(data).includes(config.apiKey)
          )
            throw new SearchResponseError(
              "搜索网关返回了敏感内容，请检查网关配置。"
            );
          report({ ...openAIUsage(data.usage), finishReason: data.status });
          if (data.status !== "completed")
            throw new SearchResponseError(
              "联网搜索未完整结束，不自动重试原请求"
            );
          const toolCalls = data.output.filter(
            (o) => o.type === "web_search_call" && o.status === "completed"
          ).length;
          if (!toolCalls)
            throw new SearchResponseError(
              "模型未返回已完成的搜索工具记录，请检查网关是否支持 web_search。"
            );
          const message = data.output
            .filter((o) => o.type === "message" && o.role === "assistant")
            .at(-1);
          const content =
            message?.content?.filter((c) => c.type === "output_text") ?? [];
          const answer = content.map((c) => c.text || "").join("\n");
          const sources = content
            .flatMap((c) => c.annotations ?? [])
            .flatMap((a) => {
              if (
                a.type !== "url_citation" ||
                !a.url ||
                !/^https:\/\//i.test(a.url)
              )
                return [];
              try {
                const url = new URL(a.url);
                if (url.username || url.password) return [];
              } catch {
                return [];
              }
              return [{ title: (a.title || a.url).slice(0, 500), url: a.url }];
            })
            .filter((s, i, all) => all.findIndex((x) => x.url === s.url) === i);
          if (!sources.length && inlineSources)
            sources.push(...(await checkGatewayLinks(answer)));
          if (!sources.length)
            throw new SearchResponseError(
              "未收到可核对的来源引用，请更换支持来源引用的搜索模型后重试。"
            );
          const tokens = (n: number | undefined) =>
            Number.isSafeInteger(n) && n! >= 0 ? n! : null;
          return WebSearchResultZ.parse({
            answer,
            responseId: data.id ?? null,
            model: data.model || model,
            retrievedAt: new Date().toISOString(),
            toolCalls,
            sources,
            usage: {
              inputTokens: tokens(data.usage?.input_tokens),
              outputTokens: tokens(data.usage?.output_tokens),
              totalTokens: tokens(data.usage?.total_tokens),
            },
          });
        },
        (result) => result.answer
      ),
    (result) => ({
      output: result.answer,
      usage: { totalTokens: result.usage.totalTokens ?? undefined },
    })
  );
}
