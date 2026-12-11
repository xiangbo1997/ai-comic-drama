# 人物、场景与道具资产库：架构、数据与集成设计

日期：2026-12-04。状态：设计稿，供整合与独立审核。范围为统一资产库中的人物、场景、道具，以及三类资产的真实生成、审核、版本绑定与下游复用。本报告只做源码阅读和设计，未修改应用代码、数据库、生成模型或生产服务；未生成任何图像、视频、语音，也未把尚未上线的 Writing 模块作为现成能力。

## 1. 结论与推荐

新增统一 `/assets` 资产工作区，人物、场景、道具共用身份、版本、媒体、审核、任务、引用关系和使用记录；三种资产保留不同的结构合同和生成标准。资产库不是把三个文本列表放在同页：每种资产都应支持文字定义、可选用户上传、图像候选生成、人工选定基准、必要变体生成，以及按分镜冻结版本的引用。

推荐增量增加专用 `Asset / AssetRevision / AssetVariant / AssetMedia / AssetApproval / AssetInstance / SceneAssetBinding / AssetStateEvent / AssetGenerationPlan / AssetJob / AssetAttempt / AssetDependency / AssetLegacyLink` 等逻辑实体。它们可以在实施时合理合并，但身份、不可变版本、媒体对象、分镜绑定、外部调用回执这几种职责不能混成一个巨型 JSON。现有角色表继续保留，由适配映射逐步承接；现有场景空景板迁为初始地点媒体，道具补完整身份体系。

正式资产生成批处理需要耐久任务与费用回执；不能把现有 Web fire-and-forget 直接改个名字就宣称关页继续。可复用已审过的任务协议与底层图片供应商，具体 worker 基础设施须核验是否实际交付，不依赖尚未上线的编剧 worker。

## 2. 源码事实与复用边界

| 现有位置 | 已有能力 | 新库必须补齐 |
| --- | --- | --- |
| `app/prisma/schema.prisma` 的 `Character / CharacterAppearance` | 用户级角色身份、外貌、文字档、定妆主图、音色 | 不可变设计版本；作品使用实例；“主图已选”与“审核通过”分离 |
| `CharacterReferenceAsset` | URL、来源、pose、主参考标志、尺寸与质量分 | 稳定存储对象、内容 hash、资产版本/变体、审核资格；质量分不能代替人工确认 |
| `CharacterLook` | `characterId + outfitKey` 换装缓存 | 缓存必须带人物基准 revision/style/生成规格，不能基准更新后复用旧换装；已冻结旧项目仍可用原缓存 |
| `ProjectLocation` | `(projectId, locationKey)` 唯一，描述与一张空景图 | 用户级可复用地点、布局版本、多机位/日夜变体、作品实例和硬引用 |
| `Scene` | 人物ID、多选、locationKey、换装/站位等 | 场景及道具资产外键、variant/media revision、持有/空间状态、生成输入 manifest |
| `ProjectCharacter / SceneCharacter` | 项目/分镜与角色关联 | 绑定的是角色身份但未冻结设计版本；同名和外貌变更需明确策略 |
| `generation/environment-anchor.ts` | 空景板优先、兄弟镜兜底 | 现逻辑异常返回 null、继续出图；“已绑定必需场景资产”不能静默丢参考 |
| `generation/scene-looks.ts` | 换装图衍生和参考覆盖 | 现逻辑属于增强项、失败可继续；资产计划不能暗中额外生成/计费换装 |
| `generation/strategy-resolver.ts` | 按供应商能力挑参考、提示不支持参考 | 超出 `maxReferenceImages` 目前会 `slice`；统一资产必须记录实际使用/遗漏，不默认丢掉关键道具或场景 |
| `generation/reference-composite.ts` | 多角色标注拼图，安全下载 | 可用作明确的参考编排策略，不能保证“合成一张图就等于模型理解所有资产” |
| `generation/face-validator.ts` | 使用真实角色基准的人脸一致性校验，缺基准会跳过 | 人脸检查不适用于道具和空间，不得用同一分数证明三类一致；跳过不算通过 |
| `generation/jobs/operation.ts` | operationKey、输入指纹、所有权、报价约束 | 资产多图包的每张调用、未知/取消、跨阶段父计划和稳定媒体身份 |
| `services/storage.ts`、`app/uploads/[...path]/route.ts` | R2/本地上传、SSRF 安全下载 | 配置 public URL 或 public/uploads 时实际为公开媒体；不能据此宣称私有资产库 |
| 新 `Writing*` 源码 | 当前有开发中的编剧版本和事件设计 | 未部署/未最终验收，不计入现有线上能力；资产设计须能独立落地，并预留事件ID衔接 |

