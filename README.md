# 片语 (Pianyu) · Ephemeral chat for two

[简体中文](README.zh-CN.md) · English · [Deployment guide](#relay-configuration-and-deployment) · [Changelog](CHANGELOG.md)

Pianyu lets two people exchange end-to-end encrypted messages, images, and files in a browser without creating accounts. The Vue 3 client runs the Rust/WASM encryption code in a Web Worker. The Rust relay keeps room state in process memory. Restarting the relay ends all existing rooms.

> **For testing only.** The protocol has not undergone an independent security review. Anyone with the complete invitation can join first. The app cannot verify who joined. Share the link or QR code privately and use test data.

Pianyu uses **hybrid post-quantum encryption**. Clients combine X25519 with the post-quantum key encapsulation mechanism ML-KEM-768 to derive keys during session setup, reconnection and ratchet key changes. AES-256-GCM encrypts messages and attachments. Both peers need the updated client. Older clients cannot join. See the [protocol details](crypto/README.md).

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

Open session details to compare the first handshake's safety code by phone or in person. End the session if the codes differ. This check is optional. Reconnecting preserves the original displayed code.

## Messages and attachments

- **Text** is limited to 8 KiB per message, measured in UTF-8 bytes. If JSON escaping exceeds the frame limit, the editor keeps the draft and asks you to split it. Press Enter to send or Shift + Enter for a new line. The page trims older entries when the history exceeds 500 entries or 2 MiB of text.
- **Files** must be nonempty and default to a 10 MiB limit. The recipient can accept or decline each offer. Only one transfer can run at a time. The page retains up to 50 MiB of received attachments. To free space, save a file and select **释放附件** (Release attachment).
- **Images** can be still JPEG, PNG, or WebP files up to 25 MiB and 12 megapixels. The browser caps the longer side at 2048 pixels and adjusts quality and dimensions, targeting 400 KiB with a hard 2 MiB output limit by default. Large PNGs may become WebP with transparency preserved. Send originals as files within the file limit.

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
| `WEB_DIST` | Unset | For valid invitations HEAD returns 200 and GET defaults to 404. Set a directory to serve its `index.html` from the relay. |
| `DISABLE_CREATE` | Unset | Set to `1` to pause room creation. |
| `TRUSTED_PROXY` | Unset | Trust forwarded addresses only when the direct peer matches this IP. |
| `PROXY_HOPS` | `1` | Positive hop count from the right of the forwarded address list. |

### Resource configuration

Set the **outbound bandwidth allocated to this relay**. There is no speed test. Replace the example origin with the public browser origin.

```bash
PUBLIC_BANDWIDTH_MBPS=5 FRONTEND_ORIGIN=https://chat.example.org \
  cargo run --release --locked --manifest-path server/Cargo.toml
```

Alternatively, pass the [example settings](server/relay.env.example) via systemd's `EnvironmentFile=` or a container's `--env-file`. The relay reads process variables at startup. Changes require a restart, which ends active sessions. No frontend rebuild is needed.

Explicit values take precedence. Setting `RELAY_BULK_KBPS` or `IMAGE_TARGET_KIB` pins that value while other controls remain adaptive. Set `ADAPTIVE_LIMITS=0` to freeze all startup values. Unset overrides to restore automatic values. Empty or invalid numeric settings fail startup. Check the startup log for detected resources and effective settings.

| Variable | Default | Meaning and integer range |
| --- | --- | --- |
| `PUBLIC_BANDWIDTH_MBPS` | 5 | Per-process outbound allocation, 1–1000 Mbps. Divide shared uplinks among processes. |
| `ADAPTIVE_LIMITS` | 1 | 1 enables live adjustment. 0 sizes the relay only at startup. |
| `TOKIO_WORKER_THREADS` | Available logical CPUs, capped at 256 | Tokio worker count, 1–256. Only affects threads. |
| `MAX_SOCKETS` | Auto capacity | Concurrent WebSockets including pre-authentication, 1–100000. |
| `MAX_ROOMS` | Auto capacity | Live rooms including waiting rooms, 1–100000. |
| `MAX_SOCKETS_PER_IP` | 16 | Concurrent sockets per IPv4 address or IPv6 /64, 1–100000. |
| `MAX_WAITING_PER_IP` | 20 | Waiting rooms per source, 1–100000. |
| `RELAY_BUFFER_MIB` | Auto capacity divided by 16, rounded down | Binary queue budget, 1–1024 MiB. Total process memory can be higher. |
| `RELAY_EGRESS_KBPS` | 90% of public bandwidth | Binary egress budget, 128–1000000 kbps, capped by public bandwidth when explicitly specified. |
| `RELAY_BULK_KBPS` | 7/9 of total at normal load | Shared sublimit for frames over 2048 bytes, from 128 kbps to total egress. |
| `MAX_FILE_MIB` | Bandwidth tier | Per-file limit, 1–25 MiB. |
| `MAX_IMAGE_MIB` | Bandwidth tier | Processed image limit, 1–10 MiB. |
| `IMAGE_TARGET_KIB` | Bandwidth tier and load | Image compression target in KiB, from 1 up to the image limit. |

Startup uses available CPUs and physical memory, including visible ancestor quotas on standard Linux cgroup v2 mounts. Auto capacity is the smaller of logical CPUs × 1024 and memory in MiB × 1024 / 1536, rounded down and clamped to 128–8192. With 2 CPUs and 4 GiB this gives 2048 sockets, 2048 rooms and 128 MiB of queues. Detection falls back to 1 CPU or 2048 MiB respectively. These are initial budgets, not measured capacity.

| Public Mbps | 1–9 | 10–19 | 20–49 | 50–1000 |
| --- | ---: | ---: | ---: | ---: |
| File limit in MiB | 10 | 15 | 25 | 25 |
| Image limit in MiB | 2 | 3 | 5 | 10 |
| Normal target in KiB | 400 | 600 | 800 | 1200 |

### Adaptive control

Every five seconds the relay samples CPU, memory, queue and socket utilization, binary egress and mean short-frame send delay. Three consecutive higher-pressure samples tighten limits. Twelve lower-pressure samples relax them by one level. Example for 5 Mbps without overrides:

| Pressure | Bulk kbps | Image target KiB | Room creations/min (source / global) | New attachments |
| --- | ---: | ---: | --- | --- |
| Idle | 4200 | 500 | 10 / 600 | Allowed |
| Normal (startup) | 3500 | 400 | 10 / 600 | Allowed |
| Busy | 2500 | 250 | 5 / 300 | Slower |
| Overloaded | 1000 | 150 | Paused | Paused |

Bulk rates use 42/45, 35/45, 25/45 and 10/45 of total egress respectively, with a 128 kbps floor. Image targets use 125%, 100%, 62.5% and 37.5% of normal, capped at the hard image limit. Transitions preserve existing connections and transfers. Deploy the relay first and proxy `GET /v1/limits` and WebSocket subprotocol negotiation. Updated clients receive changes on heartbeats. Server throttling also covers older clients.

Check the current policy with `curl -fsS http://127.0.0.1:8787/v1/limits`. When `paused` is true, updated clients pause new attachments. Load transitions log aggregate metrics.

- **Overloaded** when CPU, memory or queue utilization reaches 95%, or mean short-frame delay reaches 1000 ms.
- **Busy** when any of those utilization figures reaches 80%, socket utilization reaches 85%, binary egress reaches 90% of its budget, or mean short-frame delay reaches 250 ms.
- **Idle** when CPU, memory, queue, sockets and egress are below 35%, 65%, 10%, 30% and 30% respectively, with mean short-frame delay below 50 ms. All other samples are normal.

The relay queues requests in arrival order using ciphertext length. Each budget permits a one-frame burst (48 KiB). Short messages and receipts can use the remaining capacity while large frames are throttled. Long texts may count as bulk and short final chunks may count as small. Ciphertext remains ordered within a connection. Heartbeats and session controls can pass queued data. Browsers enforce attachment sizes. For a host-wide cap covering controls, TLS overhead and static assets, use network traffic shaping.

For cross-device testing, serve `web/dist` from a separate HTTPS frontend. Manage deployment credentials for the frontend and relay separately.

1. Proxy same-origin `/v1/` requests to the relay and support WebSocket upgrades at `/v1/ws`. Overwrite untrusted forwarding headers.
2. For `/r/{invite}`, send a `HEAD` request to the relay first. Serve the frontend’s own `index.html` for a valid invitation, `410.html` with HTTP 410 for an invalid invitation, and 503 if the relay is unavailable.
3. Set `Cache-Control: no-store` and `Referrer-Policy: no-referrer` on HTML, API, and invitation responses. Adapt the CSP in the [Vite preview configuration](web/vite.config.ts) to your WSS origin. Apply CSP to Worker scripts too, and serve WASM as `application/wasm`.
4. Keep invitation paths, full URLs, credentials, and payloads out of access and error logs. The [build script](web/integrity.mjs) generates entry-script subresource integrity metadata and `dist/SHA256SUMS`. Review source tags and verify deployed hashes before release.

Pairing or ending a room releases its waiting slot. Configure trusted proxies and limit incoming connections and requests at the edge. Both rate tables hold up to 16,384 entries each. The relay removes expired entries every five seconds and logs aggregate usage at 90% capacity. A full creation table rejects new sources.

CI runs checks and audits Rust and production npm dependencies on pushes, pull requests and a weekly schedule. It saves the frontend build and its checksum manifest. After deployment, use the manifest from the trusted build for that commit with `bash verify-deployment.sh https://chat.example.org /path/to/SHA256SUMS`. Obtain the reference manifest independently of the site under test.

## Security limits and outstanding tests

The relay sees source addresses, connection timing, traffic direction, frame counts and lengths. Clients pad text records to 256-byte boundaries up to the frame limit before encryption. Approximate lengths remain visible. A compromised page or device can expose plaintext. Physical erasure of browser and JavaScript memory copies cannot be guaranteed. The app cannot prevent screenshots, copying, or downloads, and it does not scan attachments for malware. See the [protocol and memory notes](crypto/README.md) (in Chinese).

Before public release, complete an independent cryptographic review and the full T01–T37 acceptance suite. Test reconnection on real phones after screen locks, app switches, network changes, and background eviction. Check input methods, photo orientation and transparency, 25 MiB transfers, and peak memory use. On the target deployment, verify proxy behavior and log redaction, then measure concurrency, bandwidth, queue sizes, P95 text latency, and room cleanup time.
