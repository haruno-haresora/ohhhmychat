# OhhhMyChat 产品架构文档

> 文档状态：初版架构基线
> 对应产品文档：`PRD.md`
> 目标部署：无互联网依赖的局域网单服务节点
> 约束级别：后续实现和 agents 的默认架构约束
>
> 实现校准：当前仓库为 `0.1.0` MVP。本文同时记录目标架构与实际基线；标注“目标”的内容不能被当作已实现能力。

## 1. 架构目标

OhhhMyChat 采用 TypeScript Monorepo，在一个局域网服务节点上提供静态 Web App、HTTP API、WebSocket 实时通道、SQLite 业务数据库和内容寻址附件存储。

架构优先保证：

1. 离线局域网内可独立部署和升级。
2. 身份、权限、会话成员和文件访问在服务端统一鉴权。
3. 消息事实不按接收者复制，附件内容不因跨会话重复上传而重复保存。
4. 活动工作区可一致性快照并切换到全新数据库。
5. Web、Server 和共享契约保持类型一致，但不共享不恰当的运行时实现。
6. 首发保持单节点运维简单，同时为存储和数据库替换保留端口。

## 2. 技术栈：0.1.0 与目标态

| 层 | 0.1.0 实际 | 稳定版目标 |
| --- | --- | --- |
| Monorepo | pnpm workspaces；仅 `apps/web`、`apps/server` | 增加有明确边界的共享 packages |
| Web | Vite + React + TypeScript SPA | 保持 Vite SPA/PWA |
| UI | Tailwind CSS + 本地组件 | 语义 token、可访问组件体系 |
| 导航 | React 组件状态切换四模块 | React Router 客户端路由与权限路由 |
| 状态/请求 | `useState`/`useEffect` + 自定义 `api.ts` | TanStack Query 或等价服务端状态缓存层 |
| 表单/契约 | 手写 React 表单；路由内 Zod；前后端各自类型 | `packages/contracts` 共享 Zod schema；按需引入表单库 |
| i18n | i18next + react-i18next | 保持并覆盖服务端稳定错误 key |
| PWA | `vite-plugin-pwa` manifest/静态壳，配置 prompt 注册 | 增加可见的更新提示、安全刷新和离线策略测试 |
| 字体 | Fontsource Noto Sans SC Variable、Noto Serif SC Variable、Noto Color Emoji | 按许可/体积补齐所需 Noto CJK/Extra 子集 |
| Server | Fastify + TypeScript | 保持 |
| 音频处理 | 本机 FFmpeg/ffprobe 子进程；无 shell 参数拼接 | 保持并增加并发/队列治理 |
| 实时 | `@fastify/websocket`，进程内连接集合 | 版本化事件、游标恢复、背压与一致鉴权 |
| Database | better-sqlite3 + `PRAGMA user_version` 迁移 | 保持 SQLite 并强化控制面和迁移测试 |
| 密码 | bcryptjs，cost 12 | Argon2id，并提供渐进重哈希 |
| 测试 | Node `node:test` 服务端集成测试；TypeScript/构建检查 | 增加 Web 单元、Playwright E2E、安全、性能与恢复测试 |

### 2.1 为什么暂不使用 Next.js

首发是部署在 LAN 内、登录后使用、强交互且不需要搜索引擎收录的 SPA。SSR 会增加构建、运行和缓存边界，却不提供关键收益。因此：

- `apps/web` 固定为 Vite + React SPA/PWA。
- 生产环境由 `apps/server` 静态托管 `apps/web/dist`。
- 不在聊天运行时混用 Next.js。
- 若未来需要公网官网、下载页或文档门户，可在 Monorepo 中新增独立的 `apps/site`（Next.js），但不得让其成为局域网聊天服务的运行依赖。

## 3. Monorepo 边界

0.1.0 实际目录：

```text
OhhhMyChat/
├── apps/
│   ├── web/                 # Vite React SPA/PWA
│   └── server/              # Fastify + WS + SQLite
├── PRD.md
└── ARCHITECT.md
```

当前没有 `packages/contracts`、`packages/domain`、`packages/ui` 等共享包；`apps/web/src/types.ts` 与 `apps/server/src/types.ts` 分别维护类型，服务端 Zod schema 主要位于 `app.ts`。

目标目录：

```text
OhhhMyChat/
├── apps/
│   ├── web/                 # Vite React SPA/PWA
│   │   ├── src/
│   │   │   ├── app/        # 路由、Provider、启动
│   │   │   ├── features/   # auth/messages/contacts/settings/admin
│   │   │   ├── components/ # Web 专用通用组件
│   │   │   ├── i18n/
│   │   │   ├── styles/
│   │   │   └── workers/    # 可选：Markdown/哈希 Worker
│   │   └── public/fonts/    # 本地 Noto 字体与许可证
│   └── server/
│       └── src/
│           ├── app/         # Fastify 装配、配置和启动
│           ├── modules/     # 领域模块
│           ├── db/          # schema、迁移、事务、仓储
│           ├── realtime/    # WS session、事件和补取
│           ├── storage/     # BlobStore、快照
│           └── security/    # session、RBAC、限流、审计
├── packages/
│   ├── contracts/           # Zod API/事件 schema 与派生 TS 类型
│   ├── domain/              # 无框架的领域值对象/权限常量
│   ├── ui/                  # 可选：React UI primitives 与 token
│   ├── config/              # eslint/tsconfig/tailwind 共享配置
│   └── test-utils/
├── data/                    # 运行时数据，默认 gitignore
├── PRD.md
└── ARCHITECT.md
```

约束：

- `apps/web` 不导入 `apps/server`。
- `apps/server` 不导入 React 或浏览器实现。
- `packages/contracts` 只包含可安全发给客户端的 schema、枚举和类型，不包含密钥、数据库对象或 Node-only 副作用。
- 领域模块通过明确接口访问数据库、附件存储、时钟和 ID 生成器，便于测试与替换。
- TypeScript 开启 `strict`、`noUncheckedIndexedAccess` 等严格检查。

## 4. 运行时拓扑

### 4.1 0.1.0 实际拓扑

```text
Browser / PWA static shell
   ├── /api HTTP + Cookie
   └── /ws WebSocket + Cookie
          ▼
Fastify single process
   ├── static apps/web/dist
   ├── in-process WebSocket client set
   ├── WorkspaceManager
   └── blobs/<sha256>
          ▼
data/
   ├── workspaces.json
   ├── workspaces/<workspace-id>.sqlite
   ├── snapshots/<workspace-id>-<timestamp>.sqlite
   └── blobs/<sha256>
```

- `workspaces.json` 是原子 rename 写入的注册表与活动指针，不是控制数据库。
- 每个 workspace 是 `workspaces/<id>.sqlite` 单文件路径，而不是 `workspaces/<id>/main.sqlite`。
- Blob 文件目前平铺为 `blobs/<sha256>`。
- 生产 Server 在 Web build 存在时托管 `apps/web/dist` 并提供 SPA fallback。

### 4.2 目标拓扑

