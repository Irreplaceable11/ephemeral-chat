<!-- understanding-layer:v2 {"id": "ephemeral-chat", "name": "双人临时聊天", "language": "zh", "files": {".gitignore": "b93056bbfa9cd64c2335163b0b2b09477cb6bd8b20268f13c088395c27fa94fe", "README.md": "277e456b03f5b43369ef7c95bddd49819a9c19834a2fa83be36511614c60d6e7", "check.sh": "49aa2a870085418689703053248d762d36e88889418bb272d11beb14cfe65ec0", "crypto/Cargo.lock": "d2394a205feffd0019653a0f017051330f8aa831c1342cf2fa59f4a1c3d4474b", "crypto/Cargo.toml": "2ef7295e99d56017eef48f0d82a8bff7e5f361e4f369ee465b736907fea24415", "crypto/README.md": "b8f6791976febabb24f88265c46b0ced468d2377c1642f7291430592e587883f", "crypto/build.sh": "e938c26b50b3cb3ecb8d502ad8828584b2c40139ce64c37f4982241a6b577781", "crypto/reference.json": "97444e5ed54fc738bc9da085567cded037850e7a1ba5aee5e2efbc981fef73a3", "crypto/reference.py": "023b1301b713e5ff6af439166e5c69cbd932e830df7f4c12711660fafe8b95c3", "crypto/src/lib.rs": "0366b92d8311d214bb25052df0212fac039721b2c42efa28d55c89ec90299ae5", "crypto/src/ratchet.rs": "f8c9af80c0956e03632da549627b5e03bb43b9f5c405eddfc3603830a28e4b29", "crypto/src/tests.rs": "3c89133bab5903ef1980cfc862ba61f93c94c03851ebfd76e2cfa0436d7918e5", "crypto/test-wasm.mjs": "e366d3a6d0532415f62bb786b99968ca490ae6a992e5d7802b3959bddd69348e", "server/.gitignore": "306fd52e74fca6746e12acc750f232de15e71da917756a1270d74c91f5eb7368", "server/Cargo.lock": "de48ba103783a35e62d362ed99ba29fe585cc3bd72c356ac33ff2ca4363a57ad", "server/Cargo.toml": "6062fc353c00ad7fd67ebfe46d716c1709798e98439ef2dc6752c488e8001c82", "server/src/main.rs": "e7c7b15d97380b6fd49c59810a3f246cf8d116d1174876e619e5fe52e6a88f18", "server/src/room.rs": "9127562bd1c8c54a92001ea83228efaa4c4933eaf960dadf9561e0c3da209715", "server/src/socket.rs": "a446f2f07dda1f37af1119125af3408f7c702a82d556d04755dbe4877d67d1eb", "server/src/tests.rs": "ddc82a2eff9bb42e7f9fd45b1f95e9b636487b69e94f235eabd4c8dc02d25330", "web/index.html": "2d71c88d11549cc33860002162cbd952496f9cd2f98e665b42328ec8d3872062", "web/integrity.mjs": "154f93473ccf46fdb75458dba39ae1d8d1560d147f7d19b25abd77d7321bb6a0", "web/package-lock.json": "73f057e33fa554872ff7d88338699d6e57ee103a47e053632b50819aabe22780", "web/package.json": "69803658a4c6c9ddb34e1d6c4af12ef4118079f6dd1da6224f939d058601bc76", "web/src/App.vue": "39295dd66f408b16bf9100df095dd5dcd27cc00349eb732d7a0032cbeea23b5b", "web/src/components/Conversation.vue": "ee773b1d9687b10dfb8952ea8b05880740d21be43dd25dd3057c8f3cbb071ea5", "web/src/components/Duo.vue": "deleted", "web/src/components/Sheet.vue": "1e67b32c3107420eb03a090ffd43a09478816201b80960f75ce85c960d75ee35", "web/src/main.ts": "82a9b44f8b91521a398b53d807d57f08be9d31dfec93395e096f9467d960d3c4", "web/src/session/images.ts": "e123d3ef3580fb05a0c24401454a5c65efb25bed7e77840b8d7ebb362dd1b507", "web/src/session/lifecycle.ts": "4280e29e495154b1ae9553954cc336b3a1879274dd4c907be209c6afee0930de", "web/src/session/useRoom.ts": "2cd26fbefdea6f461be432e916b66db85ffb68db16adbde7c09213ba8b1301ae", "web/src/shared.ts": "a391f42c95b7c5b8cf67812049209bc631dd492bf719c146d8fd565d28bb0059", "web/src/style.css": "0a47ff9a54f35a42583f86ebad743baa87b87247dc3f12bcfdc337e00e84719f", "web/src/worker/index.ts": "af2ddc9ed8d34411ad82a7423e5da4d4fc0403bfe74735147ebda4595f313906", "web/src/worker/pkg/room_crypto.d.ts": "1b7ebef448b6fde706f22700dedee390de03e27e829f28724c01586ee1e236b3", "web/src/worker/pkg/room_crypto.js": "ff9bf3c064a4bee15d9739a5fd81fda3e162222047d9511d12bfbf45e97d63ba", "web/src/worker/pkg/room_crypto_bg.wasm": "a2c424b6c30efbb06b2e3148850203b9cf1b5042b31c5bffb391ce60262712e4", "web/src/worker/pkg/room_crypto_bg.wasm.d.ts": "949187290df10ad520f6c7d3a687eb72afaf01d4da48e8ebb60654c951a96f54", "web/src/worker/protocol.ts": "6b99fa296f83092e3646d44642d9dc50feea75b04bd505d43394f833cf21c451", "web/src/worker/transfer.ts": "c9af8d9d4ccb044ea826c151bbf9d4ea23249e26a91f9accacb17c61d5bd2bf7", "web/src/worker/wire.ts": "b9f67553716103e01c1b2e0ef027a1081b4ffa09f056e168e0051977eb7c7a52", "web/test/browser.mjs": "702c65bc662ce953735ba07c8a9b0b787497aba3750c74c541d01fb08b528c26", "web/test/transfer.test.mjs": "6609afbc3a9dc918acef43fc72b2ba473acae993c8300a0b9d0aef907f835f3c", "web/tsconfig.json": "b595124cafe671fe83effee3ced787d44fd69c9d04c3a2c98a2d0f10c554ade3", "web/vite.config.ts": "f0f80a38a6e44380752674669ee84debbc7f9c1bda8c8c0757d29bae5c0af0ed", "web/src/components/Landing.vue": "0b1a5b45777d47a3a50f4d477ad8c33a18f6b581c1d5f07a9a5cde6df8b16979", "web/src/components/LandingBubbles.vue": "a216388efd3c51049299355c8494b45c62198f5fbb24106c415cbc2e0876f2d4", "web/src/components/LandingRings.vue": "06b1747b5791543f43ccb38c815a134fb6a81210274945ff254f87281a4e29ea", "web/src/components/ThemePicker.vue": "04d12f0e04128c45dcb3741503a6d2f2222e26b81bc7f9671c155e0e88843a8a", "web/src/components/conversation.css": "410b384aed9e7dc2430cfdb998115961cdb65699d12a37fd0719dfb5534cc694"}, "aliases": ["片语", "临时聊天", "v2.2"], "issues": [], "assumptions": [{"text": "手机后台和内存预算沿用规范初值", "risk": "实际冻结、回收或照片解码可能导致会话中断。", "status": "open"}, {"text": "生产代理和目标机未实测", "risk": "日志脱敏、容量和慢连接清场需在部署环境验证。", "status": "open"}, {"text": "自定义协议尚未独立审计", "risk": "固定向量和联调未覆盖全部状态与实现风险。", "status": "open"}, {"text": "完整邀请仅交给目标对象。", "risk": "链接被转发或截获后，其他持有者可先加入。", "status": "open"}, {"text": "对方浏览器允许后台 Worker 继续执行。", "risk": "真实手机冻结页面时回执可能延迟，尚未真机验证。", "status": "open"}, {"text": "桌面 Chrome 视口模拟用于验证布局。", "risk": "真实手机浏览器的软键盘、主题切换及动画性能仍需测试。", "status": "open"}]} -->
# 双人临时聊天