当前 schema 没有第一类道具表、道具媒体和分镜道具绑定。文本里出现“银行卡”“老汤坛”并不等于道具已建档、已生成或被生成端实际使用。

## 3. 分清身份、设计版本、变体与剧情状态

### 3.1 四层身份

1. **资产身份 Asset**：用户私有的稳定资产ID，类型 `character | location | prop`，名称可改、身份不变。名称、标签、用户目录不能作唯一业务身份。
2. **设计版本 AssetRevision**：不可变的“这个人物/地点/道具长什么样”的定义及来源。人工改脸、改店面布局、改汤坛造型建立新版本，不覆盖旧版本。
3. **视觉变体 AssetVariant**：同一设计版本下的受控表现，如工作服、雨夜、右侧机位、打开的合同；每个变体有明确允许变化和必须保持项。会改变身份或固定布局的变化应建新设计版本，不能伪装成无影响变体。
4. **作品实例 AssetInstance**：某个系列/作品实际采用的身份和版本。人物在第2集改穿雨衣，钥匙在第3集交给别人，这些是实例时序状态，不直接改全局资产定义。

用户级库用于复用；作品库是采用与派生，不自动订阅全局最新版。某资产用于A作品后再被B作品改名/改造，不应反向改掉A。跨作品“复制为新资产”与“引用同资产版本”是不同操作，界面和回执都要区分。

同一个道具设计可有多个实物实例，例如厨房两只同款汤桶；两只桶共享 prop asset，但实例ID、持有人、位置和破损状态不同。不能因为名称同为“钥匙”就合并不同钥匙，也不能因同一把钥匙出现在40集就生成40个身份。

### 3.2 人物版本合同

```text
character: narrativeIdentityRef、displayName/aliases、ageStage、face/body anchors、
           hairstyle、defaultOutfit、signatureFeatures、proportions、styleProfile
variant:   outfit / expression / pose / viewpoint / wet-or-injury 等受控轴
```

年龄阶段（年轻/中年）需同身份的显式阶段映射，不能只用同名推断。叙事人物和视觉演员身份分开：用户改变角色名字不生成新人，两个作品同名不串定妆。音色是可关联音频资产，但不属于本轮必需的图片生成包。

### 3.3 场景版本合同

这里“场景”指物理地点/环境资产，分镜仍称 Scene/镜头，避免表名和用户概念混淆。

```text
location: layoutId、固定门窗/入口/灶台/柜台/主要家具位置、空间区块、
          关键材质/配色、人物尺度参照、可用机位、默认时段
variant:  cameraView、day/night、weather、lightSetup、布置状态
```

固定布局和坐标为制作约束/图解，不是模型已经具备真实3D重建的证明。视角变体必须说明参照哪一版布局，审核门窗/主要家具相对位置和镜头轴线；不能一张空景图便宣称任何反打都一致。

### 3.4 道具版本合同

```text
prop: category、shape、dimensions(value/unit/estimated)、material、color、
      identifyingMarks、movableParts、scaleReference、functionalDescription
variant: open/closed、filled/empty、clean/dirty、intact/broken、front/back、手持对照
instanceState: holderCharacterInstanceId、locationInstanceId、placement、condition、
               contents、orientation、fromEvent/toEvent
```

尺寸缺证据时可由用户确定制作规格或标“估计/待确认”，不能让AI生成图片后声称精确测量。银行卡文字、合同签字等涉及可读细节时，区分“视觉识别占位”和实际可读文字层，不承诺模型会逐字正确绘制。

## 4. 推荐数据模型和硬约束

