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
    last_ref_source: Mutex<Option<(String, String)>>,
    last_ref_label: Mutex<String>,
    last_mode: Mutex<String>,
}

impl CompareManager {
    pub fn new(root_dir: PathBuf) -> Self {
        Self {
            root_dir,
            ref_engine: Mutex::new(None),
            last_ref_snapshot: Mutex::new(None),
            last_ref_source: Mutex::new(None),
            last_ref_label: Mutex::new(String::new()),
            last_mode: Mutex::new("normalized".to_string()),
        }
    }

    fn ensure_ref(&self) -> Result<(), EngineError> {
        let mut slot = self.ref_engine.lock().unwrap();
        if slot.is_none() {
            *slot = Some(EngineSupervisor::discover(&self.root_dir)?);
        }
        Ok(())
    }

    fn active_skill_name(snap: &Value) -> String {
        let main_idx = snap
            .get("skills")
            .and_then(|s| s.get("mainSocketGroup"))
            .and_then(|v| v.as_u64())
            .unwrap_or(1);
        if let Some(groups) = snap
            .get("skills")
            .and_then(|s| s.get("groups"))
            .and_then(|g| g.as_array())
        {
            if let Some(grp) = groups.iter().find(|g| {
                g.get("index").and_then(|v| v.as_u64()).unwrap_or(0) == main_idx
            }) {
                if let Some(act) = grp.get("activeContext").and_then(|a| a.as_array()).and_then(|a| a.first()) {
                    if let Some(n) = act.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                        return n.to_string();
                    }
                }
                if let Some(d) = grp.get("displaySkills").and_then(|a| a.as_array()).and_then(|a| a.first()).and_then(|v| v.as_str()) {
                    if !d.is_empty() {
                        return d.to_string();
                    }
                }
                if let Some(d) = grp.get("displayName").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                    return d.to_string();
                }
            }
        }
        String::new()
    }

    fn apply_normalized_conditions(
        ref_eng: &EngineSupervisor,
        mine: &Value,
        raw_ref_xml: &str,
        label: &str,
    ) -> Result<(Value, bool, Option<String>), EngineError> {
        let mut ref_snap = ref_eng.load_xml(raw_ref_xml, label)?;

        // Match weapon set if present
        let mine_ws = mine
            .get("meta")
            .and_then(|m| m.get("weaponSet"))
            .and_then(|v| v.as_u64())
            .unwrap_or(1) as u32;
        if let Ok(next) = ref_eng.set_weapon_set(mine_ws) {
            ref_snap = next;
        }

        // Match boss preset and shared config options
        let mut cfg_updates = serde_json::Map::new();
        if let Some(boss) = mine.get("config").and_then(|c| c.get("enemyIsBoss")).and_then(|v| v.as_str()) {
            cfg_updates.insert("enemyIsBoss".into(), Value::String(boss.to_string()));
        }
        let mine_opts: BTreeMap<String, Value> = mine
            .get("config")
            .and_then(|c| c.get("options"))
            .and_then(|o| o.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|o| {
                        let k = o.get("var")?.as_str()?.to_string();
                        let v = o.get("value")?.clone();
                        Some((k, v))
                    })
                    .collect()
            })
            .unwrap_or_default();
        if let Some(ref_opts) = ref_snap
            .get("config")
            .and_then(|c| c.get("options"))
            .and_then(|o| o.as_array())
        {
            for ro in ref_opts {
                if let Some(k) = ro.get("var").and_then(|x| x.as_str()) {
                    if let Some(mv) = mine_opts.get(k) {
                        if ro.get("value") != Some(mv) {
                            cfg_updates.insert(k.to_string(), mv.clone());
                        }
                    }
                }
            }
        }
        if !cfg_updates.is_empty() {
            let mut payload = serde_json::Map::new();
            if let Some(b) = cfg_updates.remove("enemyIsBoss") {
                payload.insert("enemyIsBoss".into(), b);
            }
            if !cfg_updates.is_empty() {
                payload.insert("options".into(), Value::Object(cfg_updates));
            }
            if let Ok(next) = ref_eng.set_config(Value::Object(payload)) {
                ref_snap = next;
            }
        }

        // Match active main skill by name when present on both builds
        let mine_skill = Self::active_skill_name(mine);
        let ref_skill = Self::active_skill_name(&ref_snap);
        let mut skills_comparable = true;
        let mut mismatch_note = None;
        if !mine_skill.is_empty() {
            let want = mine_skill.to_lowercase();
            let found_idx = ref_snap
                .get("skills")
                .and_then(|s| s.get("groups"))
                .and_then(|g| g.as_array())
                .and_then(|groups| {
                    groups.iter().find_map(|grp| {
                        let gi = grp.get("index")?.as_u64()?;
                        let act_match = grp
                            .get("activeContext")
                            .and_then(|a| a.as_array())
                            .map(|arr| {
                                arr.iter().any(|ac| {
                                    ac.get("name")
                                        .and_then(|v| v.as_str())
                                        .map(|n| n.to_lowercase() == want)
                                        .unwrap_or(false)
                                })
                            })
                            .unwrap_or(false);
                        let disp_match = grp
                            .get("displayName")
                            .and_then(|v| v.as_str())
                            .map(|n| n.to_lowercase() == want)
                            .unwrap_or(false);
                        let list_match = grp
                            .get("displaySkills")
                            .and_then(|a| a.as_array())
                            .map(|arr| {
                                arr.iter().any(|d| {
                                    d.as_str()
                                        .map(|n| n.to_lowercase() == want)
                                        .unwrap_or(false)
                                })
                            })
                            .unwrap_or(false);
                        if act_match || disp_match || list_match {
                            Some(gi)
                        } else {
                            None
                        }
                    })
                });
            if let Some(gi) = found_idx {
                if let Ok(next) = ref_eng.skill_action(json!({ "op": "select_main", "groupIndex": gi })) {
                    ref_snap = next;
                }
            } else if !ref_skill.is_empty() && ref_skill.to_lowercase() != want {
                skills_comparable = false;
                mismatch_note = Some(format!(
                    "Main skills differ ({} vs {}) — DPS is not directly comparable",
                    mine_skill, ref_skill
                ));
            }
        }

        Ok((ref_snap, skills_comparable, mismatch_note))
    }

    pub fn load_reference(
        &self,
        main_engine: &EngineSupervisor,
        source: &str,
        value: &str,
        name: Option<&str>,
    ) -> Result<Value, EngineError> {
        let mode = self.last_mode.lock().unwrap().clone();
        self.load_reference_with_mode(main_engine, source, value, name, Some(&mode))
    }

    pub fn load_reference_with_mode(
        &self,
        main_engine: &EngineSupervisor,
        source: &str,
        value: &str,
        name: Option<&str>,
        mode: Option<&str>,
    ) -> Result<Value, EngineError> {
        let chosen_mode = match mode.unwrap_or("normalized") {
            "as_saved" => "as_saved",
            _ => "normalized",
        };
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

        let raw_snap = match source {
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

        let resolved_label = raw_snap
            .get("meta")
            .and_then(|m| m.get("name"))
            .and_then(|x| x.as_str())
            .unwrap_or(&label)
            .to_string();
        let ref_xml = ref_eng.export_xml()?;

        *self.last_ref_source.lock().unwrap() = Some((resolved_label.clone(), ref_xml.clone()));
        *self.last_ref_label.lock().unwrap() = resolved_label.clone();
        *self.last_mode.lock().unwrap() = chosen_mode.to_string();

        let mine = main_engine.get_snapshot()?;
        let (final_ref, skills_ok, mismatch) = if chosen_mode == "normalized" {
            Self::apply_normalized_conditions(ref_eng, &mine, &ref_xml, &resolved_label)?
        } else {
            (raw_snap, true, None)
        };
        *self.last_ref_snapshot.lock().unwrap() = Some(final_ref.clone());

        Ok(build_compare_report_with_mode(&mine, &final_ref, chosen_mode, skills_ok, mismatch.as_deref()))
    }

    pub fn compare_current(&self, main_engine: &EngineSupervisor) -> Result<Value, EngineError> {
        let mode = self.last_mode.lock().unwrap().clone();
        self.compare_current_with_mode(main_engine, Some(&mode))
    }

    pub fn compare_current_with_mode(
        &self,
        main_engine: &EngineSupervisor,
        mode: Option<&str>,
    ) -> Result<Value, EngineError> {
        let chosen_mode = match mode.unwrap_or("normalized") {
            "as_saved" => "as_saved",
            _ => "normalized",
        };
        let src = self.last_ref_source.lock().unwrap().clone();
        let mine = main_engine.get_snapshot()?;
        *self.last_mode.lock().unwrap() = chosen_mode.to_string();

        if let Some((label, ref_xml)) = src {
            self.ensure_ref()?;
            let guard = self.ref_engine.lock().unwrap();
            let ref_eng = guard.as_ref().unwrap();
            let (final_ref, skills_ok, mismatch) = if chosen_mode == "normalized" {
                Self::apply_normalized_conditions(ref_eng, &mine, &ref_xml, &label)?
            } else {
                (ref_eng.load_xml(&ref_xml, &label)?, true, None)
            };
            *self.last_ref_snapshot.lock().unwrap() = Some(final_ref.clone());
            return Ok(build_compare_report_with_mode(
                &mine,
                &final_ref,
                chosen_mode,
                skills_ok,
                mismatch.as_deref(),
            ));
        }

        let ref_snap = self
            .last_ref_snapshot
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| EngineError::Lua("Load a reference build first to compare.".into()))?;
        Ok(build_compare_report_with_mode(&mine, &ref_snap, chosen_mode, true, None))
    }

    /// Why one build is ahead: what each build's damage leans on, and what their items would do on yours.
    /// Works on the builds as the last comparison left them.
    pub fn sources(&self, main_engine: &EngineSupervisor) -> Result<Value, EngineError> {
        let guard = self.ref_engine.lock().unwrap();
        let ref_eng = guard.as_ref().ok_or_else(|| EngineError::Lua("Load a reference build first to compare.".into()))?;
        let items: Vec<Value> = {
            let snap = self.last_ref_snapshot.lock().unwrap();
            let snap = snap.as_ref().ok_or_else(|| EngineError::Lua("Load a reference build first to compare.".into()))?;
            let gear = snap["gear"].as_array().cloned().unwrap_or_default();
            gear.iter().filter(|g| g["raw"].as_str().is_some_and(|r| !r.is_empty())).map(|g| json!({ "slotName": g["slotName"], "raw": g["raw"] })).collect()
        };
        let (mine, theirs) = std::thread::scope(|s| {
            let theirs = s.spawn(|| ref_eng.support_plan(json!({ "mode": "sources" })));
            (main_engine.support_plan(json!({ "mode": "sources", "items": items })), theirs.join())
        });
        let theirs = theirs.map_err(|_| EngineError::Lua("The reference build could not be measured.".into()))?;
        Ok(json!({ "mine": mine?, "reference": theirs? }))
    }

    pub fn clear(&self) {
        *self.last_ref_snapshot.lock().unwrap() = None;
        *self.last_ref_source.lock().unwrap() = None;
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

fn normalized_item_key(item: Option<&Value>) -> (String, String, String, u64, u64, u64, Vec<String>, Vec<String>, Vec<String>, Vec<String>) {
    let Some(it) = item else {
        return ("EMPTY".into(), String::new(), String::new(), 0, 0, 0, vec![], vec![], vec![], vec![]);
    };
    let str_at = |k: &str| it.get(k).and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase();
    let u64_at = |k: &str| it.get(k).and_then(|v| v.as_u64()).unwrap_or(0);
    let mods_of = |k: &str| -> Vec<String> {
        let mut out: Vec<String> = it
            .get(k)
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str())
                    .map(|s| s.trim().to_lowercase())
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        out.sort();
        out
    };
    let mut implicit = mods_of("implicitMods");
    let mut explicit = mods_of("explicitMods");
    let mut enchant = mods_of("enchantMods");
    let mut runes = mods_of("runeMods");
    // Fallback if snapshot gear entry only has `mods`
    if implicit.is_empty() && explicit.is_empty() && enchant.is_empty() {
        explicit = mods_of("mods");
    }
    // Strip volatile Unique ID lines if present in raw-derived fallback
    explicit.retain(|l| !l.starts_with("unique id:"));
    implicit.retain(|l| !l.starts_with("unique id:"));
    enchant.retain(|l| !l.starts_with("unique id:"));
    runes.retain(|l| !l.starts_with("unique id:"));
    (
        str_at("rarity"),
        str_at("name"),
        str_at("baseName"),
        u64_at("quality"),
        u64_at("sockets"),
        u64_at("usedRunes"),
        implicit,
        explicit,
        enchant,
        runes,
    )
}

