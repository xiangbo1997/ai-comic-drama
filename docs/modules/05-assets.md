# 05 资产库与素材制作

## 用户能做什么

`/assets` 是唯一的素材页，页面名叫“素材”。选一部作品的一集，自动列出要准备的角色、场景和道具，缺图的一次出齐，也能在全部素材里找旧的来用。状态：已实现。真实供应商的画幅、持物和布局效果需要逐个通道人工核对。

关闭 `UNIFIED_ASSETS_ENABLED` 会停止入口和生成任务，已有私有图片仍能读取，已经锁定资产的镜头仍受保护。

## 页面怎么走

两个标签：**这一集要用的**、**我的全部素材**。作品和集数写在地址里：`/assets?work=<作品>&episode=<集>`，从剧本、分镜、视频和创作 Agent 过来都带着，不用重新选。没带时打开最近写过的那一集。

### 这一集要用的

只有一个主按钮，位置固定，按进度变化：

| 现在 | 主按钮 |
| --- | --- |
| 还没找过，或者正文、分镜改过 | 找出要准备的。用一次自己的文字模型 |
| 正在找 | 正在找，完成后自动显示 |
| 有缺图的 | 给缺的 N 样出图，先报价 |
| 看过报价 | 同意，花 N 积分出图。旁边是“先不出” |
| 正在出图 | 正在出图，还差几样。关掉页面也会接着做 |
| 图出来了没挑 | 挑图，还有 N 样。点了定位到第一样 |
| 都齐了 | 去拍视频 |

1. 素材按角色、场景、道具分组，每样一张卡：图、名字、状态（缺图、正在出图、等你挑、已选好、没画成）。
2. 卡上直接能做：看大图、采用这张、重画一张（先报价）、传自己的图、改长相或样子、角色换声音。换装、别的角度、以前的样子在“换装和更多”里。看图时默认显示在用的那张，刚画完一张新的先看新的，没选的标“这张没在用”。
3. 不用出图的（只跟踪、叠字、随镜头描述）收在一行“不用单独出图的”里，可以点“改成要出图”。
4. 漏了的，点“加一样”。只填类型和名字，样子由 AI 按剧本写，可以改。
5. 新角色自动配一个没人用的声音，旁白的声音不分给角色。换声音、试听在卡上。
6. 找出来以后自动建档，不用点。文字模型按小传和整集剧本，一次把缺档案的各写一段外观：人物写脸、发型、衣服和随身物件，场景写布局、陈设和光，道具写形状、材质和新旧；剧本写明的照抄，没写的才由 AI 设计，同一部剧的人不撞脸撞衣服。没有文字模型或没写成时改用小传和原文，不耽误出图。剧情原句只放在来源里，不当外观用。页面和 Agent 调用同一个服务 `services/assets/episode-make.ts`。
7. 人物默认出面部特写加正、侧、背四栏图，和 Agent 一样，保证各镜头的人长得一致。

报价写明张数、每张价格、合计、余额、用哪个模型。确认时重新核对清单版本、单价和模型，变了就重新报价，不扣费。一样提交失败不影响其他样。

### 我的全部素材

按类型、作品筛选，按名字搜索。没有并进来的旧角色也列在这里，点开进旧角色的编辑页。每张卡都能直接出图、挑图，先报价。素材套装、导入导出、从分镜文件找素材在“更多”里。

### 单独一样

`/assets?assetId=<素材>`，左边是主图卡，右边是别的样子，下面是以前的样子和更多设置。

1. 别的样子都在主图基础上做，先在主图上点“就用这张”。人物能换一身衣服、换个角度、四个角度拼一张；场景能换时间或天气、换个机位；道具能做变样之后、近看细节、拿在手里。作者只写一句话，别的由 `lib/assets/looks.ts` 补齐。
2. 加好以后先报价，同意了才出图。出图、挑图和主图同一套做法，服务在 `services/assets/asset-images.ts`。
3. 主图换掉以后，照旧主图做的样子收起来，不再拿去拍视频。
4. 改了样子，现在的图和换装就对不上了。以前每一版都能“用回这一版”，连同那时的图和换装一起回来，不花积分。
5. 更多设置里能自己挑图片模型、取景、尺寸和张数，看出图记录，核对没收到结果的图。

### 每张图都有名字（2027-01-02）