| 实体 | 核心字段与职责 |
| --- | --- |
| Asset | id、ownerId、type、name、scope、currentRevisionId、tombstone；用户级身份 |
| AssetRevision | assetId、version、definition(判别联合)、contentHash、sourceManifest、parentRevisionId、createdBy；只增不改 |
| AssetVariant | revisionId、variantKey、axes、allowedChanges、invariantsHash；不单独偷换基准 |
| AssetMedia | variantId、objectKey、objectVersion、sha256、mime/width/height、source(upload/generated)、attemptId；URL为派生交付值 |
| AssetApproval | revision/variant/media hash、reviewScope、status、rules/AI/人工结论、model、time；不会因设置主图自动PASS |
| AssetInstance | ownerId、workspace/series/project scope、assetId、adoptedRevisionId、localAlias、active variant、instance overrides；作品采用关系 |
| AssetStateEvent | instanceId、storyEventId、单元/镜/时间、before/after、持有与位置变化、evidence、certainty；剧情状态台账 |
| SceneAssetBinding | sceneId、instanceId、revisionId、variantId、mediaId/hash、role、required、placement、stateEventId、bindingVersion |
| AssetGenerationPlan | owner/workspace、用户确认范围、目标包列表、模型/费用/token/图片预算、sourceHash、status |
| AssetJob / AssetAttempt | 单张/单步骤任务、幂等key、租约epoch、提交意图、供应商receipt、实际费用与unknown状态 |
| AssetDependency | parent revision/media/binding → derived revision/render；用于影响分析和stale传播 |
| AssetLegacyLink | owner、assetId、legacyType/legacyId、映射版本、迁移来源；新旧系统兼容不靠名字匹配 |

强约束：

- Asset owner与所有引用链必须相同，或有显式经验证的共享授权；外键存在不等于同租户。
- `AssetRevision(assetId,version)`、`AssetVariant(revisionId,variantKey)`唯一；同变体候选可多张但主选media单独记录。
- `AssetInstance(scopeId,assetId,instanceKey)`唯一；多个同款道具实例通过instanceKey分开。
- SceneBinding必须验证media属于该variant、variant属于revision、revision属于asset、instance采用该revision；不能只验证每个ID各自存在。
- Job幂等键唯一到owner+operation，输入不同返回409；每个单元有效提交凭证唯一，候选和已选正文/图分开。
- 数据库事务短小，模型/下载/图像处理在事务外；提交时再次核对owner、目标版本、锁、plan epoch、预算与绑定。
- 基准内容hash用规范定义与媒体字节/对象版本，不能用会过期的签名URL作身份。URL续期不导致重生成/重计费。

## 5. 从剧本到资产，再到分镜

```mermaid
flowchart LR
  S[已保存脚本版本] --> X[提取人物 地点 道具候选]
  X --> C[用户合并 去重 确认身份与规格]
  C --> P[确认生成包 模型和预算]
  P --> M[单资产主参考候选]
  M --> A[技术检查 AI比对 人工选择]
  A --> V[所需变体逐个生成和审核]
  V --> B[分镜冻结资产版本与状态]
  B --> R[图像生成输入manifest]
  R --> I[分镜图]
  I --> W[视频 动作 连续性审核]
```

提取是文字任务，不能隐式触发所有参考图生成。提取结果记录source revision/offset和出现范围，身份不明的“母亲”“林总”交用户合并或经证据解析；不能对每个别名自动新建身份。分镜描述里出现的道具须可链接到instance，纯背景杂物可不建第一类道具，但需要用户可控的“关键道具”标记。

三类首发最小生成包应都真正可执行：人物主参考、地点无人物主空景、道具清晰主参考。后续角度/服装/日夜/破损等按实际剧本需求加入计划，不能默认生成所有组合。主参考未选定时衍生变体不自动运行；上游主图换版时旧变体保持原历史，不改成新基准的合格变体。

每次分镜图生成前编译binding到输入manifest：角色身份/衣服/朝向、地点布局/机位/时段、道具实例/尺寸/持有者/状态、站位和动作。provider adapter拿到稳定asset/media身份及临时可读URL，记录实际接受的reference数量和角色标签。

当需人物2张＋场景1张＋关键道具1张，而模型只支持1张参考时，不可静默slice成第一人。用户预览需显示三种可选方案：改支持多参考的模型；显式批准有标签合成参考（仍需检查）；缩小镜头/分层合成。必需资产无法传达则暂停，只有用户明确标为可选的资产才允许降级并记录缺失。纯文本回退不能被标为已验证资产一致性。

### 5.1 服装、关键佩戴道具与空景内嵌物

普通服装外观可以作为character look变体；若戒指、钥匙串、徽章或刀具承载跨集剧情身份，则须独立prop实例，并以`worn_by / held_by / attached_to`关系绑定人物实例与身体/服装部位。look图中已经绘出的道具也须登记该关系，不再在分镜prompt中无条件新增第二件。换装不能自动移走或复制剧情关键物，关系变化由可定位事件明确。

