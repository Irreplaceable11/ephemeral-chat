# 片语使用与部署指南

[返回首页](../README.zh-CN.md) · [English](guide.md) · [Docker](#docker-compose-与-caddy) · [Linux 发布包](#使用-release-部署) · [本机试用](#本机试用) · [配置参考](#中转配置与部署)

片语是一个无需注册的双人网页聊天室。创建一次性邀请后，两人可以交换端到端加密的文字、图片和文件。Vue 3 客户端在 Web Worker 中调用 Rust/WASM 处理加密，Rust 中转仅在进程内维护房间状态。中转重启后，原房间无法恢复。

> **邀请与身份核对。** 请私下分享链接或二维码。拿到完整邀请的人都可能抢先加入，网页无法确认对方身份。可以通过熟悉的电话核对[会话安全码](../SECURITY.md#使用片语前)。协议尚未经过独立安全评审。

片语采用**混合后量子加密**。建立会话、断线重连和双棘轮换链时，客户端结合 X25519 和后量子密钥封装算法 ML-KEM-768 派生密钥。消息和附件使用 AES-256-GCM 加密。双方都需要更新客户端，旧版无法加入。详见[加密协议说明](../crypto/README.md)。

## Docker Compose 与 Caddy

首次从源码安装，按[首页三步](../README.zh-CN.md#三步部署)操作。使用支持 BuildKit 和 Buildx 的 Docker Engine 与 Compose v2。仓库已包含浏览器所需的 WASM。构建时要能访问基础镜像、npm 和 Rust 依赖源，主机无需另装开发工具链。

1. 为主机设置 DNS A 记录。只有公网 IPv6 也能访问这台主机时才添加 AAAA。使用独立域名，关闭 CDN 代理。若在路由器后面，将公网 TCP 80、443 转发到主机，并检查云安全组和主机防火墙。
2. 在 `.env` 设置 `DOMAIN=chat.example.org`，不带协议、路径或端口。可另起一行设置 `PUBLIC_BANDWIDTH_MBPS=5`，按实际上行带宽修改。更多中转参数需添加到 Compose 的 `relay.environment`，单独写进 `.env` 不会自动传入。
3. Caddy 和中转从同一镜像启动，通过 [Compose 共享网络](https://docs.docker.com/compose/how-tos/networking/)，只有 Caddy 发布 80、443。中转只监听并信任 `127.0.0.1`，由 Caddy 转发浏览器的域名、协议和来源地址。无需开放 8787 或 UDP 3478。[自动 HTTPS](https://caddyserver.com/docs/automatic-https) 的证书保存在 `caddy_data` 卷中，请保留项目目录名和卷，避免使用 `docker compose down -v`。

### 固定版本、升级与回滚

**源码部署。** 在干净的仓库中用 `git rev-parse HEAD` 记下当前提交。用 `git fetch --tags` 获取更新，执行 `git switch --detach <包含部署文件的标签或提交>`，再运行 `docker compose up -d --build`。回滚时切回记下的提交并重新构建。若需要保留完全相同的镜像，在升级前另存旧镜像标签，或使用下面的发布版。

在小型主机上，建议等会话结束后再编译，或选用预构建镜像。实测一台 2 核、2 GB 主机在编译 Rust 时触发了运行中中转的过载保护。即使旧容器还在运行，也可能暂时无法创建房间或发送新附件。

**预构建镜像。** 仅适用于附带独立 `compose.yaml` 且镜像已公开的 [Release](https://github.com/Irreplaceable11/ephemeral-chat/releases)。v0.5.0 没有这个文件。下载该文件到新目录，按首页填写 `.env`，运行 `docker compose up -d`。发布文件已固定同版本 GHCR 镜像，覆盖 Linux amd64 和 arm64。无需下载源码或在小机器上编译。

升级前等双方结束聊天。**重启中转会结束所有现有会话和等待中的邀请。** 保留 `.env`，备份当前 `compose.yaml` 和镜像摘要。将新版文件下载为 `compose.next.yaml`，核对变更后在原目录执行以下命令。回滚时用备份恢复原文件，再运行 `docker compose up -d`。

```bash
docker compose -f compose.next.yaml config --images
docker compose -f compose.next.yaml pull
cp compose.yaml compose.previous.yaml
cp compose.next.yaml compose.yaml
docker compose up -d
```

### 验证站点

先运行 `docker compose ps` 和 `curl -fsS https://chat.example.org/v1/limits`。用可信来源提供的同版本 `verify-deployment.sh` 和前端清单执行以下检查。发布包内是 `web/SHA256SUMS`，独立源码构建是 `web/dist/SHA256SUMS`。不要从待测网站下载基准，也不要用发布压缩包外层的校验文件代替前端清单。

```bash
bash verify-deployment.sh https://chat.example.org /path/to/web/SHA256SUMS
```

通过手机移动网络扫码加入，互发文字并确认两端回执。再次打开旧邀请应显示「邀请已失效」并返回 HTTP 410。结束后确认双方退出聊天。测试日志中应看不到邀请路径和消息。不要把真实邀请贴进命令行、工单或日志。

### 部署排障

| 现象 | 先检查什么 |
| --- | --- |
| 无法申请证书 | 查看 `docker compose logs --tail=80 web`，核实 A、AAAA、公网入站端口和端口占用。运营商 NAT 可能阻止入站。已有反向代理时可改用下方 Nginx 方案。 |
| 首页正常，建房返回 403 | 用配置的域名访问。检查是否又套了一层代理，避免改写 Host 或 Origin。保留共享网络和回环地址。 |
| 编译期间建房返回 429 | 检查 `/v1/limits` 的 `paused` 和中转日志中的 `Overloaded`。负载降低后，中转会[分级恢复](#运行时调节)。若没有过载，检查建房频率及等待房间数。 |
| 邀请返回 503 | 用 `docker compose logs --tail=80 relay` 检查中转进程和带宽配置。失效邀请通常返回 410。 |
| 镜像无法拉取 | 确认该版本有公开镜像。首次发布后维护者需核对 GHCR 包可见性。暂不可用时按首页从源码构建。 |

## 使用 Release 部署

Linux 独立部署包包含中转程序、编译好的网页和 Nginx 示例，无需 Docker、Node.js、npm、Rust 或 Cargo。以下示例由同机 Nginx 提供 HTTPS。

**1. 下载并校验。** 在服务器运行 `uname -m`。从 [GitHub Releases](https://github.com/Irreplaceable11/ephemeral-chat/releases) 下载对应架构的一个压缩包和同版本的 `SHA256SUMS`，放入空目录。跳过自动生成的 Source code。v0.6.0 起提供两种架构。

| `uname -m` | 选择的文件（以 v0.6.0 为例） |
| --- | --- |
| `x86_64` | `ephemeral-chat-v0.6.0-linux-amd64.tar.gz` |
| `aarch64` 或 `arm64` | `ephemeral-chat-v0.6.0-linux-arm64.tar.gz` |

用 GNU `sha256sum` 校验已下载的包。`--ignore-missing` 跳过另一架构的缺失文件。请确认输出中有你下载的文件名和 `OK`。如果曾下载 v0.6.0 的旧清单，校验 arm64 前请重新下载。

```bash
sha256sum --ignore-missing -c SHA256SUMS &&
  tar -xzf ephemeral-chat-v*-linux-*.tar.gz &&
  cd ephemeral-chat &&
  cp -n relay.env.example relay.env
```

**2. 编辑一次，按文件启动。** 打开 `relay.env`，取消 `TRUSTED_PROXY=127.0.0.1` 前的注释，按实际出站带宽调整 `PUBLIC_BANDWIDTH_MBPS`（示例为 5）。同机 Nginx 示例默认从请求校验域名，保留 `FRONTEND_ORIGIN` 的注释即可。以后每次在解压目录运行同一条命令。

```bash
./ephemeral-relay --config relay.env
```

> **已发布的 v0.2.0** 尚不支持 `--config`，也未附带 Nginx 示例。使用该版本时，还要在 `relay.env` 中启用 `FRONTEND_ORIGIN` 并填写实际 HTTPS 来源，例如 `https://chat.example.org`。仅对自己检查过的可信文件，在 Bash 中用 `(set -a; . ./relay.env && exec ./ephemeral-relay)` 代替上面的启动命令。可从[仓库下载 Nginx 示例](https://github.com/Irreplaceable11/ephemeral-chat/blob/HEAD/server/nginx.conf.example)。

**3. [配置 Nginx 并验证](#nginx-部署示例)。** 使用包内的 `nginx.conf.example`，把站点根目录指向解压后的 `web/`。只公开这个子目录，避免暴露配置和中转程序。

升级时解压到新目录，保留自己的 `relay.env`，对照新模板检查变更。重启中转会结束现有会话。

## 本机试用

以下步骤供从源码开发和预览时使用。准备 Node.js 24、npm、Rust 和 Cargo。仓库已包含浏览器使用的 WASM，只有修改密码模块时才需要按[构建说明](../crypto/README.md)重新编译。在仓库根目录打开两个终端。

**终端一**启动中转。

```bash
cd server
cargo run --locked
```

**终端二**安装依赖、构建并启动预览。

```bash
cd web
npm ci
npm run build
npm run preview
```

1. 在浏览器打开 [http://localhost:5173](http://localhost:5173)，点击「创建临时聊天」和「复制链接」。
2. 在同一台电脑的另一个窗口粘贴完整链接，点击「加入聊天」。等双方完成加密握手后，发送一条消息，观察发送端的「已送达」回执。
3. 点击「结束」，再确认「结束并销毁」。保持两端在线，确认双方都退出聊天。断网时只能确认本机清理完成，已另存的副本仍会保留。

开发时可在 `web/` 下运行 `npm run dev` 代替构建和预览。两种模式都占用 5173 端口。默认邀请指向 `localhost`，手机扫码会访问手机自身。跨设备测试请使用双方都能访问的 HTTPS 入口。

## 邀请与重连

| 阶段 | 实际行为 |
| --- | --- |
| 等待加入 | 从创建起最多等待 30 分钟。创建者掉线后最多有 180 秒重连，离线期间对方暂时无法加入。 |
| 配对成功 | 中转立即作废邀请，重新计时 30 分钟。双方自动完成加密确认后才能发送消息。 |
| 聊天中断线 | 保持原页面打开，回到前台后客户端会检查连接并自动重连。中转判定掉线后最多宽限 300 秒。两个阶段的宽限都不会延长原截止时间。 |
| 刷新或关闭 | 页面无法恢复原会话密钥。若已配对，需要重新创建邀请。 |

完整链接的 `#secret=…` 部分包含邀请密钥。[页面入口](../web/src/main.ts)读取后立即从地址栏移除它，因此从加入页地址栏复制的地址不完整。与 [v2.2 设计稿](临时聊天设计与开发-v2.2.md)中的人工核对流程不同，当前实现自动交换 `CONFIRM` 和 `READY`，后续使用续连密钥。

会话详情中可展开首次握手的安全码，通过电话或当面核对。两边不同请立即结束会话。重连后仍显示首次的码，聊天无需等待人工确认。

## 可选直连

进入房间时默认中转。服务端配置 `P2P_ENABLED=true` 且两端均支持时，点击「中转 · 直连」申请。双方同意后浏览器才建立 WebRTC 并按配置访问 STUN。即使连接失败，对方也可能获知你的公网 IP、大致地区及运营商。UDP 可能绕过 HTTP 代理。建议先核对安全码。无需麦克风或摄像头。

只有附件走可靠有序的 DataChannel，由 Worker 独立加密。支持双连接的设备会在首条直连可用后尝试建立第二条。显示「P2P ×2」时，同一文件的分片可以并行发送。旧客户端和第二条连接不可用时继续使用单连接。传输中丢失一路时，双方尝试通过剩余直连补齐密文，仍须通过整文件摘要校验。速度取决于网络条件。

文字、文字回执、信令和房间控制仍走 WebSocket。点击顶部 P2P 按钮即可关闭所有直连。隐藏页面、检测到换网或重连后需要重新授权。若直连整体中断，不会自动改走中转重发。请先与对方确认，再重新选取文件发送。超过中转上限须重新直连。

直连一次传一个附件，默认文件上限 100 MiB、处理后图片上限 15 MiB。接收时本页附件合计最多 100 MiB，请先保存并释放旧附件。浏览器可能使用临时存储保存 Blob。低内存设备建议降低上限。

### 开启直连和自建 STUN

直连和内置 STUN 默认都关闭。只需局域网直连时，设置 `P2P_ENABLED=true` 即可。跨网络使用时，STUN 可帮助浏览器发现公网映射。它不转发文件，也不能保证穿透所有网络。片语没有内置 TURN 或默认第三方 STUN。

下面的配置适用于自建 IPv4 STUN。先备份正在使用的 `relay.env`，按键更新以下各项，保留原来的代理和带宽配置。Release 包的模板是程序旁的 `relay.env.example`，源码模板见 [server/relay.env.example](https://github.com/Irreplaceable11/ephemeral-chat/blob/main/server/relay.env.example)。将 `chat.example.org` 换成能直接到达 STUN 主机的域名。

```ini
P2P_ENABLED=true
P2P_MAX_FILE_MIB=100
P2P_MAX_IMAGE_MIB=15
P2P_CONNECT_TIMEOUT_MS=8000
STUN_ENABLED=true
STUN_ADDR=0.0.0.0:3478
STUN_PUBLIC_URL=stun:chat.example.org:3478
```

- 上例采用默认直连上限。文件可设 1–100 MiB，处理后的图片可设 1–15 MiB，协商超时可设 3000–30000 毫秒。任一值越界或格式错误会关闭直连入口，中转仍可用。
- **自建和外部 STUN 同时使用**。如果自建服务器只有 IPv4，可保留上例所有设置，另加一行 `STUN_PUBLIC_URLS=stun:stun.cloudflare.com:3478`，让支持 IPv6 的设备也能通过 [Cloudflare STUN](https://developers.cloudflare.com/realtime/turn/) 发现 IPv6 地址。无需给自建服务器添加 AAAA 记录。
- **仅使用外部 STUN**。保留 `P2P_ENABLED=true`，设置 `STUN_ENABLED=false`，将 `STUN_PUBLIC_URL` 换成可信外部地址。本机无需开放 UDP 端口。

`STUN_PUBLIC_URLS` 已存在时，在同一行用英文逗号追加地址。与 `STUN_PUBLIC_URL` 合并去重后最多 4 个。双方可在授权前查看服务列表。授权后，即使自建服务正常，浏览器也可能联系所有列出的服务，各服务可见来源 IP 和端口。

### 保护公网 STUN 端口

内置 STUN 只处理 Binding 请求。每秒全局最多处理 256 个包，每个 IPv4 地址或 IPv6 /64 前缀最多 12 个包。伪造来源的 UDP 请求仍可能造成反射。先在网络边界配置源地址校验和限流，再在主机防火墙和云安全组允许 **UDP 3478** 入站。若主机位于 NAT 后，还需将该 UDP 端口映射到主机。无需修改 Nginx，TCP 8787 继续只监听本机。

使用 nftables 且 IPv4 回程路径对称时，可将下列规则合入现有持久化配置。它们只过滤发往 UDP 3478 的流量，不会替你开放端口。多网卡或非对称路由环境请先核对[反向路径检查](https://netfilter.org/projects/nftables/manpage.html)，以免丢弃正常流量。

```nft
table ip pianyu_stun {
    chain incoming {
        type filter hook input priority -5; policy accept;
        iifname != "lo" udp dport 3478 fib saddr . iif oif missing counter drop
        iifname != "lo" udp dport 3478 limit rate over 256/second burst 256 packets counter drop
    }
}
```

将示例保存为 `pianyu-stun.nft`，用 `sudo nft -c -f pianyu-stun.nft` 检查语法。确认表名未占用后，可用 `sudo nft -f pianyu-stun.nft` 临时加载，执行 `sudo nft list table ip pianyu_stun` 查看丢包计数。不要清空已有规则。若无法防护公网监听，可改用可信外部 STUN。

### 应用配置并验证

**重启中转会结束现有房间。** 等会话结束后再操作。进程环境变量优先于配置文件。以下示例假设 systemd 服务名为 `ephemeral-chat.service`，启动参数包含 `--config relay.env`。手动部署时，在程序目录重新运行 `./ephemeral-relay --config relay.env` 即可，无需重建网页。

```sh
sudo systemctl restart ephemeral-chat.service
sudo systemctl is-active ephemeral-chat.service
sudo ss -lunp 'sport = :3478'
curl -fsS https://chat.example.org/v1/limits
```

1. 自建时确认 UDP 3478 由 `ephemeral-relay` 监听。上例的接口响应应包含 `p2pFile: 100`、`p2pImage: 15`、`p2pTimeout: 8000` 和 `stun: "stun:chat.example.org:3478"`。接口只说明已下发配置。
   同时使用上例的 Cloudflare 服务时，还应看到 `stunExtra: "stun:stun.cloudflare.com:3478"`。
2. 在外网使用 [coturn 的 STUN 客户端](https://manpages.debian.org/bookworm/coturn/turnutils_stunclient.1.en.html)执行 `turnutils_stunclient -p 3478 192.0.2.10`，将示例 IP 换成 STUN 域名解析出的公网 IPv4 地址。确认收到客户端的映射地址。
3. 用两个不同网络的设备刷新页面并进入新房间。保持双方页面在前台，核对安全码，依次点击「中转 · 直连」「请求直连」，对方点击「同意直连」。看到「P2P 直连」或「P2P ×2」后，传一个小文件并核对内容。关闭直连后确认文字仍能送达。

| 现象 | 排查方法 |
| --- | --- |
| 没有直连入口 | 检查两端版本、公开接口的 `p2pFile`、实际配置路径和环境变量。检查数值范围及服务日志。 |
| 接口有地址但没有映射 | 查看 `sudo journalctl -u ephemeral-chat.service -n 50 --no-pager`。绑定失败时聊天仍可用。核对端口占用、DNS、UDP 转发和两层防火墙。仅监听 IPv4 时避免发布不可达的 AAAA 记录。 |
| 已取得映射但协商超时 | 改用另一网络重试。受限 NAT 或 UDP 策略可能阻止直连。只有一条连接也能传输，直连不可用时可按中转上限重新发送。 |

回退时恢复备份并重启。若手动关闭，需同时设 `P2P_ENABLED=false` 和 `STUN_ENABLED=false`，删除公开地址配置，重启后撤销专用的 UDP 放行或转发规则。详见[协议和部署风险](https://github.com/Irreplaceable11/ephemeral-chat/blob/main/docs/p2p.md)及[本地测试记录](https://github.com/Irreplaceable11/ephemeral-chat/blob/main/docs/p2p-tests.md)。

## 消息与中转附件

双方接受传输后，网页会在前台自动申请保持屏幕常亮。完成或取消后自动释放，手动打开的常亮开关不受影响。若浏览器不支持或系统拒绝，请手动保持屏幕亮起。锁屏或切换到其他页面仍会关闭直连。

- **文字**每条最多 8 KiB，按 UTF-8 字节计。若 JSON 转义后超出单帧容量，会保留草稿并提示分条发送。Enter 发送，Shift + Enter 换行。记录超过 500 条或文字合计超过 2 MiB 时，页面会清理较早的记录。
- **普通文件**必须非空，默认最大 10 MiB。一次传输一个附件，对方可接收或拒绝。已接收附件在本页合计最多保留 50 MiB，空间不足时可先保存，再点击「释放附件」。
- **图片**支持静态 JPEG、PNG、WebP，原图最多 25 MiB、1200 万像素。浏览器将长边限制在 2048 像素内，按需降低质量或缩小尺寸，默认目标 400 KiB，处理后硬上限 2 MiB。较大的 PNG 可能转成 WebP，保留透明度。需要原始字节时请在普通文件限额内按文件发送。

「正在发送」表示本地正在处理消息，「已发送」表示浏览器 WebSocket 已接受消息。对方 Worker 解密、校验并将文字放入显示队列后会返回回执。附件要等整份文件通过 SHA-256 校验并返回完成回执。**「已送达」不代表已读或已保存。**

双方和中转均支持时，前台聊天中断线后仍可提交文字。自点击发送起最多等待 2 分钟，恢复加密连接后，页面会按顺序发送仍在聊天记录中的待发文字，并用原消息 ID 重新加密补发未确认的文字。对方会对重复 ID 再次回复回执，只显示一次。超时未尝试发送的文字显示「未发送」，已尝试但未确认的显示「状态未知」，请先与对方核实。只在原页面内存中保留待发内容，记录裁剪、页面回收或会话结束后无法补发。图片和文件不会自动重发。

新版连接每 10 秒发送心跳，连续 30 秒未收到有效回应时中转判定掉线。前台探活等待 5 秒，建连等待 10 秒。请先更新中转再更新前端。与旧版混用时不启用自动补发。

页面转入后台时会遮挡内容，浏览器冻结页面可能延迟回执。顶栏可切换跟随系统、浅色或深色，选择只在当前页面有效，切换会保留草稿和倒计时。宽度达到 1024 CSS 像素时，左侧显示会话详情，窄屏可从顶栏打开详情。

## 验证

安装前端依赖和 Rust Clippy 后，在仓库根目录使用带有 `sha256sum` 的 Bash 运行 [check.sh](../check.sh)。

- `bash check.sh` 校验协议向量，运行两个 Rust 项目的测试和 Clippy、WASM 与 Worker 测试，再执行类型检查、构建并核对 `SHA256SUMS`。脚本会重建 `web/dist`。
- `bash check.sh --browser` 在上述检查后追加[双端浏览器测试](../web/test/browser.mjs)。保持中转和预览运行。测试覆盖主题与布局、一次性邀请、消息回执、文件下载、图片预览、重连和结束会话。

浏览器测试依次查找 `CHROME_PATH` 指定的可执行文件、Windows 默认路径下的 Chrome 和 Edge、Playwright Chromium。可用 `CHAT_ORIGIN` 覆盖默认测试地址 `http://localhost:5173`。

## 中转配置与部署

### 先选部署方式

| 使用场景 | 需要填写什么 |
| --- | --- |
| 在本机用 Vite 试用 | 按[本机试用](#本机试用)运行即可，不用设置域名或代理。 |
| 一台服务器，Nginx 提供 HTTPS，Rust 在同一台机器运行 | 在 Nginx 配域名。中转设置 `TRUSTED_PROXY=127.0.0.1`，再按购买的出站带宽设置 `PUBLIC_BANDWIDTH_MBPS`。 |
| Nginx 和中转在不同容器或机器 | `127.0.0.1` 通常只指当前容器或机器。用私网地址连接，按中转实际看到的代理 IP 配置 `TRUSTED_PROXY`，限制其他来源访问中转端口。 |
| 只允许一个指定网站 | 额外设置 `FRONTEND_ORIGIN=https://chat.example.org`。它会替代自动校验，其他域名即使同源也不放行。 |

### Nginx 部署示例

假设域名是 `chat.example.org`，DNS 已指向服务器，有可用的 TLS 证书，Nginx 直接接收用户请求，前面没有 CDN。访问路径是 **浏览器 → Nginx 的 443 端口 → 本机 Rust 的 8787 端口**。公网无需开放 8787。

**1. 启动中转。** 按 [Release 部署](#使用-release-部署)启动后保持终端打开。长期运行可在 systemd 的 `ExecStart=` 中使用程序和配置文件的绝对路径，例如 `/srv/ephemeral-chat/ephemeral-relay --config /etc/pianyu/relay.env`。

配置文件每行写一个 `KEY=value`，不加引号，注释单独一行以 `#` 开头。程序按**进程环境变量 → 配置文件 → 默认值**的顺序取值。不带 `--config` 时只读取环境变量和默认值，仍可用 systemd 的 `EnvironmentFile=` 或容器的 `--env-file`。相对路径以进程工作目录为准。配置变更需重启中转，无需重建网页。

**2. 配置 Nginx。** 将包内的 `nginx.conf.example` 复制到 Nginx 的 `http {}` 内会加载的位置，例如 `/etc/nginx/conf.d/pianyu.conf`。替换所有 `chat.example.org`、证书路径和 `root`。示例假设解压在 `/srv` 下，Nginx 需能读取 `/srv/ephemeral-chat/web`。启用 `http_auth_request_module`，并在 `http {}` 中加载 `mime.types`。示例关闭了站点的访问和错误日志，以免记录邀请路径。

仓库中的 Nginx 示例已开启 Gzip，可压缩 JavaScript、CSS 和 WebAssembly（WASM）。浏览器可缓存 `/assets/` 下文件名带 8 位构建哈希的 JS、CSS 和 WASM 一年。更新这些文件时，请一并部署构建生成的新文件名和对应的 HTML。HTML、邀请页和 API 响应仍使用 `Cache-Control: no-store`，API 不启用 Gzip。

表情面板按需加载 450 个常用 Emoji 字符，选择后插入光标位置。面板和聊天消息都使用设备自带字体，无需下载表情图片或字体。Emoji 随文字一起加密发送，可直接复制。不同设备的样式可能不同，旧系统可能无法显示部分新表情。启动本地中转和前端后，在 `web/` 运行 `node test/emoji.mjs` 验证收发和网络请求。

示例使用 `listen 443 ssl http2;`，需要 Nginx 的 HTTP/2 模块。使用 Nginx 1.25.1 及以上版本时，改用 `listen 443 ssl;` 和单独一行 `http2 on;`。WebSocket 仍通过 HTTP/1.1 升级。

构建时会为带哈希的静态资源生成 Brotli 预压缩文件（`.br`）。若 Nginx 已加载 `ngx_http_brotli_static_module`，取消示例中 `brotli_static on;` 的注释即可。保留 Gzip 作为回退，并将 `.br` 文件和原文件一起部署。浏览器仍请求原文件名，解压后校验内容。

自行构建时，仓库里的模板是 [server/relay.env.example](../server/relay.env.example) 和 [server/nginx.conf.example](../server/nginx.conf.example)，静态目录为 `web/dist/`。

下面三行是完整配置中的关键部分。第一行保留外部域名和端口，第二行说明用户通过 HTTPS 访问，第三行用 Nginx 实际看到的用户 IP 覆盖来路不明的转发地址。

```nginx
proxy_set_header Host              $http_host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Forwarded-For   $remote_addr;
```

**3. 检查并加载。** 在另一个终端运行，替换示例域名。

```bash
sudo nginx -t && sudo nginx -s reload
curl -fsS https://chat.example.org/v1/limits
bash verify-deployment.sh https://chat.example.org
```

看到 JSON 说明配置接口可达。再用两个浏览器窗口创建、加入房间并互发文字，确认 WebSocket 正常。若建房或连接返回 **403**，检查是否残留旧的 `FRONTEND_ORIGIN`，再检查代理 IP、外部协议、域名和端口。若不同用户很快一起遇到 **429**，检查他们是否被当成同一个代理 IP 计数。

### 监听、邀请与代理

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `RELAY_ADDR` | `127.0.0.1:8787` | Rust 在哪里接收连接。默认只有本机能连。改端口后也要改 Nginx 中两处 `proxy_pass`，本地开发还要改 [Vite 代理目标](../web/vite.config.ts)。 |
| `TRUSTED_PROXY` | 未设置 | 哪一台代理有权告诉中转用户的 IP 和外部协议。填直接连接 Rust 的代理 IP，不填域名、用户 IP 或端口。未设置时忽略转发头，按直连 IP 限流。 |
| `PROXY_HOPS` | `1` | 从 `X-Forwarded-For` 最右边往左数，第几个地址用于限流。填正整数，只有直连方匹配 `TRUSTED_PROXY` 时才生效。 |
| `FRONTEND_ORIGIN` | 自动同源 | 建房和 WebSocket 握手时，浏览器页面的协议、主机、端口须与对外入口一致。手动值只写一个来源，例如 `https://chat.example.org:8443`，不要加路径、末尾斜杠或 `*`。 |
| `WEB_DIST` | 未设置 | 只有让 Rust 自己返回有效邀请的 `index.html` 时才填构建目录。使用上述 Nginx 示例时不要设置，由 Nginx 提供网页和静态资源。 |
| `DISABLE_CREATE` | 未设置 | 设为 `1` 暂停建房，适合维护前使用。运行中的服务仍允许加入已有邀请。重启本身会清空房间。 |

**怎样选 `PROXY_HOPS`？** 上面的 Nginx 只写入一个用户 IP，保留 `1` 即可。如果可信 CDN 和 Nginx 最终传来 `用户 IP, CDN IP`，填 `2` 才会取到用户 IP。只有确认每层都可信、不能绕过 CDN 且地址顺序固定时才这样设置。若 Nginx 已验证并只写入用户 IP，仍填 `1`。地址缺失或数量不足会返回 400。

自动模式只从 `Host` 读取目标主机。HTTPS 入口需要可信代理写入 `X-Forwarded-Proto: https`。请让入口拒绝未知域名，别把浏览器的 `Origin` 复制成目标地址。明文 HTTP 仅允许 `localhost`、`127.0.0.1` 和 `[::1]`。手动指定来源只影响校验，不会改变网页连接的 API 地址。

### 容量与带宽

多项服务共用一台机器时，保留默认的 **`shared`** 即可。只运行片语时，可选 `dedicated`。下面的比例用于估算容量和判断负载，不会提前占用这些资源。

| 模式 | CPU 预算 | 内存预算 | 公网出站预算 | CPU / 内存繁忙阈值 | 过载阈值 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `shared` 共享（默认） | 50% | 25% | 60% | 65% | 80% |
| `dedicated` 独占 | 90% | 75% | 90% | 80% | 95% |

未设置系统配额时，2 核 4 GiB、5 Mbps 的共享服务器按 1 核、1 GiB 和 3000 kbps 规划，自动给出 512 个连接、512 个房间和 32 MiB 队列。换成 8 核 16 GiB、20 Mbps 时，预算随之增至 4 核、4 GiB 和 12000 kbps。1 Mbps 等于 1000 kbps，1 MiB 等于 1024 KiB。

**优先级从高到低**：单项绝对值 → 手动百分比 → 已检测到的系统配额 → 模式默认比例。系统硬限制始终有效。

- **容器按资源分别判断。** 在常规 Linux cgroup v2 挂载下，程序检查可见的上级配额。已分配 2 核、4 GiB 的容器直接按 2 核、4 GiB 计算。若只限制 CPU，内存继续按模式取比例。CPU 亲和性缩小可用核数时也按已分配处理。仅在容器内运行不会自动跳过比例。
- **手动百分比可继续细分。** 例如 2 核容器设 `CPU_SHARE_PERCENT=50`，按 1 核规划。若平台隐藏了配额，可手动指定线程数、连接数和队列预算。启动日志中 `Hardware` 显示检测结果，`budget` 显示实际计算值。
- **带宽单独配置。** 程序不测速。已为片语单独划出 3 Mbps 时，可设 `PUBLIC_BANDWIDTH_MBPS=3` 和 `BANDWIDTH_SHARE_PERCENT=100`，或直接填 `RELAY_EGRESS_KBPS=3000`，不会再乘一次比例。多个实例的预算需要自行分配。

例如，以下设置在 8 核 16 GiB、20 Mbps 机器上按 4.8 核、约 6.4 GiB 和 14 Mbps 规划，再单独限制连接数：

```dotenv
SERVER_MODE=shared
PUBLIC_BANDWIDTH_MBPS=20
CPU_SHARE_PERCENT=60
MEMORY_SHARE_PERCENT=40
BANDWIDTH_SHARE_PERCENT=70
MAX_SOCKETS=1500
```

设置 `RELAY_BULK_KBPS` 或 `IMAGE_TARGET_KIB` 会锁定对应值。设 `ADAPTIVE_LIMITS=0` 可关闭运行时调节，启动时仍按所选模式计算。恢复自动值时删除对应变量，不要填空字符串。升级旧配置时，请检查原有大帧限额是否超过新总额，例如 3500 kbps 高于共享模式下 5 Mbps 线路的 3000 kbps 默认总额，需删除覆盖项或明确调整总额。

| 变量 | 默认值 | 含义及整数范围 |
| --- | --- | --- |
| `SERVER_MODE` | `shared` | 选择共享或独占模式，另一个可选值为 `dedicated`。 |
| `PUBLIC_BANDWIDTH_MBPS` | 5 | 公网出站带宽，1–1000 Mbps。 |
| `CPU_SHARE_PERCENT` | 按模式或配额 | 可用 CPU 的 1–100%，参与线程数、容量和负载计算。 |
| `MEMORY_SHARE_PERCENT` | 按模式或配额 | 可用内存的 1–100%，参与容量、队列和负载计算。 |
| `BANDWIDTH_SHARE_PERCENT` | 按模式 | 公网带宽的 1–100%，计算结果至少要有 128 kbps。 |
| `ADAPTIVE_LIMITS` | 1 | 1 开启运行时调节，0 只在启动时计算一次。 |
| `TOKIO_WORKER_THREADS` | CPU 预算向上取整，1–256 | 处理网络任务的线程数，1–256。半核预算也会启动一个工作线程。 |
| `MAX_SOCKETS` | 自动容量 | 同时打开的 WebSocket 数，含认证前连接，1–100000。 |
| `MAX_ROOMS` | 自动容量 | 存活房间数，含等待配对房间，1–100000。 |
| `MAX_SOCKETS_PER_IP` | 16 | 每个 IPv4 或 IPv6 /64 的连接上限，1–100000。 |
| `MAX_WAITING_PER_IP` | 20 | 同一来源的待配对房间上限，1–100000。 |
| `RELAY_BUFFER_MIB` | 自动容量除以 16，向下取整 | 所有连接暂存待发送数据共用的内存，1–1024 MiB。提高它不会加快网络，进程总内存会更高。 |
| `RELAY_EGRESS_KBPS` | 公网带宽乘以带宽比例 | 二进制出站总额，128–1000000 kbps。显式设置公网带宽时不得超过它。 |
| `RELAY_BULK_KBPS` | 正常档为总额的 7/9 | 超过 2048 字节的帧共享的子限额，128 kbps 至总额。 |
| `MAX_FILE_MIB` | 按带宽 | 每个普通文件上限，1–25 MiB。 |
| `MAX_IMAGE_MIB` | 按带宽 | 每张图片压缩后的硬上限，1–10 MiB。 |
| `IMAGE_TARGET_KIB` | 按带宽和负载 | 浏览器尽量把图片压到这个大小。超过目标仍可发送，但不能超过 `MAX_IMAGE_MIB`。至少 1 KiB。 |

自动容量取 CPU 预算每核 1024 个连接与内存预算每连接 2 MiB（独占模式 1.5 MiB）两者的较小值，向下取整，限 2–8192。自动队列至少 1 MiB。识别不到 CPU 或内存时分别回退到 1 核、2048 MiB。实际并发仍需压测。附件档位按最终二进制出站总额选择。

| 出站预算 kbps | 128–8999 | 9000–17999 | 18000–44999 | ≥45000 |
| --- | ---: | ---: | ---: | ---: |
| 文件上限 MiB | 10 | 15 | 25 | 25 |
| 图片上限 MiB | 2 | 3 | 5 | 10 |
| 正常档图片目标 KiB | 400 | 600 | 800 | 1200 |

### 给其他服务留出硬性保障

CPU 和内存预算用于应用调节。若需要限制进程的 CPU 时间和内存总量，可在 systemd 服务中加入以下示例，或在 Docker 启动参数中使用 `--cpus=1 --memory=1g`。数值仅示范如何给片语分配 1 核、1 GiB，按机器实际情况调整。

```ini
[Service]
CPUQuota=100%
MemoryHigh=768M
MemoryMax=1G
```

`CPUQuota=100%` 表示一个逻辑核的 CPU 时间。接近内存硬上限时进程可能被系统终止，所有房间随之结束。使用这些配额时通常无需再填 CPU 和内存百分比。

### 运行时调节

每 5 秒采样 CPU、内存、队列占用率、连接数、二进制出站速率和小帧平均发送延迟。连续 3 次达到更高压力才收紧，连续 12 次低于当前档才放宽一级。以下为 5 Mbps、无手动覆盖时的示例。

| 压力 | 大帧 kbps | 图片目标 KiB | 每分钟建房上限（每来源 / 全局） | 新附件 |
| --- | ---: | ---: | --- | --- |
| 空闲 | 2800 | 500 | 10 / 600 | 允许 |
| 正常（启动） | 2333 | 400 | 10 / 600 | 允许 |
| 繁忙 | 1666 | 250 | 5 / 300 | 降速 |
| 过载 | 666 | 150 | 暂停 | 暂停 |

自动大帧速率依次为总额的 42/45、35/45、25/45、10/45，最低 128 kbps。图片目标为正常档的 125%、100%、62.5%、37.5%，受图片硬上限约束。调节不踢出用户，不主动中断已开始的传输。先更新中转，代理须支持 `GET /v1/limits` 和 WebSocket 子协议协商。新版页面通过心跳接收变化，旧客户端仍受服务端限速。

可通过 `curl -fsS http://127.0.0.1:8787/v1/limits` 查看当前附件策略。`paused` 为真时新版客户端暂停新附件。运行日志只在档位变化时打印汇总负载。

CPU 和内存分别取整机使用率、可见配额使用率和片语进程自身预算使用率中的最高值。内存按进程常驻内存计算。

- **过载**：CPU 或内存达到对应模式的过载阈值，队列占用达到 95%，或小帧平均发送延迟达到 1000 毫秒。
- **繁忙**：CPU 或内存达到对应模式的繁忙阈值，队列占用达到 80%，连接占用达到 85%，二进制出站达到总额的 90%，或小帧平均延迟达到 250 毫秒。
- **空闲**：CPU、内存、队列、连接、出站分别低于 35%、65%、10%、30%、30%，且小帧平均延迟低于 50 毫秒。其余为正常。

中转按密文长度调度，连接按请求顺序轮流取得发送额度，每个限额允许最多一帧（48 KiB）的突发。长文字可能计入大帧，小文件末块可能计入小帧。同一连接的密文仍然有序，心跳和会话控制可先行。附件总大小由两端浏览器检查。控制帧、TLS、静态资源等不在限额内，整机硬限速需在网络层设置。

### 其他反向代理与上线检查

使用其他 HTTPS 入口时，分别管理前端与中转的发布凭证，并检查以下行为。

1. 代理同源 `/v1/` 请求，允许 `/v1/ws` 升级为 WebSocket。代理应覆盖不可信的转发头。
2. 对 `/r/{invite}` 先向中转发送 `HEAD`。有效时返回静态入口自己的 `index.html`，失效时返回 HTTP 410 和 `410.html`。中转不可用时返回 503。
3. 为 HTML、API 和邀请响应设置 `Cache-Control: no-store` 和 `Referrer-Policy: no-referrer`。参照 [Vite 预览配置](../web/vite.config.ts)设置 CSP，将本地 WebSocket 地址替换为实际 WSS 来源。Worker 脚本也需要 CSP，WASM 使用 `application/wasm`。
4. 避免在访问日志和错误日志中记录邀请路径、完整 URL、凭证和载荷。[构建脚本](../web/integrity.mjs)生成入口脚本的 SRI 和 `dist/SHA256SUMS`，发布时还需复核源码标签和线上文件哈希。

配对或结束会释放等待名额。共享出口的用户共用配额，请正确配置可信代理，并在入口限制连接和请求速率。两张限流表各最多 16384 项，每 5 秒清理过期项，达到 90% 时输出汇总告警，满表时拒绝新来源的建房请求。

CI 在推送、拉取请求和每周定时检查中运行测试、审计 Rust 和 npm 生产依赖，并保存带校验清单的前端构建。部署后使用可信提交对应的构建清单执行 `bash verify-deployment.sh https://chat.example.org /path/to/SHA256SUMS`，逐项比对线上文件。不要从待验站点获取基准清单。

## 安全边界与待验证项

中转可见来源地址、连接时间、发送方向、帧数量和长度。文字记录加密前按 256 字节向上填充，最后一档止于单帧上限，仍会暴露大致长度。页面代码或设备失陷可能暴露明文，浏览器和 JS 内存中的副本无法保证物理擦除。应用无法阻止截图、复制或另存，也不会扫描附件是否安全。详见[协议与内存边界](../crypto/README.md)。

独立密码学评审和完整的 T01–T37 验收仍在待办清单中。请在真实手机上验证锁屏、切换应用、换网和后台回收后的行为，并检查输入法、照片方向与透明度、配置上限下的文件传输和内存峰值。在目标环境验证代理与日志脱敏、并发容量、带宽、队列大小、文字延迟 P95 和房间清理耗时。
