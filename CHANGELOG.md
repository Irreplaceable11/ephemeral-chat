# 更新日志 · Changelog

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