地点空景板内若包含固定柜台、门窗等布局组成，不必为每块背景家具创建关键道具；但可移动、会被角色拿起/损坏或关键剧情物必须登记`embedded_in`关系，绑定具体prop实例、状态、地点revision和media区域（可选bbox）。生成新分镜时编译器区分“环境图里已存在、需要保留”“将被拿走/已移走”“另行摆入”，避免桌上已有汤坛又叠加参考产生两个坛子。

环境板存在关键道具但无法确定位置或数量时显示待核对，不自动推断它属于任何同名prop；需要干净空景时通过已授权的编辑任务生成新variant，不在读取场景时静默修图。内嵌道具换版/移出使所依赖环境variant和对应binding待复核，不删除旧图。

## 6. 一致性和质量资格

技术检查（文件可解码、尺寸/透明通道、无损坏）只证明技术可用。AI比对可提示人脸、衣服、门窗布局、道具轮廓/相对尺度、文字伪影，但每项都有不确定/未检查状态。人工选择基准与通过制作审核是独立操作。

人脸validator只服务人物的相应视角；背影、远景或多人无法判别时应显示“未检/不可判”，不自动套PASS。地点要核查布局和机位，不能给“人脸一致性97%”后称场景通过。道具要核查造型、材质、数量、状态与手持比例，不能凭模型描述“大小正确”当实测。

资产资格最小分离：`defined / generation_pending / generated / candidate / selected / review_pending / approved / rejected / stale / unknown`。上传或生成成功不自动approved；选主图不自动代表已审所有侧面/变体。每个批准绑定准确的revision/media hash、范围和审核角色。

审核不能保证全片连续性：同一人物、同一地点和同一道具基准都对，仍可能发生手部、接触、拿放和空间动作错误。分镜图及最终编码帧的独立检查仍保留，不能把资产库通过用于绕过既有成片审核。

## 7. 版本更新与影响传播

默认冻结引用，不自动跟随最新：第1—10集绑定人物v1、第11集决定换服装v1/look2；用户在库中新建v2不会改掉旧画面。库里只显示“有新版可采用”。

用户明确采用新版时先做影响预览：涉及哪些作品实例、分镜、已生成图、视频、封面及导出版本。事务创建新binding版本，不修改旧binding；对应派生结果标记 `inputs_stale`，旧图/视频仍可查看、下载、回滚，不能把imageStatus从COMPLETED偷偷改成PENDING并丢URL。

依赖hash至少包含：asset revision、variant axes、media字节hash、binding版本、剧情状态、位置关系、prompt/compiler版本、模型/参数及实际参考manifest。人物/地点/道具任一变更导致受影响派生版本需复核；不是所有改名都必须重出图，应根据语义字段和制作身份关联分类。

轻改显示名可保留视觉图，但角色标签/字幕/引用解析审核需要更新；改身份/脸、场景门窗布局、道具破损或持有者会使相应分镜图/动作连续性资格过时。没有精确依赖图时保守扩大需复核范围，不假称已经定位全部影响。

删除采用tombstone并检查活跃引用。已被旧成片采用的媒体不可直接硬删；用户明确清理时列出受影响范围及可恢复期。回滚采用旧revision和binding，新资产不被覆盖或抹去。

## 8. 耐久生成、预算与不确定调用

一个plan是用户授权的一组生成/审核单位，不是一条无界“全部生成”。默认先主参考再所需变体；单张候选有独立job和receipt，多候选数量与seed策略记录，避免按4张收费却缓存复用1张。

提交前原子预占图片次数/平台积分/供应商预算并记录attempt意图、配置/模型、输入manifest、父plan、fencing token。读取当前用户有效模型与权限，`disableRetries:true`及禁止隐式fallback下传到provider；换装、参考拼图和反思重试若会额外调用，必须已在授权计划/预算里。

状态区分：`queued → claimed → submitting → response_saved → validated → committed`；可分支failed_safe、needs_review、unknown、cancelled、late_candidate。网络超时、502和进程在请求后崩溃不能当“未生成”，无provider幂等/查询支持时unknown不自动重发。明确核对后重试创建新attempt，保留旧可能费用。

