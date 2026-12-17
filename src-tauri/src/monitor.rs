use crate::models::*;
use crate::sessions::SessionManager;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

/// POSIX shell script collecting Linux /proc metrics in one SSH exec call.
/// Output is split into named sections ("@@NAME") so parsing stays resilient to
/// missing tools or files on the remote host.
pub const SNAPSHOT_SCRIPT: &str = r#"LC_ALL=C
export LC_ALL
echo "@@HOST"
hostname 2>/dev/null || uname -n 2>/dev/null || true
echo "@@UPTIME"
cut -d" " -f1 /proc/uptime 2>/dev/null || true
echo "@@LOAD"
cat /proc/loadavg 2>/dev/null || true
echo "@@CORES"
grep -c "^processor" /proc/cpuinfo 2>/dev/null || true
echo "@@MODEL"
grep -m1 "^model name" /proc/cpuinfo 2>/dev/null || true
echo "@@STAT1"
grep "^cpu " /proc/stat 2>/dev/null || true
sleep 0.35
echo "@@STAT2"
grep "^cpu " /proc/stat 2>/dev/null || true
echo "@@MEM"
cat /proc/meminfo 2>/dev/null || true
echo "@@NET"
cat /proc/net/dev 2>/dev/null || true
echo "@@DF"
df -Pk 2>/dev/null || true
echo "@@PS"
ps -eo pid=,pcpu=,pmem=,rss=,comm= 2>/dev/null || true
echo "@@END"
"#;

fn sh_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub async fn fetch_snapshot(
    sessions: &Arc<SessionManager>,
    session_id: &str,
) -> Result<MonitorSnapshot, AppError> {
    // Transport the script as base64 and decode it remotely. This avoids nested
    // single-quoted "sh -c '...'" wrappers with embedded newlines, which some SSH
    // servers / jump-only environments reject or mangle.
    let encoded = base64_encode(SNAPSHOT_SCRIPT.as_bytes());
    let base64_command = format!("echo {encoded} | base64 -d | sh");
    let base64_err: Option<AppError> = match sessions.ssh_exec(session_id, &base64_command).await {
        Ok(output) if output.contains("@@HOST") => return parse_snapshot(&output),
        Ok(output) => Some(AppError::new(
            "MONITOR_ERROR",
            format!(
                "服务器返回了无法识别的状态输出：{}",
                output
                    .chars()
                    .take(160)
                    .collect::<String>()
                    .replace('\n', " ")
                    .replace('\r', " ")
            ),
        )),
        Err(err) => Some(err),
    };
    // Fallback for minimal hosts without the base64 utility.
    let legacy_command = format!("sh -c {}", sh_quote(SNAPSHOT_SCRIPT));
    match sessions.ssh_exec(session_id, &legacy_command).await {
        Ok(output) => parse_snapshot(&output),
        Err(legacy_err) => Err(AppError::new(
            "MONITOR_ERROR",
            format!(
                "采集服务器状态失败：{}；备用方式也失败：{}",
                base64_err
                    .map(|err| err.message)
                    .unwrap_or_else(|| "无输出".to_string()),
                legacy_err.message
            ),
        )),
    }
}

fn section_lines<'a>(sections: &'a HashMap<String, Vec<String>>, name: &str) -> &'a [String] {
    sections.get(name).map(Vec::as_slice).unwrap_or(&[])
}

fn parse_sections(output: &str) -> HashMap<String, Vec<String>> {
    let mut sections: HashMap<String, Vec<String>> = HashMap::new();
    let mut current: Option<String> = None;
    for raw in output.lines() {
        let line = raw.trim_end_matches('\r');
        if let Some(name) = line.strip_prefix("@@") {
            let key = name.trim().to_string();
            sections.entry(key.clone()).or_default();
            current = Some(key);
        } else if let Some(key) = &current {
            if let Some(list) = sections.get_mut(key) {
                list.push(line.to_string());
            }
        }
    }
    sections
}

fn round1(value: f32) -> f32 {
    (value * 10.0).round() / 10.0
}

fn parse_cpu_times(line: &str) -> Option<(u64, u64)> {
    let mut parts = line.split_whitespace();
    if parts.next()? != "cpu" {
        return None;
    }
    let values: Vec<u64> = parts.take(8).filter_map(|part| part.parse::<u64>().ok()).collect();
    if values.len() < 4 {
        return None;
    }
    let total: u64 = values.iter().sum();
    let idle = values.get(3).copied().unwrap_or(0) + values.get(4).copied().unwrap_or(0);
    Some((total, idle))
}

