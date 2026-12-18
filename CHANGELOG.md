# 更新日志 · Changelog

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