```text
Browser / installed PWA
   │  HTTP(S): HTML/JS/API/upload/download
   │  WebSocket: realtime events
   ▼
Fastify single process
   ├── Static web dist
   ├── REST API + auth/RBAC/rate limits
   ├── WebSocket gateway + presence
   ├── Active workspace SQLite connection
   ├── Workspace/snapshot coordinator
   └── BlobStore (SHA-256 addressed files)
        │
        ▼
Local persistent volume
   ├── control.sqlite
   ├── workspaces/<workspace-id>/main.sqlite
   ├── snapshots/<snapshot-id>/...
   └── blobs/sha256/ab/cd/<full-hash>
```

目标中的 `control.sqlite` 只保存服务实例级元数据，例如工作区目录、活动指针、快照清单、迁移状态和服务配置；用户、设备、联系人、会话、消息及引用关系均在各自工作区数据库内，避免跨工作区意外泄漏。`control.sqlite` 尚未在 0.1.0 实现。

目标生产启动顺序：

1. 校验配置与数据目录权限。
2. 打开控制数据库并执行兼容迁移。
3. 解析唯一活动工作区，校验其状态。
4. 打开活动数据库，执行允许的迁移和完整性检查。
5. 校验 BlobStore 可访问。
6. 注册 HTTP、WebSocket 和静态资源路由。
7. 进入 ready 状态。

## 5. Web 架构

### 5.1 页面与路由

0.1.0 使用单页内 `module` 状态在 Message、Contact、Settings、Admin 之间切换，没有 React Router URL。目标路由建议：

```text
/login
/register
/password-recovery
/app/messages
/app/messages/:conversationId
/app/contacts
/app/settings/*
/app/admin/dashboard
/app/admin/users
/app/admin/conversations
/app/admin/storage
/app/admin/workspaces
/app/admin/audit
```

目标态的路由守卫用于体验优化；权限真相始终来自服务端。目标应用启动时请求 `/api/v1/session`，获得当前用户、角色、工作区和功能能力集合。前端按能力控制入口，不能仅比较字符串角色推导所有细粒度权限。0.1.0 当前请求 `/api/auth/me`，并在前端按角色字符串展示管理模块。

### 5.2 状态边界

以下为目标边界。0.1.0 当前使用组件状态、`fetch` 封装和手写 WebSocket cache 更新，尚未使用 TanStack Query。

- **服务端状态**：会话、消息、联系人、用户和管理指标由 TanStack Query 管理。
- **实时事件**：事件先通过共享 Zod schema 校验，再按事件版本更新/失效 Query cache。
- **本地 UI 状态**：打开面板、草稿、临时录音、上传队列等不进入全局服务端缓存。
- **偏好**：主题可在首屏内联脚本读取本地值以避免闪烁；账户偏好登录后与服务端合并。
- 不把认证令牌、完整消息数据库或敏感附件存入 `localStorage`。

### 5.3 设计系统

Tailwind theme 仅消费语义 token，例如：

- `--color-bg`, `--color-surface`, `--color-elevated`
- `--color-text`, `--color-muted`, `--color-border`
- `--color-accent`, `--color-danger`, `--color-success`
- `--font-sans`, `--font-serif`, `--font-emoji`
- `--radius-*`, `--shadow-*`, `--motion-duration-*`, `--motion-ease-*`

浅色使用 Catppuccin Latte、深色使用 Catppuccin Frappé 官方 token，并通过语义变量映射到 canvas/surface/ink/accent 等用途。动画仅使用短时 opacity/transform 和统一 cubic-bezier token，避免移动端高成本粒子/滤镜，并尊重 `prefers-reduced-motion`。

字体从本地静态资源按语言和字重分片。必须保留 Noto 字体许可证；通过 `font-display: swap` 和合理 preload 控制首屏，不一次预载全部 CJK 字体。

### 5.4 PWA 与离线

- 0.1.0 使用 `VitePWA`，缓存带哈希的 JS/CSS/HTML/SVG 静态壳；字体由浏览器按 Fontsource unicode range 按需获取和缓存；导航回退排除 `/api/` 与 `/ws`。
- 0.1.0 配置 `registerType: "prompt"`，但应用代码没有消费更新状态并展示更新提示，因此不能声称完成用户可见的更新工作流。
- Service Worker 缓存带内容哈希的 Web 静态资源和最小离线页面。
- API、用户消息、附件响应默认不进入通用 Cache Storage。
- 新版本采用“检测到更新—通知用户—安全刷新”的升级流程。
- 离线时禁用不可成功的发送动作或进入显式待发送队列；若实现队列，必须使用客户端幂等键并在 UI 标注未提交状态。

## 6. 服务端模块

下表是目标模块边界。0.1.0 的 HTTP/WS 业务大多集中在 `apps/server/src/app.ts`，数据库 schema 与 `WorkspaceManager` 集中在 `db.ts`；后续拆分应保持路由兼容并用测试防止行为回归。

| 模块 | 责任 |
| --- | --- |
| `auth` | 注册、登录、会话、设备令牌、密码变更/重置 |
| `users` | 资料、用户名索引、状态、角色 |
| `contacts` | 用户查找、好友申请、联系人关系 |
| `conversations` | 私聊/群聊、成员、群角色 |
| `messages` | 消息写入、分页、幂等、事件游标 |
| `attachments` | 上传、哈希、元数据、引用和下载鉴权 |
| `audio-tools` | ffprobe 参数探测、FFmpeg 转换/裁切/声道处理、输出入库 |
| `presence` | WebSocket 连接与临时在线聚合 |
| `admin` | 指标、用户/群聊管理、审计 |
| `workspaces` | 工作区创建、快照、切换、恢复协调 |

路由层只负责解析、schema 校验、认证和响应映射；领域服务负责事务和业务不变量；仓储层负责 SQL，不把 SQL 行直接暴露给 Web。

## 7. 数据架构

### 7.0 0.1.0 物理 schema 基线

当前每个 workspace 数据库包含：

```text
schema_migrations
users
sessions
friend_requests
friendships
conversations
conversation_members
direct_pairs
attachments
attachment_uploaders
messages
user_groups
user_group_members
collaboration_modules
collaboration_changes
```

已实现的关键约束：

- `users.uuid` 为主键，`username COLLATE NOCASE UNIQUE` 可修改。
- 首用户按事务内用户计数成为唯一 `root`；部分唯一索引与角色接口共同阻止第二个 root、删除或降级 root。
- `friendships(user_a, user_b)` 使用排序 UUID 作为复合主键。
- `direct_pairs.pair_key` 保证同一好友对只有一个私聊。
- 接受好友申请时，好友关系与唯一私聊在同一事务中创建；重复接受返回已有结果。
- `conversation_members.member_role` 保存 `owner/admin/member`，迁移会将既有群创建者回填为 `owner`。
- `users.avatar_hash` 引用内容寻址附件，头像读取需要有效登录态。
- `messages` 是统一表，索引为 `(conversation_uuid, created_at DESC, uuid DESC)`。
- `attachments.hash` 是每 workspace 的附件元数据主键；物理 Blob 位于实例级共享目录。
- `attachment_uploaders(hash, user_uuid)` 记录所有上传过同一内容的用户，解决 `attachments.created_by` 只能记录首位上传者的问题，并用于附件再次引用与下载授权。