fn parse_meminfo(lines: &[String]) -> Option<MonitorMemory> {
    let mut map: HashMap<String, u64> = HashMap::new();
    for line in lines {
        if let Some((key, rest)) = line.split_once(':') {
            if let Some(kb) = rest.split_whitespace().next().and_then(|v| v.parse::<u64>().ok()) {
                map.insert(key.trim().to_string(), kb);
            }
        }
    }
    let total_kb = *map.get("MemTotal")?;
    if total_kb == 0 {
        return None;
    }
    let free_kb = map.get("MemFree").copied().unwrap_or(0);
    let buffers_kb = map.get("Buffers").copied().unwrap_or(0);
    let cached_kb = map.get("Cached").copied().unwrap_or(0);
    let available_kb = map
        .get("MemAvailable")
        .copied()
        .unwrap_or(free_kb.saturating_add(buffers_kb).saturating_add(cached_kb));
    let used_kb = total_kb.saturating_sub(available_kb);
    let swap_total_kb = map.get("SwapTotal").copied().unwrap_or(0);
    let swap_free_kb = map.get("SwapFree").copied().unwrap_or(0);
    let swap_used_kb = swap_total_kb.saturating_sub(swap_free_kb);
    Some(MonitorMemory {
        total_bytes: total_kb.saturating_mul(1024),
        used_bytes: used_kb.saturating_mul(1024),
        available_bytes: available_kb.saturating_mul(1024),
        swap_total_bytes: swap_total_kb.saturating_mul(1024),
        swap_used_bytes: swap_used_kb.saturating_mul(1024),
        used_percent: round1(used_kb as f32 / total_kb as f32 * 100.0),
    })
}

fn parse_network(lines: &[String]) -> MonitorNetwork {
    let mut rx = 0u64;
    let mut tx = 0u64;
    for line in lines {
        if line.contains('|') {
            continue;
        }
        let Some((iface, rest)) = line.split_once(':') else {
            continue;
        };
        let name = iface.trim();
        if name.is_empty() || name == "lo" {
            continue;
        }
        let nums: Vec<u64> = rest
            .split_whitespace()
            .filter_map(|part| part.parse::<u64>().ok())
            .collect();
        if nums.len() >= 9 {
            rx = rx.saturating_add(nums[0]);
            tx = tx.saturating_add(nums[8]);
        }
    }
    MonitorNetwork {
        rx_bytes: rx,
        tx_bytes: tx,
    }
}

fn parse_disks(lines: &[String]) -> Vec<MonitorDisk> {
    let mut disks: Vec<MonitorDisk> = Vec::new();
    for line in lines {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("Filesystem") {
            continue;
        }
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() < 6 {
            continue;
        }
        let filesystem = parts[0];
        let mount = parts[5..].join(" ");
        let total_kb = parts[1].parse::<u64>().unwrap_or(0);
        let used_kb = parts[2].parse::<u64>().unwrap_or(0);
        let available_kb = parts[3].parse::<u64>().unwrap_or(0);
        if total_kb == 0 {
            continue;
        }
        let keep = mount == "/"
            || (filesystem.starts_with("/dev/")
                && !mount.starts_with("/boot/efi")
                && !mount.starts_with("/snap")
                && !mount.starts_with("/run")
                && !mount.starts_with("/sys")
                && !mount.starts_with("/proc")
                && !mount.starts_with("/dev"));
        if !keep || disks.iter().any(|d| d.mount == mount) {
            continue;
        }
        disks.push(MonitorDisk {
            mount,
            filesystem: filesystem.to_string(),
            total_bytes: total_kb.saturating_mul(1024),
            used_bytes: used_kb.saturating_mul(1024),
            available_bytes: available_kb.saturating_mul(1024),
            used_percent: round1(used_kb as f32 / total_kb as f32 * 100.0),
        });
    }
    disks.sort_by(|a, b| {
        (a.mount != "/")
            .cmp(&(b.mount != "/"))
            .then_with(|| a.mount.cmp(&b.mount))
    });
    // Allow many real mounts; the UI renders them in a fixed-height scrollable list.
    disks.truncate(64);
    disks
}