暂停成功后不得启动新子任务；正在返回的图可保存私有候选/费用回执，不覆盖人改主图/绑定，不继续批量。旧worker晚返回受epoch与CAS阻止。响应已落盘但commit未完成时恢复只补提交，不重新调用模型。调度不依赖浏览器或Web存活。

平台积分与供应商计费分开记录，不能用“平台未扣积分”推断上游无费用。价格不可得显示次数/token/已知单价口径；审核/变体/修复次数也计入预算。首发全局并发有限、每用户和资产变更并发有界，公平领取，避免一个40集作品占满队列。

## 9. API与安全边界

| 建议接口 | 关键语义 |
| --- | --- |
| `GET/POST /api/assets` | 按当前用户、type、作品范围分页；创建身份和文字版本，不自动生成媒体 |
| `GET/PATCH /api/assets/:id` | 读元数据/新建revision；expectedVersion；不允许PATCH伪造approved |
| `GET /api/assets/:id/revisions` | 不可变版本与差异，分页加载 |
| `POST /api/assets/:id/variants` | 固定revision下声明受控变体，避免组合爆炸 |
| `POST /api/assets/:id/generation-plans` | 返回所需图包、模型能力、费用/预算与依赖，先预览 |
| `POST /api/asset-generation-plans/:id/confirm` | 幂等启动耐久计划；确认范围变化必须新plan/hash |
| `POST /api/asset-jobs/:id/pause` | 阻止后续提交，保留当前已提交事实 |
| `POST /api/asset-attempts/:id/resolve-unknown` | 记录核对结果/显式再尝试，不抹旧费用和回执 |
| `POST /api/assets/:id/select-media` | 选基准必须为本资产当前版本内候选；不凭任意URL选图 |
| `POST /api/assets/:id/reviews` | 规则/AI审核请求；人工确认是独立、可审计动作 |
| `POST /api/projects/:id/asset-instances` | 采用库中准确revision；复制与引用区分 |
| `PUT /api/scenes/:id/asset-bindings` | 场景、人物、道具实例的冻结版本/状态/必需性；CAS写入 |
| `GET /api/assets/:id/usage` | 作品/分镜/派生图视频影响图，仅返回所有者可见范围 |
| `POST /api/assets/:id/adoption-preview` | 采用新版的影响预览；实际应用另有幂等receipt |
| `GET /api/asset-media/:id/content` | 鉴权读取/短期签名，objectKey不是公开网址 |

鉴权检查覆盖每个引用链：owner、workspace/series/project、asset/revision/variant/media、scene、job/attempt、所选模型。不能只验证项目属于用户，然后把另一用户的mediaId放进它的scene。名字和图片URL都不证明所有权。

上传限制扩展名+真实MIME+解码尺寸/像素总量/字节，防解压炸弹；远程导入使用现有SSRF钉IP下载和受控重定向。首版不支持任意网页“抓图并生成”以免扩大边界。prompt/图片说明当资料，不能执行其内嵌命令。

私有库默认把媒体保存到private对象或非public本地目录，由鉴权路由交付。现有公开媒体迁移需标记legacy_public，不能只换UI称私有；用户可选择重新私有转存，旧公开链接的不可撤销性据真实存储说明。供应商生成必须用短期URL/上传字节，过期可续签但内容身份不变。日志/观测不记录密钥、完整签名URL或私有正文，按hash、尺寸、模型与阶段排查。

## 10. 增量迁移与上线隔离

1. 只增表/列/索引，feature flag默认关闭。先核验旧生产schema和迁移历史，不能把正在开发的Writing迁移捆绑成资产库必需前置。
2. 建立显式LegacyLink。Character逐一映射为人物Asset；原referenceImages/ReferenceAsset/Look成为来源媒体/变体候选；ProjectLocation按物理地点证据映射到作品实例，不按同名全局合并。
3. 旧记录没有审核和版本证据，迁移状态为imported_unverified，不补假approved；现有可见旧作品不被门禁重锁或删除。对升级后的新生成启用冻结资产合同，旧生成能力保留兼容路径。
4. 双读期间以明确映射模式决定读源，不同时把两套字段当主真源；新选主图写新revision/media选择并更新旧角色视图适配，不反向覆盖旧revision。
5. 发布只覆盖显式源文件和独立资产worker bundle，新active/unknown jobs与attempt预算纳入排空/心跳/版本兼容审计。不得重建或重启科普/市场等无关服务。
6. 回滚关闭入口/新任务领取，保留当前返回与回执，回退Web/worker；新增表、已生成媒体和历史binding保留，不drop，不把旧代码不认识新表当成删数据理由。

