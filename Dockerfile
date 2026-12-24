FROM node:24-bookworm-slim AS frontend
WORKDIR /web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM rust:1.94-slim-trixie AS relay
WORKDIR /server
COPY server/ ./
RUN cargo build --release --locked

# Release builds supply the tested website and native executable as the
# "artifacts" build context, replacing just this stage.
FROM scratch AS artifacts
COPY --from=frontend /web/dist /web
COPY --from=relay /server/target/release/ephemeral-relay /ephemeral-relay

FROM caddy:2.11.9-alpine AS caddy
FROM debian:trixie-slim
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY --from=caddy /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=artifacts /web /srv
COPY --from=artifacts --chmod=755 /ephemeral-relay /usr/local/bin/
ENV XDG_DATA_HOME=/data XDG_CONFIG_HOME=/config
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile"]
