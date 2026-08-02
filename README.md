# OhhhMyChat

OhhhMyChat 是一个面向办公室、会议、课堂和临时活动的局域网聊天 Web App。服务端部署在局域网中的一台设备上，其他用户只需在浏览器访问该设备的 IP 和端口，无需安装客户端，也不依赖互联网。

当前版本是可运行的 `0.1.0` MVP，提供：

- 用户名与密码账户、长期登录、个人资料与稳定 UUID
- 私聊、群聊、实时消息与历史消息
- 好友搜索、好友申请和联系人管理
- 图片、音频与任意文件上传，基于 SHA-256 的跨会话去重
- Markdown、GFM、LaTeX 与 Obsidian Callout 消息渲染
- 简体中文/英语、Catppuccin Latte/Frappé/跟随系统主题、衬线/无衬线字体
- `root`、`admin`、`user` 三级权限和管理员 Dashboard
- 唯一且不可降级的 `root`、管理员批量建号、用户组与账户停用
- 群聊 Tab 化置顶表格/清单/Checklist，支持表格选区合并、基础格式、逐单元注释、修改历史及 HMAC 哈希审计链
- CSV、XLS(X)、HTML、XML、PPT(X)、DOC(X)、JSON、YAML、PDF 与常见音频附件的本地安全预览
- FFmpeg 音频工具箱：参数探测、格式/编码/采样率/码率/区间转换、声道拆分和 downmix
- 按成员控制超过 2 GiB 大文件及一次超过 20 个文件的发送权限
- 多 Workspace 数据库、快照及会议场景的数据隔离
- 桌面端与移动端响应式界面

> 当前为 MVP。浏览器录音和音频文件发送已可用；端到端加密、消息撤回、推送通知和集群部署在后续版本规划中。

## 快速开始

### 环境要求

- Node.js 22 或更高版本
- pnpm 11 或更高版本
- Linux、macOS 或 Windows（生产部署推荐 Linux）
- FFmpeg 与 ffprobe（仅音频工具箱需要；建议使用同一发行版本）

### 本地开发

```bash
cp .env.example .env
pnpm install
pnpm dev
```

开发模式下：

- 前端：`http://localhost:5173`
- 服务端：`http://localhost:3000`
- Vite 会自动代理 `/api` 和 `/ws`

首次注册的用户自动成为 `root`。之后注册的用户默认是 `user`。

### 生产运行

```bash
cp .env.example .env
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

默认监听 `0.0.0.0:4173`。同一局域网内的用户可访问：

```text
http://<服务器局域网 IP>:4173
```

请在服务器防火墙中仅向可信局域网开放该端口。若网络中存在不可信设备，建议通过 Caddy、Nginx 等反向代理启用 HTTPS，并设置 `COOKIE_SECURE=1`。

局域网客户端要使用麦克风，页面必须是浏览器信任的 HTTPS 安全上下文。可由反向代理终止 TLS，也可直接配置服务端：

```bash
OMC_TLS_CERT=./certs/lan-cert.pem
OMC_TLS_KEY=./certs/lan-key.pem
COOKIE_SECURE=1
```

证书必须包含用户实际访问的主机名或 LAN IP，并被客户端系统/浏览器信任；之后使用 `https://<服务器地址>:4173`。纯 HTTP 的 LAN IP 页面无法通过前端代码绕过浏览器麦克风限制。

### Docker Compose

```bash
cp .env.example .env
docker compose up -d --build
```

持久数据保存在 `ohhhmychat-data` Docker volume 中。升级前请先创建应用快照并备份该 volume。

## 用户指南

### 注册和登录

打开服务端地址后选择注册，输入唯一用户名、显示名称和密码。账户内部 UUID 永不改变；用户名可以修改，但好友关系、消息归属和权限始终使用 UUID。

为了减少重复登录，服务端会在浏览器中设置受保护的长期会话 Cookie。设备信息只用于风险判断，不替代密码或会话令牌。不要在公共设备上勾选长期使用，并在离开前主动退出。

### 联系人和私聊

在“联系人”中输入对方的用户名或 UUID，发送好友申请。对方接受后即可发起私聊。一个用户对只会对应一个私聊会话，避免重复存储相同关系。

接受好友申请后，系统会立即创建一条空私聊会话。群聊创建者自动成为群主，可在会话详情中设置或取消群管理员、添加或移除成员，以及解散群聊。

### 个人头像

在“设置 → 个人资料”中可上传或移除头像。支持 JPEG、PNG、WebP 和 GIF，单个头像最大 5 MB；文件存储在局域网服务器的内容寻址 Blob 目录中，仅登录用户可读取。

### 消息和文件

在“消息”中选择会话并发送文本或文件。启用 Markdown 后，消息支持：

- 标准 Markdown 与 GFM 表格、任务列表、删除线
- 行内及块级 LaTeX
- Obsidian 风格 Callout

Markdown 会经过 HTML 安全过滤。附件使用内容哈希寻址；相同文件即使被上传到多个会话，服务端也只保存一份实体。

支持的浏览器可以直接录制、试听并发送语音。Markdown 文件在聊天中可直接安全预览。普通用户也可从联系人中多选成员并创建群聊。

群聊顶部的动态表格、普通清单和 Checklist 以 Tab 显示，可同时置顶并快速切换。表格进入编辑模式后可拖选矩形区域，执行合并居中、取消合并、左/中/右对齐和粗体；群成员也可以对每个单元格或清单项右键/长按添加注释、查看注释及修改人、服务器 UTC 时间、前后差异、修订号和哈希。服务端在每次写入前校验整条 HMAC 哈希链；校验失败时模块自动只读。归档会立即从 Tab 和实时列表移除项目，但保留审计记录。

