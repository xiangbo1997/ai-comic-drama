export function usesChatGPTSpeechTest(
  protocol?: string | null,
  baseUrl?: string | null
) {
  return (
    protocol === "openai" &&
    baseUrl?.trim().replace(/\/+$/, "") ===
      "https://chatgpt2api.cloudsentryai.com/v1"
  );
}