Unreleased 迁移已为用户增加 `status`、`allow_large_files`、`allow_many_files`，并建立唯一 root 部分索引、用户组与协作模块审计链。当前仍无设备实体、重置申请、通用会话事件、已读游标、群主转让/成员退出、通用管理审计表和快照引用表。后文 schema 是目标模型，实施时必须通过迁移演进，不能当作当前数据库事实。

### 7.1 标识、时间和删除

- 对外实体 ID 使用 UUID（建议 UUIDv7，便于索引；规范字段仍视为不可解释字符串）。
- 用户 ID 永不变；用户名可变且规范化后唯一。
- 时间以 UTC 的 ISO 8601 或整数毫秒统一持久化，API 明确定义格式。
- 需要保留审计/消息关系的实体优先软删除或状态化；附件物理回收由独立 GC 处理。
- 所有数据库外键指向不可变 ID，开启 `PRAGMA foreign_keys = ON`。

### 7.2 核心数据模型

以下为**目标逻辑 schema**；具体 SQL 类型和索引由迁移定义。

#### 身份与设备

```text
users
  id UUID PK
  username TEXT
  username_normalized TEXT UNIQUE
  display_name TEXT
  bio TEXT
  password_hash TEXT
  role ENUM(root, admin, user)
  status ENUM(active, disabled)
  must_change_password BOOLEAN
  created_at, updated_at

devices
  id UUID PK
  user_id UUID FK users
  token_hash BLOB UNIQUE
  label TEXT
  risk_fingerprint_hash BLOB NULL
  created_at, last_seen_at, expires_at, revoked_at

password_reset_requests
  id UUID PK
  requested_username_normalized TEXT
  user_id UUID NULL
  status ENUM(pending, approved, rejected, consumed, expired)
  requested_at, handled_at, handled_by UUID NULL
```

数据库部分唯一索引与事务共同保证每工作区恰好一个活动 `root`，且该账户无法被禁用、删除或降级。首用户 `root` 的判断与插入在事务中完成；任何管理 API 的可选角色只允许 `admin`/`user`。

#### 现场协作模块与审计链（Unreleased 已实现）

```text
collaboration_modules
  uuid, conversation_uuid, module_type(table/list/checklist)
  title, state_json, revision, head_hash, pinned
  created_by, created_at, updated_at, archived_at

collaboration_changes
  uuid, module_uuid, revision, actor_uuid
  operation, target, before_json, after_json
  prev_hash, entry_hash, created_at
```

每次修改带 `expectedRevision`，在同一 SQLite 事务中更新状态并追加变化。`state_json` 向后兼容地保存表格 `merges`、逐单元 `formats` 和 `comments`；注释包含服务端写入的 actor UUID、显示名和时间。`entry_hash` 是以数据目录独立 `.audit-secret` 为密钥，对模块 ID、修订号、actor、operation、target、before/after、前哈希和服务器时间计算的 HMAC-SHA256。读取和修改前从创世记录重新验证到 `head_hash`；失败时模块只读。数据库与密钥均被同一高权限攻击者完全控制时仍不能提供绝对不可篡改保证，因此运维备份应同时外部保存链头/快照校验和。

#### 联系人与会话

```text
friend_requests
  id UUID PK
  requester_id UUID FK users
  addressee_id UUID FK users
  note TEXT
  status ENUM(pending, accepted, rejected, withdrawn)
  created_at, resolved_at

contacts
  user_low_id UUID FK users
  user_high_id UUID FK users
  created_at
  PK(user_low_id, user_high_id)

conversations
  id UUID PK
  kind ENUM(direct, group)
  title TEXT NULL
  description TEXT NULL
  created_by UUID FK users
  direct_pair_key TEXT NULL UNIQUE
  created_at, updated_at

conversation_members
  conversation_id UUID FK conversations
  user_id UUID FK users
  member_role ENUM(owner, moderator, member)
  joined_at, left_at NULL
  last_read_event_seq INTEGER
  PK(conversation_id, user_id)
```

`direct_pair_key` 由排序后的两个用户 UUID 生成，确保同一工作区同一用户对只有一个私聊。关系表只保存 UUID，不保存可变用户名。

#### 消息与事件

```text
messages
  id UUID PK
  conversation_id UUID FK conversations
  sender_id UUID FK users
  client_idempotency_key TEXT
  kind ENUM(text, attachment, mixed, system)
  text_content TEXT NULL
  markdown_hint BOOLEAN
  reply_to_message_id UUID NULL
  created_at, edited_at NULL, deleted_at NULL
  UNIQUE(sender_id, client_idempotency_key)

conversation_events
  seq INTEGER PK AUTOINCREMENT
  conversation_id UUID FK conversations
  event_type TEXT
  entity_id UUID
  actor_id UUID NULL
  created_at
```

关键索引：

- `messages(conversation_id, created_at DESC, id DESC)`
- `conversation_events(conversation_id, seq)`
- `conversation_members(user_id, left_at)`
- 按实际查询增加部分索引，避免无证据的全字段索引。

消息以 `conversation_id` 索引并通过仓储形成“按会话分区”的抽象，**不得为每个会话动态创建物理表**。群消息只有一行，接收状态通过成员游标/必要的回执表表达，不复制消息正文。

#### 附件

```text
blobs
  sha256 CHAR(64) PK
  byte_size INTEGER
  detected_mime TEXT
  storage_key TEXT UNIQUE
  created_at

message_attachments
  id UUID PK
  message_id UUID FK messages
  blob_sha256 CHAR(64) FK blobs
  original_name TEXT
  declared_mime TEXT NULL
  disposition ENUM(file, image, audio, voice)
  duration_ms INTEGER NULL
  sort_order INTEGER
```

全局 BlobStore 可以跨工作区复用物理内容，但每个工作区数据库拥有自己的 `blobs` 元数据/引用。控制层维护快照引用清单；GC 必须扫描所有活动工作区和快照的可验证引用，不能只依赖单库计数。

0.1.0 使用 `attachments` 与 `attachment_uploaders`，且一条 `messages` 记录只有一个 `attachment_hash`；目标 `blobs` + `message_attachments` 多附件模型尚未迁移。

#### 审计

```text
audit_log
  id UUID PK
  actor_user_id UUID NULL
  actor_device_id UUID NULL
  action TEXT
  target_type TEXT
  target_id TEXT NULL
  outcome ENUM(success, denied, failed)
  metadata_json TEXT
  created_at
```

`metadata_json` 使用动作专属 schema 且脱敏，不记录密码、原始令牌、Cookie 或消息正文。

### 7.3 SQLite 策略

- 每个工作区一个 SQLite 数据库，默认 WAL 模式、`synchronous=NORMAL` 或经验证的更严格策略、`busy_timeout`、外键开启。
- 写操作通过短事务完成；禁止在事务中执行大文件 I/O、网络等待或 Markdown 解析。
- 迁移只前进且有版本表；启动前备份高风险迁移，发布说明写清回滚兼容性。
- 分页使用 `(created_at, id)` 或事件 `seq` 游标，不使用大偏移量 `OFFSET`。
- 统计指标可使用汇总表/定时采样，不能让 Dashboard 的全表扫描阻塞聊天写入。