fn parse_processes(lines: &[String]) -> Vec<MonitorProcess> {
    let mut by_pid: HashMap<u32, MonitorProcess> = HashMap::new();
    for line in lines {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() < 5 {
            continue;
        }
        let Ok(pid) = parts[0].parse::<u32>() else {
            continue;
        };
        let cpu_percent = parts[1].parse::<f32>().unwrap_or(0.0);
        let mem_percent = parts[2].parse::<f32>().unwrap_or(0.0);
        let rss_kb = parts[3].parse::<u64>().unwrap_or(0);
        let name = parts[4..].join(" ");
        by_pid.entry(pid).or_insert(MonitorProcess {
            pid,
            name,
            cpu_percent,
            mem_percent,
            rss_bytes: rss_kb.saturating_mul(1024),
        });
    }
    let mut cpu_sorted: Vec<MonitorProcess> = by_pid.into_values().collect();
    cpu_sorted.sort_by(|a, b| {
        b.cpu_percent
            .partial_cmp(&a.cpu_percent)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                b.mem_percent
                    .partial_cmp(&a.mem_percent)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    });
    let mut mem_sorted = cpu_sorted.clone();
    mem_sorted.sort_by(|a, b| {
        b.mem_percent
            .partial_cmp(&a.mem_percent)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                b.cpu_percent
                    .partial_cmp(&a.cpu_percent)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    });
    let mut merged: Vec<MonitorProcess> = Vec::new();
    for process in cpu_sorted.into_iter().take(8).chain(mem_sorted.into_iter().take(8)) {
        if !merged.iter().any(|existing| existing.pid == process.pid) {
            merged.push(process);
        }
    }
    merged.truncate(12);
    merged
}

