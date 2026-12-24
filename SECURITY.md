# 片语安全说明 · Pianyu security

[English](#before-you-chat) · [协议说明](crypto/README.md) · [部署指南](docs/guide.zh-CN.md)

## 使用片语前

消息和附件经过端到端加密。协议尚未经过独立安全评审。分享敏感内容前，请考虑站点、设备和邀请渠道是否可信。

- **信任谁。** 站点运营者提供网页和加密代码。端到端加密依赖双方拿到可信版本，并且设备和浏览器没有被控制。被替换的网页可以直接读取明文。自托管时请从独立可信的构建获取清单，[核对站点文件](docs/guide.zh-CN.md#验证站点)。一次核对只能验证当时取回的文件。
- **谁能加入。** 完整链接和二维码都包含邀请密钥。浏览器不会把 `#secret=…` 作为 HTTP 请求路径发送，网页加载后会移除它。聊天软件、剪贴板和扫码工具仍可能保留完整邀请。谁先用它加入，谁就占用唯一的客人位置。怀疑泄露时结束房间，换一条私密渠道重新邀请。
- **怎么核对。** 配对会自动完成。要确认聊天对象，在双方的「会话详情」中展开「核对安全码」，当面或用熟悉的电话逐组比对全部八组。不同就立即结束。重连后保留首次握手的安全码。安全码无法保证设备或网页可信。
- **谁能看到什么。** 中转处理连接地址、时间、房间标识、邀请路径中的随机值、流量方向、帧数和长度。正常客户端在发送前加密正文和附件。HTTPS 入口也能看到请求路径。两人同意尝试直连后，即使连接失败，对方也可能知道你的公网 IP，进而推测地区和运营商。使用 STUN 时，所联系的服务器也能看到来源地址和端口。
- **断网时结束。** 「本机已清理」只确认当前页面已结束会话。若结束通知未送达中转，对方仍可能看到聊天记录，直到对方也结束或房间超时。配对后，中转判定断线时开始计时，最多等待 5 分钟，且不会超过原会话截止时间。
- **结束后还剩什么。** 中转在内存中保存房间状态，重启即丢失。页面清理会话，但无法保证浏览器内存或临时文件被物理擦除。语言偏好可留在本地存储。截图、剪贴板、下载、浏览器历史和其他应用中的副本可能保留。片语不扫描附件。

## 报告安全问题

请登录 GitHub，使用[私密漏洞报告表单](https://github.com/Irreplaceable11/ephemeral-chat/security/advisories/new)联系维护者。请注明受影响的版本、浏览器或部署环境、复现步骤和影响。使用虚构数据举例，省略真实邀请、聊天内容、凭据和未经脱敏的日志。请勿在公开 Issue 中披露漏洞细节。

## Before you chat

Messages and attachments are end-to-end encrypted. The protocol has not undergone an independent security review. Before sharing sensitive information, consider whether you trust the site, the devices and the channel used to send the invitation.

- **Trust the site and both devices.** The operator supplies the page and encryption code. A modified page, browser or device could read plaintext. Self-hosters can [verify deployed files](docs/guide.md#verify-the-site) against a manifest from an independent trusted build. That check covers the files retrieved at that time.
- **Keep invitations private.** The link and QR code carry the same key. Browsers omit `#secret=…` from the HTTP request path and the page removes it on load. Other apps, QR readers and clipboards may keep a copy. Whoever joins first takes the guest slot. If the invitation leaks, end the room and share a new invitation privately.
- **Compare codes.** Pairing is automatic. Open **Chat details** → **Verify security code** on each device. Compare all eight groups in person or over a known phone number. End the chat on any mismatch. Reconnection keeps the first handshake’s code. Matching codes cannot vouch for a compromised page or device.
- **Expect metadata.** The relay handles IP addresses, timing, room identifiers, opaque invitation paths, traffic direction, frame counts and lengths. The standard clients encrypt content and attachments before sending. The HTTPS endpoint sees request paths. If both parties consent to a direct connection, even a failed attempt may reveal a public IP, approximate region and ISP to the peer. Each contacted STUN server sees a source address and port.
- **Ending while offline.** Local cleanup only confirms that this page has ended the session. If the relay never receives the end request, the other person may still see the chat until they end it or the room expires. After pairing, the relay waits up to five minutes from when it detects a disconnection, subject to the original room deadline.
- **Copies may survive.** A restart clears in-memory relay rooms. Clearing the page session cannot guarantee physical erasure of browser memory or temporary files. Language preferences can persist locally. Screenshots, clipboard entries, downloads, history and copies in other apps may remain. Pianyu does not scan attachments.

## Reporting security issues

Sign in to GitHub and use the [private vulnerability report form](https://github.com/Irreplaceable11/ephemeral-chat/security/advisories/new). Include the affected version, browser or deployment environment, steps to reproduce and impact. Use synthetic examples and omit live invitations, chat content, credentials and raw logs. Keep vulnerability details out of public issues.
