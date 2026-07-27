# 开发日志

本文件记录需求、判断、权衡和执行。新记录按时间倒序排列。

## 2026-07-28 — 0.1.0 初始 MVP

### 用户需求

- 构建无需互联网的局域网 Web 聊天工具，支持私聊、群聊、联系人、媒体/语音/文件和实时消息。
- 采用稳定 UUID 作为内部身份，支持可变用户名、密码哈希、长期信任和 root/admin/user 权限。
- 提供管理员 Dashboard、多数据库会议隔离、快照和附件内容去重。
- 提供中英双语、Anthropic Claude 气质的明暗配色、响应式布局、字体切换和安全 Markdown 预览。
- 建立 PRD、架构、README、开发日志、变更日志与 Git 工作流。

### 思考与权衡

- 选择 Vite SPA + 独立 Fastify 服务，而不是让 Next.js 同时承担页面和长连接。局域网应用不需要 SSR/SEO，单服务进程托管静态产物更容易部署；Next.js 保留给未来公网门户。
- 采用 SQLite WAL，满足单机局域网服务的低运维目标；通过抽象 WorkspaceManager 为未来 PostgreSQL 或多进程方案保留边界。
- 不为每个会话创建物理消息表。共享 `messages` 表并以 `conversation_uuid` 建复合索引，同一消息只存一次，同时避免动态 DDL、迁移爆炸和连接数问题。
- 浏览器指纹仅作为设备风险信号。真正的长期信任由随机、哈希存储、HttpOnly 的会话令牌提供，避免把可伪造且有隐私风险的指纹当成认证。
- 附件按 SHA-256 内容寻址并跨 Workspace 共享实体；数据库只保存元数据和引用。
- Markdown 采用白名单净化，优先保证聊天输入不形成存储型 XSS。

### 执行

- 初始化 pnpm TypeScript monorepo、独立开发分支、统一脚本、环境变量模板和容器部署。
- 并行实现产品/架构文档、Fastify/SQLite 服务端和 Vite/React 前端。
- 建立账户、联系人、会话、消息、附件、管理员与 Workspace 的纵向 API。
- 建立响应式四模块 UI、i18n、主题/字体偏好和 Markdown 渲染。
- 封装 Noto Sans SC、Noto Serif SC 与 Noto Color Emoji 字体分片，并增加不缓存 API/消息内容的 PWA 静态壳。
- 补齐浏览器录音、普通用户群聊、管理员密码重置与 Workspace 管理界面。
- 收紧同源/CORS、WebSocket Origin、附件下载与好友私聊的服务端授权边界。
- 修正附件跨用户去重时的授权归属，使用 `attachment_uploaders` 映射区分物理 Blob 与上传授权。
- 升级存在路径穿越公告的 `@fastify/static` 至修复版本，生产依赖审计结果为 0 个已知漏洞。
- 补充服务端 6 项纵向测试、Markdown/Callout/XSS 2 项渲染测试、全仓类型检查、生产构建与单端口静态/API 冒烟验证。
- 将服务端测试和生产构建拆分为独立 tsconfig，保证 `pnpm start` 使用正确的 `dist/index.js`。
- 服务入口显式加载仓库根 `.env`，使本地生产运行与 README/环境模板一致；容器注入的环境变量仍具有更高优先级。

### 后续

- 消息编辑/撤回、已读回执、通知和全文搜索。
- 管理员审计日志、站内密码重置申请及更细粒度权限。
- 端到端加密、HTTPS 自动配置和可选 PostgreSQL。
