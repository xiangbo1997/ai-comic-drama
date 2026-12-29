export const CREATION_AGENT_DISABLED_MESSAGE = "创作 Agent 已关闭";

export function creationAgentEnabled(
  env: Record<string, string | undefined> = process.env
) {
  return env.CREATION_AGENT_ENABLED !== "0";
}