## 验收目标

<!-- understanding-layer:goal -->
双人临时聊天支持系统、浅色和深色外观，切换时保持当前加密会话与消息状态。
<!-- understanding-layer:end-goal -->

## 现在怎么跑

默认跟随系统，可在当前页面手动指定浅色或深色。宽度达到 1024 像素时显示左侧会话详情，窄屏提供详情弹窗。自动加密入房、四种消息状态、附件和销毁行为保持不变。

## 未决风险

- **[未决]** 手机后台和内存预算沿用规范初值 — 实际冻结、回收或照片解码可能导致会话中断。
- **[未决]** 生产代理和目标机未实测 — 日志脱敏、容量和慢连接清场需在部署环境验证。
- **[未决]** 自定义协议尚未独立审计 — 固定向量和联调未覆盖全部状态与实现风险。
- **[未决]** 完整邀请仅交给目标对象。 — 链接被转发或截获后，其他持有者可先加入。
- **[未决]** 对方浏览器允许后台 Worker 继续执行。 — 真实手机冻结页面时回执可能延迟，尚未真机验证。
- **[未决]** 桌面 Chrome 视口模拟用于验证布局。 — 真实手机浏览器的软键盘、主题切换及动画性能仍需测试。

## 变更历史

<!-- understanding-layer:history -->
<a id="change-adaptive-themes"></a>
<!-- understanding-layer:change adaptive-themes 2c110c8d1f43ca91020bf5109f34c497777fdf65ea48cf57894f634ebbe73917 -->
### 2026-12-15 · 整合 A 双气泡、C 双环和 B 桌面侧栏，增加顶栏主题选择。

