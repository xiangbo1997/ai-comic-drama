export function referenceQueryAt(text: string, caret: number) {
  const match = /[@＠]([^\s@＠，。！？、；：,.!?;:（）()]{0,60})$/u.exec(
    text.slice(0, caret)
  );
  return match ? { start: match.index, query: match[1] } : null;
}
