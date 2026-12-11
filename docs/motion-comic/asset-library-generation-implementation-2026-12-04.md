# 资产库生成链实施记录

日期：2026-12-04。范围：独立资产生成服务、严格图像传输适配器、耐久worker、私有本地媒体及来源约束提取；此记录不宣称生产发布或实际供应商图像质量通过。

## 已实现

- 人物、地点、道具分别编译主参考提示词；显式受控变体只能引用已选定且批准主锚用途的媒体。文字提取只返回有连续原文证据的候选，不自动建档或生图。
- 服务端编译模型、能力、参考顺序、实际参数、平台价格及调用上限，客户端不能提供可信capability或费用。执行前重验，最后外发回调再次校验用途批准、媒体hash、pause/epoch和单attempt提交。
- 严格适配OpenAI兼容JSON generations和multipart edits、Flow2API单次SSE（支持私有内联参考），无自动重试、参考slice、另供应商fallback或偷偷插入人物锁脸前缀。
- Grok主图可无参考提交；其已知编辑协议只接受公网URL，当前新库未实现供应商短签私有交付，因此Grok派生明确阻断，不把不支持的data URL伪装成已送入参考。其他未适配协议也明确阻断。
- actualSent记录adapter本地确切请求，accepted为null；requestId不是供应商逐项采用参考的证据。GPT图像默认PNG，不添加不兼容的response_format。
- 非公开目录中按owner hash和内容hash保存不可覆盖对象，完整解码、字节/像素/MIME及读取hash校验；临时文件fsync后hard-link原子发布，同hash并发不会读半写文件。GET/HEAD/Range响应private/no-store；上层API必须先鉴权。
- worker按用户限制并发，事务内记录调用意图、预算使用与平台积分预扣；确定未提交/明确HTTP拒绝幂等退款，unknown保留可能费用且停止自动重发。
- 输出先保存回执再转存，存储失败只恢复下载/提交；暂停晚回仅候选，始终不自动选主图。scene分支由冻结绑定executor归档Render；已有Render或保存响应的恢复不再次生图。

## 运行及限制

- 开关沿用统一`UNIFIED_ASSETS_ENABLED=true`；未设置时worker不领取新任务。私有本地目录可配置`ASSET_PRIVATE_MEDIA_DIR`，默认应用工作目录`.private/assets`；生产部署需持久卷及一致读写路径。
- `node scripts/build-asset-worker.mjs`生成独立bundle，service文件仅提供部署定义，本轮没有安装、启动或重启生产服务。
- `--self-check`不提交请求；Prisma在导入时要求DATABASE_URL，本轮使用安全隔离库环境运行。`--check`另核对schema。
- 平台价格读取COST_IMAGE_NORMAL/WITH_REF；供应商实际单价/账单未知，不展示伪人民币数字。每次实际提交的积分与供应商可能费用分开。
- 当前新库是私有本地文件交付，未实现R2私有上传或公网供应商短签URL。旧公开媒体不会自动转私有。
- portrait/landscape在OpenAI适配器中归一为1024x1536/1536x1024，DALL-E 3采用其兼容尺寸；实际尺寸保存在编译参数，不宣称精确9:16输出。
- 本分工未实现AI视觉自动评分；人审与下游镜头/成片审核仍独立。已生成/技术合格不等于视觉合格。

## 验证证据

- 5个单元测试文件24项通过；12项真实隔离Postgres worker回归通过，外部图像HTTP用mock响应，不发生付费模型请求。
- 精确合并配置`vitest.assets-generation.config.ts`：6文件36项通过，服务范围V8覆盖statements83.01%、lines85.02%、functions89.09%、branches72.52%。该覆盖不是整仓或视觉验收。
- 定向ESLint通过；独立asset-worker bundle构建与隔离环境self-check通过。完整应用类型/build及独立实施审核由root整合验收，不在本记录冒称已通过。
- 早期覆盖配置错误使用mergeConfig合并了原postgres include数组，误纳入旧Writing测试；该次仅测试进程已停止（exit143），随后以显式include重跑上述精确范围。测试仅写隔离库，不影响生产。
- 检验包含三类候选持久化与回执、双worker、unknown不重发、明确拒绝退款、转存恢复、暂停晚回、设定变化、提交前崩溃/重领、单attempt重复提交阻断、预算/价格变化与全局开关。