浅色和深色保留各自的视觉设计，主题只更新页面样式，不参与连接和密钥管理。遵循仅内存保存的约定。

**关联代码版本** files sha256:89d79bf5457a

**当时的验收目标**

双人临时聊天支持系统、浅色和深色外观，切换时保持当前加密会话与消息状态。

**这次变更后的行为**

默认跟随系统，可在当前页面手动指定浅色或深色。宽度达到 1024 像素时显示左侧会话详情，窄屏提供详情弹窗。自动加密入房、四种消息状态、附件和销毁行为保持不变。

**行为变化**

| 场景 | 之前 | 现在 | 证据状态 |
| --- | --- | --- | --- |
| 双主题六视口及会话切换 | 仅有固定浅色页面，未提供外观选择。 | 六种视口下两套首页均无横向溢出，创建按钮可见。系统切换和手动选择生效，聊天切换保留 Worker、倒计时、消息和草稿。双端回执、文件、图片、续连和销毁回归通过。 | 已实测 |

**假设与风险**

- **[未决]** 桌面 Chrome 视口模拟用于验证布局。 — 真实手机浏览器的软键盘、主题切换及动画性能仍需测试。

**验证依据**

- **已实测 · 双主题六视口及会话切换**
  - run `4684841b3651`
  - **方法** bash check.sh --browser
  - **被测版本** files sha256:89d79bf5457a
  - 运行输出摘录

        PASS record 0 HKDF, HMAC, AES-GCM, frame, tag and direction
        PASS record 1 HKDF, HMAC, AES-GCM, frame, tag and direction
            Finished `test` profile [unoptimized + debuginfo] target(s) in 0.48s
             Running unittests src\main.rs (server\target\debug\deps\ephemeral_relay-50bb2c1b66bafe2d.exe)

        running 9 tests
        test tests::strict_control_fields_and_trusted_forwarding ... ok
        test tests::slow_peer_disconnects_and_grace_expires ... ok
        test tests::invitation_boundary_and_replacement_deadline ... ok
        test tests::both_offline_rotate_once_and_reject_stale_traffic ... ok
        test tests::waiting_grace_busy_join_and_heartbeat_timeout ... ok
        test tests::excessive_epoch_changes_terminate_room ... ok
        test tests::bad_proofs_and_join_race ... ok
        test tests::websocket_roundtrip ... ok
        test tests::last_three_seconds_cannot_extend_chat ... ok

        test result: ok. 9 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.03s

            Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.24s
           C
        [… 省略 2144 字符 …]
        asm  199.61 kB │ gzip: 90.01 kB
        dist/assets/index-Cgub1R27.css             19.34 kB │ gzip:  5.18 kB
        dist/assets/index-BkNLp4QB.js             138.66 kB │ gzip: 53.83 kB

        ✓ built in 258ms
        410.html: OK
        assets/index-BkNLp4QB.js: OK
        assets/index-Cgub1R27.css: OK
        assets/index-myRxhSTw.js: OK
        assets/room_crypto_bg-BYlxeumb.wasm: OK
        index.html: OK

        > ephemeral-chat@0.1.0 e2e
        > node test/browser.mjs

        PASS both home themes fit six viewports with visible create button
        PASS invitation, 410, automatic entry and delayed peer READY
        PASS system and manual themes preserve Worker, messages, countdown and draft
        PASS sent before receipt, delivered while covered, plaintext only after resume
        PASS text, receipts and viewport widths
        PASS three-chunk attachment verified byte-for-byte
        PASS PNG re-encoding, transfer and preview
        PASS missing receipt becomes unknown without resending
        PASS two automatic resumes and new encrypted text
        PASS destruction and CSP
        PASS failed resume authentication closes both sessions