附件预览支持 CSV、JSON、YAML、XML、HTML、Markdown/文本、PDF、MP3、M4A、WAV、ALAC、FLAC、OGG、Opus、AAC，以及 XLSX、DOCX、PPTX。旧版 XLS/DOC/PPT 使用安全的本地文本提取，不执行宏或嵌入对象。HTML 在无脚本、无网络权限的 sandbox 中展示；结构化文本预览上限为 25 MiB，PDF/音频使用浏览器原生安全查看器。

### 音频工具箱

左侧“工具箱”目前提供音频处理。上传后由服务端 ffprobe 展示容器、Codec、Bit Rate、Sample Rate、Sample Format、时长、声道布局和 metadata。转换可选择目标容器、Codec、Bit Rate、Sample Rate、开始/结束时间、Mono/Stereo downmix，或把一个/多个声道分别导出。无需滤镜且 Codec 相同时自动使用 stream copy；新文件保留兼容的源 metadata，并写入处理器、源 SHA-256 和转换参数。

服务端必须能执行 `ffmpeg`/`ffprobe`，不在 `PATH` 时配置：

```bash
OMC_FFMPEG_PATH=/usr/bin/ffmpeg
OMC_FFPROBE_PATH=/usr/bin/ffprobe
```

服务端以参数数组启动进程，不使用 shell；处理结果重新计算 SHA-256 后进入现有 BlobStore 和下载鉴权。音频处理会消耗 CPU 和临时磁盘，生产服务器应按演出素材大小预留资源。

### 外观与语言

在“设置”中可选择简体中文或英语、Catppuccin Latte/Frappé/跟随系统主题，以及 Noto Sans/Noto Serif 字体栈。桌面端用户头像位于左上角，聊天背景包含低对比度 ASCII 猫；过渡动画只使用短时 opacity/transform，并尊重 `prefers-reduced-motion`。Noto Sans SC、Noto Serif SC 和 Noto Color Emoji 已打包在生产构建中，不会访问远程字体服务。选择保存在当前浏览器中。

应用包含 PWA 静态壳，可从支持的浏览器安装到桌面。静态界面资源可离线打开，但发送消息、登录和读取服务端数据仍需要连接局域网服务端。

## 管理员指南

`admin` 和 `root` 会看到“管理”模块，可查看用户、在线人数、会话、消息、附件和磁盘占用等统计，亦可创建群聊、重置密码和管理 Workspace。

每个 Workspace 只能有一个 `root`。唯一 root 不能删除、降级或给自己降级，也不能再创建第二个 root；只有 root 可以创建、提升、降级或停用 admin。admin/root 可一次批量创建最多 200 个账户，并可建立用户组、调整成员归组。

每个非 root 成员都有“大文件”和“多文件”两个独立开关。默认禁止发送单文件超过 2 GiB 或一次选择超过 20 个文件；root 默认且始终拥有两项权限。需要临时发送时，由 admin/root 在管理面板开启后再重试。

### Workspace 与会议快照

Workspace 是独立的 SQLite 数据库，适合会议、课程或项目隔离：

1. 会议开始前创建一个新 Workspace。
2. 切换后，用户和会话数据从空数据库开始。
3. 会议结束时创建快照。
4. 将 `data/snapshots` 中的快照和 `data/blobs` 中需要的附件一并归档。

切换 Workspace 会影响当前服务端的所有在线用户，并使旧数据库中的登录会话失效，建议在维护窗口操作。附件实体在同一服务实例的 Workspace 之间共享，以继续获得哈希去重收益。

### 密码重置

MVP 不提供邮件找回密码。用户忘记密码后应线下联系管理员核验身份，由管理员在管理模块中设置临时密码；重置会使该用户的现有会话全部失效。服务端永远只保存密码哈希，不可恢复原密码。`admin` 只能重置普通用户，`root` 可以重置任意账户。

### 数据备份

应备份整个 `DATA_DIR`，至少包括：

```text
data/
├── workspaces/
├── snapshots/
├── blobs/
└── workspaces.json
```

不要只复制正在写入的 SQLite 主文件；优先使用管理界面创建一致性快照，或在停止服务后复制完整目录。

## 开发

```text
apps/
├── web/       Vite + React + Tailwind CSS SPA
└── server/    Fastify + WebSocket + SQLite 服务
```

常用命令：

```bash
pnpm dev          # 同时启动前后端
pnpm typecheck    # 全仓库 TypeScript 检查
pnpm test         # 自动化测试
pnpm build        # 生产构建
pnpm check        # typecheck + test + build
```

接口以 `/api` 为前缀，实时连接使用 `/ws`。服务端在生产模式下直接托管 `apps/web/dist`，因此只需暴露一个端口。

详细产品边界见 [PRD.md](./PRD.md)，技术架构、数据模型与安全设计见 [ARCHITECT.md](./ARCHITECT.md)。开发决策记录于 [DEVLOG.md](./DEVLOG.md)，版本变化记录于 [CHANGELOG.md](./CHANGELOG.md)。

## 安全说明

- 会话使用 256 位随机不透明令牌，服务端仅保存 SHA-256 哈希；令牌不会写入日志或前端存储。
- 仅在可信局域网内直接使用 HTTP；其他环境必须配置 HTTPS。
- 定期更新依赖并限制 `DATA_DIR` 的系统权限。
- 浏览器指纹不是认证凭据，也不应用于跨站跟踪。
- Markdown 不允许任意 HTML 或脚本。
- 管理员接口在服务端执行 RBAC，不依赖前端隐藏入口。

## 许可

项目源代码许可尚未由项目所有者选定。随项目分发的 Noto 字体遵循 SIL Open Font License 1.1。
