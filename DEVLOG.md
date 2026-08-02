# 开发日志

本文件记录需求、判断、权衡和执行。新记录按时间倒序排列。

## 2026-08-02 — Tab 协作表格、单元注释、Catppuccin 与音频工具箱

- 群聊置顶动态项目改为单内容区 + Tab 切换，并增加统一管理弹窗；渲染严格只使用 `pinned` 项目。归档成功后使旧加载请求失效、立即清理本地状态，修复归档后仍残留在顶部的问题。
- 表格状态以兼容旧 JSON 的方式增加 `merges`、逐单元 `formats` 与 `comments`。编辑模式支持拖选连续矩形、合并居中/取消合并、左中右对齐和粗体；服务端验证矩形连续性、合并重叠、行列存在性和修订号。
- 表格单元格及清单项可右键/长按查看和添加注释；服务端写入 actor UUID、显示名和 UTC 时间，注释 before/after 与其他修改使用同一 HMAC 前向链。
- 下载路由为 PDF 和常见音频提供鉴权后的 inline 响应；聊天附件增加 PDF iframe 与按 MIME/扩展识别的原生音频预览。
- 左侧增加音频工具箱。文件先进入现有 SHA-256 BlobStore，再由 ffprobe 读取详细参数；FFmpeg 支持容器、Codec、Bit Rate、Sample Rate、Length Range、单/多声道拆分和 Mono/Stereo downmix。无需滤镜且编码一致时使用 stream copy；输出保留可复制 metadata 并追加处理器、源哈希与参数。
- FFmpeg 进程使用枚举参数和 `spawn(shell:false)`，输入只来自哈希路径，输出使用随机临时名并设置 20 分钟超时；结果再次流式计算 SHA-256 后进入现有附件鉴权。
- 主题替换为 Catppuccin Latte/Frappé，移除左上聊天图标并将用户头像移至左上；聊天背景增加低对比度 ASCII 猫，全局动效限制为短时 opacity/transform 且尊重 reduced-motion。
- 验证：前后端 TypeScript 检查通过；服务端 11/11（包含真实 FFmpeg Stereo→Mono、16 kHz FLAC、metadata 与哈希持久化），Web 10/10。

## 2026-08-01 — 现场协作、组织管理、文件预览与麦克风修复

- 将 root 不变量从“至少一个”收紧为“每 Workspace 恰好一个”：迁移会保留最早 root、将历史额外 root 降为 admin，并建立部分唯一索引；所有 API 禁止创建第二个 root、删除或降级唯一 root。
- 增加 admin/root 批量创建账户、软删除/撤销会话、用户组及成员编组；root 可管理 admin，admin 仍只能管理普通用户。
- 用户增加 `allow_large_files`/`allow_many_files`。客户端与服务端共同限制单文件超过 2 GiB及一次超过 20 个文件；服务端在真实流大小越界时再次中止，root 两项权限固定开启。
- 群聊增加 `collaboration_modules` 与 `collaboration_changes`：表格、清单、Checklist 均以乐观修订号写入；每次变化保存 target、before/after、actor、服务器时间、前哈希与 HMAC-SHA256，读取和写入前验证链头。审计密钥独立保存在数据目录 `.audit-secret`，数据库篡改会让模块进入只读。
- Web 在群聊顶部支持多个置顶模块，表格/清单完整增删改；单元格和项目支持右键/长按查看类似 Git 的增减差异与哈希。
- 新增纯前端安全预览管线：文本数据格式、sandbox HTML、Open XML XLSX/DOCX/PPTX 解包解析，以及旧 XLS/DOC/PPT 的保守文本提取；不执行宏、脚本或远程资源。
- 麦克风修复分成两层：前端区分安全上下文、拒绝、占用与不支持，按浏览器选择 WebM/Ogg/MP4；Fastify 可通过 `OMC_TLS_CERT`/`OMC_TLS_KEY` 直接启动 HTTPS，解决 LAN IP 纯 HTTP 无法获得 `getUserMedia` 的根因。
- Markdown 补齐聊天软换行、Obsidian `[!TYPE]+/-`、GFM 表格/Checklist/删除线样式并阻断远程图片；增加覆盖测试。
- 验证：服务端集成测试 9/9、Web 测试 10/10、前后端 TypeScript 检查与生产构建通过。

## 2026-07-31 — 消息输入快捷键调整

- 取消 Enter 直接发送，普通 Enter 与 Shift+Enter 均保留为换行。
- 桌面键盘仅通过 `Ctrl+Enter` 快速发送；移动端软键盘 Enter 不再意外提交，使用界面发送按钮发送。
- 输入法仍在合成文字时，即使按下 `Ctrl+Enter` 也不会提交，避免中文候选确认误发。

## 2026-07-31 — 群主成员管理与解散群聊

- 增加群主专属的批量加人、移除成员和解散群聊接口；群管理员与普通成员直接调用均返回拒绝。
- 普通用户群主只能邀请自己的好友；全局 `admin/root` 创建的群可从用户列表添加任意存在用户，延续管理端建群规则。
- 群主不可把自己移出群聊，需要使用明确的解散操作；解散会级联删除群会话和消息。
- 新成员会实时收到会话更新；被移除成员或群解散时，受影响客户端通过 `conversation.removed` 立即清理会话。
- 服务端纵向测试覆盖群主/非群主权限、添加、移除、自我移除保护和解散后的历史不可访问。

## 2026-07-31 — 桌面消息到达后白屏修复

- 白屏只在发送或实时收到消息后触发，消息实际已经落库，刷新又能恢复；对应到前端唯一的消息变更副作用是末尾元素 `scrollIntoView()`。
- `scrollIntoView()` 会滚动消息面板及外层页面，在固定视口 SPA 中可能把整个应用滚出可视区域。现改为直接设置消息面板自身的 `scrollTop`，并锁定 `html/body/#root` 外层滚动。
- 增加应用级错误边界，避免未预期的渲染异常卸载整棵 React 树后只剩空白背景。
- 新增聊天面板滚动回归测试；全仓类型检查、9 项测试和生产构建通过。

## 2026-07-31 — 联系人、群权限、头像与局域网实时链路修复

### 用户需求

- 修复好友申请接受后的错误提示和队列状态，并自动建立初始私聊。
- 群发起者成为群主且可设置管理员；用户可上传并持久化头像。
- 修复局域网移动端无法发送、桌面端发送白屏和实时连接错误断开提示。

### 执行与判断

- 将接受申请改为幂等事务：更新关系、插入好友关系和创建唯一 `direct_pairs` 会话一次完成，前端成功后重新读取联系人及待处理队列。
- 数据库迁移为 `conversation_members` 增加 `owner/admin/member`，旧群聊创建者自动回填为群主；只有群主可任免管理员。
- 为用户增加 `avatar_hash`，头像复用 SHA-256 Blob 存储，限制为 5 MB 的常见安全位图格式，并通过登录鉴权接口读取。
- 移除发送流程对安全上下文专属 `crypto.randomUUID()` 的硬依赖；发送失败恢复草稿和附件。
- WebSocket 客户端保存真实连接状态，Vite LAN 代理保留外部 Host，服务端兼容可信代理转发 Host。
- 新增好友接受幂等/队列清空/自动私聊、群主权限、管理员任免和头像持久化集成测试；全仓 typecheck、test、build 通过。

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
