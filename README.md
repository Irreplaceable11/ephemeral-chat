# 片语 (Pianyu) · Ephemeral chat for two

[简体中文](README.zh-CN.md) · English

Pianyu lets two people exchange end-to-end encrypted messages, images, and files in a browser without creating accounts. The Vue 3 client runs the Rust/WASM encryption code in a Web Worker. The Rust relay keeps room state in process memory. Restarting the relay ends all existing rooms.

> **For testing only.** The protocol has not undergone an independent security review. Anyone with the complete invitation can join first. The app cannot verify who joined. Share the link or QR code privately and use test data.

## Try it locally

You need Node.js 24, npm, Rust, and Cargo. The repository includes the browser WASM build. If you change the cryptography module, follow the [rebuild instructions](crypto/README.md) (in Chinese). Open two terminals at the repository root.

**Terminal 1** starts the relay.

```bash
cd server
cargo run --locked
```

**Terminal 2** installs dependencies, builds the client, and starts the preview server.

```bash
cd web
npm ci
npm run build
npm run preview
```

1. Open [http://localhost:5173](http://localhost:5173). Select **创建临时聊天** (Create chat), then **复制链接** (Copy link).
2. Paste the complete link into a second browser window on the same computer. Select **加入聊天** (Join chat). Once the handshake completes, send a message and look for **已送达** (Delivered) in the sender’s window.
3. Select **结束** (End), then **结束并销毁** (End and clear). Both pages clear the session. Copies saved elsewhere remain available.

For development, run `npm run dev` in `web/` instead of building and starting the preview. Both modes use port 5173. The default invitation points to `localhost`, so scanning the QR code on a phone would direct the phone to itself. To test across devices, use an HTTPS site that both devices can reach.

## Invitations and reconnection

| Stage | What happens |
| --- | --- |
| Waiting for a guest | The invitation lasts up to 30 minutes from room creation. If the host disconnects, they have up to 180 seconds to reconnect. The guest cannot join while the host is offline. |
| Pairing | The relay invalidates the invitation and starts a fresh 30-minute timer. Messaging becomes available once both clients complete the encrypted handshake. |
| Disconnected during chat | Leave the original page open for automatic reconnection. The relay allows up to 120 seconds from the time it detects the disconnect. Neither grace period extends the current deadline. |
| Refreshing or closing the page | The browser cannot recover the session keys. After pairing, you will need a new invitation. |

The `#secret=…` fragment contains the invitation key. The [client entry point](web/src/main.ts) reads it and immediately removes it from the address bar. Copying the guest’s address bar at that point gives you an incomplete link. The [v2.2 design](docs/临时聊天设计与开发-v2.2.md) describes a manual check. The current clients exchange `CONFIRM` and `READY` automatically and use a separate secret for reconnection.

## Messages and attachments

- **Text** is limited to 8 KiB per message, measured in UTF-8 bytes. Press Enter to send or Shift + Enter for a new line. The page trims older entries when the history exceeds 500 entries or 2 MiB of text.
- **Files** must be nonempty and no larger than 25 MiB. The recipient can accept or decline each offer. Only one transfer can run at a time. The page retains up to 50 MiB of received attachments. To free space, save a file and select **释放附件** (Release attachment).
- **Images** can be still JPEG, PNG, or WebP files up to 25 MiB and 12 megapixels. The browser re-encodes them and may downscale them to meet the 10 MiB output limit. Send HEIC images or byte-for-byte originals as regular files. You can also drop files or paste images into the chat.

**正在发送** (Sending) means the client is processing the message. **已发送** (Sent) means the browser’s WebSocket accepted it. The recipient’s Worker acknowledges text once it has decrypted, validated, and queued it for display. For attachments, the recipient first verifies the SHA-256 digest of the entire file. **已送达** (Delivered) confirms receipt, without implying that anyone read or saved the content. Unacknowledged text becomes **状态未知** (Status unknown) on disconnect and is never resent automatically.

The page conceals messages in the background. A suspended browser tab may delay receipts. The theme menu offers system, light, and dark modes. Your choice lasts for the current page and preserves drafts and timers. Session details appear in a sidebar at widths of 1024 CSS pixels and above. On narrower screens, open them from the top bar.

## Verification

Install the frontend dependencies and Rust Clippy. Run [check.sh](check.sh) from the repository root in Bash with `sha256sum` available.

- `bash check.sh` checks protocol vectors, runs tests and Clippy for both Rust crates, tests WASM and the Worker, type-checks and builds the client, and verifies `SHA256SUMS`. It rebuilds `web/dist`.
- `bash check.sh --browser` adds [two-client browser tests](web/test/browser.mjs). Keep the relay and preview server running. The tests cover themes, layouts, single-use invitations, delivery receipts, downloads, image previews, reconnection, and session cleanup.

The browser tests look for an executable at `CHROME_PATH`, then Chrome and Edge at their default Windows paths, then Playwright Chromium. Set `CHAT_ORIGIN` to override the default test URL of `http://localhost:5173`.

## Relay configuration and deployment

The [relay](server/src/main.rs) reads these environment variables at startup. Relative paths resolve from its working directory.

| Variable | Default | Purpose |
| --- | --- | --- |
| `RELAY_ADDR` | `127.0.0.1:8787` | Relay listen address. Update the [Vite proxy target](web/vite.config.ts) if you change it. |
| `FRONTEND_ORIGIN` | `http://localhost:5173` | Allowed frontend origin. Match the browser’s scheme, host, and port. |
| `WEB_DIST` | `../web/dist` | Directory containing `index.html` for invitation requests handled by the relay. |
| `DISABLE_CREATE` | Unset | Set to `1` to pause room creation. |
| `TRUSTED_PROXY` | Unset | Trust forwarded addresses only when the direct peer matches this IP. |
| `PROXY_HOPS` | `1` | Positive hop count from the right of the forwarded address list. |

For cross-device testing, serve `web/dist` from a separate HTTPS frontend. Manage deployment credentials for the frontend and relay separately.

1. Proxy same-origin `/v1/` requests to the relay and support WebSocket upgrades at `/v1/ws`. Overwrite untrusted forwarding headers.
2. For `/r/{invite}`, send a `HEAD` request to the relay first. Serve the frontend’s own `index.html` for a valid invitation, `410.html` with HTTP 410 for an invalid invitation, and 503 if the relay is unavailable.
3. Set `Cache-Control: no-store` and `Referrer-Policy: no-referrer` on HTML, API, and invitation responses. Adapt the CSP in the [Vite preview configuration](web/vite.config.ts) to your WSS origin. Apply CSP to Worker scripts too, and serve WASM as `application/wasm`.
4. Keep invitation paths, full URLs, credentials, and payloads out of access and error logs. The [build script](web/integrity.mjs) generates entry-script subresource integrity metadata and `dist/SHA256SUMS`. Review source tags and verify deployed hashes before release.

## Security limits and outstanding tests

The relay sees connection metadata. A compromised page or device can expose plaintext. Physical erasure of browser and JavaScript memory copies cannot be guaranteed. The app cannot prevent screenshots, copying, or downloads, and it does not scan attachments for malware. See the [protocol and memory notes](crypto/README.md) (in Chinese).

Before public release, complete an independent cryptographic review and the full T01–T37 acceptance suite. Test reconnection on real phones after screen locks, app switches, network changes, and background eviction. Check input methods, photo orientation and transparency, 25 MiB transfers, and peak memory use. On the target deployment, verify proxy behavior and log redaction, then measure concurrency, bandwidth, queue sizes, P95 text latency, and room cleanup time.
