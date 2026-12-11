# 语音模型配置

已于2026-11-15部署至 https://comic.cloudsentryai.com ，版本 `508e22b-tts-c1da6dba6a78`，24项本机/公网检查通过。已有指定Grok语音配置已切换为Grok协议；刷新设置页面后重新点击「测试」即可检查模型登记。未执行付费合成验收。

语音模型不能使用聊天接口测试。同一个网关的不同分类可能使用不同协议，必须按接口文档选择。

| 模型                                                | API 协议    | Base URL                                   | 实际合成路径    |
| --------------------------------------------------- | ----------- | ------------------------------------------ | --------------- |
| `grok-voice-latest`、`grok-voice-think-fast-1.0` 等 | Grok (xAI)  | `https://grok2api.cloudsentryai.com/v1`    | `/tts`          |
| `gpt-tts`                                          | OpenAI 兼容 | `https://chatgpt2api.cloudsentryai.com/v1` | `/audio/speech` |

Grok 发送 `model`、`text`、`voice_id`、`language` 和 `output_format: { codec: "mp3" }`；默认音色 `eve`、语言 `zh`。OpenAI 兼容发送 `model`、`input`、`voice`、`response_format: "mp3"` 和 `speed`；默认音色 `alloy`。模型名保留用户选择，不在两套模型之间偷偷替换。

Base URL 填到 `/v1`，不要包含 `/tts` 或 `/audio/speech`；API Key 填对应网关的真实Key，示例中的 `g2a_your_api_key` 是占位符。在编辑已有配置时，Key留空会继续使用原Key；测试会使用当前表单选中的协议。

ChatGPT 网关的 `model` 字段用于回显，`/models` 目录可省略语音条目。OpenAI 兼容配置使用此网关时，点击「测试语音合成」会提交一句固定测试文本并检查 MP3 响应，供应方可能计费。其他 OpenAI 兼容和 Grok 配置继续用「测试」检查鉴权与模型登记，界面会注明测试范围。

表单使用临时参数测试时，结果仅显示在当前表单。语音测试遇到权限拒绝、JSON 错误或空音频时显示失败，可核对网关配置后重试。