规则在 `lib/assets/image-name.ts`，素材页、视频页、创作 Agent 和发给视频模型的文字都用它。

| 图 | 自动叫什么 |
| --- | --- |
| 人物主图 | 王秀莲-常态 |
| 人物换装、换角度 | 王秀莲-雨夜深蓝雨衣，取作者那句话的开头 |
| 四个角度拼一张 | 王秀莲-四个角度 |
| 场景主图 | 周家堂屋-基础场景 |
| 场景换时间、换机位 | 周家堂屋-深夜 |
| 道具主图 | 双耳黑铁铸铁锅 |
| 道具变样、细节、拿在手里 | 双耳黑铁铸铁锅-打开盖子 |

1. 在用的那张叫上面的名字。没在用的候选在后面写“第几张”。两个样子重名时，后一个加“2”。
2. 名字旁边有“改名”，点了直接改，最多 40 个字，不能有 @ 和换行，同一样素材里不能重名。清空就用回自动的名字。作者改的名字存在 `LibraryAssetMedia.name`，旧图没有这一项，照样显示自动的名字，不用补数据。
3. 改名只改叫法，不改图、不影响审核、不用重拍。已经拍好的片段不变。
4. 视频页里临时上传的图也要有名字：文件名看得懂就用文件名，像 `image-1 (48)`、`IMG_2031`、截图这类自动改成“第 1 段参考图”，传完马上能改。

### 旧地址

| 旧地址 | 去哪里 |
| --- | --- |
| `/asset-creation`、`/asset-creation?storyboard=board%3Dscript-…` | `/assets`，带上那部作品那一集 |
| `/asset-creation?assetId=` | `/assets?assetId=`，直接打开那一样 |
| `/asset-creation?storyboard=`（没有绑定剧本的分镜） | 仍在原页识别，入口在“更多” |
| `/assets/characters`、`/assets/locations`、`/assets/props` 不带参数 | `/assets?tab=all&kind=` |

## 对象关系

```mermaid
flowchart LR
  A[资产] --> R[设定版本]
  R --> V[变体]
  V --> M[图片]
  M --> S[选定主图]
  M --> C[用途审核]
  A --> I[作品内实例]
  I --> T[剧情状态]
  T --> B[镜头绑定]
  B --> P[生成计划]
  P --> J[任务与调用]
  J --> O[产物]
```

- 生成成功、选为主图、审核通过是三件独立的事。
- 同款的两件道具要建两个实例。
- 设定出新版本后，旧镜头仍使用旧版本，需要用户主动采用。
- 变体必须来自同一资产、已经选定并审核的主图。

## 从剧本整理素材

1. 读取剧本或分镜，识别人物、场景、道具，每一项都附原文依据。
2. 和已有资产比对，给出沿用、新建或新增状态的建议。
3. 用户逐项确认后保存。识别不会自动生图。

本集清单由素材后台服务执行（`services/assets/episode-worker.ts`）。分镜保存后会触发重新判断，用户已确认的选择保留。同样的来源和模型只调用一次。

### 从已保存的分镜开始

`/asset-creation?storyboard=<工作区参数>` 直接读取网站里保存的分镜，和上传分镜文件走同一条识别流程。时间分镜的“制作本集素材”和视频画板的“批量制作本集素材”都进入这里，也可以在页面里选择任一份已保存的分镜。

场景名只保留地点。“夜 内 客厅”“内 日 客厅”和“客厅”识别成同一处，不会建出重复资产。

保存资产后，同页完成参考图：批量生成缺少的主参考，逐张看图后点“采用这张”。采用等于选为主图并批准主参考用途，留下审核记录。“重画一张”会再计费一次，旧图保留。需要限定视角、状态或画风时，仍到资产页逐项审核。

## 生成图片

1. 建立计划，列出模型、规格、参考图、张数和积分。
2. 用户确认后进入任务表，素材后台服务领取。
3. 每次调用先保存提交意图，再请求供应商，收到结果先存原始响应再转存图片。
4. 成功后结算积分。

| 中断位置 | 处理 |
| --- | --- |
| 提交前 | 重新执行 |
| 已提交，结果不明 | 标为未知并暂停，用户核对后选择结论 |
| 已收到响应，转存失败 | 用已保存的响应继续，不再调用模型 |
| 计划被停止或版本已变 | 结果保留为候选，不自动选用 |

