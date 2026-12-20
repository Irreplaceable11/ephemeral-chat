use std::{collections::HashMap, env, fs, path::Path};

#[derive(Default)]
pub struct Config(HashMap<String, String>);

impl Config {
    pub fn load() -> Result<Self, String> {
        let args: Vec<_> = env::args_os().skip(1).collect();
        match args.as_slice() {
            [] => Ok(Self::default()),
            [flag, path] if flag == "--config" => {
                let path = Path::new(path);
                fs::read_to_string(path)
                    .map_err(|e| e.to_string())
                    .and_then(|text| Self::parse(&text))
                    .map_err(|e| format!("{}: {e}", path.display()))
            }
            _ => Err("Usage: ephemeral-relay [--config FILE]".into()),
        }
    }

    // Literal values only. Never execute shell syntax or mutate the process environment.
    fn parse(text: &str) -> Result<Self, String> {
        let mut config = Self::default();
        for (i, line) in text.trim_start_matches('\u{feff}').lines().enumerate() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let n = i + 1;
            let (key, value) = line
                .split_once('=')
                .ok_or_else(|| format!("line {n}: expected KEY=value"))?;
            let (key, value) = (key.trim(), value.trim());
            if !matches!(
                key,
                "RELAY_ADDR"
                    | "P2P_ENABLED"
                    | "P2P_MAX_FILE_MIB"
                    | "P2P_MAX_IMAGE_MIB"
                    | "P2P_CONNECT_TIMEOUT_MS"
                    | "STUN_ENABLED"
                    | "STUN_ADDR"
                    | "STUN_PUBLIC_URL"
                    | "STUN_PUBLIC_URLS"
                    | "FRONTEND_ORIGIN"
                    | "TRUSTED_PROXY"
                    | "PROXY_HOPS"
                    | "DISABLE_CREATE"
                    | "WEB_DIST"
                    | "SERVER_MODE"
                    | "PUBLIC_BANDWIDTH_MBPS"
                    | "CPU_SHARE_PERCENT"
                    | "MEMORY_SHARE_PERCENT"
                    | "BANDWIDTH_SHARE_PERCENT"
                    | "ADAPTIVE_LIMITS"
                    | "TOKIO_WORKER_THREADS"
                    | "MAX_SOCKETS"
                    | "MAX_ROOMS"
                    | "MAX_SOCKETS_PER_IP"
                    | "MAX_WAITING_PER_IP"
                    | "RELAY_BUFFER_MIB"
                    | "RELAY_EGRESS_KBPS"
                    | "RELAY_BULK_KBPS"
                    | "MAX_FILE_MIB"
                    | "MAX_IMAGE_MIB"
                    | "IMAGE_TARGET_KIB"
            ) {
                return Err(format!("line {n}: unknown setting {key}"));
            }
            if value.is_empty() || (key == "DISABLE_CREATE" && !matches!(value, "0" | "1")) {
                return Err(format!("line {n}: invalid value for {key}"));
            }
            if config.0.insert(key.into(), value.into()).is_some() {
                return Err(format!("line {n}: duplicate {key}"));
            }
        }
        Ok(config)
    }

    pub fn get(&self, key: &str) -> Option<String> {
        env::var_os(key)
            .map(|value| value.to_string_lossy().into_owned())
            .or_else(|| self.0.get(key).cloned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_template_and_literal_values() {
        let sample = Config::parse(include_str!("../relay.env.example")).unwrap();
        assert_eq!(sample.0["SERVER_MODE"], "shared");
        let config = Config::parse("\u{feff}# comment\r\n\r\nWEB_DIST=./my site=a\r\n").unwrap();
        assert_eq!(config.0["WEB_DIST"], "./my site=a");
    }

    #[test]
    fn rejects_invalid_settings() {
        for line in [
            "BAD=1",
            "RELAY_ADDR",
            "TRUSTED_PROXY=",
            "DISABLE_CREATE=yes",
            "MAX_ROOMS=1\nMAX_ROOMS=2",
        ] {
            assert!(Config::parse(line).is_err(), "{line}");
        }
    }
}