<a id="change-delivery-states"></a>
<!-- understanding-layer:change delivery-states 118675c1f1d96811496a02da1daa0e4f7aed469c09c114328b6ab6f8aaaec605 -->
### 2026-12-15 · 区分已发送和已送达，隐藏页面的 Worker 验证文字后立即回执

原先等待界面复核才发回执，容易让发送者以为发送卡住。

**关联代码版本** files sha256:03a1319ee139

**当时的验收目标**

一次性邀请自动加密入房。准确区分文字提交、送达和断线未确认，不披露阅读状态。

**这次变更后的行为**

自动加密就绪后允许收发。文字从正在发送转为已发送，收到加密回执后显示已送达。隐藏期间只缓冲界面内容，回执不等页面可见。断线未确认标记状态未知，不重发。附件仍等完整验证回执。

**行为变化**

| 场景 | 之前 | 现在 | 证据状态 |
| --- | --- | --- | --- |
| 文字回执与隐藏断线回归 | 页面隐藏时延迟发送回执，发送者一直看到正在发送。 | 桌面双端实测，延迟回执显示已发送，模拟隐藏期间收到已送达，恢复后才显示明文，断线缺回执显示状态未知且不重复发送。 | 已实测 |

**假设与风险**

- **[未决]** 对方浏览器允许后台 Worker 继续执行。 — 真实手机冻结页面时回执可能延迟，尚未真机验证。

**验证依据**

- **已实测 · 文字回执与隐藏断线回归**
  - run `0c21ef4e03e6`
  - **方法** bash check.sh --browser
  - **被测版本** files sha256:03a1319ee139
  - 运行输出摘录

        PASS record 0 HKDF, HMAC, AES-GCM, frame, tag and direction
        PASS record 1 HKDF, HMAC, AES-GCM, frame, tag and direction
            Finished `test` profile [unoptimized + debuginfo] target(s) in 0.22s
             Running unittests src\main.rs (server\target\debug\deps\ephemeral_relay-50bb2c1b66bafe2d.exe)

        running 9 tests
        test tests::strict_control_fields_and_trusted_forwarding ... ok
        test tests::slow_peer_disconnects_and_grace_expires ... ok
        test tests::waiting_grace_busy_join_and_heartbeat_timeout ... ok
        test tests::invitation_boundary_and_replacement_deadline ... ok
        test tests::both_offline_rotate_once_and_reject_stale_traffic ... ok
        test tests::excessive_epoch_changes_terminate_room ... ok
        test tests::bad_proofs_and_join_race ... ok
        test tests::websocket_roundtrip ... ok
        test tests::last_three_seconds_cannot_extend_chat ... ok

        test result: ok. 9 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.03s

            Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.19s
            
        [… 省略 1641 字符 …]
        l                             0.44 kB │ gzip:  0.31 kB
        dist/assets/index-myRxhSTw.js              28.18 kB
        dist/assets/room_crypto_bg-BYlxeumb.wasm  199.61 kB │ gzip: 90.01 kB
        dist/assets/index-Dk7uV8ug.css              9.36 kB │ gzip:  3.02 kB
        dist/assets/index-C-bxHVLI.js             128.94 kB │ gzip: 50.52 kB

        ✓ built in 237ms
        410.html: OK
        assets/index-C-bxHVLI.js: OK
        assets/index-Dk7uV8ug.css: OK
        assets/index-myRxhSTw.js: OK
        assets/room_crypto_bg-BYlxeumb.wasm: OK
        index.html: OK

        > ephemeral-chat@0.1.0 e2e
        > node test/browser.mjs

        PASS invitation, 410, automatic entry and delayed peer READY
        PASS sent before receipt, delivered while covered, plaintext only after resume
        PASS text, receipts and viewport widths
        PASS three-chunk attachment verified byte-for-byte
        PASS PNG re-encoding, transfer and preview
        PASS missing receipt becomes unknown without resending
        PASS two automatic resumes and new encrypted text
        PASS destruction and CSP
        PASS failed resume authentication closes both sessions


