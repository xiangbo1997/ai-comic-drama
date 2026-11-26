/** 固定可展示文案，不把媒体工具或供应方的原始异常返回给用户。 */
export class SpeechTimingError extends Error {
  constructor(kind: "start" | "duration" | "overflow") {
    super(
      {
        start: "配音起点须在镜头内，请调整开口时间后重新计划",
        duration: "无法确认配音真实时长，请核对音频后重新合成；已生成素材保留",
        overflow:
          "配音延迟后超出镜头，请缩短台词或调整起点后重新计划；已生成素材保留",
      }[kind]
    );
    this.name = "SpeechTimingError";
  }
}