## 8. 附件内容寻址

### 8.0 0.1.0 实际行为

- `POST /api/files` 接收单个 multipart 文件，流式写入 `DATA_DIR/.upload-<uuid>` 并由服务端计算 SHA-256。
- 完成后原子移动到 `blobs/<sha256>`；若物理对象已存在则删除临时文件。
- 当前 workspace 中 `attachments` 保存首个元数据，`attachment_uploaders` 为每位上传者建立 `(hash, user_uuid)` 映射。
- 发送附件消息时，用户必须是上传者，或该哈希已经出现在当前会话；这阻止仅猜中哈希的成员把别处附件绑定进会话。
- 下载要求用户是上传者，或属于至少一个引用该附件的会话；无权访问统一表现为不存在。
- 当前仅校验声明 MIME/扩展展示值，尚无服务端内容嗅探、病毒扫描、多附件消息、分片上传、真实进度和全局 GC。

### 8.1 上传流程

以下为目标流程：

1. 客户端创建上传会话，提交文件名、大小和声明 MIME。
2. 服务端检查身份、配额、大小和速率，分配临时文件。
3. 文件以流方式写入临时目录，同时由服务端计算 SHA-256；不信任客户端哈希。
4. 完成后校验实际大小，检测安全 MIME，必要时进行内容安全检查。
5. 若目标哈希已存在，验证已有对象大小/可读性并丢弃临时文件；否则以原子 rename 写入哈希路径。
6. 在业务事务中创建附件引用；未被引用的完成上传在短保留期后清理。

目标存储键示例：`blobs/sha256/ab/cd/<64-char-hash>`。0.1.0 当前键为 `blobs/<64-char-hash>`；后续迁移不得改变 hash 身份语义。原始文件名只保存在引用元数据中，绝不能拼接到物理路径。

### 8.2 下载授权

`GET /api/v1/attachments/:attachmentId/content` 的鉴权依据是附件引用：

1. 当前用户属于引用消息所在会话。
2. 成员加入/离开时间与消息可见策略允许访问。
3. 工作区与当前 session 一致。

不得提供“知道 SHA-256 即可下载”的公开路由。响应设置安全 `Content-Disposition`、`X-Content-Type-Options: nosniff` 和适当 CSP；不可信 SVG/HTML 默认作为附件下载或在隔离环境预览。

### 8.3 垃圾回收

- 标记阶段读取全部活动工作区及快照清单，形成可达哈希集合。
- 清扫阶段仅删除超过保留期且不可达的对象。
- GC 运行前后写审计与统计，可 dry-run。
- 工作区快照/切换期间持有协调锁，GC 不与引用清单生成竞争。

## 9. 多工作区与快照

### 9.0 0.1.0 实现基线

- `WorkspaceManager` 使用 `workspaces.json` 保存 `{ active, workspaces[] }`，以临时文件 + rename 更新。
- workspace ID 只允许小写字母、数字、下划线和连字符，最长 48 字符。
- 数据库路径为 `workspaces/<id>.sqlite`，打开时启用 WAL、外键和 5 秒 busy timeout，并按 `user_version` 迁移。
- 创建 workspace 会生成全新空数据库；第一个在该数据库注册的账户成为其 `root`。
- 快照使用 better-sqlite3/SQLite backup API 写入 `snapshots/<id>-<timestamp>.sqlite`。
- 切换仅 root 可执行；切换前服务端关闭当前 WS，打开目标数据库、关闭原连接、更新 JSON 活动指针，并要求客户端重新认证。

已知差距：没有控制数据库、显式维护态/写入排空、快照 manifest/校验和/附件引用清单、快照验证状态、切换 epoch、跨进程锁和失败后的完整原子回滚。0.1.0 快照不是包含 Blob 的自包含归档。

### 9.1 状态模型

```text
workspace: provisioning -> active -> inactive -> archived
snapshot: creating -> verifying -> ready
                         └──────> failed
```

控制数据库对“当前活动工作区”设置唯一约束。普通业务请求必须绑定 session 中的工作区 ID，并与进程当前活动 ID 一致。

### 9.2 创建空工作区

- 生成全新目录和数据库，不复制用户、设备、联系人、会话或消息。
- 执行全部迁移并记录 schema 版本。
- 首次进入注册引导；第一个成功账户成为该工作区 `root`。
- 若由当前 `root` 发起创建，其身份不会隐式复制到新工作区；可在显式、审计的引导流程中创建新根账户。

### 9.3 一致性快照

1. `root` 提交二次确认后的请求。
2. 协调器将工作区置为短暂只读/排空写入。
3. 提交所有写事务并执行 WAL checkpoint。
4. 使用 SQLite backup API 或等价安全方式复制数据库，禁止简单复制未检查点的活动文件。
5. 生成附件引用清单、服务/schema 版本、时间和文件校验和。
6. 验证数据库可打开、完整性检查通过、所有引用 Blob 存在。
7. 原子标记快照 `ready`；失败则标记 `failed`，不宣称可恢复。

### 9.4 切换

1. 获取实例级切换锁，将 API 置为维护/只读状态。
2. 完成当前工作区一致性边界，可选创建快照。
3. 校验目标工作区处于可激活状态。
4. 更新控制数据库活动指针并切换数据库连接。
5. 增加服务 epoch，关闭旧 WebSocket，广播 `workspace.changed`。
6. 恢复服务，客户端重新认证。

活动指针更新或新数据库打开失败时回滚到原工作区。任何时刻不得有两个活动工作区。

## 10. HTTP API

### 10.1 约定

- 0.1.0 基础路径是 `/api`，没有共享 contracts 包；Web 与 Server 各自维护类型。服务端路由用 Zod 校验，但部分错误文本直接是中文。
- 稳定版目标路径为 `/api/v1` 或采用等价的显式版本策略；迁移必须保留 0.1.0 `/api` 客户端的兼容窗口，而不能直接破坏。
- 目标 JSON 使用稳定错误 envelope。
- 所有输入、参数、查询和公开输出由 `packages/contracts` 的 Zod schema 定义。
- 错误格式建议：

```json
{
  "error": {
    "code": "CONVERSATION_FORBIDDEN",
    "messageKey": "errors.conversationForbidden",
    "requestId": "uuid",
    "details": {}
  }
}
```

`messageKey` 供客户端本地化；服务端日志保存诊断信息，API 不返回堆栈。写请求支持 `Idempotency-Key` 或业务级 `clientIdempotencyKey`。

### 10.2 主要资源

下表是目标资源命名。0.1.0 实际主要路径如下：