<a id="change-automatic-entry"></a>
<!-- understanding-layer:change automatic-entry 5f2389e41b88952a451dc85991b19311cb6d53f0231f05bb3f5acdfa534ec342 -->
### 2026-12-15 · 取消人工安全码核对，续连认证失败时关闭会话

简化链接分享后的加入流程。去掉人工核对后，续连失败不能再依赖人工核对来认证降级连接。

**关联代码版本** files sha256:2986b272c97d

**当时的验收目标**

持有一次性邀请的用户点击加入后自动建立加密连接，双向就绪后方可收发。

**这次变更后的行为**

双方自动完成 CONFIRM 和 READY，进入聊天后清除邀请密钥，仅以续连密钥认证下一代。正常断线自动恢复，认证失败结束房间。持有链接不能证明现实身份。

**行为变化**

| 场景 | 之前 | 现在 | 证据状态 |
| --- | --- | --- | --- |
| 自动入房与续连认证 | 两端需人工核对八组安全码，续连认证失败时重新核对。 | 加入后直接建立加密连接。延迟对端 READY 时输入仍锁定，两次正常续连通过，篡改续连握手后双方结束。 | 已实测 |

**假设与风险**

- **[未决]** 完整邀请仅交给目标对象。 — 链接被转发或截获后，其他持有者可先加入。

**验证依据**

- **已实测 · 自动入房与续连认证**
  - run `37f74d3d6d84`
  - **方法** bash check.sh --browser
  - **被测版本** files sha256:2986b272c97d
  - 运行输出摘录

        PASS record 0 HKDF, HMAC, AES-GCM, frame, tag and direction
        PASS record 1 HKDF, HMAC, AES-GCM, frame, tag and direction
            Finished `test` profile [unoptimized + debuginfo] target(s) in 0.23s
             Running unittests src\main.rs (server\target\debug\deps\ephemeral_relay-50bb2c1b66bafe2d.exe)

        running 9 tests
        test tests::strict_control_fields_and_trusted_forwarding ... ok
        test tests::waiting_grace_busy_join_and_heartbeat_timeout ... ok
        test tests::slow_peer_disconnects_and_grace_expires ... ok
        test tests::invitation_boundary_and_replacement_deadline ... ok
        test tests::both_offline_rotate_once_and_reject_stale_traffic ... ok
        test tests::bad_proofs_and_join_race ... ok
        test tests::excessive_epoch_changes_terminate_room ... ok
        test tests::websocket_roundtrip ... ok
        test tests::last_three_seconds_cannot_extend_chat ... ok

        test result: ok. 9 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.03s

            Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.18s
            
        [… 省略 1509 字符 …]
        nt environment for production...
        transforming...
        ✓ 1765 modules transformed.
        rendering chunks...
        computing gzip size...
        dist/index.html                             0.44 kB │ gzip:  0.31 kB
        dist/assets/index-Cm16QsCU.js              28.26 kB
        dist/assets/room_crypto_bg-BYlxeumb.wasm  199.61 kB │ gzip: 90.01 kB
        dist/assets/index-Dk7uV8ug.css              9.36 kB │ gzip:  3.02 kB
        dist/assets/index-Dbt2O2ET.js             128.62 kB │ gzip: 50.37 kB

        ✓ built in 242ms
        410.html: OK
        assets/index-Cm16QsCU.js: OK
        assets/index-Dbt2O2ET.js: OK
        assets/index-Dk7uV8ug.css: OK
        assets/room_crypto_bg-BYlxeumb.wasm: OK
        index.html: OK

        > ephemeral-chat@0.1.0 e2e
        > node test/browser.mjs

        PASS invitation, 410, automatic entry and delayed peer READY
        PASS text, receipts and viewport widths
        PASS three-chunk attachment verified byte-for-byte
        PASS PNG re-encoding, transfer and preview
        PASS two automatic resumes and new encrypted text
        PASS destruction and CSP
        PASS failed resume authentication closes both sessions