pub(crate) fn summarize_assumptions(snap: &Value) -> Vec<String> {
    let mut chips = Vec::new();
    let boss = snap
        .get("config")
        .and_then(|c| c.get("enemyIsBoss"))
        .and_then(|v| v.as_str())
        .unwrap_or("None");
    let boss_label = match boss {
        "Boss" => "Boss",
        "Pinnacle" => "Pinnacle Boss",
        "Uber" => "Uber Pinnacle",
        _ => "Standard Enemy",
    };
    chips.push(boss_label.to_string());
    let (hits, uses) = (f64_at(snap, "vitals", "HitRate"), f64_at(snap, "vitals", "Speed"));
    if hits > 0.0 && (hits - uses).abs() > 0.01 {
        chips.push(format!("{hits:.1} hits a second, fixed by Path of Building"));
    }
    if let Some(opts) = snap.get("config").and_then(|c| c.get("options")).and_then(|o| o.as_array()) {
        for o in opts {
            let Some(var) = o.get("var").and_then(|x| x.as_str()) else { continue };
            let label = o.get("label").and_then(|x| x.as_str()).unwrap_or(var);
            let label = label.trim_end_matches([':', ' ']);
            if label.starts_with("Current ") {
                continue;
            }
            let val = o.get("value");
            let rage_unset = var == "multiplierRage" && val.map_or(true, |v| v.is_null());
            if rage_unset && o.get("shown").and_then(|s| s.as_bool()) == Some(true) {
                chips.push("Rage 0 (can gain)".to_string());
            } else if let Some(b) = val.and_then(|v| v.as_bool()) {
                if b && (var.contains("Moving") || var.contains("Leech") || var.contains("Charge") || var.contains("LowLife") || var.contains("FullLife") || var.contains("Onslaught")) {
                    chips.push(label.to_string());
                }
            } else if let Some(n) = val.and_then(|v| v.as_f64()) {
                if var.to_lowercase().contains("rage") || var.contains("Leviathan") || (n > 0.0 && var.starts_with("multiplier")) {
                    chips.push(format!("{}: {:.0}", label, n));
                }
            }
        }
    }
    chips.truncate(6);
    chips
}

