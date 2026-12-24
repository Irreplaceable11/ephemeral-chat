# Pianyu usage and deployment guide

[Home](../README.md) · [简体中文](guide.zh-CN.md) · [Docker](#docker-compose-and-caddy) · [Linux package](#deploy-a-release) · [Local preview](#try-it-locally) · [Configuration](#relay-configuration-and-deployment)

Pianyu lets two people exchange end-to-end encrypted messages, images, and files in a browser without creating accounts. The Vue 3 client runs the Rust/WASM encryption code in a Web Worker. The Rust relay keeps room state in process memory. Restarting the relay ends all existing rooms.

> **Invitations and identity.** Share the link or QR code privately. Anyone with the full invitation can join first. The app cannot verify who joined. You can [compare safety codes](../SECURITY.md#before-you-chat) over a familiar phone number. The protocol has not undergone an independent security review.

Pianyu uses **hybrid post-quantum encryption**. Clients combine X25519 with the post-quantum key encapsulation mechanism ML-KEM-768 to derive keys during session setup, reconnection and ratchet key changes. AES-256-GCM encrypts messages and attachments. Both peers need the updated client. Older clients cannot join. See the [protocol details](../crypto/README.md).

## Docker Compose and Caddy

For a first source install, follow the [three steps on the homepage](../README.md#deploy-in-three-steps). Use Docker Engine with BuildKit, Buildx and Compose v2. The repository includes browser WASM. The build needs access to base images, npm and Rust dependencies. Docker supplies the toolchains.

1. Point the DNS A record at your host. Add AAAA only if the same host is reachable over public IPv6. Use a dedicated hostname with no CDN proxy. Forward TCP 80 and 443 on your router if needed and check both cloud and host firewalls.
2. Set `DOMAIN=chat.example.org` in `.env` without a scheme, port or path. Optionally add `PUBLIC_BANDWIDTH_MBPS=5` on a separate line and adjust for your upload speed. Pass other relay settings explicitly under `relay.environment` in Compose. Adding them to `.env` alone has no effect.
3. Caddy and the relay use one image and [share a network namespace](https://docs.docker.com/compose/how-tos/networking/). Only Caddy publishes ports 80 and 443. The relay listens on and trusts only `127.0.0.1`. Caddy forwards the host, scheme and client address. Leave 8787 and UDP 3478 closed. Keep the project directory name and volumes stable. [Automatic HTTPS](https://caddyserver.com/docs/automatic-https) stores certificates in `caddy_data`. Avoid `docker compose down -v`.

### Pinning, upgrades and rollback

**Source builds.** In a clean checkout, record the current commit with `git rev-parse HEAD`. Run `git fetch --tags`, then `git switch --detach <tag-or-commit-with-compose>` and `docker compose up -d --build`. To roll back, switch back to the recorded commit and rebuild. To preserve an exact image, tag the old image separately before upgrading or use a release.

On a small server, schedule builds between chats or use a prebuilt image. On a test host with two CPUs and 2 GB of RAM, compiling Rust triggered overload protection in the running relay. Room creation and new attachments may pause even before Compose replaces the old containers.

**Prebuilt images.** Choose a [release](https://github.com/Irreplaceable11/ephemeral-chat/releases) with a standalone `compose.yaml` and a public image. v0.5.0 predates these assets. Download that file into a new directory, set `.env` as on the homepage and run `docker compose up -d`. The file pins the matching GHCR version for Linux amd64 and arm64. No source checkout or compiler is required.

Schedule upgrades between chats. **A relay restart ends every active chat and invalidates pending invitations.** Keep `.env`, record the old image digest and back up `compose.yaml`. Download the new file as `compose.next.yaml`, review the changes and run these commands in the same directory. To roll back, restore the previous file and run `docker compose up -d`.

```bash
docker compose -f compose.next.yaml config --images
docker compose -f compose.next.yaml pull
cp compose.yaml compose.previous.yaml
cp compose.next.yaml compose.yaml
docker compose up -d
```

### Verify the site

Run `docker compose ps` and `curl -fsS https://chat.example.org/v1/limits`. Obtain `verify-deployment.sh` and a matching frontend manifest independently from a trusted build. Use `web/SHA256SUMS` inside the release archive or `web/dist/SHA256SUMS` from a separate source build. The outer archive checksum covers a different file. Never fetch the reference from the site under test.

```bash
bash verify-deployment.sh https://chat.example.org /path/to/web/SHA256SUMS
```

Join by scanning the QR code over a mobile network. Exchange text and check both receipts. Opening the used invitation again should show **Invite expired** with HTTP 410. End the chat and check both pages. Inspect test logs for invitation paths and messages. Keep real invitations out of shell history, tickets and logs.

### Deployment troubleshooting

| Symptom | First checks |
| --- | --- |
| No certificate | Check `docker compose logs --tail=80 web`, A and AAAA records, inbound reachability and port conflicts. Carrier NAT may block inbound traffic. If another proxy owns the ports, see the Nginx setup below. |
| Homepage works but room creation returns 403 | Use the configured hostname. Check for another proxy rewriting Host or Origin. Preserve the shared network and loopback settings. |
| Room creation returns 429 during a build | Check `paused` at `/v1/limits` and look for `Overloaded` in relay logs. The relay [recovers in stages](#adaptive-control) after load drops. If load is normal, check creation rates and waiting room counts. |
| Invite returns 503 | Check the process and bandwidth settings with `docker compose logs --tail=80 relay`. An expired invitation normally returns 410. |
| Image pull fails | Check that the version has a public image. Maintainers should verify GHCR visibility after first publication. Use the source build if needed. |

## Deploy a release

Each standalone Linux package includes the relay executable, compiled website and an Nginx example. You can deploy it without Docker, Node.js, npm, Rust or Cargo. This example uses Nginx on the same host for HTTPS.

**1. Download and verify.** Run `uname -m` on the server. Download one matching archive and `SHA256SUMS` from the same [GitHub release](https://github.com/Irreplaceable11/ephemeral-chat/releases) into an empty directory. Skip the automatically generated Source code archives. Both architectures are available starting with v0.6.0.

| `uname -m` | File to download (v0.6.0 example) |
| --- | --- |
| `x86_64` | `ephemeral-chat-v0.6.0-linux-amd64.tar.gz` |
| `aarch64` or `arm64` | `ephemeral-chat-v0.6.0-linux-arm64.tar.gz` |

GNU `sha256sum --ignore-missing` skips the other architecture. Check for your filename followed by `OK`. If you have the original v0.6.0 checksum file, download it again before verifying arm64.

```bash
sha256sum --ignore-missing -c SHA256SUMS &&
  tar -xzf ephemeral-chat-v*-linux-*.tar.gz &&
  cd ephemeral-chat &&
  cp -n relay.env.example relay.env
```

**2. Configure once and start the relay.** In `relay.env`, uncomment `TRUSTED_PROXY=127.0.0.1` and set `PUBLIC_BANDWIDTH_MBPS` to your uplink speed (5 in the example). Leave `FRONTEND_ORIGIN` commented for automatic same-origin checks with this Nginx setup. Run this command from the extracted directory each time you start the relay.

```bash
./ephemeral-relay --config relay.env
```

> **Already using v0.2.0?** That release predates `--config` and the bundled Nginx example. Also uncomment `FRONTEND_ORIGIN` in `relay.env` and set it to your public HTTPS origin, such as `https://chat.example.org`. For a trusted file you have reviewed, run `(set -a; . ./relay.env && exec ./ephemeral-relay)` in Bash in place of the command above. Get the [Nginx example from the repository](https://github.com/Irreplaceable11/ephemeral-chat/blob/HEAD/server/nginx.conf.example).

**3. [Configure Nginx and verify the deployment](#nginx-example).** Use the bundled `nginx.conf.example`. Serve only the extracted `web/` subdirectory to keep the configuration and executable private.

For upgrades, extract into a new directory, keep your own `relay.env` and review changes in the new template. Restarting the relay ends active sessions.

## Try it locally

For local development and preview from source, you need Node.js 24, npm, Rust, and Cargo. The repository includes the browser WASM build. If you change the cryptography module, follow the [rebuild instructions](../crypto/README.md) (in Chinese). Open two terminals at the repository root.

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

1. Open [http://localhost:5173](http://localhost:5173). Select **Start a private chat**, then **Copy link**.
2. Paste the complete link into a second browser window on the same computer. Select **Join chat**. Once the handshake completes, send a message and look for **Delivered** in the sender’s window.
3. Select **End**, then **End and clear**. Keep both devices online and check that both pages leave the chat. While offline, you can only confirm local cleanup. Copies saved elsewhere remain available.

For development, run `npm run dev` in `web/` instead of building and starting the preview. Both modes use port 5173. The default invitation points to `localhost`, so scanning the QR code on a phone would direct the phone to itself. To test across devices, use an HTTPS site that both devices can reach.

## Invitations and reconnection

| Stage | What happens |
| --- | --- |
| Waiting for a guest | The invitation lasts up to 30 minutes from room creation. If the host disconnects, they have up to 180 seconds to reconnect. The guest cannot join while the host is offline. |
| Pairing | The relay invalidates the invitation and starts a fresh 30-minute timer. Messaging becomes available once both clients complete the encrypted handshake. |
| Disconnected during chat | Keep the original page open. The client checks the connection and reconnects automatically in the foreground. The relay allows up to 300 seconds after detecting a disconnect. Neither grace period extends the current deadline. |
| Refreshing or closing the page | The browser cannot recover the session keys. After pairing, you will need a new invitation. |

The `#secret=…` fragment contains the invitation key. The [client entry point](../web/src/main.ts) reads it and immediately removes it from the address bar. Copying the guest’s address bar at that point gives you an incomplete link. The [v2.2 design](%E4%B8%B4%E6%97%B6%E8%81%8A%E5%A4%A9%E8%AE%BE%E8%AE%A1%E4%B8%8E%E5%BC%80%E5%8F%91-v2.2.md) (in Chinese) describes a manual check. The current clients exchange `CONFIRM` and `READY` automatically and use a separate secret for reconnection.

Open session details to compare the first handshake's safety code by phone or in person. End the session if the codes differ. This check is optional. Reconnecting preserves the original displayed code.

## Optional direct transfers

Rooms start on the relay. With two compatible clients and `P2P_ENABLED=true`, select **Relay · Go direct**. Both people must consent before the browser starts WebRTC or contacts STUN. Even a failed attempt can expose your public IP, approximate location and ISP to the other person. UDP can bypass HTTP proxies. Compare the safety code first. No microphone or camera is requested.

Only attachments use reliable, ordered data channels. The Worker encrypts them separately. Compatible clients try to add a second connection once the first is ready. **P2P ×2** means chunks of the same file can travel in parallel. Older clients and devices unable to open a second connection keep using one. If one path fails, the peers try to recover missing ciphertext over the surviving connection. The receiver still verifies the entire file. Speed depends on network conditions.

Text, signaling, receipts for text and room controls stay on WebSocket. Select the P2P button to disconnect both paths. Hiding the page, a detected network switch or reconnect revokes consent. If direct mode ends mid-transfer, the file will not be resent automatically over the relay. Check with the recipient and select the file again. Large attachments require a new direct connection.

Direct limits default to one file up to 100 MiB or a processed image up to 15 MiB, with a 100 MiB retained attachment budget. Save and release earlier files first. Browsers may use temporary storage for Blobs. Use lower limits on memory-constrained devices.

### Enable direct transfers and self-hosted STUN

Both features default to off. For LAN transfers, set `P2P_ENABLED=true` to try host candidates alone. Across networks, STUN helps browsers discover public mappings. It does not carry file data or guarantee connectivity. Pianyu has no built-in TURN or default third-party STUN service.

For self-hosted IPv4 STUN, back up the active `relay.env` and update the settings below. Keep existing proxy and bandwidth settings. The release ships `relay.env.example` next to the executable. The [source template](https://github.com/Irreplaceable11/ephemeral-chat/blob/main/server/relay.env.example) is also available. Replace `chat.example.org` with a hostname that routes directly to the STUN host.

```ini
P2P_ENABLED=true
P2P_MAX_FILE_MIB=100
P2P_MAX_IMAGE_MIB=15
P2P_CONNECT_TIMEOUT_MS=8000
STUN_ENABLED=true
STUN_ADDR=0.0.0.0:3478
STUN_PUBLIC_URL=stun:chat.example.org:3478
```

- The example uses the default direct limits. The valid ranges are 1–100 MiB per file, 1–15 MiB per processed image and 3000–30000 ms for setup. A malformed or out-of-range number disables direct transfers. The relay remains available.
- **Self-hosted and external STUN together**. If your server has only IPv4, keep the settings above and add `STUN_PUBLIC_URLS=stun:stun.cloudflare.com:3478` on its own line. Devices with IPv6 connectivity can then use [Cloudflare STUN](https://developers.cloudflare.com/realtime/turn/) to discover their IPv6 addresses. Your server needs no AAAA record.
- **External STUN only**. Keep `P2P_ENABLED=true`, set `STUN_ENABLED=false` and replace `STUN_PUBLIC_URL` with a trusted external endpoint. No local UDP port is needed.

If `STUN_PUBLIC_URLS` already exists, append addresses on the same line, separated by commas. The combined list includes up to four distinct addresses. Both people can review the list before consent. After consent, browsers may contact every listed endpoint even when the local service works. Each contacted service can see the source IP address and port.

### Protect the public STUN port

The built-in listener handles Binding requests only. It processes up to 256 packets per second globally and 12 per IPv4 address or IPv6 /64 prefix. Spoofed UDP requests can still cause reflection. Configure source address validation and rate limits at the network edge before allowing inbound **UDP 3478** in the host and cloud firewalls. Forward that UDP port if the server is behind NAT. Keep TCP 8787 on loopback. No Nginx changes are needed.

For nftables hosts with symmetric IPv4 routing, you can integrate these rules into your persistent configuration. They filter traffic to UDP 3478 without opening the port. On multihomed hosts or asymmetric routes, review the [reverse path check](https://netfilter.org/projects/nftables/manpage.html) first to avoid dropping legitimate traffic.

```nft
table ip pianyu_stun {
    chain incoming {
        type filter hook input priority -5; policy accept;
        iifname != "lo" udp dport 3478 fib saddr . iif oif missing counter drop
        iifname != "lo" udp dport 3478 limit rate over 256/second burst 256 packets counter drop
    }
}
```

Save the example as `pianyu-stun.nft` and check it with `sudo nft -c -f pianyu-stun.nft`. If the table name is unused, load it temporarily with `sudo nft -f pianyu-stun.nft` and inspect drop counters with `sudo nft list table ip pianyu_stun`. Keep existing firewall rules intact. If you cannot protect a public listener, consider trusted external STUN.

### Apply and verify

**Restarting the relay ends active rooms.** Wait until sessions have finished. Process environment variables take precedence over the file. The example assumes a systemd unit named `ephemeral-chat.service` started with `--config relay.env`. For a manual deployment, restart `./ephemeral-relay --config relay.env` in the application directory. No frontend rebuild is needed.

```sh
sudo systemctl restart ephemeral-chat.service
sudo systemctl is-active ephemeral-chat.service
sudo ss -lunp 'sport = :3478'
curl -fsS https://chat.example.org/v1/limits
```

1. For self-hosted STUN, check that `ephemeral-relay` owns UDP 3478. With the example settings the API should report `p2pFile: 100`, `p2pImage: 15`, `p2pTimeout: 8000` and `stun: "stun:chat.example.org:3478"`. This confirms what clients receive.
   If you added Cloudflare as shown above, also check for `stunExtra: "stun:stun.cloudflare.com:3478"`.
2. From an external network, run `turnutils_stunclient -p 3478 192.0.2.10` with [coturn’s STUN client](https://manpages.debian.org/bookworm/coturn/turnutils_stunclient.1.en.html). Replace the example IP with the public IPv4 address of your STUN hostname. Check that the response contains the client’s mapped address.
3. Refresh two devices on different networks and join a new room. Keep both pages visible and compare safety codes. Select **Relay · Go direct** and **Request P2P**. The other person selects **Allow P2P**. Once **P2P** or **P2P ×2** appears, transfer a small file and compare its contents. Disconnect P2P and verify text delivery.

| Symptom | What to check |
| --- | --- |
| No direct transfer button | Check both client versions, `p2pFile` in the public API response, the active config path, environment overrides, numeric limits and service logs. |
| URL advertised but no mapping | Run `sudo journalctl -u ephemeral-chat.service -n 50 --no-pager`. Chat can work even if binding fails. Check port conflicts, DNS, UDP forwarding and both firewalls. Avoid unreachable AAAA records for IPv4-only listeners. |
| Setup times out despite a mapping | Try a different network. Restrictive NAT or UDP policies may block direct transfers. One connection is sufficient. If neither works, resend within relay limits. |

To roll back, restore the backup and restart. To disable both features manually, set `P2P_ENABLED=false` and `STUN_ENABLED=false`, remove the public URLs, restart and revoke dedicated UDP access or forwarding rules. See [protocol and operational risks](https://github.com/Irreplaceable11/ephemeral-chat/blob/main/docs/p2p.md) and [local test results](https://github.com/Irreplaceable11/ephemeral-chat/blob/main/docs/p2p-tests.md).

## Messages and relay attachments

After an attachment is accepted, both pages request a screen wake lock while visible. Completing or canceling releases the automatic request. A manually enabled lock remains active. Keep the screen on if the browser cannot grant the request. Locking the screen or hiding the page still ends direct mode.

- **Text** is limited to 8 KiB per message, measured in UTF-8 bytes. If JSON escaping exceeds the frame limit, the editor keeps the draft and asks you to split it. Press Enter to send or Shift + Enter for a new line. The page trims older entries when the history exceeds 500 entries or 2 MiB of text.
- **Files** must be nonempty and default to a 10 MiB limit. The recipient can accept or decline each offer. Only one transfer can run at a time. The page retains up to 50 MiB of received attachments. To free space, save a file and select **Release attachment**.
- **Images** can be still JPEG, PNG, or WebP files up to 25 MiB and 12 megapixels. The browser caps the longer side at 2048 pixels and adjusts quality and dimensions, targeting 400 KiB with a hard 2 MiB output limit by default. Large PNGs may become WebP with transparency preserved. Send originals as files within the file limit.

**Sending** means the client is processing the message. **Sent** means the browser’s WebSocket accepted it. The recipient’s Worker acknowledges text once it has decrypted, validated, and queued it for display. For attachments, the recipient first verifies the SHA-256 digest of the entire file. **Delivered** confirms receipt, without implying that anyone read or saved the content.

When both clients and the relay support retries, you can keep submitting texts during a foreground disconnect. Each text has a 2-minute window starting when you press Send. After authentication, the page sends queued and unconfirmed texts in order, encrypting them again with their original message IDs. The recipient acknowledges duplicates without displaying them twice. When the window closes, **Not sent** means no attempt was made. For **Status unknown**, check with the recipient. Retries use only the original page’s in-memory history. Trimming a message, losing the page or ending the session cancels future attempts. Images and files are never resent automatically.

Updated connections use 10-second heartbeats. The relay marks a client offline after 30 seconds without a valid response. Foreground probes time out after 5 seconds and connection attempts after 10 seconds. Upgrade the relay before updating the clients. Mixed versions disable automatic text retries.

The page conceals messages in the background. A suspended browser tab may delay receipts. The theme menu offers system, light, and dark modes. Your choice lasts for the current page and preserves drafts and timers. Session details appear in a sidebar at widths of 1024 CSS pixels and above. On narrower screens, open them from the top bar.

## Verification

Install the frontend dependencies and Rust Clippy. Run [check.sh](../check.sh) from the repository root in Bash with `sha256sum` available.

- `bash check.sh` checks protocol vectors, runs tests and Clippy for both Rust crates, tests WASM and the Worker, type-checks and builds the client, and verifies `SHA256SUMS`. It rebuilds `web/dist`.
- `bash check.sh --browser` adds [two-client browser tests](../web/test/browser.mjs). Keep the relay and preview server running. The tests cover themes, layouts, single-use invitations, delivery receipts, downloads, image previews, reconnection, and session cleanup.

The browser tests look for an executable at `CHROME_PATH`, then Chrome and Edge at their default Windows paths, then Playwright Chromium. Set `CHAT_ORIGIN` to override the default test URL of `http://localhost:5173`.

## Relay configuration and deployment

### Choose your setup

| Setup | What to configure |
| --- | --- |
| Local Vite development or preview | Follow [Try it locally](#try-it-locally). Leave the origin and proxy variables unset. |
| Nginx terminates HTTPS on the same host as Rust | Configure the domain in Nginx. Set `TRUSTED_PROXY=127.0.0.1` and the outbound bandwidth allocated to this relay. |
| Separate hosts or containers | Loopback generally refers to the current host or container. Use a private network, trust the proxy IP the relay actually sees and restrict access to the relay port. |
| Restrict access to one browser origin | Set `FRONTEND_ORIGIN=https://chat.example.org`. This replaces automatic matching and excludes other domains even when same-origin. |

### Nginx example

Assume DNS and a TLS certificate for `chat.example.org` are ready and Nginx receives requests directly, without a CDN. The browser connects to Nginx on port 443. Nginx forwards API requests to Rust on local port 8787. Keep 8787 private.

**1. Start the relay** as described in [Deploy a release](#deploy-a-release) and leave the terminal open. For a persistent service, use absolute paths in systemd's `ExecStart=`, for example `/srv/ephemeral-chat/ephemeral-relay --config /etc/pianyu/relay.env`.

Write one unquoted `KEY=value` per line, with comments on separate lines starting with `#`. **Process environment variables take priority over file settings, followed by built-in defaults.** Without `--config`, the relay uses environment variables and defaults only. You can still use systemd's `EnvironmentFile=` or a container's `--env-file`. Relative paths resolve from the working directory. Restart the relay to apply changes. No frontend rebuild is needed.

**2. Configure Nginx.** Copy the bundled `nginx.conf.example` to a file included by the `http {}` block, such as `/etc/nginx/conf.d/pianyu.conf`. Replace every occurrence of `chat.example.org`, both certificate paths and the `root` path. The example assumes extraction under `/srv`. Nginx needs read access to `/srv/ephemeral-chat/web`, the `http_auth_request_module` module and `mime.types` included in `http {}`. The example disables site access and error logs to keep invitation paths private.

The repository’s Nginx example enables Gzip for JavaScript, CSS and WebAssembly (WASM). Browsers can cache JS, CSS and WASM files under `/assets/` for one year when their names include an eight-character build hash. Deploy the new hashed filenames and matching HTML together on each update. HTML, invitation pages and API responses keep `Cache-Control: no-store`. Gzip is disabled for the API.

The picker loads a list of 450 common emoji on demand and inserts the selected character at the cursor. The picker and messages use system fonts without fetching emoji artwork or fonts. Emoji travel as encrypted text and can be copied. Appearance varies by device, and older systems may lack newer emoji. With the local relay and frontend running, run `node test/emoji.mjs` in `web/` to verify messaging and network requests.

The example uses `listen 443 ssl http2;` and requires the Nginx HTTP/2 module. On Nginx 1.25.1 or later, use `listen 443 ssl;` and a separate `http2 on;` directive. WebSocket upgrades still use HTTP/1.1.

The build generates precompressed Brotli files (`.br`) for hashed assets. If Nginx has loaded `ngx_http_brotli_static_module`, uncomment `brotli_static on;` in the example. Keep Gzip as a fallback and deploy the `.br` files alongside the originals. Browsers request the original URLs and verify integrity after decompression.

For source builds, use [server/relay.env.example](../server/relay.env.example) and [server/nginx.conf.example](../server/nginx.conf.example) from the repository and serve `web/dist/`.

These three lines preserve the browser-facing host and port, report the external scheme and replace any incoming address list with the IP Nginx sees.

```nginx
proxy_set_header Host              $http_host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Forwarded-For   $remote_addr;
```

**3. Test and reload** in a second terminal, using your own domain.

```bash
sudo nginx -t && sudo nginx -s reload
curl -fsS https://chat.example.org/v1/limits
bash verify-deployment.sh https://chat.example.org
```

JSON confirms the settings endpoint is reachable. Create and join a room in two windows and exchange messages to test WebSockets. For **403** on creation or upgrade, check for a leftover `FRONTEND_ORIGIN`, then verify the proxy IP, scheme, host and port. If unrelated users hit **429** together, check whether they share the proxy's IP quota.

### Listening address, invitations and proxies

| Variable | Default | Purpose |
| --- | --- | --- |
| `RELAY_ADDR` | `127.0.0.1:8787` | Where Rust accepts connections. Only local clients can reach the default. If you change it, update both Nginx `proxy_pass` entries and the [local Vite target](../web/vite.config.ts). |
| `TRUSTED_PROXY` | Unset | IP of the proxy connecting directly to Rust, without a port. Only this peer may report the client IP and external scheme. Otherwise the relay ignores forwarding headers and counts the direct IP. |
| `PROXY_HOPS` | `1` | Positive integer selecting an address for rate limits, counting from the right of `X-Forwarded-For`. Applies only to the trusted peer. |
| `FRONTEND_ORIGIN` | Automatic same-origin | Room creation and WebSocket upgrades check the browser origin against the public scheme, host and port. To pin one origin use e.g. `https://chat.example.org:8443` without a path, trailing slash or wildcard. |
| `WEB_DIST` | Unset | Set the build directory only to let Rust serve `index.html` for valid invitations. Leave unset when Nginx serves the site. |
| `DISABLE_CREATE` | Unset | Set to `1` to refuse new rooms. This check does not block joins. Restarting the relay clears existing rooms. |

**Choosing `PROXY_HOPS`.** The example writes one address, so keep `1`. With a trusted CDN, if the final header contains `client IP, CDN IP`, use `2` only when the CDN cannot be bypassed and the chain is fixed and trusted. If Nginx already verified and forwarded just the client IP, keep `1`. A missing or too-short list returns 400.

Automatic checks use `Host` for the public address. HTTPS requires a trusted proxy to set `X-Forwarded-Proto: https`. Reject unknown hostnames at the edge and never copy the browser's `Origin` into the target host. Plain HTTP is limited to `localhost`, `127.0.0.1` and `[::1]`. Pinning an origin does not change the API URL used by the browser.

### Resource configuration

Keep **`shared`** when other services use the host. Select `dedicated` for a relay-only machine. These budgets guide sizing and pressure detection. They do not preallocate resources.

| Mode | CPU | RAM | Uplink | Busy CPU / RAM | Overloaded CPU / RAM |
| --- | ---: | ---: | ---: | ---: | ---: |
| `shared` (default) | 50% | 25% | 60% | 65% | 80% |
| `dedicated` | 90% | 75% | 90% | 80% | 95% |

With no system quotas, a shared 2 CPU, 4 GiB host with a 5 Mbps uplink budgets 1 CPU, 1 GiB and 3000 kbps, yielding 512 sockets, 512 rooms and 32 MiB of queues. An 8 CPU, 16 GiB host with 20 Mbps budgets 4 CPUs, 4 GiB and 12000 kbps. 1 Mbps equals 1000 kbps. 1 MiB equals 1024 KiB.

**Configuration priority** runs from absolute settings to explicit percentages, detected quotas and finally mode defaults. OS hard limits always apply.

- CPU and memory are independent. The relay checks visible ancestor quotas on standard Linux cgroup v2 mounts. A container with 2 CPUs and 4 GiB uses both allocations directly. A CPU-only quota leaves the memory percentage in effect. A reduced CPU affinity mask counts as an allocation. Container presence alone does not bypass the shares.
- Explicit percentages subdivide available resources. For example, `CPU_SHARE_PERCENT=50` on a 2 CPU container budgets 1 CPU. If quotas are hidden, override threads, capacity and buffers manually. At startup, compare the detected `Hardware` and calculated `budget` in the log.
- Bandwidth is manual. For a preassigned 3 Mbps slice, set `PUBLIC_BANDWIDTH_MBPS=3` with `BANDWIDTH_SHARE_PERCENT=100`, or set `RELAY_EGRESS_KBPS=3000` directly. Split a shared line among instances yourself.

Example for 8 CPUs, 16 GiB and 20 Mbps with custom budgets of 4.8 CPUs, about 6.4 GiB and 14 Mbps, plus an independent socket limit:

```dotenv
SERVER_MODE=shared
PUBLIC_BANDWIDTH_MBPS=20
CPU_SHARE_PERCENT=60
MEMORY_SHARE_PERCENT=40
BANDWIDTH_SHARE_PERCENT=70
MAX_SOCKETS=1500
```

Setting `RELAY_BULK_KBPS` or `IMAGE_TARGET_KIB` pins that value while other controls remain adaptive. Set `ADAPTIVE_LIMITS=0` to freeze startup values. Unset overrides to restore automatic values. Empty or invalid numeric settings fail startup. When upgrading, check any old bulk override. For example, 3500 kbps exceeds the new 3000 kbps shared default on a 5 Mbps uplink. Remove the override or explicitly adjust the total.

| Variable | Default | Meaning and integer range |
| --- | --- | --- |
| `SERVER_MODE` | `shared` | Choose `shared` or `dedicated`. |
| `PUBLIC_BANDWIDTH_MBPS` | 5 | Public uplink capacity, 1–1000 Mbps. |
| `CPU_SHARE_PERCENT` | Mode or quota | 1–100% of available CPU for worker sizing, capacity and load checks. |
| `MEMORY_SHARE_PERCENT` | Mode or quota | 1–100% of available memory for capacity, buffers and load checks. |
| `BANDWIDTH_SHARE_PERCENT` | Mode | 1–100% of the uplink. The resulting budget must be at least 128 kbps. |
| `ADAPTIVE_LIMITS` | 1 | 1 enables live adjustment. 0 sizes the relay only at startup. |
| `TOKIO_WORKER_THREADS` | CPU budget rounded up, 1–256 | Network workers, 1–256. A fractional CPU below one gets one worker. |
| `MAX_SOCKETS` | Auto capacity | Concurrent WebSockets including pre-authentication, 1–100000. |
| `MAX_ROOMS` | Auto capacity | Live rooms including waiting rooms, 1–100000. |
| `MAX_SOCKETS_PER_IP` | 16 | Concurrent sockets per IPv4 address or IPv6 /64, 1–100000. |
| `MAX_WAITING_PER_IP` | 20 | Waiting rooms per source, 1–100000. |
| `RELAY_BUFFER_MIB` | Auto capacity divided by 16, rounded down | Shared memory for queued data, 1–1024 MiB. Increasing this does not speed up the network. Total process memory can be higher. |
| `RELAY_EGRESS_KBPS` | Uplink times bandwidth share | Binary egress budget, 128–1000000 kbps, capped by public bandwidth when explicitly specified. |
| `RELAY_BULK_KBPS` | 7/9 of total at normal load | Shared sublimit for frames over 2048 bytes, from 128 kbps to total egress. |
| `MAX_FILE_MIB` | Bandwidth tier | Per-file limit, 1–25 MiB. |
| `MAX_IMAGE_MIB` | Bandwidth tier | Processed image limit, 1–10 MiB. |
| `IMAGE_TARGET_KIB` | Bandwidth tier and load | Compression goal in KiB, from 1 up to the image limit. A larger result can still be sent within `MAX_IMAGE_MIB`. |

Auto capacity takes the smaller of 1024 connections per budgeted CPU and one connection per 2 MiB of budgeted memory (1.5 MiB in dedicated mode), rounded down and clamped to 2–8192. The automatic queue minimum is 1 MiB. Detection falls back to 1 CPU or 2048 MiB respectively. Validate capacity under your own workload. Attachment defaults use the final binary egress budget.

| Egress kbps | 128–8999 | 9000–17999 | 18000–44999 | ≥45000 |
| --- | ---: | ---: | ---: | ---: |
| File limit in MiB | 10 | 15 | 25 | 25 |
| Image limit in MiB | 2 | 3 | 5 | 10 |
| Normal target in KiB | 400 | 600 | 800 | 1200 |

### Enforcing OS limits

CPU and memory budgets guide the application. For hard limits, use a systemd service configuration like this or Docker flags `--cpus=1 --memory=1g`. The example assigns one logical CPU's worth of time and 1 GiB. Adjust for your machine.

```ini
[Service]
CPUQuota=100%
MemoryHigh=768M
MemoryMax=1G
```

At the memory ceiling the OS may terminate the relay, ending all rooms. Normally leave CPU and memory percentages unset when using these quotas.

### Adaptive control

Every five seconds the relay samples CPU, memory, queue and socket utilization, binary egress and mean short-frame send delay. Three consecutive higher-pressure samples tighten limits. Twelve lower-pressure samples relax them by one level. Example for 5 Mbps without overrides:

| Pressure | Bulk kbps | Image target KiB | Room creations/min (source / global) | New attachments |
| --- | ---: | ---: | --- | --- |
| Idle | 2800 | 500 | 10 / 600 | Allowed |
| Normal (startup) | 2333 | 400 | 10 / 600 | Allowed |
| Busy | 1666 | 250 | 5 / 300 | Slower |
| Overloaded | 666 | 150 | Paused | Paused |

Bulk rates use 42/45, 35/45, 25/45 and 10/45 of total egress respectively, with a 128 kbps floor. Image targets use 125%, 100%, 62.5% and 37.5% of normal, capped at the hard image limit. Transitions preserve existing connections and transfers. Deploy the relay first and proxy `GET /v1/limits` and WebSocket subprotocol negotiation. Updated clients receive changes on heartbeats. Server throttling also covers older clients.

Check the current policy with `curl -fsS http://127.0.0.1:8787/v1/limits`. When `paused` is true, updated clients pause new attachments. Load transitions log aggregate metrics.

CPU and memory each use the highest utilization across the host, visible quotas and the relay's own budget. Process memory uses resident size.

- **Overloaded** when CPU or memory reaches the mode's overload threshold, queue utilization reaches 95%, or mean short-frame delay reaches 1000 ms.
- **Busy** when CPU or memory reaches the mode's busy threshold, queue utilization reaches 80%, socket utilization reaches 85%, binary egress reaches 90% of its budget, or mean short-frame delay reaches 250 ms.
- **Idle** when CPU, memory, queue, sockets and egress are below 35%, 65%, 10%, 30% and 30% respectively, with mean short-frame delay below 50 ms. All other samples are normal.

The relay queues requests in arrival order using ciphertext length. Each budget permits a one-frame burst (48 KiB). Short messages and receipts can use the remaining capacity while large frames are throttled. Long texts may count as bulk and short final chunks may count as small. Ciphertext remains ordered within a connection. Heartbeats and session controls can pass queued data. Browsers enforce attachment sizes. For a host-wide cap covering controls, TLS overhead and static assets, use network traffic shaping.

### Other reverse proxies and deployment checks

Manage frontend and relay deployment credentials separately. Check these behaviors when using another HTTPS entry point.

1. Proxy same-origin `/v1/` requests to the relay and support WebSocket upgrades at `/v1/ws`. Overwrite untrusted forwarding headers.
2. For `/r/{invite}`, send a `HEAD` request to the relay first. Serve the frontend’s own `index.html` for a valid invitation, `410.html` with HTTP 410 for an invalid invitation, and 503 if the relay is unavailable.
3. Set `Cache-Control: no-store` and `Referrer-Policy: no-referrer` on HTML, API, and invitation responses. Adapt the CSP in the [Vite preview configuration](../web/vite.config.ts) to your WSS origin. Apply CSP to Worker scripts too, and serve WASM as `application/wasm`.
4. Keep invitation paths, full URLs, credentials, and payloads out of access and error logs. The [build script](../web/integrity.mjs) generates entry-script subresource integrity metadata and `dist/SHA256SUMS`. Review source tags and verify deployed hashes before release.

Pairing or ending a room releases its waiting slot. Configure trusted proxies and limit incoming connections and requests at the edge. Both rate tables hold up to 16,384 entries each. The relay removes expired entries every five seconds and logs aggregate usage at 90% capacity. A full creation table rejects new sources.

CI runs checks and audits Rust and production npm dependencies on pushes, pull requests and a weekly schedule. It saves the frontend build and its checksum manifest. After deployment, use the manifest from the trusted build for that commit with `bash verify-deployment.sh https://chat.example.org /path/to/SHA256SUMS`. Obtain the reference manifest independently of the site under test.

## Security limits and outstanding tests

The relay sees source addresses, connection timing, traffic direction, frame counts and lengths. Clients pad text records to 256-byte boundaries up to the frame limit before encryption. Approximate lengths remain visible. A compromised page or device can expose plaintext. Physical erasure of browser and JavaScript memory copies cannot be guaranteed. The app cannot prevent screenshots, copying, or downloads, and it does not scan attachments for malware. See the [protocol and memory notes](../crypto/README.md) (in Chinese).

Independent cryptographic review and full T01–T37 acceptance are still pending. Test real phones after screen locks, app switches, network changes and background eviction. Check input methods, photo orientation and transparency, transfers at the configured size limit and peak memory use. On the target deployment, verify proxy behavior and log redaction, then measure concurrency, bandwidth, queue sizes, P95 text latency and room cleanup time.
