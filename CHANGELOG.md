# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的结构，并使用语义化版本。

## [Unreleased]

### Added

- 群主可从会话详情添加或移除成员、解散群聊，并实时同步所有受影响成员的会话列表。
- 好友申请通过后自动创建唯一空私聊会话。
- 群聊创建者成为群主，并可在会话详情中任免群管理员。
- 用户头像上传、移除、服务端内容寻址存储及鉴权读取。

### Changed

- 消息输入框的 Enter 键改为换行；桌面端使用 `Ctrl+Enter` 发送，移动端使用发送按钮。

### Fixed

- 消息发送或实时接收后，`scrollIntoView()` 连带滚动整个 SPA 视口而出现白屏；自动滚动现在仅作用于消息面板，并增加顶层渲染错误恢复页。
- 好友申请重复提交时错误提示“申请不存在”，以及处理后列表未及时清空。
- 局域网开发代理下 WebSocket Origin 不匹配导致实时连接持续断开。
- 非安全 HTTP 上缺少 `crypto.randomUUID()` 导致移动端无法发送、页面异常；发送失败现在会保留草稿和附件。
- WebSocket 已连接后页面重新订阅仍错误显示断线。

### Planned

- 已读回执、消息搜索、站内密码重置申请和管理员审计日志。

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
