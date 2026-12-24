# 片语 · 双人临时聊天

简体中文 · [English](README.md) · [三步部署](#三步部署) · [本机试用](docs/guide.zh-CN.md#本机试用) · [更新日志](CHANGELOG.md)

在电脑上创建聊天，用手机扫一次二维码，就能互发文字、图片和文件。也可以把一次性链接私下发给对方。两人打开浏览器就能聊，无需注册或安装应用。

<p align="center">
  <img src="docs/screenshots/desktop-zh.png" width="71%" alt="电脑上的片语浅色界面，显示会话倒计时、徒步路线文件和送达回执">
  <img src="docs/screenshots/mobile-zh.png" width="25%" alt="同一场聊天的手机深色界面，可以下载对方发来的路线文件">
</p>

> **仅供测试，请使用非敏感数据。** 消息和附件经过端到端加密，协议尚未通过独立安全评审。拿到完整邀请的人可以抢先加入。请私下分享，必要时通过电话核对[会话安全码](SECURITY.md#使用片语前)。

## 适合什么时候用

- **在手机和电脑之间传东西。** 扫码把照片发到电脑，或把电脑上的小文件传到手机。
- **和另一个人临时聊几句。** 无需互加好友。对方加入后邀请立即失效，聊天最多持续 30 分钟，任一方都能提前结束。

需要群聊、离线收件或长期保存记录时，请选用其他工具。刷新或关闭页面会丢失会话密钥。对方已下载、复制或截图的内容仍会保留。

## 三步部署

准备一台装有 Docker 和 Compose v2 的 Linux 主机。把域名直接解析到这台主机，确保公网能访问 TCP 80 和 443，两个端口都可供 Caddy 使用。

**1. 选择部署文件。** 优先从 [GitHub Releases](https://github.com/Irreplaceable11/ephemeral-chat/releases) 下载所选版本的 `compose.yaml`，放进空目录并进入该目录。这个文件已指定 GHCR 镜像版本，Docker 会自动选择 amd64 或 arm64，无需在服务器编译。

已有 Nginx 或不想安装 Docker，可选 [Linux amd64 或 arm64 独立部署包](docs/guide.zh-CN.md#使用-release-部署)。如需自行构建，请用 Git 获取源码。

```bash
git clone https://github.com/Irreplaceable11/ephemeral-chat.git
cd ephemeral-chat
```

**2. 将示例域名换成自己的域名。** 只填主机名。

```bash
echo 'DOMAIN=chat.example.org' > .env
```

**3. 启动服务。** 用发布版的 `compose.yaml` 时，以下命令会在首次启动时自动拉取镜像。

```bash
docker compose up -d
```

如果第一步选择了源码，请改用 `docker compose up -d --build`。Caddy 自动申请和续期 HTTPS 证书。默认通过中转通信，P2P 和 STUN 均关闭。

打开 `https://chat.example.org`，点「创建临时聊天」→「二维码」。用手机扫码，点「加入聊天」。两边各发一句，确认显示「已送达」，再点「结束」→「结束并销毁」。

**重启中转会结束所有现有会话。** [固定版本、升级与回滚](docs/guide.zh-CN.md#docker-compose-与-caddy) · [部署排障](docs/guide.zh-CN.md#部署排障) · [配置参考](docs/guide.zh-CN.md#中转配置与部署)

## 进一步了解

[邀请与重连](docs/guide.zh-CN.md#邀请与重连) · [附件限制](docs/guide.zh-CN.md#消息与中转附件) · [可选直连](docs/guide.zh-CN.md#可选直连) · [隐私与安全](SECURITY.md) · [加密协议](crypto/README.md) · [运行测试](docs/guide.zh-CN.md#验证)
