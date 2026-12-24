# Pianyu · Ephemeral chat for two

[简体中文](README.zh-CN.md) · English · [Deploy in three steps](#deploy-in-three-steps) · [Try it locally](docs/guide.md#try-it-locally) · [Changelog](CHANGELOG.md)

Start a chat on your computer and scan a QR code with your phone. Or send someone a one-time link privately. Both of you can exchange messages, photos and files in the browser without accounts or an app.

<p align="center">
  <img src="docs/screenshots/desktop-en.png" width="71%" alt="Desktop chat in light mode showing a hiking route, delivery receipts and time remaining">
  <img src="docs/screenshots/mobile-en.png" width="25%" alt="The same chat on a phone in dark mode, with the route ready to download">
</p>

> **For testing only. Use non-sensitive data.** Messages and attachments are end-to-end encrypted. The protocol has yet to undergo independent security review. Anyone with the full invitation can join first. Share it privately and [compare safety codes](SECURITY.md#before-you-chat) by phone if needed.

## When to use Pianyu

- **Move something between devices.** Scan a code to send a photo to your laptop or take a small file with you on your phone.
- **Have a short conversation.** No contact list required. The invitation expires as soon as the other person joins. Chat for up to 30 minutes or end the session early from either side.

Choose another tool for group chats, offline delivery or a permanent archive. Reloading or closing the page loses the session keys. Downloads, copies and screenshots can outlive the chat.

## Deploy in three steps

Use a Linux host with Docker and Compose v2. Point a domain directly at the host and make TCP ports 80 and 443 available to Caddy and reachable from the internet.

**1. Choose a deployment file.** Download the standalone `compose.yaml` from your chosen [GitHub release](https://github.com/Irreplaceable11/ephemeral-chat/releases) into an empty directory and enter it. The file pins a GHCR image version. Docker selects amd64 or arm64 automatically. The server needs no compiler.

Already running Nginx or prefer to skip Docker? Use a [standalone Linux amd64 or arm64 package](docs/guide.md#deploy-a-release). For a source build, clone the repository.

```bash
git clone https://github.com/Irreplaceable11/ephemeral-chat.git
cd ephemeral-chat
```

**2. Replace the example with your hostname.** Omit the scheme and path.

```bash
echo 'DOMAIN=chat.example.org' > .env
```

**3. Start the services.** With the release file, Compose pulls the image on first startup.

```bash
docker compose up -d
```

If you chose source in step 1, run `docker compose up -d --build` instead. Caddy obtains and renews the HTTPS certificate automatically. Traffic goes through the relay by default. P2P and STUN are off.

Open `https://chat.example.org`, select **Start a private chat** → **QR code**, then scan it on your phone and select **Join chat**. Send a message each way, check for **Delivered**, then select **End** → **End and clear**.

**Restarting the relay ends all active chats.** [Pin, upgrade or roll back](docs/guide.md#docker-compose-and-caddy) · [Troubleshoot deployment](docs/guide.md#deployment-troubleshooting) · [Configuration](docs/guide.md#relay-configuration-and-deployment)

## Learn more

[Invitations and reconnection](docs/guide.md#invitations-and-reconnection) · [Attachment limits](docs/guide.md#messages-and-relay-attachments) · [Optional direct transfers](docs/guide.md#optional-direct-transfers) · [Privacy and security](SECURITY.md) · [Protocol](crypto/README.md) · [Run tests](docs/guide.md#verification)