| 0.1.0 路径 | 作用 |
| --- | --- |
| `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me` | 账户与 session |
| `/api/users/me`, `/api/users/me/avatar`, `/api/users/:id/avatar`, `/api/users/search` | 资料、头像和用户名/UUID 精确查找 |
| `/api/contacts`, `/api/contacts/requests/*` | 联系人和好友申请 |
| `/api/conversations`, `/api/conversations/direct`, `/api/conversations/groups` | 会话、好友限定私聊/普通用户好友限定群聊 |
| `/api/conversations/:id/members/:userId/role` | 群主任免群管理员 |
| `/api/conversations/:id/members`, `/api/conversations/:id/members/:userId` | 群主添加/移除成员 |
| `DELETE /api/conversations/:id` | 群主解散群聊 |
| `/api/conversations/:id/messages` | 历史和发送 |
| `/api/files`, `/api/files/:hash` | 单文件上传和鉴权下载 |
| `/api/audio/probe`, `/api/audio/convert` | 鉴权音频探测、转换、裁切与声道处理 |
| `/api/admin/stats`, `/api/admin/users/*`, `/api/admin/groups` | Dashboard、角色、直接临时密码重置、管理建群 |
| `/api/admin/workspaces/*` | 列表、创建、`snapshot`、`switch` |
| `/api/health` | 活动 workspace 健康信息 |
| `/ws`（兼容 `/api/ws`） | 实时连接 |

稳定版目标资源：

| 方法与路径 | 作用 | 权限 |
| --- | --- | --- |
| `POST /auth/register` | 注册；事务性首用户 root | 公开/受注册策略约束 |
| `POST /auth/login` | 登录并建立设备 session | 公开、限流 |
| `POST /auth/logout` | 撤销当前 session | 已登录 |
| `GET /session` | 当前用户、能力、工作区 | 已登录 |
| `GET/PATCH /users/me` | 获取/修改资料 | 已登录 |
| `GET /users/search?q=` | 精确用户名/UUID 查找 | 已登录、限流 |
| `GET/POST /friend-requests` | 查看/发起好友申请 | 已登录 |
| `POST /friend-requests/:id/accept` | 批准申请 | 接收者 |
| `POST /friend-requests/:id/reject` | 拒绝申请 | 接收者 |
| `GET/DELETE /contacts/:userId` | 联系人操作 | 关系方 |
| `GET/POST /conversations` | 列表/建群或私聊 | 已登录 |
| `GET /conversations/:id/messages` | 游标分页消息 | 成员 |
| `POST /conversations/:id/messages` | 幂等发送消息 | 活跃成员 |
| `POST /uploads` | 创建上传 | 已登录 |
| `PUT /uploads/:id/content` | 流式上传内容 | 上传所有者 |
| `POST /uploads/:id/complete` | 完成并取得附件引用 | 上传所有者 |
| `GET /attachments/:id/content` | 鉴权下载 | 可见消息成员 |
| `GET /admin/dashboard` | 聚合指标 | admin/root |
| `GET/PATCH /admin/users/:id` | 管理用户 | 依角色矩阵 |
| `POST /admin/conversations` | 管理端建群 | admin/root |
| `GET /admin/audit` | 审计查询 | admin/root，字段裁剪 |
| `POST /admin/workspaces` | 创建空工作区 | root |
| `POST /admin/workspaces/:id/snapshots` | 创建快照 | root |
| `POST /admin/workspaces/:id/activate` | 切换工作区 | root + 二次确认 |

修改和删除类 API 必须返回清晰的并发冲突（409）或版本冲突，不用 200 掩盖失败。

## 11. WebSocket 协议

### 11.0 0.1.0 实际协议

- 同源客户端连接 `/ws`，服务端也保留 `/api/ws`。
- 建连使用 `omc_session` Cookie；服务端校验 session。
- 默认部署不注册 CORS。WS 若有 `Origin`，必须与请求 Host 同源；只有显式 `OMC_CORS_ORIGINS` 允许列表或 `*` 才放行额外 Origin。
- 就绪事件是 `{ "type": "ready", "data": { "userUuid": "..." } }`。
- 推送消息是 `{ "type": "message.created", "data": message }`。
- 客户端可通过 HTTP 发送，也可通过 WS 发送 `{ "type": "message.send", "data": ... }`；二者调用同一 `createMessage` 权限逻辑。
- 客户端断线后指数退避重连，但没有事件 `seq`、resume token、遗漏补取或 resync 协议；因此“自动重连”不等于“不丢断线期间事件”。
- 当前没有幂等键；HTTP/WS 重试可能产生重复消息。

### 11.1 建连

以下为目标协议：

- 同源 `/ws`，认证依赖 HTTP-only session Cookie。
- 服务端校验 Origin、session、用户状态、设备状态和当前 workspace。
- 建连成功发送 `connection.ready`，包含 `protocolVersion`、`workspaceId`、`serviceEpoch`、`resumeFrom`。
- WebSocket 不接受 URL query 中的长期令牌。

### 11.2 事件 envelope

```json
{
  "v": 1,
  "type": "message.created",
  "eventId": "uuid",
  "seq": 12345,
  "occurredAt": "2026-07-28T00:00:00.000Z",
  "data": {}
}
```

所有事件由共享 schema 判别联合校验。可能事件包括：

- `message.created`, `message.updated`, `message.deleted`
- `conversation.created`, `conversation.updated`, `membership.changed`
- `friendRequest.created`, `friendRequest.resolved`
- `presence.changed`
- `user.updated`, `session.revoked`
- `workspace.maintenance`, `workspace.changed`

客户端发送消息优先走 HTTP 幂等写入，WebSocket 用于服务端事件推送；这样可复用 HTTP 限流、上传编排和可观测性。若未来允许 WS 写入，必须经过相同领域服务和 schema，不能形成旁路。

### 11.3 顺序、补取和背压

- `seq` 是工作区事件游标，不等于消息 ID。
- 重连客户端携带最后确认 `seq`，通过 `/events?after=` 或建连恢复协议补取。
- 超出事件保留窗口时返回 `resync_required`，客户端失效相关缓存并分页重拉。
- 服务端为单连接设置发送队列上限；慢客户端被关闭并要求重连，不能无限占用内存。
- 在线状态是临时、可最终一致的数据，不写成永久“在线”事实；多标签页按用户聚合。

## 12. 认证、会话与 RBAC

### 12.0 0.1.0 实现基线

- 密码使用 bcryptjs cost 12，不是目标 Argon2id。
- 注册/登录生成 32-byte 随机 base64url token，Cookie 名为 `omc_session`，设置 `HttpOnly`、`SameSite=Lax`，按配置设置 `Secure`；数据库只保存 SHA-256 token 哈希。
- session 默认 30 天，按当前 workspace 数据库隔离；退出仅删除当前 token。
- 当前没有设备表、设备列表、单设备撤销和令牌轮换。
- 当前将 `x-device-fingerprint`（没有时为 User-Agent）哈希存入 session，并在每次认证时要求完全匹配。该行为比“风险信号”更强且可能导致误登出，必须迁移为风险评估，不能在文档或 UI 中宣传为目标长期信任方案。
- 默认同源，不注册 CORS；显式 `OMC_CORS_ORIGINS` 才启用带凭据跨域。WS 单独执行同源/允许列表 Origin 检查。
- 管理员重置是直接设置管理员输入的临时密码并删除目标全部 session；没有站内申请表、一次性 token、`must_change_password` 或审计。

