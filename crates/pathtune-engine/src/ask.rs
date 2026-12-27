use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AskResponse {
    pub query: String,
    pub headline: String,
    pub body: String,
    pub grounded_facts: Vec<String>,
    pub suggested_tab: Option<&'static str>,
}

fn num(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(|x| x.as_f64()).unwrap_or(0.0)
}

fn fmt_int(n: f64) -> String {
    let rounded = n.round() as i64;
    let s = rounded.abs().to_string();
    let mut out = String::new();
    for (i, ch) in s.chars().rev().enumerate() {
        if i > 0 && i % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    if rounded < 0 {
        out.push('-');
    }
    out.chars().rev().collect()
}

/// Deterministic local Quick Ask router grounded strictly in the live PoB 2 BuildSnapshot.
/// Never approximates or invents PoE 2 mechanics or numeric results.
pub fn answer_question(query: &str, snapshot: &Value) -> AskResponse {
    let q = query.trim().to_lowercase();
    let vitals = snapshot.get("vitals").unwrap_or(&Value::Null);
    let warnings: Vec<&str> = snapshot
        .get("warnings")
        .and_then(|w| w.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_str()).collect())
        .unwrap_or_default();
    let weakest = snapshot
        .get("weakestSlots")
        .and_then(|w| w.as_array())
        .and_then(|arr| arr.first());

    let dps = {
        let c = num(vitals, "CombinedDPS");
        if c > 0.0 { c } else { num(vitals, "TotalDPS") }
    };
    let ehp = num(vitals, "TotalEHP");
    let life = num(vitals, "Life");
    let es = num(vitals, "EnergyShield");
    let spirit = num(vitals, "Spirit");
    let spirit_unres = num(vitals, "SpiritUnreserved");
    let fire = num(vitals, "FireResist");
    let cold = num(vitals, "ColdResist");
    let light = num(vitals, "LightningResist");
    let chaos = num(vitals, "ChaosResist");

    if q.contains("ehp") || q.contains("effective hp") || q.contains("effective health") {
        return AskResponse {
            query: query.to_string(),
            headline: "Effective Hit Pool (eHP)".into(),
            body: format!(
                "eHP estimates how much raw incoming damage you can absorb before dying, combining your Life ({}), Energy Shield ({}), resistances, Armour ({}), Evasion ({}), and Block ({:.0}%). PoB 2 currently reports {} Total eHP.",
                fmt_int(life),
                fmt_int(es),
                fmt_int(num(vitals, "Armour")),
                fmt_int(num(vitals, "Evasion")),
                num(vitals, "BlockChance"),
                fmt_int(ehp)
            ),
            grounded_facts: vec![
                format!("Phys Max Hit: {}", fmt_int(num(vitals, "PhysicalMaximumHitTaken"))),
                format!("Fire / Cold / Light Max Hit: {} / {} / {}",
                    fmt_int(num(vitals, "FireMaximumHitTaken")),
                    fmt_int(num(vitals, "ColdMaximumHitTaken")),
                    fmt_int(num(vitals, "LightningMaximumHitTaken"))),
            ],
            suggested_tab: Some("overview"),
        };
    }

    if q.contains("spirit") {
        return AskResponse {
            query: query.to_string(),
            headline: "Spirit Reservation (PoE 2)".into(),
            body: format!(
                "Spirit is PoE 2's dedicated resource for persistent buffs, heralds, auras, and minions (distinct from Mana). Your build currently has {} unreserved Spirit out of {} total (campaign quests grant 100 base Spirit; the rest comes from gear such as Amulet, Body Armour, or Sceptre).",
                fmt_int(spirit_unres),
                fmt_int(spirit)
            ),
            grounded_facts: vec![
                format!("Reserved Spirit: {}", fmt_int((spirit - spirit_unres).max(0.0))),
                format!("Unreserved Spirit: {}", fmt_int(spirit_unres)),
            ],
            suggested_tab: Some("skills"),
        };
    }

    if q.contains("weapon") && q.contains("swap") || q.contains("set") {
        let active_set = snapshot
            .get("meta")
            .and_then(|m| m.get("weaponSet"))
            .and_then(|s| s.as_u64())
            .unwrap_or(1);
        return AskResponse {
            query: query.to_string(),
            headline: format!("Weapon Set Swap (Currently Set {})", if active_set == 2 { "II" } else { "I" }),
            body: "PoE 2 lets you maintain two independent weapon loadouts (Weapon Set I & II) and assign passive points specifically to either set. Use the I / II toggle in the left rail to recalculate your exact DPS and defenses for each weapon pair.".into(),
            grounded_facts: vec![
                format!("Active Set: Weapon Set {}", if active_set == 2 { "II" } else { "I" }),
                format!("Active Combined DPS: {}", fmt_int(dps)),
            ],
            suggested_tab: Some("gear"),
        };
    }

    if q.contains("warn") || q.contains("problem") || q.contains("issue") {
        let rs = snapshot.get("resistState");
        let mut facts = Vec::new();
        let mut info_notes = Vec::new();
        for (key, label, val) in [("fire", "Fire", fire), ("cold", "Cold", cold), ("lightning", "Lightning", light)] {
            let elem = rs.and_then(|r| r.get(key));
            let max_v = elem.and_then(|e| e.get("max")).and_then(|x| x.as_f64()).unwrap_or(75.0);
            let locked = elem.and_then(|e| e.get("locked")).and_then(|x| x.as_bool()).unwrap_or(false);
            let ignored = elem.and_then(|e| e.get("ignored")).and_then(|x| x.as_bool()).unwrap_or(false);
            let lock_src = elem.and_then(|e| e.get("lockSource")).and_then(|x| x.as_str()).unwrap_or("");
            if locked {
                let src = if lock_src.is_empty() { "an equipped unique or keystone" } else { lock_src };
                info_notes.push(format!("{} Resistance is intentionally locked at {:.0}% by {}", label, val, src));
            } else if ignored {
                info_notes.push(format!("{} Resistance is ignored by an equipped unique or keystone", label));
            } else if val < max_v {
                facts.push(format!("{} Resistance uncapped ({:.0}% / {:.0}%)", label, val, max_v));
            }
        }
        for w in &warnings {
            facts.push((*w).to_string());
        }
        let headline = if facts.is_empty() {
            "No Active Warnings Detected"
        } else {
            "Active Build Warnings & Gaps"
        };
        let body = if facts.is_empty() {
            if info_notes.is_empty() {
                "All cap-able elemental resistances are capped and PoB 2 reports zero active configuration or requirement warnings.".into()
            } else {
                format!("All cap-able elemental resistances are capped and PoB 2 reports zero warnings. Note: {}.", info_notes.join("; "))
            }
        } else {
            format!("Found {} item(s) worth addressing before high-tier mapping.", facts.len())
        };
        facts.extend(info_notes);
        return AskResponse {
            query: query.to_string(),
            headline: headline.into(),
            body,
            grounded_facts: facts,
            suggested_tab: Some("overview"),
        };
    }

    if q.contains("resist") || q.contains("cap") || q.contains("lightning") || q.contains("fire") || q.contains("cold") || q.contains("chaos") {
        let rs = snapshot.get("resistState");
        let mut gaps = Vec::new();
        let mut locked_notes = Vec::new();
        for (key, label, val) in [("fire", "Fire", fire), ("cold", "Cold", cold), ("lightning", "Lightning", light)] {
            let elem = rs.and_then(|r| r.get(key));
            let max_v = elem.and_then(|e| e.get("max")).and_then(|x| x.as_f64()).unwrap_or(75.0);
            let locked = elem.and_then(|e| e.get("locked")).and_then(|x| x.as_bool()).unwrap_or(false);
            let ignored = elem.and_then(|e| e.get("ignored")).and_then(|x| x.as_bool()).unwrap_or(false);
            let lock_src = elem.and_then(|e| e.get("lockSource")).and_then(|x| x.as_str()).unwrap_or("");
            let armour_pct = elem.and_then(|e| e.get("armourAppliesPct")).and_then(|x| x.as_f64()).unwrap_or(0.0);
            if locked {
                let src = if lock_src.is_empty() { "an equipped unique or keystone" } else { lock_src };
                let extra = if armour_pct > 0.0 {
                    format!(" ({:.0}% of Armour applies to {} hits)", armour_pct, label)
                } else if src.to_lowercase().contains("leviathan") {
                    " (model Armour mitigation using Leviathan Scales in Smart Config)".into()
                } else {
                    String::new()
                };
                locked_notes.push(format!("{} Resistance is locked at {:.0}% by {}{} — adding {} Res on gear will have no effect.", label, val, src, extra, label));
            } else if ignored {
                locked_notes.push(format!("{} Resistance does not affect {} damage taken due to an equipped unique or keystone.", label, label));
            } else if val < max_v {
                gaps.push(format!("{} needs +{:.0}% (now {:.0}% / {:.0}%)", label, max_v - val, val, max_v));
            }
        }
        let body = if gaps.is_empty() && locked_notes.is_empty() {
            format!(
                "Your elemental resistances are capped (Fire {:.0}%, Cold {:.0}%, Lightning {:.0}%). Chaos Resistance is currently {:.0}%.",
                fire, cold, light, chaos
            )
        } else if gaps.is_empty() {
            format!(
                "All cap-able elemental resistances are capped. {}",
                locked_notes.join(" ")
            )
        } else {
            let mut msg = format!(
                "Endgame applies a -60% elemental penalty. You are currently short on: {}. Fixing a Ring, Belt, or empty Rune socket is usually the fastest upgrade.",
                gaps.join(", ")
            );
            if !locked_notes.is_empty() {
                msg.push(' ');
                msg.push_str(&locked_notes.join(" "));
            }
            msg
        };
        let mut facts = vec![
            format!("Fire {:.0}%  ·  Cold {:.0}%  ·  Lightning {:.0}%  ·  Chaos {:.0}%", fire, cold, light, chaos),
        ];
        facts.extend(locked_notes);
        return AskResponse {
            query: query.to_string(),
            headline: "Resistance Cap Check".into(),
            body,
            grounded_facts: facts,
            suggested_tab: Some("gear"),
        };
    }

    if q.contains("upgrade") || q.contains("weak") || q.contains("first") || q.contains("improve") || q.contains("gear") {
        if let Some(w) = weakest {
            let slot = w.get("slotName").and_then(|s| s.as_str()).unwrap_or("Unknown");
            let item = w.get("itemName").and_then(|s| s.as_str()).unwrap_or("");
            let dps_pct = num(w, "dpsContributionPct");
            let ehp_pct = num(w, "ehpContributionPct");
            let empty = w.get("empty").and_then(|b| b.as_bool()).unwrap_or(false);
            let body = if empty {
                format!("Your {} slot is currently empty — equipping any solid item here yields the highest immediate upgrade.", slot)
            } else {
                format!(
                    "PoB 2 removed-slot simulation ranks {} ({}) as your lowest-impact equipped slot, contributing {:.1}% DPS and {:.1}% eHP. Test a replacement with Check Item (Ctrl+V).",
                    slot, item, dps_pct, ehp_pct
                )
            };
            return AskResponse {
                query: query.to_string(),
                headline: format!("Top Upgrade Candidate: {}", slot),
                body,
                grounded_facts: vec![
                    format!("Slot DPS contribution: {:.1}%", dps_pct),
                    format!("Slot eHP contribution: {:.1}%", ehp_pct),
                ],
                suggested_tab: Some("gear"),
            };
        }
    }

    AskResponse {
        query: query.to_string(),
        headline: "Live Build Snapshot Summary".into(),
        body: "PathTune answers locally from your exact PoB 2 calculation snapshot—zero approximations. Try asking about eHP, Spirit, resistances, Weapon Set swap, active warnings, or what slot to upgrade first.".into(),
        grounded_facts: vec![
            format!("Combined DPS: {}", fmt_int(dps)),
            format!("Total eHP: {}", fmt_int(ehp)),
            format!("Resistances (F/C/L/Ch): {:.0}% / {:.0}% / {:.0}% / {:.0}%", fire, cold, light, chaos),
            format!("Unreserved Spirit: {} / {}", fmt_int(spirit_unres), fmt_int(spirit)),
        ],
        suggested_tab: Some("overview"),
    }
}