超过模型的参考图能力会直接拒绝并说明，不会悄悄丢掉参考图。

## 镜头绑定

把实例、设定版本、图片、用途和起止状态绑定到镜头。支持闪回、分支叙事、持有、佩戴、附着和内嵌关系。同一时刻一件道具被两个人同时持有会被拒绝。绑定后的镜头生成图或视频都要用当前绑定，旧产物保留但不能直接导出。

## 私有图片

图片按内容哈希保存在 `ASSET_PRIVATE_MEDIA_DIR` 和 `ASSET_PRIVATE_DERIVED_DIR`，不经过公开目录。读取要核对登录和归属，响应不允许缓存。供应商需要拉取图片时，用 `/api/provider-frames/[token]` 发放有时限的单用途地址。

## 接口

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/assets` | GET POST | 列表、新建 |
| `/api/assets/[...path]` | GET PATCH POST | 详情、设定版本、变体、图片、主图、审核、使用影响 |
| `/api/assets/file` | GET POST | 导出、导入资产文件 |
| `/api/assets/sets` | GET | 项目资产套装 |
| `/api/assets/image-options` | GET | 可用图片模型及能力 |
| `/api/assets/legacy-character` | POST | 把旧角色转入资产库 |
| `/api/assets/script-intake` | GET POST | 从剧本识别 |
| `/api/assets/storyboard-analysis`、`/api/assets/storyboard-intake` | GET POST、POST | 从分镜识别、保存结果 |
| `/api/assets/episode-make` | GET POST | 这一集的素材和图。建档、报价、出图、挑图、给图改名、AI 写样子和改样子（只返回文字，不保存）、加换装、用回以前的样子 |
| `/api/assets/episode-list`、`/api/assets/episode-references` | GET POST、POST | 本集清单、绑定到分镜 |
| `/api/asset-generation-plans/[...path]` | GET POST | 生成计划、确认、停止 |
| `/api/asset-attempts/[id]/resolve-unknown` | POST | 给未知调用下结论 |
| `/api/asset-instances/[id]/adopt-revision`、`/api/asset-instances/[id]/states` | POST、GET POST | 采用新设定、剧情状态 |
| `/api/asset-media/[id]/content`、`/api/asset-renders/[id]/content` | GET HEAD | 读取私有图片和产物 |
| `/api/provider-frames/[token]` | GET HEAD | 供应商临时读取 |
| `/api/projects/[id]/asset-context`、`/api/projects/[id]/asset-instances`、`/api/projects/[id]/asset-sets` | GET、GET、POST | 项目内的资产 |
| `/api/scenes/[sceneId]/asset-bindings`、`/api/scenes/[sceneId]/asset-generation-plans` | GET PUT、POST | 镜头绑定和生成计划 |

## 旧角色接口

`/characters` 页面仍可用，数据在 `Character` 及相关表。

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/characters`、`/api/characters/[id]` | GET POST、GET PATCH DELETE | 角色增删改查 |
| `/api/characters/[id]/usage`、`/api/characters/[id]/images` | GET、DELETE | 引用情况、删除图片 |
| `/api/characters/[id]/generate-reference`、`/api/characters/[id]/generate-reference/[taskId]` | POST、GET | 生成参考图 |
| `/api/characters/[id]/generate-three-views`、`/api/characters/[id]/generate-three-views/[taskId]` | GET POST、GET | 三视图 |
| `/api/characters/[id]/generate-expressions`、`/api/characters/[id]/generate-expressions/[taskId]` | GET POST、GET | 表情图 |
| `/api/characters/[id]/select-reference` | POST PATCH | 选定参考图 |
| `/api/characters/generate-description`、`/api/characters/reference-generations` | POST、GET | 外貌描述、生成记录 |
| `/api/tags`、`/api/tags/[id]` | GET POST、PATCH DELETE | 标签 |

## 代码

`services/assets/`、`lib/assets/`、`components/assets/`。细节设计见 [统一资产库首版实现](../motion-comic/asset-library-implementation-2026-12-04.md)。

## 清单和原文出处

素材页“更多”里的“清单和原文出处”（地址带 `tool=list`）列出这一集每样东西出自哪一句、怎么处理，可以改处理方式、手动补充、重新找一遍。原来在分镜页，现在分镜页只留链接。标题下面显示剧本现在的画风，并能换出图模型，换了要重新报价。