/// Computes a plain-English + full structured comparison between two PathTune snapshots.
pub fn build_compare_report(mine: &Value, ref_snap: &Value) -> Value {
    build_compare_report_with_mode(mine, ref_snap, "normalized", true, None)
}

pub fn build_compare_report_with_mode(
    mine: &Value,
    ref_snap: &Value,
    mode: &str,
    skills_comparable: bool,
    skill_mismatch_note: Option<&str>,
) -> Value {
    let mine_dps = dps_of(mine);
    let ref_dps = dps_of(ref_snap);
    let dps_diff = mine_dps - ref_dps;
    let dps_pct = pct_delta(mine_dps, ref_dps);

    let mine_ehp = f64_at(mine, "vitals", "TotalEHP");
    let ref_ehp = f64_at(ref_snap, "vitals", "TotalEHP");
    let ehp_diff = mine_ehp - ref_ehp;
    let ehp_pct = pct_delta(mine_ehp, ref_ehp);

    let minions = f64_at(mine, "vitals", "MinionDPS") > 0.0 || f64_at(ref_snap, "vitals", "MinionDPS") > 0.0;
    let dps_label = if minions { "Combined DPS (one minion)" } else { "Combined DPS" };
    let metric_keys: &[(&str, &str, &str)] = &[
        ("CombinedDPS", dps_label, "num"),
        ("FullDPS", "Full Combo DPS", "num"),
        ("TotalEHP", "Effective HP", "num"),
        ("Life", "Life", "num"),
        ("EnergyShield", "Energy Shield", "num"),
        ("Mana", "Mana", "num"),
        ("Spirit", "Spirit", "num"),
        ("SpiritUnreserved", "Spirit Free", "num"),
        ("Armour", "Armour", "num"),
        ("Evasion", "Evasion", "num"),
        ("CritChance", "Effective Crit Chance", "pct"),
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
            // PoB gives this one as a multiplier: 2 means 200%
            let scale = if *k == "CritMultiplier" { 100.0 } else { 1.0 };
            let (mv, rv) = (mv * scale, rv * scale);
            let diff = mv - rv;
            let words = |snap: &Value| (k.starts_with("Chaos") && f64_at(snap, "vitals", "ChaosImmune") > 0.0).then_some("Immune");
            json!({
                "mineText": words(mine),
                "referenceText": words(ref_snap),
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

    // Normalized Gear diff (ignores Unique ID / whitespace / formatting differences)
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
        let m_name = m.and_then(|x| x.get("name")).and_then(|v| v.as_str()).unwrap_or("");
        let r_name = r.and_then(|x| x.get("name")).and_then(|v| v.as_str()).unwrap_or("");
        let m_raw = m.and_then(|x| x.get("raw")).and_then(|v| v.as_str()).unwrap_or("");
        let r_raw = r.and_then(|x| x.get("raw")).and_then(|v| v.as_str()).unwrap_or("");
        let m_rar = m.and_then(|x| x.get("rarity")).and_then(|v| v.as_str()).unwrap_or("EMPTY");
        let r_rar = r.and_then(|x| x.get("rarity")).and_then(|v| v.as_str()).unwrap_or("EMPTY");

        let mk = normalized_item_key(m);
        let rk = normalized_item_key(r);
        let same = mk == rk;
        let change_note = if same {
            String::new()
        } else if m_name.is_empty() && !r_name.is_empty() {
            "Empty vs Equipped".into()
        } else if !m_name.is_empty() && r_name.is_empty() {
            "Equipped vs Empty".into()
        } else if mk.1 == rk.1 && mk.2 == rk.2 {
            let mut parts = Vec::new();
            if mk.8 != rk.8 {
                let is_anoint = slot.eq_ignore_ascii_case("Amulet")
                    && (mk.8.iter().any(|l| l.contains("allocates "))
                        || rk.8.iter().any(|l| l.contains("allocates ")));
                parts.push(if is_anoint { "Anoint changed" } else { "Enchant changed" });
            }
            if mk.9 != rk.9 || mk.5 != rk.5 {
                parts.push("Runes changed");
            }
            if mk.3 != rk.3 {
                parts.push("Quality changed");
            }
            if mk.6 != rk.6 || mk.7 != rk.7 {
                parts.push("Modifiers differ");
            }
            if parts.is_empty() {
                "Same item, minor difference".into()
            } else {
                parts.join(", ")
            }
        } else if !mk.2.is_empty() && mk.2 == rk.2 {
            "Same base, different item".into()
        } else {
            "Different item".into()
        };

        if !same {
            different_slots += 1;
        }
        gear_diff.push(json!({
            "slotName": slot,
            "same": same,
            "changeNote": change_note,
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
    if !skills_comparable {
        if let Some(note) = skill_mismatch_note {
            bullets.push(note.to_string());
        } else {
            bullets.push("Main skills differ — DPS is not directly comparable.".into());
        }
    } else if dps_diff.abs() > 1.0 {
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
    } else {
        bullets.push("All equipped gear slots match.".into());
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
        "mode": mode,
        "skillsComparable": skills_comparable,
        "skillMismatchNote": skill_mismatch_note,
        "mineAssumptions": summarize_assumptions(mine),
        "refAssumptions": summarize_assumptions(ref_snap),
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
