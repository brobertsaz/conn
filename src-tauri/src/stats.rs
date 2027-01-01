//! Processor, memory, network speed, and which countries this machine is talking to.
//! Countries come from a table inside the app. No address ever leaves the machine.
use netstat2::{get_sockets_info, AddressFamilyFlags, ProtocolFlags, ProtocolSocketInfo, TcpState};
use serde_json::json;
use std::{collections::BTreeMap, net::IpAddr, time::{Duration, Instant}};
use sysinfo::{Networks, System};
use tauri::{AppHandle, Emitter};

static GEO4: &[u8] = include_bytes!("../data/geo4.bin");
static GEO6: &[u8] = include_bytes!("../data/geo6.bin");

pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let (mut sys, mut nets) = (System::new(), Networks::new_with_refreshed_list());
        let (mut tick, mut then) = (0u32, Instant::now());
        loop {
            sys.refresh_cpu_usage();
            sys.refresh_memory();
            nets.refresh(true);
            let secs = then.elapsed().as_secs_f64().max(0.1);
            then = Instant::now();
            // Loopback and VPN tunnels would count the same bytes twice.
            let bytes: u64 = nets.iter().filter(|(n, _)| !n.starts_with("lo") && !n.starts_with("utun"))
                .map(|(_, d)| d.received() + d.transmitted()).sum();
            let _ = app.emit("stats", json!({
                "cores": sys.cpus().iter().map(|c| c.cpu_usage().round()).collect::<Vec<_>>(),
                "memory": [sys.used_memory(), sys.total_memory()],
                "network": bytes as f64 / secs,
            }));
            if tick % 4 == 0 { let _ = app.emit("countries", countries()); }
            tick = tick.wrapping_add(1);
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}

fn countries() -> BTreeMap<String, u32> {
    let mut out = BTreeMap::new();
    let all = get_sockets_info(AddressFamilyFlags::IPV4 | AddressFamilyFlags::IPV6, ProtocolFlags::TCP);
    for s in all.into_iter().flatten() {
        if let ProtocolSocketInfo::Tcp(t) = s.protocol_socket_info {
            if t.state == TcpState::Established {
                if let Some(c) = country(t.remote_addr) { *out.entry(c).or_default() += 1; }
            }
        }
    }
    out
}

fn country(ip: IpAddr) -> Option<String> {
    let (table, key, k) = match ip.to_canonical() {
        IpAddr::V4(v) if v.is_private() || v.is_loopback() || v.is_link_local() => return None,
        IpAddr::V4(v) => (GEO4, u32::from(v) as u64, 4),
        IpAddr::V6(v) => (GEO6, (u128::from(v) >> 64) as u64, 8),
    };
    let row = k + 2;
    let start = |i: usize| table[i * row..i * row + k].iter().fold(0u64, |a, &b| a << 8 | b as u64);
    let (mut lo, mut hi) = (0, table.len() / row);
    while lo < hi {
        let mid = (lo + hi) / 2;
        if start(mid) <= key { lo = mid + 1 } else { hi = mid }
    }
    let cc = std::str::from_utf8(&table[lo.checked_sub(1)? * row + k..][..2]).ok()?;
    (cc != "--").then(|| cc.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn looks_up_countries_offline() {
        let c = |s: &str| country(s.parse().unwrap());
        assert_eq!(c("8.8.8.8").as_deref(), Some("US"));
        assert_eq!(c("1.0.1.5").as_deref(), Some("CN"));
        assert_eq!(c("::ffff:8.8.8.8").as_deref(), Some("US"));
        assert_eq!(c("2001:4860:4860::8888").as_deref(), Some("US"));
        for private in ["192.168.1.4", "127.0.0.1", "::1", "fe80::1", "255.255.255.255"] { assert_eq!(c(private), None, "{private}"); }
    }
}
