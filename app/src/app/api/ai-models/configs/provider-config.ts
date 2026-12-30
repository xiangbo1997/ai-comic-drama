/** 自建提供商的网关由账号持有人控制，不能把另一账号的凭据发给它。 */
export function canUseProvider(
  provider: { isCustom: boolean; userId: string | null },
  userId: string
) {
  return !provider.isCustom || provider.userId === userId;
}

/** 搜索设置已迁出，兼容仍带旧字段的客户端及历史配置。 */
export function withoutSearchSettings<T>(
  extra: Record<string, T> | null | undefined
): Record<string, T> | null {
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return null;
  return Object.fromEntries(
    Object.entries(extra).filter(([key]) => !key.startsWith("webSearch"))
  );
}
