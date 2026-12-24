# 更新日志 · Changelog

## 未发布 / Unreleased

## v0.6.0

### 中文

- 新增 Linux amd64 和 arm64 预构建镜像。下载本页的 `compose.yaml`，在同一目录的 `.env` 写入 `DOMAIN=你的域名`，然后运行 `docker compose up -d`。域名应直指主机，TCP 80、443 需可用且公网可达。Caddy 自动申请 HTTPS 证书，P2P 和 STUN 默认关闭。
- 无需 Docker 的 Linux 独立部署包支持 amd64（x86_64）和 arm64（aarch64），均附 Nginx 示例。下载对应架构的一个压缩包和最新的 `SHA256SUMS`，在空目录中运行 `sha256sum --ignore-missing -c SHA256SUMS`。重启中转会结束所有会话。详见[部署与回滚指南](https://github.com/Irreplaceable11/ephemeral-chat/blob/main/docs/guide.zh-CN.md#使用-release-部署)。
- 改进换网重连、双方离线时的文字排序和超时提示。中转会按需探测旧连接，减少旧连接占位导致的等待。
- 增加中英文截图和[安全说明](https://github.com/Irreplaceable11/ephemeral-chat/blob/v0.6.0/SECURITY.md)。协议尚未经过独立安全评审，仅供测试。

### English

- Prebuilt images are available for Linux amd64 and arm64. Download the attached `compose.yaml`, set `DOMAIN=your-hostname` in a sibling `.env` file and run `docker compose up -d`. Point DNS directly to the host and make TCP 80 and 443 available and publicly reachable. Caddy manages HTTPS. P2P and STUN default to off.
- Standalone Linux packages include an Nginx example for both amd64 (x86_64) and arm64 (aarch64). Download one matching archive and the updated `SHA256SUMS` into an empty directory and run `sha256sum --ignore-missing -c SHA256SUMS`. Restarting the relay ends all chats. See the [deployment and rollback guide](https://github.com/Irreplaceable11/ephemeral-chat/blob/main/docs/guide.md#deploy-a-release).
- The relay now probes stale connections on demand during network changes. Clients handle simultaneous offline messages and retry timeouts more consistently.
- Added bilingual screenshots and [security notes](https://github.com/Irreplaceable11/ephemeral-chat/blob/v0.6.0/SECURITY.md). For testing only, pending independent protocol review.

## v0.5.0

### 中文

- 聊天时短暂断线，留在前台的页面仍可提交文字。恢复加密连接后，客户端按顺序发送待发文字，并补发未确认的文字。接收端会去重并再次返回回执。
- 每条文字从点击发送起最多等待 2 分钟。补发只使用原页面内存中仍保留的聊天记录。刷新、关闭或被系统回收后无法恢复。图片和文件不会自动补发。
- 改进换网、页面冻结和返回前台时的连接检查。新版连接每 10 秒发送心跳，30 秒未收到有效回应时判定掉线。聊天重连宽限延长至最多 5 分钟，原会话截止时间不变。
- 部署时请先更新中转，再更新前端。双方和中转均支持时才启用文字补发。重启中转会结束现有会话。

### English

- During a brief disconnect, you can still submit texts while the chat stays in the foreground. After reconnecting and authenticating, the client sends queued and unconfirmed texts in order. The recipient acknowledges duplicates without showing them twice.
- Each text has a two-minute retry window from the moment you press Send. Retries use only messages retained in the original page's memory. Reloading, closing or losing the page ends recovery. Images and files are never retried automatically.
- Connection checks now handle network switches and page freezes more reliably. Updated connections use 10-second heartbeats and a 30-second timeout. The relay allows up to five minutes to reconnect during a chat, bounded by the original session deadline.
- Upgrade the relay before the frontend. Text retries require support from both clients and the relay. Restarting the relay ends active chats.

## v0.4.1

### 中文

- 表情面板和消息改用系统自带的 Emoji 字体，保留 450 个常用表情，移除表情图片下载。
- 中英文部署指南补充了直连、自建与外部 STUN 配置、端口防护、验证和故障排查。外部 STUN 仍需手动配置。

### English

- The picker and messages now use system emoji fonts. All 450 picker entries remain available without image downloads.
- Both deployment guides now cover direct transfers, self-hosted and external STUN, port protection, verification and troubleshooting. External STUN remains opt-in.

## v0.4.0

### 中文

- 新增 450 个 Google Noto 3D 表情，每页 30 个，按需加载并跨房间缓存。消息使用标准 Unicode 字符，支持复制，图片无法显示时使用系统字体。部署时请同步更新 Nginx 的 WebP 缓存规则。
- 支持双连接直传。主路就绪即可传输，副路可用时分担数据，单路中断时通过剩余连接补发未确认的密文。旧客户端仍可使用单连接。
- 直连文件采用自适应发送窗口、有限预读和可协商的累计确认。直连与中转收发双方在传输期间自动申请屏幕常亮，结束后保留原有手动偏好。

- 新增多 STUN 与双栈候选容错。授权前展示服务地址，失败提示区分信令、映射、ICE 和数据通道。默认协商期限调整为 8 秒。

- 新增双方授权的 WebRTC 图片和文件直连。默认中转，关闭、换网或重连后需重新同意。
- 加密信令复用混合双棘轮，附件使用独立密钥、有序分块、背压、摘要校验与完成回执。新增进度、速率、剩余时间及本地性能指标。
- 可选内置限流 STUN Binding，支持可信外部 STUN。旧配置不开放 UDP 端口。详见[部署及风险](docs/p2p.md)。

### English

- Added 450 Google Noto 3D emoji in pages of 30. Sheets load on demand and can be cached across rooms. Messages use copyable Unicode with system font fallback. Update the Nginx WebP cache rule when deploying.
- Direct transfers start on the first connection and can use a second connection when both peers support it. If one path fails, the surviving path carries outstanding ciphertext. Older peers continue using one connection.
- Direct transfers use an adaptive window, bounded read-ahead and negotiated cumulative acknowledgements. Both endpoints request a temporary screen wake lock during accepted transfers on either route, preserving manual preferences.

- Support multiple opt-in STUN endpoints and independent IPv4/IPv6 checks. Show endpoints before consent, distinguish setup failure stages and default to an eight-second setup timeout.

- Added opt-in WebRTC attachments with mutual consent. Relay remains the default. Closing, detected network changes and reconnection require fresh consent.
- Signaling uses the hybrid ratchet. Direct files have separate keys, ordered chunks, backpressure, digest verification and delivery receipts. Added throughput, ETA and local metrics.
- Added an optional rate-limited STUN Binding listener and support for a trusted external STUN URL. Existing configurations open no UDP port.

## v0.3.1

### 🇨🇳 中文更新日志

#### 创建与加入聊天

- 页面打开后，浏览器提前加载 Worker 和 WASM。点击创建或加入后，客户端在等待 WASM 就绪的同时获取服务器配置。预热期间不会创建房间、生成会话密钥或连接 WebSocket。
- 创建房间时，客户端同时发起建房请求和 WebSocket 连接。收到并校验票据后才绑定房间。若预连接已失效，客户端使用同一张票据重新连接，避免重复建房。
- 可在浏览器的性能工具中查看以 `pianyu:` 开头的阶段耗时。这些计时只保留在当前页面和 Worker 中，不包含邀请链接、密钥或消息，也不会上传。

#### 构建与部署

- 使用 Binaryen 优化 WASM，并为带哈希的 JS、CSS 和 WASM 生成 Brotli 预压缩文件。发布包中的 `web/SHA256SUMS` 覆盖原文件和预压缩文件。
- Nginx 示例开启 HTTP/2、Gzip 和带哈希静态资源的一年缓存。HTML、邀请页、API 和错误响应继续使用 `no-store`。安装并加载静态 Brotli 模块后，可按示例启用 `brotli_static`。

#### 从 v0.3.0 升级

保留现有的 `relay.env`，将完整的 `web/` 目录与对应的发布包一起更新。合并 Nginx 示例时保留自己的域名、证书和站点路径，运行 `nginx -t` 后再重载。中转协议未变，重启中转会结束已有房间。

---

### 🇺🇸 English Changelog

#### Creating and joining chats

- The browser preloads the Worker and WASM when the page opens. After you click Create or Join, the client fetches server limits while WASM finishes loading. Preloading does not create a room, generate session keys or open a WebSocket.
- Room creation and WebSocket setup now run in parallel. The client waits for a validated ticket before binding the room. If the early connection expires, the client reconnects with the same ticket without creating a second room.
- Browser performance tools show local timings prefixed with `pianyu:`. These entries stay in the page and Worker, contain no invitation links, keys or messages, and are never uploaded.

#### Build and deployment

- The build optimizes WASM with Binaryen and precompresses hashed JS, CSS and WASM assets with Brotli. The release includes checksums for both representations in `web/SHA256SUMS`.
- The Nginx example enables HTTP/2, Gzip and one year of caching for hashed assets. HTML, invitation pages, API responses and errors retain `no-store`. Enable `brotli_static` after installing and loading the static Brotli module.

#### Upgrading from v0.3.0

Keep your existing `relay.env` and deploy the complete `web/` directory from the matching archive. Preserve your domain, certificate paths and document root when merging the Nginx example. Run `nginx -t` before reloading. The relay protocol is unchanged. Restarting the relay ends active rooms.

## v0.3.0

### 🇨🇳 中文更新日志

#### 界面与聊天

- 支持简体中文和英文。默认按浏览器的语言偏好选择，均不匹配时使用英文。顶栏可手动切换，也可恢复跟随浏览器。
- 切换语言无需刷新页面，当前连接、消息、草稿和倒计时都会保留。浏览器仅保存手动选择的语言偏好。

#### 部署与配置

- Linux x86-64 发布包新增 `nginx.conf.example`。中英文 README 优先介绍成品部署，无需在服务器编译。Nginx 站点根目录指向解压后的 `web/`。
- 首次部署时将 `relay.env.example` 复制为 `relay.env`，按需编辑后运行 `./ephemeral-relay --config relay.env`。环境变量优先于文件配置，原有的纯环境变量启动方式仍可用。
- 中转默认按请求的协议、主机和端口校验网页来源。同机 HTTPS Nginx 按示例设置 `TRUSTED_PROXY=127.0.0.1` 即可。若要限定单一来源，可显式设置 `FRONTEND_ORIGIN`。
- 新增共享模式（默认 `shared`）和独占模式（`dedicated`）。中转根据 CPU、内存、系统配额和配置的出站带宽计算容量，并按运行负载调整附件传输策略。

#### 从 v0.2.0 升级

保留自己的配置，检查 `FRONTEND_ORIGIN` 和带宽覆盖项。共享模式下，5 Mbps 线路的默认出站预算为 3000 kbps。若旧配置指定了 `RELAY_BULK_KBPS=3500`，请删除该覆盖项或调整预算，否则中转可能无法启动。重启会结束现有会话。

---

### 🇺🇸 English Changelog

#### Interface and chat

- The interface supports Simplified Chinese and English. It follows browser preferences by default and falls back to English. Use the top bar to select a language or restore the browser default.
- Switching languages keeps the connection, messages, draft and countdown intact without reloading. Only the manual language preference is saved locally.

#### Deployment and configuration

- The Linux x86-64 archive now includes `nginx.conf.example`. Both READMEs start with prebuilt deployment instructions. No server-side compilation is required. Point the Nginx document root at the extracted `web/` directory.
- Copy `relay.env.example` to `relay.env`, edit it once and start the relay with `./ephemeral-relay --config relay.env`. Environment variables override file settings. Environment-only startup still works.
- The relay checks the browser origin against the request scheme, host and port by default. With the bundled same-host HTTPS Nginx example, set `TRUSTED_PROXY=127.0.0.1`. Set `FRONTEND_ORIGIN` to restrict access to one origin.
- New `shared` (default) and `dedicated` modes size the relay using CPU, memory, system quotas and configured uplink speed. Attachment transfer settings adapt to runtime load.

#### Upgrading from v0.2.0

Keep your configuration and review `FRONTEND_ORIGIN` and bandwidth overrides. In shared mode, a 5 Mbps uplink defaults to a 3000 kbps egress budget. An old `RELAY_BULK_KBPS=3500` override can prevent startup. Remove it or adjust the budget. Restarting the relay ends active sessions.

[完整变更 / Full changelog](https://github.com/Irreplaceable11/ephemeral-chat/compare/v0.2.0...v0.3.0)

## v0.2.0

### 🇨🇳 中文更新日志

#### 新增功能

- 建立会话、断线重连和双棘轮换链时，客户端结合 X25519 与 ML-KEM-768 协商密钥。消息和附件继续使用 AES-256-GCM 加密。
- 每条新链的首帧携带额外的密钥材料。客户端会预留相应空间，并按实际加密帧大小计算附件传输限速。

#### 安全性改进

- 客户端拒绝旧版握手，防止回退到仅使用经典密钥交换的协议。
- 新增旧协议拒绝、密文篡改和帧大小边界测试，并用独立的 Python 实现逐帧核对浏览器 WASM 的输出。

#### 兼容性变更

- **双方均需升级。** 新旧客户端无法互通。请双方刷新页面加载新版，再重新创建房间。

> **仅供测试。** 该混合协议尚未经过独立安全审计。

---

### 🇺🇸 English Changelog

#### Features

- Clients now combine X25519 and ML-KEM-768 for hybrid post-quantum key establishment during session setup, reconnection and Double Ratchet key changes. Messages and attachments still use AES-256-GCM.
- The first frame of each new chain carries extra key material. Clients reserve space for it and use the actual encrypted frame size to rate-limit attachment transfers.

#### Security Improvements

- Clients reject legacy handshakes to prevent a downgrade to classical-only key exchange.
- New tests cover legacy handshake rejection, ciphertext tampering and frame size limits. An independent Python implementation verifies the browser WASM output frame by frame.

#### Breaking Changes

- **Both peers must upgrade.** Older clients cannot communicate with this version. Both peers should reload the page to get the updated client, then start a new room.

> **For testing only.** This hybrid protocol has not undergone an independent security audit.

[完整变更 / Full changelog](https://github.com/Irreplaceable11/ephemeral-chat/compare/v0.1.1...v0.2.0)

## v0.1.1

- 修复会话安全码的格式化问题。客户端按固定的两字节分组显示核对码，并更新了浏览器使用的 WASM。
- 提供 Linux x86-64 中转程序、网页客户端和 SHA-256 校验文件。

Updated the browser WASM to format verification codes in fixed two-byte groups. The Linux x86-64 package includes the relay and web client, with a separate SHA-256 checksum file.

[完整变更 / Full changelog](https://github.com/Irreplaceable11/ephemeral-chat/compare/v0.1.0...v0.1.1)
