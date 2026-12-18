use axum::http::{HeaderMap, HeaderValue, uri::Authority};
use std::net::Ipv6Addr;

fn single<'a>(headers: &'a HeaderMap, key: &str) -> Option<&'a str> {
    let mut values = headers.get_all(key).iter();
    let value = values.next()?.to_str().ok()?;
    values.next().is_none().then_some(value)
}

// Accept only a browser origin, without userinfo, path, query or fragment.
fn canonical(scheme: &str, authority: &str) -> Option<String> {
    if authority.contains('@') {
        return None;
    }
    let addr = authority.parse::<Authority>().ok()?;
    let host = addr.host();
    let name = if let Some(v6) = host.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
        format!("[{}]", v6.parse::<Ipv6Addr>().ok()?)
    } else {
        if host.is_empty()
            || !host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
        {
            return None;
        }
        host.to_ascii_lowercase()
    };
    let default = match scheme {
        "https" => 443,
        "http" if matches!(name.as_str(), "localhost" | "127.0.0.1" | "[::1]") => 80,
        _ => return None,
    };
    let mut origin = format!("{scheme}://{name}");
    if authority.len() != host.len() {
        let port = addr.port_u16()?;
        if port == 0 {
            return None;
        }
        if port != default {
            origin.push_str(&format!(":{port}"));
        }
    }
    Some(origin)
}

pub fn configured(value: &str) -> Option<HeaderValue> {
    let (scheme, authority) = value.split_once("://")?;
    canonical(scheme, authority)?.parse().ok()
}

pub fn allows(headers: &HeaderMap, pinned: Option<&HeaderValue>, trusted: bool) -> bool {
    let Some(origin) = single(headers, "origin") else {
        return false;
    };
    if let Some(expected) = pinned {
        return expected == origin;
    }
    // The relay speaks plain HTTP. Only the configured TLS terminator can
    // assert an external scheme. It must preserve the validated public Host.
    let scheme = if trusted {
        single(headers, "x-forwarded-proto")
    } else {
        Some("http")
    };
    let (Some(scheme), Some(host)) = (scheme, single(headers, "host")) else {
        return false;
    };
    canonical(scheme, host).is_some_and(|expected| origin == expected)
}
