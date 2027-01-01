/** 中文口播速度，单位为每秒字数。分镜估时、导演和 Muse 编排共用。 */

/** 未指定语速时的估算值，宁可留足时间。 */
export const SPEECH_RATE_PLAN = 2.5;
/** 导演给台词定语速时的上限。Muse 实测含停顿为 2.5–4.2。 */
export const SPEECH_RATE_NATURAL = 3.5;
/** 判断台词窗口够不够时采用的最快速度。 */
export const SPEECH_RATE_MAX = 4;