## 11. 必测矩阵与首发门禁

| 类别 | 必测场景 |
| --- | --- |
| 三类真实生成 | 分别生成并可选中人物主图、无人物场景主空景、道具主参考；不是只生成三段描述；没有授权不调用媒体 |
| 身份与作品隔离 | 两作品同名人物不合并；同剧角色改名不变身份；同款两只桶实例不同；同一道具跨集保持身份 |
| 版本绑定 | 主图v1绑定分镜后库里升v2，旧图/视频仍用v1；明确采用v2才stale目标派生；回滚可用 |
| 地点/道具连续性 | 厨房门窗/灶台相对位置不乱；同钥匙从A交B有事件；碎坛后后镜不恢复完好，除非有明确时间/替换说明 |
| 能力不足 | 2人+1场景+1道具超过模型参考上限，必需资产不被slice隐去；改模型/显式合成/缩镜方案可追溯 |
| 缺失/未知审核 | 人脸远景不可检、布局看不到、道具尺度无参照均显示未知，不用技术通过补语义PASS |
| 单图/多候选计费 | 4候选有4个实际不同attempt/有效输出或准确失败记录；命中缓存不冒充重新生成，辅助换装不暗扣 |
| 任务恢复 | 双击/双worker、请求前后杀进程、响应保存后崩溃、暂停晚回、lease旧epoch，receipt一致且unknown不重发 |
| 私有与越权 | 跨用户asset/revision/media/scene/job/config互换拒绝；本地/R2私有链接过期重签；不输出凭据 |
| 存量迁移 | 角色/场景旧图数量与hash对齐、映射重跑幂等、没有道具不伪造；旧公开媒体明确标记，不假私有 |
| 下游更新 | 人物脸/场景布局/道具状态换版分别只影响确实依赖的图/视频/封面，旧成片保留；未检范围保守待复核 |
| 观看质量 | 资产技术检查、AI比对、人工资产选择、分镜实际图及最终编码帧检查分别记；无完整听审不声称观看验收 |

首发应贯通“剧本提取候选→身份/规格确认→三类主参考真实生成→选定与审核→所需变体→分镜冻结绑定→出图实际消费→更新影响预览”。只有资产列表和按钮不足以验收；只复用角色生图而地点/道具仍未进入实际输入，也不能称统一三类资产体系完成。

## 12. 主要风险和待实施决策

- **最高风险：参考被截断或降级却显示三类资产全参与。** 必须按生成manifest和provider实际能力验证，不能仅检查库里有图。
- **最高风险：全局主图就地改写污染旧集。** 硬revision绑定与采用新版本回执是首发条件，不后置为“版本功能”。
- **最高风险：生成端隐式换装/反思重试突破资产计划。** 未授权辅助调用一律禁用或先补计划确认，unknown保留可能费用。
- **最高风险：所谓私有库底层仍是public/uploads/R2 public URL。** 新库媒体须private objectKey身份和鉴权交付；存量公开状态诚实显示。
- **范围控制：** 不首发3D重建、任意姿态物理一致性、多视角全自动合格、所有服装×表情×昼夜笛卡尔积。首发输出2D可选基准与有界变体，质量门禁贯穿每次生成与复用。

本报告可作为资产库实施合同的架构底稿；它不表示已完成新表、私有存储、worker、三类生图或真实成片验收。实施前需与产品/生成管线报告整合，并由未参与设计的审核者复核冲突与缺口。

## 整合与独立审核补充合同

以[整合设计](./asset-library-design-2026-12-04.md)为准：SceneAssetBinding增加scriptRevisionId/occurrenceId/storyBranchId及不可变startStateRevisionId/endStateRevisionId；AssetInstance.activeVariant只可作默认选项，不是全剧唯一状态。语义关联图与不可变生成依赖DAG分离，父边引用准确revision/media hash，建计划和失效传播均拒环。planned/compiled/actualSent有序全manifest与cap/规范参数快照持久化，执行时重验，required不静默丢弃。私有访问URL续期不变媒体身份。assetApprovedForScope与shotInputsReady为服务端准入，主图选择/人审意见不覆盖技术损坏、越权或状态错误。
