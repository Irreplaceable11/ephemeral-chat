<!-- understanding-layer:v2 {"id": "relay-origin", "name": "中转来源校验与反向代理部署", "language": "zh", "files": {"README.md": "f2cd88a059b34bbfd95751313db61d2b392344ddd136ff50938e79eb83277f73", "README.zh-CN.md": "42c02c97dc294b41fb4a9c643816b957517f01e05d58d02f015be5a5ac670db3", "server/nginx.conf.example": "6faabbfbdf6a99ba084f508b858d8c3966bcc98f889cab4eee7381121e382399", "server/relay.env.example": "2627eb6bde40cd29f5471e7e544b7a4a196735edd6eaf49d9fd85ee062572269", "server/src/main.rs": "0b475a5fcd0f54b018479da083b0ebdcad5b58899a97d3768e1aaad4ede9f4de", "server/src/origin.rs": "f95e33b4b7fc5ed9590f50dfcaf07f620d06025f360452bc9ef33d9cb86becbd", "server/src/tests.rs": "dce5815a501e6abb79be0e4cfc1bfa4424e291e8664992cf8797dacaa30ac038"}, "aliases": [], "issues": [], "assumptions": [{"text": "示例使用同机单层 Nginx，限制对外主机名并覆盖转发头。", "risk": "实际生产证书、CDN 或多层代理的转发链未验证，需按真实拓扑配置。", "status": "open"}]} -->
# 中转来源校验与反向代理部署

## 验收目标

<!-- understanding-layer:goal -->
本地开发和同源 HTTPS 入口无需在中转重复填写域名，保留固定来源覆盖，并给部署者可操作的代理配置。
<!-- understanding-layer:end-goal -->

## 现在怎么跑

未指定 FRONTEND_ORIGIN 时按 Host、外部协议及端口核对唯一 Origin。直连 HTTP 仅限本机地址。HTTPS 反代需要配置 TRUSTED_PROXY 并覆盖转发头。显式来源取代自动匹配。Nginx 通过 HEAD 检查邀请并自行提供网页。

## 未决风险

- **[未决]** 示例使用同机单层 Nginx，限制对外主机名并覆盖转发头。 — 实际生产证书、CDN 或多层代理的转发链未验证，需按真实拓扑配置。

## 变更历史

<!-- understanding-layer:history -->
<a id="change-auto-same-origin"></a>
<!-- understanding-layer:change auto-same-origin 7101c306881f4d5ded256470b6059f81746275cb5150e01c984c3e481239afc8 -->
### 2026-12-17 · 建房和 WebSocket 握手默认检查同源，提供中英文部署指南及本机 Nginx 配置。

浏览器提交的 Origin 不能用来决定信任哪个站点。入口限制 Host，只有可信代理能声明外部协议和客户端地址。同源模式无须开放跨域响应。

**关联代码版本** git 8574e01+dirty files sha256:6d365662cb9b

**当时的验收目标**

本地开发和同源 HTTPS 入口无需在中转重复填写域名，保留固定来源覆盖，并给部署者可操作的代理配置。

**这次变更后的行为**

未指定 FRONTEND_ORIGIN 时按 Host、外部协议及端口核对唯一 Origin。直连 HTTP 仅限本机地址。HTTPS 反代需要配置 TRUSTED_PROXY 并覆盖转发头。显式来源取代自动匹配。Nginx 通过 HEAD 检查邀请并自行提供网页。

**行为变化**

| 场景 | 之前 | 现在 | 证据状态 |
| --- | --- | --- | --- |
| 访问来源 | 默认固定为 http://localhost:5173，线上需要重复配置域名。 | 本地双端测试、自动及手动来源回归通过。Ubuntu 上使用临时证书和本机测试端口验证 Nginx 示例，合法建房 200、升级 101、跨站均 403、无效邀请 410、中转不可用 503。 | 已实测 |

**假设与风险**

- **[未决]** 示例使用同机单层 Nginx，限制对外主机名并覆盖转发头。 — 实际生产证书、CDN 或多层代理的转发链未验证，需按真实拓扑配置。

**验证依据**

- **已实测 · 同源与固定来源回归、双端浏览器和 Nginx HTTPS 联调**
  - run `669d1e32ccbc`
  - **方法** bash check.sh --browser && wsl.exe -d Ubuntu-24.04 --exec bash -lc "bash server/target/test-nginx.sh"
  - **被测版本** git 8574e01+dirty files sha256:6d365662cb9b
  - 运行输出摘录

        PASS record 0 HKDF, HMAC, AES-GCM, frame, tag and direction
        PASS record 1 HKDF, HMAC, AES-GCM, frame, tag and direction
            Finished `test` profile [unoptimized + debuginfo] target(s) in 0.22s
             Running unittests src\main.rs (server\target\debug\deps\ephemeral_relay-c07c87ce65a644a3.exe)

        running 22 tests
        test adaptive::tests::measure_short_record_wait_separately_from_bulk ... ok
        test hardware::tests::quotas_and_capacity ... ok
        test tests::bandwidth_profiles_and_explicit_pins ... ok
        test adaptive::tests::sustained_pressure_and_stepwise_recovery ... ok
        test tests::explicit_origin_is_a_single_override_not_an_extra_origin ... ok
        test tests::reject_invalid_limits_and_honor_overrides ... ok
        test tests::automatic_origin_uses_public_host_and_only_trusted_scheme ... ok
        test tests::strict_control_fields_and_trusted_forwarding ... ok
        test tests::small_records_can_pass_saturated_bulk_traffic_on_another_socket ... ok
        test tests::overloaded_policy_preserves_room_and_recovers ... ok
        test tests::w
        [… 省略 3593 字符 …]
        preserve Worker, messages, countdown and draft
        PASS sent before receipt, delivered while covered, plaintext only after resume
        PASS text, receipts and viewport widths
        PASS three-chunk attachment verified byte-for-byte
        PASS PNG re-encoding, transfer and preview
        PASS image compression and transparency 3605 KiB -> 302.2 KiB
        PASS missing receipt becomes unknown without resending
        PASS two automatic resumes and new encrypted text
        PASS destruction and CSP
        PASS failed resume authentication closes both sessions
        HTTP 200 (expected 200)
        HTTP 200 (expected 200)
        HTTP 403 (expected 403)
        HTTP 200 (expected 200)
        HTTP 200 (expected 200)
        HTTP 410 (expected 410)
        HTTP 410 (expected 410)
        HTTP 403 (expected 403)
        HTTP 101 (expected 101)
        sec-websocket-protocol: room-limits-v1
        HTTP 503 (expected 503)
        ive: true, workers: 8, fixed_bulk: false, fixed_target: false, sockets: 5294, rooms: 5294, per_ip: 16, waiting: 20, buffer_mib: 330, total_kbps: 4500, bulk_kbps: 3500, file_mib: 10, image_mib: 2, target_kib: 400 }