### 12.1 密码

以下为稳定版目标：

- Argon2id，参数按部署参考硬件基准测试并版本化保存。
- 每个密码独立随机盐；可选 server-side pepper 通过环境/密钥文件提供，不写数据库。
- 登录失败响应不区分“用户不存在”和“密码错误”。
- 登录、注册、用户搜索、重置请求均按 IP 与账户维度限流。

### 12.2 Cookie 与设备令牌

- 原始随机令牌至少 256 bit，只存在浏览器 `httpOnly` Cookie。
- 数据库存储令牌的密码学哈希；查询后做恒定时间比较。
- Cookie：`HttpOnly`、`SameSite=Lax/Strict`；HTTPS 部署设置 `Secure`，LAN HTTP 模式在 UI 明确风险。
- 有状态修改请求使用 SameSite + Origin/Referer 校验，并按部署需要增加 CSRF token。
- 定期轮换设备令牌；撤销、过期、禁用用户后 HTTP 和 WS 均失效。

目标态中浏览器指纹仅存最小派生风险摘要，可用于“新环境”提示或提高重新认证要求，不能签发 session、不能恢复账户、不能作为唯一封禁依据。0.1.0 的强绑定行为见 12.0，属于待修正差距。

### 12.3 权限能力

建议服务端集中定义能力：

```text
chat.use
profile.manage.self
contact.manage.self
group.create
admin.dashboard.read
admin.user.manage
admin.group.manage
admin.passwordReset.handle
root.role.manage
root.workspace.manage
root.server.configure
```

`role -> capabilities` 是服务端映射。资源级权限（是否为会话成员、是否为申请接收者）在能力检查后继续判断。角色变更必须使能力缓存和相关 session 及时失效。

## 13. Markdown 与内容安全

### 13.0 0.1.0 实现基线

Web 使用 `react-markdown`，插件为 `remark-gfm`、`remark-math`、自定义 Obsidian Callout transform、`rehype-sanitize` 与 `rehype-katex`。原始 HTML 未启用，链接在新窗口打开并设置 `noopener noreferrer`；消息气泡和 `.md`/Markdown MIME 附件预览复用同一组件。当前没有代码高亮、远程图片专门策略、Web Worker、文档大小/解析时间限制及专项恶意样本自动化测试。

### 13.1 推荐流水线

统一采用 AST 管线，避免同时维护两套语义不同的解析器：

```text
Markdown text
 -> remark-parse
 -> remark-gfm
 -> remark-math
 -> custom Obsidian Callout transform
 -> remark-rehype (raw HTML disabled)
 -> rehype-katex
 -> rehype-highlight or safe code renderer
 -> rehype-sanitize (explicit schema)
 -> React renderer
```

如果为兼容特定语法引入 `markdown-it`，必须只作为受测试的独立适配器，最终同样经过严格 sanitization；不得让消息气泡和文件预览形成不一致的安全规则。

### 13.2 安全规则

- 默认禁用原始 HTML。
- sanitization 白名单显式允许 KaTeX 和 Callout 所需 class/元素，不允许 `script/style/iframe/object/embed`。
- URL 只允许明确协议；`javascript:`、危险 `data:`、协议混淆一律拒绝。
- Markdown 图片不默认加载任意远程 URL；可仅允许已鉴权的本地附件。
- 用户代码绝不执行；代码高亮不得使用动态 `eval`。
- 超大 Markdown 文件设解析大小/时间上限，可放入 Web Worker，超限回退纯文本或下载。
- KaTeX 宏和递归深度受限，防止拒绝服务。

## 14. i18n、日期与可访问性

- 0.1.0 前端资源内置 `zh-CN`/`en`，主题、字体与语言偏好保存在浏览器；服务端部分错误仍直接返回中文，当前并不存在共享 `messageKey` 契约。
- `packages/contracts` 返回稳定错误 code/message key，不返回仅中文的人类文本作为唯一语义。
- Web 的翻译按 feature namespace 拆分；`zh-CN` 与 `en` 是基线完整语言。
- 用户生成内容不翻译。
- 日期、数字、文件大小用 `Intl` 按当前 locale 格式化；数据库保持 UTC。
- 伪本地化和缺键检查纳入测试。
- 组件遵守语义 HTML、焦点管理、键盘路径、ARIA 名称和可见焦点；主要文本/交互满足 WCAG 2.1 AA。

## 15. 威胁模型

本节控制项是稳定版安全目标，不代表 0.1.0 已全部实现。0.1.0 已实现 session 哈希、Cookie 基础属性、资源成员鉴权、同源默认/CORS 显式开启、WS Origin 检查、附件服务端 SHA-256 和 Markdown sanitize；尚缺系统化 CSRF token/Origin hook、限流、安全响应头/CSP、审计、服务端 MIME 检测和安全测试矩阵。

### 15.1 资产

- 密码哈希、session/设备令牌、用户身份和角色。
- 私聊/群聊消息、附件、联系人关系。
- 工作区数据库、快照和审计日志。
- 服务可用性和磁盘容量。

### 15.2 信任边界与攻击者

LAN 不是可信边界。考虑：

- 未认证的同网段用户。
- 已认证但越权的普通用户。
- 恶意群成员上传主动内容。
- 被盗浏览器 Cookie 或共享终端。
- 通过大量请求、WebSocket、消息或文件耗尽资源的用户。
- 误操作或权限过大的管理员。

### 15.3 主要威胁与控制

| 威胁 | 关键控制 |
| --- | --- |
| 口令猜测/账户枚举 | Argon2id、统一错误、账户+IP 限流、审计 |
| Cookie 窃取/重放 | HTTPS 推荐、HttpOnly/SameSite/Secure、令牌轮换和撤销 |
| CSRF | SameSite、Origin 校验、必要时 CSRF token |
| 存储型 XSS | Markdown raw HTML 禁用、rehype-sanitize、CSP、危险文件隔离 |
| IDOR/越权下载 | 每次按 workspace、会话成员和消息引用鉴权 |
| WS 越权/伪造 | 握手鉴权、Origin 校验、事件 schema、逐资源授权 |
| 用户名竞态/首 root 竞态 | 唯一索引、`BEGIN IMMEDIATE` 事务 |
| 路径穿越 | 物理路径仅由服务端 hash 派生，文件名不参与路径 |
| 哈希声明欺骗 | 服务端流式计算 SHA-256，并校验大小/MIME |
| 磁盘/内存/CPU DoS | 配额、大小/速率限制、流式 I/O、FFmpeg 超时、WS 背压、Markdown 限额 |
| FFmpeg 参数/路径注入 | 服务端枚举参数、哈希派生输入路径、随机临时输出、`spawn(shell:false)` |
| SQLite 损坏/快照不一致 | WAL checkpoint、backup API、完整性与校验和验证 |
| 管理误操作 | 最小权限、二次确认、最后 root 不变量、审计、可恢复快照 |
| 指纹误当认证 | 指纹仅作风险信号，真正认证依赖随机设备令牌 |