pub fn parse_snapshot(output: &str) -> Result<MonitorSnapshot, AppError> {
    let sections = parse_sections(output);
    let stat1 = section_lines(&sections, "STAT1")
        .iter()
        .find_map(|line| parse_cpu_times(line));
    let stat2 = section_lines(&sections, "STAT2")
        .iter()
        .find_map(|line| parse_cpu_times(line));
    let memory = parse_meminfo(section_lines(&sections, "MEM"));
    if stat1.is_none() && stat2.is_none() && memory.is_none() {
        return Err(AppError::new(
            "MONITOR_ERROR",
            "未能读取服务器状态：目前仅支持带 /proc 的 Linux 主机",
        ));
    }
    let usage_percent = match (stat1, stat2) {
        (Some((total1, idle1)), Some((total2, idle2))) if total2 > total1 => {
            let total_delta = total2 - total1;
            let idle_delta = idle2.saturating_sub(idle1);
            let busy = total_delta.saturating_sub(idle_delta);
            round1((busy as f32 / total_delta as f32 * 100.0).clamp(0.0, 100.0))
        }
        _ => 0.0,
    };
    let cores = section_lines(&sections, "CORES")
        .iter()
        .find_map(|line| line.trim().parse::<u32>().ok())
        .unwrap_or(0)
        .max(1);
    let model = section_lines(&sections, "MODEL")
        .iter()
        .find_map(|line| line.split_once(':').map(|(_, right)| right.trim().to_string()))
        .filter(|value| !value.is_empty());
    let hostname = section_lines(&sections, "HOST")
        .iter()
        .map(|line| line.trim())
        .find(|line| !line.is_empty())
        .map(str::to_string);
    let uptime_seconds = section_lines(&sections, "UPTIME")
        .iter()
        .find_map(|line| line.split_whitespace().next().and_then(|value| value.parse::<f64>().ok()));
    let load_avg = section_lines(&sections, "LOAD").iter().find_map(|line| {
        let values: Vec<f64> = line
            .split_whitespace()
            .take(3)
            .filter_map(|part| part.parse::<f64>().ok())
            .collect();
        if values.len() == 3 {
            Some(values)
        } else {
            None
        }
    });
    let memory = memory.unwrap_or(MonitorMemory {
        total_bytes: 0,
        used_bytes: 0,
        available_bytes: 0,
        swap_total_bytes: 0,
        swap_used_bytes: 0,
        used_percent: 0.0,
    });
    let mut processes = parse_processes(section_lines(&sections, "PS"));
    if memory.total_bytes > 0 {
        // ps reports pmem with one decimal, which turns many real processes on a
        // large-memory host into 0.0%. Recompute from RSS so rankings stay meaningful.
        for process in &mut processes {
            process.mem_percent =
                ((process.rss_bytes as f64 / memory.total_bytes as f64) * 100.0 * 100.0).round()
                    as f32
                    / 100.0;
        }
    }
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    Ok(MonitorSnapshot {
        timestamp,
        hostname,
        uptime_seconds,
        load_avg,
        cpu: MonitorCpu {
            usage_percent,
            cores,
            model,
        },
        memory,
        disks: parse_disks(section_lines(&sections, "DF")),
        network: parse_network(section_lines(&sections, "NET")),
        processes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "@@HOST
prod-web-01
@@UPTIME
123456.78 2345.67
@@LOAD
0.42 0.31 0.25 1/234 5678
@@CORES
8
@@MODEL
model name	: Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz
@@STAT1
cpu  100 0 100 800 0 0 0 0 0 0
@@STAT2
cpu 200 0 200 1100 0 0 0 0 0 0
@@MEM
MemTotal:       16384000 kB
MemFree:         1024000 kB
MemAvailable:    8192000 kB
Buffers:          512000 kB
Cached:          4096000 kB
SwapTotal:       4194304 kB
SwapFree:        3145728 kB
@@NET
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 999999 0 0 0 0 0 0 0 999999 0 0 0 0 0 0 0
  eth0: 1000 10 0 0 0 0 0 0 2000 20 0 0 0 0 0 0
@@DF
Filesystem     1024-blocks    Used Available Capacity Mounted on
/dev/vda1       104857600 52428800  52428800      50% /
tmpfs             8123456        0   8123456       0% /run
/dev/vdb1       209715200 104857600 104857600      50% /data
@@PS
101 12.5 3.2 51200 nginx
202 40.0 20.0 102400 postgres
303 4.0 30.0 204800 java
404 0.2 0.4 2048 sshd
@@END
";

    #[test]
    fn base64_encodes_monitor_script_transport() {
        assert_eq!(base64_encode(b"hello"), "aGVsbG8=");
        assert_eq!(base64_encode(b"a"), "YQ==");
        assert_eq!(base64_encode(b"ab"), "YWI=");
        assert!(!base64_encode(SNAPSHOT_SCRIPT.as_bytes()).contains('\n'));
    }

    #[test]
    fn keeps_more_than_six_interesting_disks() {
        let lines: Vec<String> = "@@DF
Filesystem     1024-blocks    Used Available Capacity Mounted on
/dev/vda1       104857600 52428800  52428800      50% /
/dev/vda2          985600   182000    737000      20% /boot
/dev/vdb1       209715200 104857600 104857600      50% /data
/dev/vdc1       209715200 104857600 104857600      50% /disk/a
/dev/vdd1       209715200 104857600 104857600      50% /disk/b
/dev/vde1       209715200 104857600 104857600      50% /disk/c
/dev/vdf1       209715200 104857600 104857600      50% /disk/d
tmpfs             8123456        0   8123456       0% /run
/dev/vdg1       209715200 104857600 104857600      50% /var/log
@@END"
            .lines()
            .map(str::to_string)
            .collect();
        let disks = parse_disks(&lines);
        assert_eq!(disks.len(), 8);
        assert_eq!(disks[0].mount, "/");
        assert!(disks.iter().any(|disk| disk.mount == "/disk/d"));
        assert!(disks.iter().any(|disk| disk.mount == "/var/log"));
        assert!(!disks.iter().any(|disk| disk.mount == "/run"));
    }

    #[test]
    fn parses_linux_proc_snapshot() {
        let snapshot = parse_snapshot(SAMPLE).expect("parse snapshot");
        assert_eq!(snapshot.hostname.as_deref(), Some("prod-web-01"));
        assert_eq!(snapshot.uptime_seconds, Some(123456.78));
        assert_eq!(snapshot.load_avg, Some(vec![0.42, 0.31, 0.25]));
        assert_eq!(snapshot.cpu.cores, 8);
        assert_eq!(snapshot.cpu.usage_percent, 40.0);
        assert_eq!(snapshot.cpu.model.as_deref(), Some("Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz"));
        assert_eq!(snapshot.memory.total_bytes, 16_384_000 * 1024);
        assert_eq!(snapshot.memory.used_percent, 50.0);
        assert_eq!(snapshot.memory.swap_used_bytes, 1_048_576 * 1024);
        assert_eq!(snapshot.network.rx_bytes, 1000);
        assert_eq!(snapshot.network.tx_bytes, 2000);
        assert_eq!(snapshot.disks.len(), 2);
        assert_eq!(snapshot.disks[0].mount, "/");
        assert_eq!(snapshot.disks[0].used_percent, 50.0);
        assert_eq!(snapshot.disks[1].mount, "/data");
        // CPU ranking puts postgres first; memory union keeps java (not in CPU top 8? it is) without duplicates.
        let pids: Vec<u32> = snapshot.processes.iter().map(|p| p.pid).collect();
        assert!(pids.contains(&101) && pids.contains(&202) && pids.contains(&303));
        assert_eq!(snapshot.processes[0].pid, 202);
        assert_eq!(snapshot.processes[0].cpu_percent, 40.0);
        assert_eq!(pids.iter().filter(|pid| **pid == 202).count(), 1);
        // RSS-based memory percent (102400 kB / 16384000 kB = 0.625% -> 0.63%).
        assert!((snapshot.processes[0].mem_percent - 0.63).abs() < 0.001);
        // The monitor script must not truncate ps to the first 100 PIDs before sorting.
        assert!(!SNAPSHOT_SCRIPT.contains("head -n 100"));
        assert!(SNAPSHOT_SCRIPT.contains("ps -eo pid=,pcpu=,pmem=,rss=,comm="));
        let missing = parse_snapshot("@@HOST
host
@@END
").unwrap_err();
        assert_eq!(missing.code, "MONITOR_ERROR");
    }
}
