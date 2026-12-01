# 生图首帧质量升级

原始场景此前排在分析摘要后，动作/持物/空间关系易被低细节分析压低权重。新增共享首帧纪律：生图只画一个静态瞬间，明确姿势、朝向、视线、持物手、接触支撑点、既有地标和主光源方向；连续动作保留给 actionBeat/videoPrompt。

`prompt-builder.ts` 将完整原始场景前置于提炼分析，并明确分析只补充可见细节，不新造人物、道具、动作结果。自动分镜与手动场景分析共享 `image-frame.ts`，分析缓存前缀升级 v3，避免旧摘要绕过规则。现有 schema、模型配置、参考图、计费逻辑不变。

验证：新增3项失败测试后修复；5个相关测试文件33项通过，ESLint、Prettier、git diff --check通过。记录 `.codex/artifacts/comic-image-quality-20261201/{red,green}.log`。测试覆盖单帧纪律、原始细节排序、自动分镜传递和既有分镜落库，不代表真实模型观看质量。未调用付费模型、生成样片或修改生产服务。

回退：仅撤销本次 image-frame.ts、prompt-builder.ts、storyboard.ts、analysis-cache.ts 与新增测试补丁；缓存旧结果保留自然过期，不删除素材或模型收据。
