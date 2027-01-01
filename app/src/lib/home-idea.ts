/** 首页写下的故事想法。只留在本标签页，注册、登录和接入模型期间不丢。 */
const ideaKey = "home-story-idea";
const startKey = "creation-agent-start";

function storage(run: (s: Storage) => string | null | void) {
  try {
    return run(sessionStorage) ?? "";
  } catch {
    // 浏览器禁用会话存储时，只是不能跨页保留。
    return "";
  }
}

export const readIdea = () => storage((s) => s.getItem(ideaKey));
export const saveIdea = (text: string) =>
  storage((s) =>
    text.trim() ? s.setItem(ideaKey, text) : s.removeItem(ideaKey)
  );

/** 交给创作 Agent 的新会话，只能被对应会话取走一次。 */
export function startWith(thread: string, text: string) {
  const value = JSON.stringify({ thread, text });
  storage((s) => s.setItem(startKey, value));
  const saved = storage((s) => s.getItem(startKey)) === value;
  if (saved) saveIdea("");
  return saved;
}

export function takeStart(thread: string) {
  const raw = storage((s) => s.getItem(startKey));
  if (!raw) return "";
  try {
    const start = JSON.parse(raw) as { thread?: string; text?: string };
    if (start.thread !== thread) return "";
    storage((s) => s.removeItem(startKey));
    return start.text ?? "";
  } catch {
    return "";
  }
}
