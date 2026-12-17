# 更新日志 · Changelog

## v0.2.0

**升级提示**　新版与旧版客户端无法互通。请双方刷新到新版后重新创建房间。

- 建立会话、断线重连和双棘轮换链时，客户端结合 X25519 与 ML-KEM-768 协商密钥。消息和附件继续使用 AES-256-GCM 加密。
- 每条新链的首帧携带额外的密钥材料。客户端会预留相应空间，并按实际加密帧大小计算附件传输限速。
- 新增旧协议拒绝、密文篡改和帧大小边界测试，用独立 Python 实现逐帧核对浏览器 WASM 的输出。

该混合协议尚未经过独立安全审计，仅供测试。

**Upgrade required**　Both peers must reload the updated client and start a new room. Session setup, reconnection and ratchet key changes now combine X25519 and ML-KEM-768. This custom protocol has not undergone an independent security audit. Use test data only.

[完整变更 / Full changelog](https://github.com/Irreplaceable11/ephemeral-chat/compare/v0.1.1...v0.2.0)

## v0.1.1

- 修复会话安全码的格式化问题。客户端按固定的两字节分组显示核对码，并更新了浏览器使用的 WASM。
- 提供 Linux x86-64 中转程序、网页客户端和 SHA-256 校验文件。

Updated the browser WASM to format verification codes in fixed two-byte groups. The Linux x86-64 package includes the relay and web client, with a separate SHA-256 checksum file.

[完整变更 / Full changelog](https://github.com/Irreplaceable11/ephemeral-chat/compare/v0.1.0...v0.1.1)
