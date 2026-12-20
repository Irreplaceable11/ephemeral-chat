use crate::config::Config;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    time::{Duration, Instant},
};
use stun_types::{
    attribute::XorMappedAddress,
    message::{Message, MessageWriteVec},
    prelude::*,
};
use tokio::net::UdpSocket;

fn public_url(url: &str) -> bool {
    let Some(host) = url.strip_prefix("stun:") else {
        return false;
    };
    if let Some(v6) = host.strip_prefix('[') {
        let Some((ip, rest)) = v6.split_once(']') else {
            return false;
        };
        return ip.parse::<std::net::Ipv6Addr>().is_ok()
            && (rest.is_empty() || rest.strip_prefix(':').is_some_and(valid_port));
    }
    let name = match host.split_once(':') {
        Some((name, port)) if valid_port(port) => name,
        Some(_) => return false,
        None => host,
    };
    name.len() <= 253
        && name.split('.').all(|s| {
            !s.is_empty()
                && s.len() <= 63
                && !s.starts_with('-')
                && !s.ends_with('-')
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}
fn valid_port(port: &str) -> bool {
    port.len() <= 5
        && port.bytes().all(|b| b.is_ascii_digit())
        && port.parse::<u16>().is_ok_and(|n| n != 0)
}

// Keep the first endpoint in the original scalar field for older clients.
// Publish no credentials, interface names, or private listener configuration.
fn public_urls(single: Option<String>, list: Option<String>) -> Vec<String> {
    let mut urls = Vec::new();
    let mut add = |url: &str| {
        let url = url.trim().to_ascii_lowercase();
        if !url.is_empty() && !urls.contains(&url) {
            if urls.len() < 4 && public_url(&url) {
                urls.push(url)
            } else {
                eprintln!("Skipping invalid or excess STUN endpoint")
            }
        }
    };
    if let Some(value) = single {
        add(&value)
    }
    if let Some(value) = list {
        for url in value.split(',').take(16) {
            add(url)
        }
    }
    urls
}

pub fn start(config: &Config) -> Option<Value> {
    let enabled = |k| matches!(config.get(k).as_deref(), Some("true" | "1"));
    if enabled("STUN_ENABLED") {
        let addr = config
            .get("STUN_ADDR")
            .unwrap_or_else(|| "127.0.0.1:3478".into())
            .parse::<SocketAddr>()
            .ok()
            .filter(|a| a.port() != 0);
        if let Some(addr) = addr {
            tokio::spawn(async move {
                if serve(addr).await.is_err() {
                    eprintln!("STUN unavailable; relay remains active");
                }
            });
        } else {
            eprintln!("Invalid STUN_ADDR; listener disabled");
        }
    }
    if !enabled("P2P_ENABLED") {
        return None;
    }
    let number = |key: &str, default: u32, min: u32, max: u32| {
        let Some(v) = config.get(key) else {
            return Some(default);
        };
        let value = v.parse().ok().filter(|n| (min..=max).contains(n));
        if value.is_none() {
            eprintln!("Invalid {key}; direct transfers disabled")
        }
        value
    };
    let urls = public_urls(
        config.get("STUN_PUBLIC_URL"),
        config.get("STUN_PUBLIC_URLS"),
    );
    Some(json!({
        "p2pFile":number("P2P_MAX_FILE_MIB",100,1,100)?,
        "p2pImage":number("P2P_MAX_IMAGE_MIB",15,1,15)?,
        "p2pTimeout":number("P2P_CONNECT_TIMEOUT_MS",8000,3000,30000)?,
        "stun":urls.first().map(String::as_str).unwrap_or(""),
        "stunExtra":urls.get(1..).unwrap_or_default().join(",")
    }))
}

// Public Binding only. Drop unsupported mandatory attributes and malformed
// messages silently. Never echo attributes, redirect, allocate or authenticate.
fn binding(buf: &[u8], peer: SocketAddr) -> Option<Vec<u8>> {
    if !(20..=512).contains(&buf.len())
        || buf[..2] != [0, 1]
        || buf.len() != 20 + u16::from_be_bytes([buf[2], buf[3]]) as usize
        || buf[8..20] == [0; 12]
        || peer.port() < 1024
        || peer.ip().is_multicast()
        || peer.ip().is_unspecified()
        || matches!(peer.ip(),IpAddr::V4(ip) if ip.is_broadcast() || ip.octets()[0]==0)
    {
        return None;
    }
    let mut tail = &buf[20..];
    while !tail.is_empty() {
        let [a, b, c, d, ..] = *tail else { return None };
        let length = u16::from_be_bytes([c, d]) as usize;
        if a < 128 || ([a, b] == [0x80, 0x28] && (length != 4 || tail.len() != 8)) {
            return None;
        }
        tail = tail.get(4 + length.next_multiple_of(4)..)?;
    }
    let msg = Message::from_bytes(buf).ok()?;
    let mut response = Message::builder_success(&msg, MessageWriteVec::new());
    response
        .add_attribute(&XorMappedAddress::new(peer, msg.transaction_id()))
        .ok()?;
    Some(response.finish())
}

struct Rates {
    start: Instant,
    ips: HashMap<IpAddr, u8>,
    packets: usize,
}
impl Rates {
    fn new() -> Self {
        Self {
            start: Instant::now(),
            ips: HashMap::new(),
            packets: 0,
        }
    }
    fn allow(&mut self, ip: IpAddr) -> bool {
        if self.start.elapsed() >= Duration::from_secs(1) {
            self.start = Instant::now();
            self.packets = 0;
            self.ips.clear();
        }
        self.packets += 1;
        if self.packets > 256 {
            return false;
        }
        let key = match ip.to_canonical() {
            IpAddr::V6(v) => IpAddr::V6((v.to_bits() & (!0u128 << 64)).into()),
            v => v,
        };
        let n = self.ips.entry(key).or_default();
        if *n >= 12 {
            return false;
        }
        *n += 1;
        true
    }
}
async fn serve(addr: SocketAddr) -> std::io::Result<()> {
    let socket = UdpSocket::bind(addr).await?;
    let mut rates = Rates::new();
    let mut buf = [0; 513];
    loop {
        let packet = tokio::time::timeout(Duration::from_secs(1), socket.recv_from(&mut buf)).await;
        let Ok(packet) = packet else {
            // Forget idle clients even when the listener receives no new packets.
            rates.ips.clear();
            continue;
        };
        let (len, peer) = match packet {
            Ok(packet) => packet,
            Err(e)
                if matches!(e.raw_os_error(), Some(10040 | 10054))
                    || matches!(
                        e.kind(),
                        std::io::ErrorKind::ConnectionRefused
                            | std::io::ErrorKind::ConnectionReset
                            | std::io::ErrorKind::NetworkUnreachable
                            | std::io::ErrorKind::HostUnreachable
                    ) =>
            {
                tokio::time::sleep(Duration::from_millis(5)).await;
                continue;
            }
            Err(e) => return Err(e),
        };
        if !rates.allow(peer.ip()) {
            if rates.packets > 256 {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            continue;
        }
        if let Some(out) = binding(
            &buf[..len],
            SocketAddr::new(peer.ip().to_canonical(), peer.port()),
        ) {
            let _ = socket.send_to(&out, peer).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn multiple_stun_endpoints_are_opt_in_and_bounded() {
        assert!(public_urls(None, None).is_empty());
        assert_eq!(public_urls(Some("stun:one".into()), None), ["stun:one"]);
        assert_eq!(public_urls(Some("stun:ONE".into()),Some("turn:ignored, stun:one,stun:[2001:db8::1]:3478, stun:two,stun:user@invalid,stun:three,stun:four".into())),["stun:one","stun:[2001:db8::1]:3478","stun:two","stun:three"]);
    }
    #[test]
    fn stun_urls_and_ipv6_prefix_quota() {
        for s in [
            "stun:chat.example.org:3478",
            "stun:127.0.0.1",
            "stun:[2001:db8::5]:3478",
        ] {
            assert!(public_url(s))
        }
        for s in [
            "turn:a",
            "stun:host:0",
            "stun:host:99999",
            "stun:[::1",
            "stun:a:b:c",
            "stun:a..b",
            "stun:user@host",
            "stun://a",
        ] {
            assert!(!public_url(s))
        }
        let mut r = Rates::new();
        for i in 1..=13 {
            assert_eq!(
                r.allow(format!("2001:db8:1:1::{i}").parse().unwrap()),
                i <= 12
            );
        }
        assert!(r.allow("2001:db8:1:2::1".parse().unwrap()));
    }
    const REQUEST: [u8; 20] = [
        0, 1, 0, 0, 0x21, 0x12, 0xa4, 0x42, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ];
    #[test]
    fn mapped() {
        for s in ["192.0.2.1:5000", "[2001:db8::1]:5000"] {
            let peer: SocketAddr = s.parse().unwrap();
            let out = binding(&REQUEST, peer).unwrap();
            assert_eq!(out[..2], [1, 1]);
            assert_eq!(out[8..20], REQUEST[8..]);
            assert_eq!(out[20..22], [0, 32]);
            assert_eq!(u16::from_be_bytes([out[26], out[27]]) ^ 0x2112, peer.port());
            let ip: Vec<_> = out[28..]
                .iter()
                .zip(&REQUEST[4..])
                .map(|(x, y)| x ^ y)
                .collect();
            assert_eq!(
                ip,
                match peer.ip() {
                    IpAddr::V4(v) => v.octets().to_vec(),
                    IpAddr::V6(v) => v.octets().to_vec(),
                }
            );
        }
    }
    #[test]
    fn rejects_and_bounds() {
        let peer = "127.0.0.1:3478".parse::<SocketAddr>().unwrap();
        for i in [0, 1, 3, 4, 7] {
            let mut b = REQUEST;
            b[i] ^= 1;
            assert!(binding(&b, peer).is_none());
        }
        let mut b = REQUEST;
        let mut bad_fp = REQUEST.to_vec();
        bad_fp[3] = 8;
        bad_fp.extend([0x80, 0x28, 0, 4, 0, 0, 0, 0]);
        assert!(binding(&bad_fp, peer).is_none());
        b[8..].fill(0);
        assert!(binding(&b, peer).is_none());
        assert!(binding(&[0; 513], peer).is_none());
        let mut r = Rates::new();
        for _ in 0..12 {
            assert!(r.allow(peer.ip()))
        }
        assert!(!r.allow(peer.ip()));
        for i in 1..1000 {
            r.allow(IpAddr::V4(i.into()));
        }
        assert!(r.ips.len() <= 256);
    }
}