<a id="change-v22-local"></a>
<!-- understanding-layer:change v22-local 2194aa38fea04f0eec76e94023cfb400ab2f37bbd9ee07c39fe566ead45ca9d0 -->
### 2026-12-15 · 实现 v2.2 本地联调版并跑通两个独立浏览器上下文

从规范和记录向量建立可运行的端到端验证环境。中转负责席位和截止，Worker 负责密钥与业务门控。

**关联代码版本** files sha256:aa1af9c2dd66

**当时的验收目标**

电脑和手机共用一次性邀请，在双向核对后实时传输文字和附件，到期或主动结束后不恢复。

**这次变更后的行为**

Vue 3 响应式页面配合 Rust 中转和 WASM 密码模块。已接通双阶段时限、人工核对、自动续连和失败降级、回执、文件分块、图片处理和销毁。仅供本地测试。

**行为变化**

| 场景 | 之前 | 现在 | 证据状态 |
| --- | --- | --- | --- |
| 双端核对、收发和断线 | 仓库内仅有设计文档和记录测试向量。 | 双端安全码一致，邀请复用返回 410。单方确认后断线需重新核对，双向确认后两次自动续连可继续通信。文件逐字节一致，PNG 可预览，结束后两端关闭。 | 已实测 |

**假设与风险**

- **[未决]** 手机后台和内存预算沿用规范初值 — 实际冻结、回收或照片解码可能导致会话中断。
- **[未决]** 生产代理和目标机未实测 — 日志脱敏、容量和慢连接清场需在部署环境验证。
- **[未决]** 自定义协议尚未独立审计 — 固定向量和联调未覆盖全部状态与实现风险。

**验证依据**

- **已实测 · v2.2 本地构建与双端回归**
  - run `ce8e60229bce`
  - **方法** bash check.sh --browser
  - **被测版本** files sha256:aa1af9c2dd66
  - 运行输出摘录

        PASS record 0 HKDF, HMAC, AES-GCM, frame, tag and direction
        PASS record 1 HKDF, HMAC, AES-GCM, frame, tag and direction
            Finished `test` profile [unoptimized + debuginfo] target(s) in 0.14s
             Running unittests src\main.rs (server\target\debug\deps\ephemeral_relay-50bb2c1b66bafe2d.exe)

        running 9 tests
        test tests::strict_control_fields_and_trusted_forwarding ... ok
        test tests::invitation_boundary_and_replacement_deadline ... ok
        test tests::waiting_grace_busy_join_and_heartbeat_timeout ... ok
        test tests::slow_peer_disconnects_and_grace_expires ... ok
        test tests::both_offline_rotate_once_and_reject_stale_traffic ... ok
        test tests::bad_proofs_and_join_race ... ok
        test tests::excessive_epoch_changes_terminate_room ... ok
        test tests::websocket_roundtrip ... ok
        test tests::last_three_seconds_cannot_extend_chat ... ok

        test result: ok. 9 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.03s

            Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.18s
            
        [… 省略 1507 字符 …]
        ent environment for production...
        transforming...
        ✓ 1765 modules transformed.
        rendering chunks...
        computing gzip size...
        dist/index.html                             0.44 kB │ gzip:  0.31 kB
        dist/assets/index-cYxeBCY4.js              28.79 kB
        dist/assets/room_crypto_bg-BYlxeumb.wasm  199.61 kB │ gzip: 90.01 kB
        dist/assets/index-COoyRjl1.css              9.83 kB │ gzip:  3.14 kB
        dist/assets/index-DIUSSvGc.js             130.27 kB │ gzip: 50.89 kB

        ✓ built in 252ms
        410.html: OK
        assets/index-COoyRjl1.css: OK
        assets/index-DIUSSvGc.js: OK
        assets/index-cYxeBCY4.js: OK
        assets/room_crypto_bg-BYlxeumb.wasm: OK
        index.html: OK

        > ephemeral-chat@0.1.0 e2e
        > node test/browser.mjs

        PASS one-sided confirmation falls back to fresh verification
        PASS invitation, 410, safety code and bilateral READY
        PASS text, receipts and viewport widths
        PASS three-chunk attachment verified byte-for-byte
        PASS PNG re-encoding, transfer and preview
        PASS two automatic resumes and new encrypted text
        PASS destruction and CSP

- **未验证 · 发布验收** 尚未在正式代理和真实手机上完成 T01–T37，也没有独立审计结论。
