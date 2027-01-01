/** 改样子。早期把整段样子也存成了“画面可见文字”，一起去掉，免得印到道具上。 */
export function withLook(
  definition: Record<string, unknown>,
  description: string
) {
  const { displayText, ...rest } = definition;
  return {
    ...rest,
    description,
    ...(displayText && displayText !== definition.description
      ? { displayText }
      : {}),
  };
}