### 15.4 剩余风险

- 纯 HTTP LAN 部署无法抵抗同网段窃听和中间人；应提供本地 TLS 配置指南和醒目风险提示。
- 单节点意味着硬件故障会中断服务；需要外部备份快照才能抵御磁盘损坏。
- SHA-256 去重会泄露“服务器是否已有某内容”的侧信道，因此 API 不返回全局哈希命中信息，且上传完成前始终执行授权和配额逻辑。
- 首发不是端到端加密，服务端管理员/磁盘拥有者可访问数据；README 必须明确。

## 16. 部署与配置

### 16.1 生产形态

- 0.1.0 已由 Fastify 同源托管 `apps/web/dist`，API 为 `/api`、WS 为 `/ws`，单端口即可运行；Vite 开发服务器分别代理 `/api` 与 `/ws`。
- 构建 Web 后将 `dist` 作为 Server 静态资产或同版本制品打包。
- 单进程监听配置的 LAN 地址与端口，同时提供 API、WS 和 SPA fallback。
- 数据目录挂载到持久卷；进程使用非 root OS 用户。
- 运行时不访问 npm、CDN、远程字体、外部分析或许可证服务。
- 推荐通过 Caddy/Nginx 或 Server TLS 终止 HTTPS；若 HTTP，安全限制明确展示。

### 16.2 配置

目标配置来源为环境变量或权限受限配置文件，启动时由 Zod 校验。至少包括：

0.1.0 实际读取 `OMC_HOST`/`HOST`、`OMC_PORT`/`PORT`、`OMC_DATA_DIR`/`DATA_DIR`、`OMC_WEB_ROOT`/`WEB_ROOT`、`OMC_CORS_ORIGINS`、`OMC_SECURE_COOKIES`/`COOKIE_SECURE`、`OMC_SESSION_DAYS`、`OMC_MAX_UPLOAD_BYTES`/`MAX_UPLOAD_BYTES`、`OMC_FFMPEG_PATH`、`OMC_FFPROBE_PATH`。当前配置是手写解析，尚未整体用 Zod fail-fast 校验。

```text
OMC_HOST
OMC_PORT
OMC_DATA_DIR
OMC_PUBLIC_ORIGIN
OMC_TRUST_PROXY
OMC_TLS_MODE
OMC_MAX_UPLOAD_BYTES
OMC_TOTAL_STORAGE_QUOTA_BYTES
OMC_SESSION_TTL
OMC_LOG_LEVEL
```

不得将密钥、pepper、真实数据目录和生产配置提交 Git。配置错误应 fail fast，不静默降级到危险默认值。

### 16.3 健康检查与关停

- `/health/live`：进程活着，不执行重查询。
- `/health/ready`：控制库、活动库和 BlobStore 可用，非切换维护态。
- 优雅关停：停止接收新连接、通知 WS、完成短事务、checkpoint、关闭数据库。
- 日志使用结构化 JSON 或可配置格式，带 request ID；敏感字段统一 redact。

## 17. 可观测性

0.1.0 仅有 Fastify 请求日志、`/api/health` 和管理统计（用户、消息、会话、附件、在线连接聚合、近期认证用户、数据目录大小、进程运行时间、活动 workspace）。以下细粒度指标、结构化安全事件和汇总采样仍是目标。

- HTTP：route、status、latency、request ID，不记录敏感 body。
- WS：连接数、用户聚合在线数、重连数、慢消费者关闭数。
- DB：忙等待、事务时长、迁移版本、数据库/WAL 大小。
- Storage：逻辑引用大小、物理大小、去重率、孤儿临时文件、GC 结果。
- Security：登录失败、限流、权限拒绝、session 撤销、管理操作。

Dashboard 读取聚合服务，不直接在每次请求执行高成本全表扫描。在线用户量必须说明是按用户去重还是连接数；两者分别展示更佳。

## 18. 测试策略

0.1.0 已有服务端 `node:test` 集成测试覆盖：同源默认配置、首用户 root、资料/统计、好友申请、好友限定私聊、消息、附件去重与访问控制、普通用户好友限定群聊、管理员建群、密码重置 session 撤销以及 admin 不可重置 root。Web 尚无组件/E2E 测试；后续目标如下。

### 18.1 单元测试

- 用户名规范化、角色能力、最后 root 规则。
- 游标编码、消息幂等、附件路径派生。
- Markdown sanitize schema 和危险 URL。
- i18n 格式化、主题偏好解析。

### 18.2 数据库/服务集成测试

- 并发首用户只有一个 root。
- 并发好友批准和私聊创建不重复。
- 非成员读取消息/附件返回 403。
- 重复幂等键返回同一消息。
- 同内容附件只落一个 Blob。
- 角色变更立即影响 API/WS。
- 迁移从每个受支持旧版本成功。

测试数据库必须是真实临时 SQLite，不以与 SQLite 语义不同的内存 mock 替代关键事务测试。

### 18.3 端到端测试

- 双浏览器用户注册/申请/批准/私聊。
- 群聊实时消息、断线重连、历史补取。
- 图片/语音/文件上传下载和进度失败。
- Markdown XSS payload 不执行。
- admin/root 权限 UI 与服务端拒绝一致。
- 快照、创建空工作区、切换后旧内容隔离。
- `zh-CN`/`en`、深浅色、移动/桌面关键路径。

### 18.4 性能与恢复

- 100 并发 WS、消息突发、百万级消息分页。
- 大文件上传时内存有界。
- 慢客户端背压和断开。
- 进程在消息提交、上传 rename、快照各阶段被终止后的恢复。
- 快照恢复到隔离目录后执行完整性和引用校验。

## 19. ADR：关键架构决策记录

ADR 的“接受”表示方向已确定，不等于代码全部实现；以每条“0.1.0 状态”和本文基线章节判断实际落地程度。

### ADR-001：TypeScript Monorepo

- **状态**：接受
- **0.1.0 状态**：部分实现；已有 pnpm workspace 和两个 apps，尚无共享 packages。
- **决策**：Web、Server 和共享契约置于同一 Monorepo。
- **原因**：统一类型、原子变更、减少 API 漂移。
- **代价**：需要严格包边界，避免前后端实现耦合。

### ADR-002：Vite SPA/PWA，暂不引入 Next.js

- **状态**：接受
- **0.1.0 状态**：已实现；使用 Vite/React 和 VitePWA，Server 托管 Web dist；更新提示 UI 未实现。
- **决策**：`apps/web` 使用 Vite + React；Server 托管静态构建。
- **原因**：LAN 登录应用无 SSR/SEO 需求，SPA 部署更简单。
- **代价**：没有服务端页面渲染；未来公网门户需独立应用。

### ADR-003：Fastify + WebSocket

- **状态**：接受
- **0.1.0 状态**：基础实现；缺事件版本、恢复游标和背压治理。
- **决策**：Fastify 承载 REST、静态资源和 WS 生命周期。
- **原因**：TypeScript 生态、schema/插件能力、单进程部署。
- **代价**：需要明确 HTTP 与 WS 的认证、背压及事件一致性。

### ADR-004：每工作区 SQLite

