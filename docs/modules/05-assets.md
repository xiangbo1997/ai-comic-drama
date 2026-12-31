# 05 资产库与素材制作

## 用户能做什么

`/assets` 管理人物、场景和道具，`/asset-creation` 从剧本或分镜批量整理本集需要的素材。状态：已实现。真实供应商的画幅、持物和布局效果需要逐个通道人工核对。

关闭 `UNIFIED_ASSETS_ENABLED` 会停止入口和生成任务，已有私有图片仍能读取，已经锁定资产的镜头仍受保护。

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
