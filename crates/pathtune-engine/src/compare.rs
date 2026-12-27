use crate::worker::{EngineError, EngineSupervisor};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::Mutex;

/// Secondary lazy PoB 2 engine used solely for Side-by-Side Build Compare so
/// loading a reference build never disturbs the user's active build state.
pub struct CompareManager {
    root_dir: PathBuf,
    ref_engine: Mutex<Option<EngineSupervisor>>,
    last_ref_snapshot: Mutex<Option<Value>>,
    last_ref_label: Mutex<String>,
}

impl CompareManager {
    pub fn new(root_dir: PathBuf) -> Self {
        Self {
            root_dir,
            ref_engine: Mutex::new(None),
            last_ref_snapshot: Mutex::new(None),
            last_ref_label: Mutex::new(String::new()),
        }
    }

    fn ensure_ref(&self) -> Result<(), EngineError> {
        let mut slot = self.ref_engine.lock().unwrap();
        if slot.is_none() {
            *slot = Some(EngineSupervisor::discover(&self.root_dir)?);
        }
        Ok(())
    }

    pub fn load_reference(
        &self,
        main_engine: &EngineSupervisor,
        source: &str,
        value: &str,
        name: Option<&str>,
    ) -> Result<Value, EngineError> {
        self.ensure_ref()?;
        let guard = self.ref_engine.lock().unwrap();
        let ref_eng = guard.as_ref().unwrap();
        let label = name
            .filter(|s| !s.trim().is_empty())
            .map(String::from)
            .unwrap_or_else(|| match source {
                "code" => "Reference Share Code".to_string(),
                "xml" => "Reference XML Build".to_string(),
                _ => value.to_string(),
            });

        let snap = match source {
            "golden" => ref_eng.load_golden(value)?,
            "xml" => ref_eng.load_xml(value, &label)?,
            "code" => ref_eng.load_share_code(value, &label)?,
            "url" => ref_eng.load_url(value, name)?,
            "library" => {
                let (dir, _) = crate::builds::active_builds_dir();
                let (saved_name, xml) = crate::builds::read_build_from(&dir, value)?;
                let nice = name.filter(|s| !s.trim().is_empty()).unwrap_or(&saved_name);
                ref_eng.load_xml(&xml, nice)?
            }
            "loadout" => {
                let xml = main_engine.export_xml()?;
                let mut s = ref_eng.load_xml(&xml, &format!("Stage: {}", value))?;
                if !value.trim().is_empty() {
                    s = ref_eng.set_loadout(json!({ "name": value }))?;
                }
                s
            }
            "guide" => {
                let catalog = crate::guides::GuideCatalog::new(self.root_dir.clone());
                let (gtitle, xml) = catalog.resolve_guide_xml(value)?;
                let nice = name.filter(|s| !s.trim().is_empty()).unwrap_or(&gtitle);
                ref_eng.load_xml(&xml, nice)?
            }
            other => {
                return Err(EngineError::Lua(format!(
                    "Unsupported compare reference source: {}",
                    other
                )));
            }
        };

        let resolved_label = snap
            .get("meta")
            .and_then(|m| m.get("name"))
            .and_then(|x| x.as_str())
            .unwrap_or(&label)
            .to_string();

        *self.last_ref_snapshot.lock().unwrap() = Some(snap.clone());
        *self.last_ref_label.lock().unwrap() = resolved_label;

        let mine = main_engine.get_snapshot()?;
        Ok(build_compare_report(&mine, &snap))
    }

    pub fn compare_current(&self, main_engine: &EngineSupervisor) -> Result<Value, EngineError> {
        let ref_snap = self
            .last_ref_snapshot
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| EngineError::Lua("Load a reference build first to compare.".into()))?;
        let mine = main_engine.get_snapshot()?;
        Ok(build_compare_report(&mine, &ref_snap))
    }

    pub fn clear(&self) {
        *self.last_ref_snapshot.lock().unwrap() = None;
        *self.last_ref_label.lock().unwrap() = String::new();
    }
}

fn f64_at(snap: &Value, section: &str, key: &str) -> f64 {
    snap.get(section)
        .and_then(|s| s.get(key))
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0)
}

fn dps_of(snap: &Value) -> f64 {
    let cd = f64_at(snap, "vitals", "CombinedDPS");
    if cd > 0.0 {
        cd
    } else {
        f64_at(snap, "vitals", "TotalDPS")
    }
}

fn pct_delta(mine: f64, ref_val: f64) -> f64 {
    if ref_val.abs() < 1e-9 {
        if mine.abs() < 1e-9 { 0.0 } else { 100.0 }
    } else {
        ((mine - ref_val) / ref_val.abs()) * 100.0
    }
}

fn fmt_num(v: f64) -> String {
    if v.abs() >= 1000.0 {
        let rounded = v.round() as i64;
        let s = rounded.abs().to_string();
        let mut out = String::new();
        for (i, ch) in s.chars().rev().enumerate() {
            if i > 0 && i % 3 == 0 {
                out.push(',');
            }
            out.push(ch);
        }
        let formatted: String = out.chars().rev().collect();
        if rounded < 0 { format!("-{}", formatted) } else { formatted }
    } else {
        format!("{:.0}", v)
    }
}