- **状态**：接受
- **0.1.0 状态**：基础实现；`workspaces.json` + `workspaces/<id>.sqlite`，目标控制库与强一致切换未实现。
- **决策**：每个 workspace 独立 SQLite，控制库管理活动指针和快照。
- **原因**：单节点易运维，适合完整快照和会议隔离。
- **代价**：写并发与横向扩展有限；达到容量阈值后需演进。

### ADR-005：统一消息表而非每会话物理表

- **状态**：接受
- **0.1.0 状态**：已实现统一表和 `(conversation_uuid, created_at, uuid)` 索引。
- **决策**：消息单表存储，以 `conversation_id` 复合索引和仓储分区抽象查询。
- **原因**：动态表会导致迁移、查询、备份和连接管理复杂度无界增长。
- **代价**：需要正确索引、游标分页和容量监控。

### ADR-006：SHA-256 内容寻址附件

- **状态**：接受
- **0.1.0 状态**：基础实现；`blobs/<hash>`、`attachments` 与 `attachment_uploaders` 已落地，跨快照 GC 未实现。
- **决策**：服务端计算哈希，全实例物理去重，业务通过附件引用授权。
- **原因**：跨会话节省空间且完整性易验证。
- **代价**：GC 必须理解全部工作区/快照引用，并处理存在性侧信道。

### ADR-007：有状态 httpOnly 设备会话

- **状态**：接受
- **0.1.0 状态**：部分实现；随机 Cookie token 和服务端哈希已落地，设备实体、列表和单设备撤销未实现。
- **决策**：随机设备令牌放 httpOnly Cookie，服务端仅存哈希并可撤销。
- **原因**：适合长期可信设备和管理员主动撤销。
- **代价**：服务端维护 session 状态；需要 CSRF 与 Cookie 安全配置。

### ADR-008：浏览器指纹仅作风险信号

- **状态**：接受
- **0.1.0 状态**：尚未符合；当前 session 强制匹配指纹/User-Agent 摘要。
- **决策**：指纹不能成为认证因子或持久身份。
- **原因**：指纹不稳定、可伪造且有隐私风险。
- **代价**：长期信任必须依赖设备令牌，不能无凭证恢复。

### ADR-009：共享 Zod 契约

- **状态**：接受
- **0.1.0 状态**：未实现；路由内 Zod 与前后端独立类型是迁移起点。
- **决策**：REST 和 WS 的边界数据由共享 Zod schema 定义。
- **原因**：运行时输入仍不可信，单有 TypeScript 类型不够。
- **代价**：schema 版本和转换需治理，不能把数据库 schema 直接暴露。

### ADR-010：安全 AST Markdown 管线

- **状态**：接受
- **0.1.0 状态**：基础实现；react-markdown/remark/rehype sanitize 已落地，性能限制与安全测试待补。
- **决策**：remark/rehype 为统一管线，raw HTML 默认关闭，最终严格清理。
- **原因**：同时满足 GFM、数学、Callout 和 React 安全渲染。
- **代价**：自定义 Callout、KaTeX 白名单和性能限制需要专项测试。

### ADR-011：协作模块使用乐观修订与 HMAC 前向哈希链

- **状态**：接受并实现基础版本
- **决策**：表格/清单状态使用单行 JSON 快照承担读取，以不可删除的逐修订 change 行记录差异；写入必须携带期望修订号，并以独立服务端密钥计算前向 HMAC 链。
- **原因**：现场协作需要低延迟完整状态读取、明确并发冲突和可定位到单元格的修改历史；普通 SHA 链无法阻止只改数据库后重算整链。
- **代价**：需要保护并备份 `.audit-secret`；极高权限磁盘攻击仍需外部链头/签名快照才能进一步抵御。

### ADR-012：音频工具使用本机 FFmpeg/ffprobe 与现有 BlobStore

- **状态**：接受并实现基础版本
- **决策**：先通过现有鉴权上传取得内容哈希，服务端以枚举参数和 `spawn(shell:false)` 调用 FFmpeg/ffprobe；输出重新计算 SHA-256 后写入现有附件与上传者映射。
- **原因**：FFmpeg 对演出常见格式、声道布局、stream copy、downmix 和 metadata 支持成熟，且不引入运行时公网依赖。
- **代价**：部署节点必须安装二进制；转码占用 CPU/临时磁盘，当前同步请求模型后续需要按现场并发证据增加队列、取消和资源配额。

## 20. 演进触发条件

出现以下证据时评估架构演进，而非提前复杂化：

- SQLite 持续写锁/延迟无法在目标硬件满足 SLO：评估写入队列、分区归档或 PostgreSQL。
- 单节点不可用时间不满足业务要求：评估热备、外部对象存储和复制，但先明确一致性模型。
- BlobStore 超过本地磁盘治理能力：实现 `BlobStore` 接口的对象存储后端。
- 多服务实例成为要求：presence、session、事件序列和活动工作区协调需移至共享基础设施。
- 公网产品页面需要 SEO/SSR：新增独立 Next.js 应用，不替换聊天 SPA。
- 需要端到端加密：单独威胁模型和密钥协议设计；不能把服务端加密静态数据宣传为 E2EE。

## 21. 实施顺序和架构门禁

### Stage 1：基础

- Workspace、严格 TS、共享契约、数据库迁移、配置/日志。
- Web 设计 token、i18n、主题/字体、路由。

### Stage 2：身份与聊天

- Auth/device/RBAC、用户、联系人、会话、消息和 WS。
- 首 root、最后 root、幂等和重连作为发布门禁。

### Stage 3：内容与管理

- BlobStore、上传下载、语音、Markdown。
- Dashboard、用户/权限/群聊、审计。

### Stage 4：工作区生命周期

- 控制库、快照、切换、GC、备份恢复演练。

任何阶段均需遵守：

- API/事件先定义或同步更新契约和测试。
- 数据格式改变必须提供迁移。
- 权限检查必须有负向测试。
- 安全敏感功能不得以“前端暂时隐藏”视为完成。
- 每次改动更新 `DEVLOG.md`；构成版本时更新 `CHANGELOG.md`；用户/管理员流程变化同步 `README.md`。

## 22. 后续 agents 的工作约束

1. 未经明确架构变更，不替换已接受 ADR，也不同时引入功能重叠框架。
2. 不把用户名作为关系键，不让用户或会话 UUID 可变。
3. 不为每个会话创建物理消息表，不按群成员复制消息。
4. 不信任客户端哈希、MIME、文件名、角色或 Markdown 输出。
5. 不用浏览器指纹代替认证，不把长期令牌暴露给 JavaScript。
6. 不让 Web 直接读取 Blob 路径；下载必须经过引用级授权。
7. 不让工作区切换跳过排空、检查点、验证、连接失效和回滚策略。
8. 不引入运行时公网依赖；字体、脚本和核心资产全部本地化。
9. 对未覆盖的产品细节优先选择可逆、最小权限、可测试方案，并在 `DEVLOG.md` 记录权衡。
10. 若实现与本文冲突，应先提出并记录 ADR 变更，而不是静默偏离。
