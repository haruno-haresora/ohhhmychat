# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的结构，并使用语义化版本。

## [Unreleased]

### Added

- 置顶动态项目改为 Tab 切换；表格增加编辑模式、矩形选区、合并居中、取消合并、对齐和粗体。
- 表格单元格与清单项注释，注释包含成员身份与服务器时间并进入 HMAC 审计链。
- PDF 和 MP3/M4A/WAV/ALAC/FLAC/OGG/Opus/AAC 等音频附件预览。
- FFmpeg 音频工具箱：参数探测、格式/Codec/码率/采样率/区间转换、声道拆分、downmix、stream copy 和输出 metadata。
- 唯一 root 数据库约束；root 可创建、任免和停用 admin，admin/root 可批量创建普通账户。
- 管理员用户组，以及每成员的大文件/多文件发送权限开关。
- 群聊置顶动态表格、清单和 Checklist；修改采用 HMAC 前向哈希链，支持单元格右键/长按查看服务器时间、修改者和前后差异。
- CSV、XLS(X)、HTML、XML、PPT(X)、DOC(X)、JSON、YAML 等常见附件的安全本地预览。
- 服务端证书/私钥配置，可直接提供局域网 HTTPS。
- 群主可从会话详情添加或移除成员、解散群聊，并实时同步所有受影响成员的会话列表。
- 好友申请通过后自动创建唯一空私聊会话。
- 群聊创建者成为群主，并可在会话详情中任免群管理员。
- 用户头像上传、移除、服务端内容寻址存储及鉴权读取。

### Changed

- 全局主题切换为 Catppuccin Latte/Frappé；加入尊重 reduced-motion 的轻量动效、ASCII 猫聊天背景，并将用户头像移到左上角、移除原聊天图标。
- 消息输入框的 Enter 键改为换行；桌面端使用 `Ctrl+Enter` 发送，移动端使用发送按钮。

### Fixed

- 归档动态项目后仍因 pinned 面板渲染全部活动模块及异步刷新竞态而残留在群聊顶部。
- 录音现在检测 HTTPS 安全上下文、浏览器能力、权限拒绝和设备占用，并为 WebM/Ogg/MP4 选择兼容编码；局域网部署可通过内置 TLS 获得麦克风权限。
- Markdown 增加聊天软换行、折叠/展开 Callout 标记、稳定的 GFM Checklist/表格/删除线渲染和远程图片阻断。
- 消息发送或实时接收后，`scrollIntoView()` 连带滚动整个 SPA 视口而出现白屏；自动滚动现在仅作用于消息面板，并增加顶层渲染错误恢复页。
- 好友申请重复提交时错误提示“申请不存在”，以及处理后列表未及时清空。
- 局域网开发代理下 WebSocket Origin 不匹配导致实时连接持续断开。
- 非安全 HTTP 上缺少 `crypto.randomUUID()` 导致移动端无法发送、页面异常；发送失败现在会保留草稿和附件。
- WebSocket 已连接后页面重新订阅仍错误显示断线。

### Planned

- 已读回执、消息搜索、站内密码重置申请和管理员审计日志。

### Security

- 超过 2 GiB 的实际上传在流式读取期间再次校验，不能只靠客户端声明绕过。
- HTML 预览使用无脚本、无网络权限 sandbox；Office 预览不执行宏或嵌入对象。
- 协作模块在读取和每次修改前校验持久化 HMAC 哈希链，验证失败即拒绝继续写入。

## [0.1.0] - 2026-07-28

### Added

- Vite、React、Tailwind CSS 与 TypeScript 响应式聊天客户端。
- Fastify、WebSocket 与 SQLite 单机局域网服务。
- 注册、登录、长期会话、用户资料和 UUID 身份模型。
- 好友搜索、好友申请、联系人、私聊和普通用户/管理员群聊。
- 实时消息、历史分页和 Markdown/LaTeX/Callout 安全渲染。
- SHA-256 去重的图片、音频及通用附件收发。
- 浏览器语音录制、音频播放和 Markdown 文件预览。
- root/admin/user RBAC、管理员 Dashboard、角色管理与密码重置。
- 多 Workspace 数据库、管理界面、切换与一致性快照。
- 简体中文/英语、明暗主题、衬线/无衬线字体偏好和本地 Noto 字体。
- 不缓存 API 与用户数据的可安装 PWA 静态壳。
- Docker Compose、环境变量模板和面向用户/管理员的部署文档。

### Security

- 默认禁用跨源访问，并校验 WebSocket Origin。
- 附件下载与消息绑定按上传者及会话成员执行服务端授权。
- 密码重置后撤销目标用户的全部会话。
- 升级 `@fastify/static` 至修复路径穿越与路由绕过公告的版本。
