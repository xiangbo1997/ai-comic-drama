# 01 整体架构

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | Next.js 16（App Router）、React 19、TypeScript 5，Node.js 22，pnpm 10 |
| 界面 | Tailwind CSS v4、Radix UI、shadcn/ui、lucide-react |
| 前端数据 | TanStack React Query v5。没有全局状态库，页面状态用 `useState` 和自定义 hook |
| 登录 | NextAuth v5，邮箱加密码，会话为 JWT |
| 数据库 | PostgreSQL，Prisma v7 加 `@prisma/adapter-pg` |
| 文件 | Cloudflare R2；没有配置时写本机 `public/uploads`。私有素材写独立的非公开目录 |
| 媒体处理 | FFmpeg、ffprobe |
| 可选组件 | Redis（跨实例限流、缓存和事件）、Langfuse（调用记录） |

代码都在 `app/` 下：

```text
src/app/(auth)        登录
src/app/(dashboard)   需要登录的页面
src/app/api           后端接口
src/components        按模块分的界面组件
src/services          业务服务，读写数据库、调用外部服务
src/lib               公共规则、纯函数、数据校验
prisma                schema、迁移、补充 SQL、种子数据
scripts               后台服务入口、构建脚本、运维脚本
deploy                发布脚本与 systemd 配置
tests                 单元、接口、组件和 PostgreSQL 集成测试
```

## 页面入口

| 页面 | 模块 |
| --- | --- |
| `/creation-agent`、`/screenplays` | 创作智能体、剧本写作（另有文档） |
| `/storyboards` | 时间分镜 |
| `/asset-creation`、`/assets`、`/characters` | 素材制作、资产库、角色 |
| `/video-generation` | 视频画板列表和单集画板 |
| `/video-edit` | 剪辑时间线 |
| `/editor/[id]` | 旧编辑器，只用于镜头存在 `Scene` 里的项目，其余转到视频页或剪辑页。`/projects` 也已并入视频页，见 [03](03-projects.md) |
| `/credits` | 积分、会员、订单 |
| `/settings/ai-models`、`/settings/mcp` | 模型配置、外部工具密钥 |
| `/admin` | 管理后台 |

`src/proxy.ts` 只检查登录 cookie 是否存在，没有就跳到登录页并带上回跳地址。真正的身份核对在页面布局和每个接口里完成。

## 请求和任务怎么走

```mermaid
flowchart LR
  B[浏览器] --> A[Next.js 接口]
  A --> S[业务服务]
  S --> D[(PostgreSQL)]
  S --> F[R2 或私有目录]
  D --> W1[素材后台服务]
  D --> W2[剧本后台服务]
  D --> W3[网页进程内的定时执行]
  W1 --> P[外部模型]
  W2 --> P
  W3 --> P
```

任务都先写进数据库再执行，关闭页面不影响任务。平台没有独立的消息队列，执行者直接从数据表领取。

| 执行者 | 代码 | 负责 |
| --- | --- | --- |
| 素材后台服务 | `scripts/asset-worker.ts` | 素材生图、分镜素材识别、视频画板生成、视频审核、画板配音 |
| 剧本后台服务 | `scripts/screenplay-worker.ts` | 写作、审稿、修订 |
| 网页进程 | `src/instrumentation-node.ts` | 项目助手执行、创作智能体、制作调度、整批 AI 导演 |
| 接口内直接执行 | 各生成接口 | 旧编辑器的单次图、视频、配音，导出 |

领取任务时写入租约和执行标识。进程退出后，租约到期由下一个执行者接手。已经发给供应商但没有收到结果的调用标为“未知”，不会自动重发，需要先核对原请求。

## 公共约定

- **归属**：所有读写都带 `userId`，查不到和无权限统一返回 404。
- **版本**：分镜、画板、时间线、剧本都有版本号。保存时带上读到的版本，不一致返回 409，页面保留用户的输入。
- **幂等**：会产生费用或结构变化的请求带 `operationId`，重复提交返回原结果。
- **积分**：只能通过 `src/lib/credits.ts` 变动，见 [09](09-credits-payment.md)。
- **外部地址**：服务端请求用户能影响的地址前，必须经过 `src/lib/url-guard.ts`，防止访问内网。
- **密钥**：用户的模型密钥用 AES-256 加密保存，接口只返回掩码，日志不写密钥、提示词和签名地址。
- **限流**：规则在 `src/lib/rate-limit.ts`。

| 规则 | 每个窗口的上限 |
| --- | --- |
| 默认 | 每分钟 60 次 |
| 登录注册 | 每分钟 10 次 |
| 图片 | 每用户每分钟 10 次 |
| 视频 | 每用户每分钟 5 次 |
| 配音、识别 | 每用户每分钟 20 次 |
| 导出 | 每用户每小时 10 次 |
| 支付 | 每用户每分钟 5 次 |
| 严格 | 每分钟 3 次，分按来源和按用户两种 |

- **并发**：接口内的生成共用一个进程级上限 `GENERATION_MAX_CONCURRENCY`，画板视频用 `VIDEO_BOARD_CONCURRENCY`。
- **按钮反馈**：每个会等待的按钮都要显示等待、受阻原因和失败原因，刷新后能恢复状态。桌面和 375 像素宽的手机都要能用。

## 测试

| 命令（在 `app/`） | 内容 |
| --- | --- |
| `pnpm type-check`、`pnpm lint`、`pnpm format:check` | 静态检查 |
| `pnpm test` | 单元和接口测试，外部服务用模拟数据 |
| `pnpm test:postgres` | 真实 PostgreSQL 集成测试，用 `COMIC_POSTGRES_TEST_URL` 指定本机名字以 `ai_comic_verify` 开头的库 |
| `pnpm test:components` | 浏览器组件测试 |
| `pnpm e2e` | 端到端冒烟 |
| `pnpm docs:check` | 文档覆盖核对 |

集成测试库要用 `pnpm db:push` 建表，只跑 `prisma db push` 会缺画板和导演的表。CI 会跑静态检查、单元测试、构建和冒烟，不跑 PostgreSQL 集成测试，合并前需要在本机补跑。