/// Computes a plain-English + full structured comparison between two PathTune snapshots.
pub fn build_compare_report(mine: &Value, ref_snap: &Value) -> Value {
    let mine_dps = dps_of(mine);
    let ref_dps = dps_of(ref_snap);
    let dps_diff = mine_dps - ref_dps;
    let dps_pct = pct_delta(mine_dps, ref_dps);

    let mine_ehp = f64_at(mine, "vitals", "TotalEHP");
    let ref_ehp = f64_at(ref_snap, "vitals", "TotalEHP");
    let ehp_diff = mine_ehp - ref_ehp;
    let ehp_pct = pct_delta(mine_ehp, ref_ehp);

    let metric_keys: &[(&str, &str, &str)] = &[
        ("CombinedDPS", "Combined DPS", "num"),
        ("FullDPS", "Full Combo DPS", "num"),
        ("TotalEHP", "Effective HP", "num"),
        ("Life", "Life", "num"),
        ("EnergyShield", "Energy Shield", "num"),
        ("Mana", "Mana", "num"),
        ("Spirit", "Spirit", "num"),
        ("SpiritUnreserved", "Spirit Free", "num"),
        ("Armour", "Armour", "num"),
        ("Evasion", "Evasion", "num"),
        ("CritChance", "Crit Chance", "pct"),
        ("CritMultiplier", "Crit Multiplier", "pct"),
        ("Speed", "Attack / Cast Rate", "dec"),
        ("FireResist", "Fire Res", "pct"),
        ("ColdResist", "Cold Res", "pct"),
        ("LightningResist", "Lightning Res", "pct"),
        ("ChaosResist", "Chaos Res", "pct"),
        ("PhysicalMaximumHitTaken", "Phys Max Hit", "num"),
        ("FireMaximumHitTaken", "Fire Max Hit", "num"),
        ("ColdMaximumHitTaken", "Cold Max Hit", "num"),
        ("LightningMaximumHitTaken", "Lightning Max Hit", "num"),
        ("ChaosMaximumHitTaken", "Chaos Max Hit", "num"),
        ("Str", "Strength", "num"),
        ("Dex", "Dexterity", "num"),
        ("Int", "Intelligence", "num"),
    ];

    let vitals_diff: Vec<Value> = metric_keys
        .iter()
        .map(|(k, label, fmt)| {
            let mv = if *k == "CombinedDPS" { mine_dps } else { f64_at(mine, "vitals", k) };
            let rv = if *k == "CombinedDPS" { ref_dps } else { f64_at(ref_snap, "vitals", k) };
            let diff = mv - rv;
            json!({
                "key": k,
                "label": label,
                "fmt": fmt,
                "mine": mv,
                "reference": rv,
                "diff": diff,
                "pct": pct_delta(mv, rv),
            })
        })
        .collect();

    // Tree diff
    let extract_alloc = |s: &Value| -> BTreeSet<u64> {
        s.get("tree")
            .and_then(|t| t.get("allocNodes"))
            .and_then(|a| a.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|n| n.get("id").and_then(|v| v.as_u64()))
                    .collect()
            })
            .unwrap_or_default()
    };
    let mine_nodes = extract_alloc(mine);
    let ref_nodes = extract_alloc(ref_snap);
    let only_in_mine: Vec<u64> = mine_nodes.difference(&ref_nodes).copied().collect();
    let only_in_ref: Vec<u64> = ref_nodes.difference(&mine_nodes).copied().collect();
    let shared_count = mine_nodes.intersection(&ref_nodes).count();

    // Gear diff
    let extract_gear = |s: &Value| -> BTreeMap<String, Value> {
        s.get("gear")
            .and_then(|g| g.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| {
                        let slot = item.get("slotName")?.as_str()?.to_string();
                        Some((slot, item.clone()))
                    })
                    .collect()
            })
            .unwrap_or_default()
    };
    let mine_gear = extract_gear(mine);
    let ref_gear = extract_gear(ref_snap);
    let mut gear_slots: Vec<String> = mine_gear.keys().cloned().collect();
    for k in ref_gear.keys() {
        if !mine_gear.contains_key(k) {
            gear_slots.push(k.clone());
        }
    }
    let mut gear_diff = Vec::new();
    let mut different_slots = 0usize;
    for slot in gear_slots {
        let m = mine_gear.get(&slot);
        let r = ref_gear.get(&slot);
        let m_name = m.and_then(|x| x.get("name")).and_then(|v| v.as_str()).unwrap_or("(Empty)");
        let r_name = r.and_then(|x| x.get("name")).and_then(|v| v.as_str()).unwrap_or("(Empty)");
        let m_raw = m.and_then(|x| x.get("raw")).and_then(|v| v.as_str()).unwrap_or("");
        let r_raw = r.and_then(|x| x.get("raw")).and_then(|v| v.as_str()).unwrap_or("");
        let m_rar = m.and_then(|x| x.get("rarity")).and_then(|v| v.as_str()).unwrap_or("EMPTY");
        let r_rar = r.and_then(|x| x.get("rarity")).and_then(|v| v.as_str()).unwrap_or("EMPTY");
        let same = m_name == r_name && m_raw == r_raw;
        if !same {
            different_slots += 1;
        }
        gear_diff.push(json!({
            "slotName": slot,
            "same": same,
            "mineName": if m_name.is_empty() { "(Empty)" } else { m_name },
            "mineRarity": m_rar,
            "mineRaw": m_raw,
            "refName": if r_name.is_empty() { "(Empty)" } else { r_name },
            "refRarity": r_rar,
            "refRaw": r_raw,
        }));
    }

    // Skills diff (gem names across enabled groups)
    let extract_gems = |s: &Value| -> BTreeSet<String> {
        let mut set = BTreeSet::new();
        if let Some(groups) = s.get("skills").and_then(|k| k.get("groups")).and_then(|g| g.as_array()) {
            for g in groups {
                if g.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true) {
                    if let Some(gems) = g.get("gems").and_then(|x| x.as_array()) {
                        for gm in gems {
                            if let Some(n) = gm.get("name").and_then(|v| v.as_str()) {
                                if !n.is_empty() {
                                    set.insert(n.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }
        set
    };
    let mine_gems = extract_gems(mine);
    let ref_gems = extract_gems(ref_snap);
    let gems_only_mine: Vec<String> = mine_gems.difference(&ref_gems).cloned().collect();
    let gems_only_ref: Vec<String> = ref_gems.difference(&mine_gems).cloned().collect();

    // Config diff
    let extract_cfg = |s: &Value| -> BTreeMap<String, String> {
        let mut map = BTreeMap::new();
        if let Some(opts) = s.get("config").and_then(|c| c.get("options")).and_then(|o| o.as_array()) {
            for o in opts {
                if let (Some(k), Some(v)) = (o.get("var").and_then(|x| x.as_str()), o.get("value")) {
                    map.insert(k.to_string(), v.to_string());
                }
            }
        }
        map
    };
    let mine_cfg = extract_cfg(mine);
    let ref_cfg = extract_cfg(ref_snap);
    let mut cfg_diffs = Vec::new();
    let all_cfg_keys: BTreeSet<&String> = mine_cfg.keys().chain(ref_cfg.keys()).collect();
    for k in all_cfg_keys {
        let mv = mine_cfg.get(k).map(|s| s.as_str()).unwrap_or("default");
        let rv = ref_cfg.get(k).map(|s| s.as_str()).unwrap_or("default");
        if mv != rv {
            cfg_diffs.push(json!({ "key": k, "mine": mv, "reference": rv }));
        }
    }

    // Plain-English top differences summary
    let mut bullets = Vec::new();
    if dps_diff.abs() > 1.0 {
        let verb = if dps_diff > 0.0 { "more" } else { "less" };
        bullets.push(format!(
            "Your build deals {:.1}% {} Combined DPS ({}{} DPS vs reference).",
            dps_pct.abs(),
            verb,
            if dps_diff > 0.0 { "+" } else { "" },
            fmt_num(dps_diff)
        ));
    } else {
        bullets.push("Both builds have virtually identical Combined DPS.".into());
    }
    if ehp_diff.abs() > 5.0 {
        let verb = if ehp_diff > 0.0 { "higher" } else { "lower" };
        bullets.push(format!(
            "Your Effective HP is {:.1}% {} ({}{} eHP).",
            ehp_pct.abs(),
            verb,
            if ehp_diff > 0.0 { "+" } else { "" },
            fmt_num(ehp_diff)
        ));
    }
    if !only_in_mine.is_empty() || !only_in_ref.is_empty() {
        bullets.push(format!(
            "Passive tree differs by {} allocated nodes ({} unique to you, {} unique to reference).",
            only_in_mine.len() + only_in_ref.len(),
            only_in_mine.len(),
            only_in_ref.len()
        ));
    }
    if different_slots > 0 {
        bullets.push(format!(
            "{} gear slot{} differ — click \"Test Their Item\" below to check any single slot on your build.",
            different_slots,
            if different_slots == 1 { "" } else { "s" }
        ));
    }
    if !gems_only_ref.is_empty() {
        bullets.push(format!(
            "Reference runs {} gem(s) you don't: {}.",
            gems_only_ref.len(),
            gems_only_ref.iter().take(4).cloned().collect::<Vec<_>>().join(", ")
        ));
    }

    let mine_meta = mine.get("meta").cloned().unwrap_or(json!({}));
    let ref_meta = ref_snap.get("meta").cloned().unwrap_or(json!({}));

    json!({
        "mineMeta": mine_meta,
        "refMeta": ref_meta,
        "summary": bullets,
        "vitalsDiff": vitals_diff,
        "treeDiff": {
            "sharedCount": shared_count,
            "onlyInMine": only_in_mine,
            "onlyInRef": only_in_ref,
        },
        "gearDiff": gear_diff,
        "skillsDiff": {
            "onlyInMine": gems_only_mine,
            "onlyInRef": gems_only_ref,
        },
        "configDiff": cfg_diffs,
    })
}
