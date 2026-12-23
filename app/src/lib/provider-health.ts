/**
 * 将用户已有的 AI 配置投影为生成决策点可读的健康摘要。
 *
 * 这里不发起新的探测，也不保存第二份健康事实。连通性结果仍以
 * UserAIConfig.testStatus/lastTestedAt 为准，生成质量和上游可用性继续由任务与
 * 质量检查负责。
 */
export type ProviderHealthState =
  | "HEALTHY"
  | "FAILED"
  | "UNVERIFIED"
  | "DISABLED";

export interface ProviderHealthInput {
  id: string;
  providerId: string;
  name: string;
  slug: string;
  category: string;
  selectedModel: string | null;
  isEnabled: boolean;
  isDefault: boolean;
  testStatus: string | null;
  lastTestedAt: Date | string | null;
}

export interface ProviderHealthItem {
  id: string;
  providerId: string;
  name: string;
  slug: string;
  category: string;
  selectedModel: string | null;
  isDefault: boolean;
  state: ProviderHealthState;
  lastTestedAt: string | null;
  nextAction: string;
}

export interface ProviderHealthSummary {
  total: number;
  healthy: number;
  failed: number;
  unverified: number;
  disabled: number;
  providers: ProviderHealthItem[];
}

function normalizeDate(value: Date | string | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function stateFor(input: ProviderHealthInput): ProviderHealthState {
  if (!input.isEnabled) return "DISABLED";
  if (input.testStatus === "SUCCESS" && normalizeDate(input.lastTestedAt)) {
    return "HEALTHY";
  }
  if (input.testStatus === "FAILED") return "FAILED";
  return "UNVERIFIED";
}

function actionFor(
  state: ProviderHealthState,
  selectedModel: string | null
): string {
  if (state === "HEALTHY") {
    return selectedModel
      ? "连接测试通过，可继续预检"
      : "连接测试通过，先选择模型";
  }
  if (state === "FAILED") return "打开模型设置并重新测试";
  if (state === "DISABLED") return "启用配置后测试连接";
  return "打开模型设置并测试连接";
}

export function buildProviderHealthSummary(
  inputs: ProviderHealthInput[]
): ProviderHealthSummary {
  const providers = inputs
    .map((input) => {
      const state = stateFor(input);
      return {
        id: input.id,
        providerId: input.providerId,
        name: input.name,
        slug: input.slug,
        category: input.category,
        selectedModel: input.selectedModel,
        isDefault: input.isDefault,
        state,
        lastTestedAt: normalizeDate(input.lastTestedAt),
        nextAction: actionFor(state, input.selectedModel),
      } satisfies ProviderHealthItem;
    })
    .sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return a.name.localeCompare(b.name, "zh-CN");
    });

  return {
    total: providers.length,
    healthy: providers.filter((provider) => provider.state === "HEALTHY")
      .length,
    failed: providers.filter((provider) => provider.state === "FAILED").length,
    unverified: providers.filter((provider) => provider.state === "UNVERIFIED")
      .length,
    disabled: providers.filter((provider) => provider.state === "DISABLED")
      .length,
    providers,
  };
}
