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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Intent {
    Ehp,
    Budget,
    Warnings,
    WeaponSet,
    Spirit,
    Mana,
    Resist,
    Survival,
    Damage,
    Upgrade,
    Unknown,
}

/// Matches whole words only, so "setup", "capacity" and "firearm" never count as "set", "cap" and "fire" (B15).
fn intent_of(query: &str) -> Intent {
    let lower = query.to_lowercase().replace(['\'', '’'], "");
    let words: Vec<&str> = lower.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let has = |list: &[&str]| words.iter().any(|w| list.contains(w));
    let phrase = |p: &[&str]| words.windows(p.len()).any(|w| w == p);

    let damage = has(&["damage", "dps", "offence", "offense", "offensive", "harder", "crit"]);
    let dying = has(&[
        "die", "dies", "dying", "died", "dead", "death", "deaths", "kill", "kills", "killed", "killing", "survive", "surviving",
        "survival", "survivability", "tanky", "tankier", "squishy", "oneshot", "oneshots", "oneshotted", "defence", "defences",
        "defense", "defenses", "defensive",
    ]) || phrase(&["one", "shot"])
        || phrase(&["one", "shots"])
        || phrase(&["max", "hit"])
        || (damage && has(&["take", "taking", "taken"]));

    if has(&["ehp"]) || phrase(&["effective", "hp"]) || phrase(&["effective", "health"]) || phrase(&["effective", "hit", "pool"]) {
        Intent::Ehp
    } else if has(&[
        "budget", "buy", "buying", "purchase", "currency", "divine", "divines", "exalt", "exalts", "exalted", "afford", "spend", "cheap",
    ]) {
        Intent::Budget
    } else if has(&["warning", "warnings", "problem", "problems", "issue", "issues", "wrong"]) {
        Intent::Warnings
    } else if (has(&["weapon", "weapons"]) && has(&["swap", "swaps", "set", "sets"]))
        || ["i", "ii", "iii", "1", "2", "3"].iter().any(|n| phrase(&["set", n]))
        || phrase(&["master", "at", "arms"])
    {
        Intent::WeaponSet
    } else if has(&["spirit", "reservation", "reserve", "reserved"]) {
        Intent::Spirit
    } else if has(&["mana", "leech", "regen", "regeneration", "oom", "sustain", "cost", "costs"]) {
        Intent::Mana
    } else if has(&["resist", "resists", "resistance", "resistances", "res", "cap", "caps", "capped", "uncapped"]) {
        Intent::Resist
    } else if dying || (has(&["boss", "bosses"]) && !damage) {
        Intent::Survival
    } else if damage {
        Intent::Damage
    } else if has(&["fire", "cold", "lightning", "chaos"]) {
        Intent::Resist
    } else if has(&["upgrade", "upgrades", "weak", "weakest", "improve", "improvement", "better", "gear", "slot", "next"]) {
        Intent::Upgrade
    } else {
        Intent::Unknown
    }
}

/// Deterministic local Quick Ask router grounded strictly in the live PoB 2 BuildSnapshot.
/// Never approximates or invents PoE 2 mechanics or numeric results.
pub fn answer_question(query: &str, snapshot: &Value) -> AskResponse {
    let intent = intent_of(query);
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
    let dps_label = if num(vitals, "MinionDPS") > 0.0 { "Minion DPS (each)" } else { "DPS" };
    let ehp = num(vitals, "TotalEHP");
    let life = num(vitals, "Life");
    let es = num(vitals, "EnergyShield");
    let spirit = num(vitals, "Spirit");
    let spirit_unres = num(vitals, "SpiritUnreserved");
    let fire = num(vitals, "FireResist");
    let cold = num(vitals, "ColdResist");
    let light = num(vitals, "LightningResist");
    let chaos = num(vitals, "ChaosResist");

    if intent == Intent::Ehp {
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

    if intent == Intent::Spirit {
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

    if intent == Intent::WeaponSet {
        let active_set = snapshot
            .get("meta")
            .and_then(|m| m.get("weaponSet"))
            .and_then(|s| s.as_u64())
            .unwrap_or(1);
        let set_count = snapshot
            .get("meta")
            .and_then(|m| m.get("weaponSetCount"))
            .and_then(|s| s.as_u64())
            .unwrap_or(2);
        let roman = match active_set {
            3 => "III",
            2 => "II",
            _ => "I",
        };
        let sets = if set_count >= 3 { "three weapon sets (I, II and III)" } else { "two weapon sets (I and II)" };
        return AskResponse {
            query: query.to_string(),
            headline: format!("Weapon Set Swap (Currently Set {roman})"),
            body: format!("This build has {sets}. You can give passive points to one set only. Use the weapon set buttons on the left to see your exact damage and defences for each set."),
            grounded_facts: vec![
                format!("Active Set: Weapon Set {roman}"),
                format!("{dps_label} with this set: {}", fmt_int(dps)),
            ],
            suggested_tab: Some("gear"),
        };
    }

    if intent == Intent::Warnings {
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

    if intent == Intent::Resist {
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
            format!("Fire {:.0}%  ·  Cold {:.0}%  ·  Lightning {:.0}%  ·  Chaos {}", fire, cold, light, if num(vitals, "ChaosImmune") > 0.0 { "immune".to_string() } else { format!("{chaos:.0}%") }),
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

    if intent == Intent::Upgrade {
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
                    "Slot impact analysis ranks {} ({}) as your lowest-impact equipped slot, contributing {:.1}% DPS and {:.1}% eHP. Test a replacement with Check Item (Ctrl+V).",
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

    if intent == Intent::Survival {
        let survival = snapshot.get("survival").unwrap_or(&Value::Null);
        let list = |key: &str| survival.get(key).and_then(|x| x.as_array()).cloned().unwrap_or_default();
        let text = |v: &Value, key: &str| v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string();
        let hits = list("hits");
        if let Some(weakest_hit) = hits.first() {
            let mut facts: Vec<String> = hits
                .iter()
                .map(|h| {
                    let immune = h.get("immune").and_then(|b| b.as_bool()).unwrap_or(false);
                    format!("Biggest {} hit survived: {}", text(h, "type"), if immune { "any".into() } else { fmt_int(num(h, "hit")) })
                })
                .collect();
            facts.extend(list("risks").iter().map(|r| format!("{}: {}", text(r, "title"), text(r, "detail"))));
            return AskResponse {
                query: query.to_string(),
                headline: format!("Your Weakest Point: {} Hits", text(weakest_hit, "type")),
                body: format!(
                    "One {} hit above {} kills you from full. {} Path of Building does not list exact boss damage, so nobody can promise you survive a certain boss. Open the Survival Coach for tested fixes.",
                    text(weakest_hit, "type"),
                    fmt_int(num(weakest_hit, "hit")),
                    text(survival, "why")
                ),
                grounded_facts: facts,
                suggested_tab: Some("plan"),
            };
        }
    }

    if intent == Intent::Damage {
        let skills = snapshot.get("skills");
        let main_index = skills.and_then(|s| s.get("mainSocketGroup")).and_then(|x| x.as_u64()).unwrap_or(1);
        let skill = skills
            .and_then(|s| s.get("groups"))
            .and_then(|g| g.as_array())
            .and_then(|g| g.iter().find(|x| x.get("index").and_then(|i| i.as_u64()) == Some(main_index)))
            .and_then(|g| g.get("displayName"))
            .and_then(|n| n.as_str())
            .filter(|n| !n.is_empty())
            .unwrap_or("your main skill");
        let mut facts = vec![format!(
            "Hit chance {:.0}%  ·  Crit chance {:.1}%  ·  {:.2} uses per second",
            num(vitals, "HitChance"),
            num(vitals, "CritChance"),
            num(vitals, "Speed")
        )];
        facts.push(format!("These numbers assume: {}", crate::compare::summarize_assumptions(snapshot).join(", ")));
        facts.extend(free_fixes(snapshot));
        return AskResponse {
            query: query.to_string(),
            headline: format!("{} {} with {}", fmt_int(dps), dps_label, skill),
            body: "For the changes that add the most damage without breaking your resistances, Spirit or mana, open the Upgrade Planner and choose Damage.".into(),
            grounded_facts: facts,
            suggested_tab: Some("plan"),
        };
    }

    if intent == Intent::Budget {
        let free = free_fixes(snapshot);
        return AskResponse {
            query: query.to_string(),
            headline: "Spend Nothing First".into(),
            body: if free.is_empty() {
                "I found no free fix from here. Open the Upgrade Planner, choose a goal and enter your budget. It checks passives, support gems, runes and anoints, then makes trade searches capped at your price. PathTune has no live prices.".into()
            } else {
                "Do the free fixes below before you buy. Then open the Upgrade Planner, choose a goal and enter your budget. It makes trade searches capped at your price. PathTune has no live prices.".into()
            },
            grounded_facts: free,
            suggested_tab: Some("plan"),
        };
    }

    if intent == Intent::Mana {
        let cost = num(vitals, "ManaPerSecondCost");
        let regen = num(vitals, "ManaRegenRecovery");
        let leech = num(vitals, "ManaLeechGainRate");
        let gap = cost - regen - leech;
        let mana = num(vitals, "ManaUnreserved");
        let body = if cost <= 0.0 {
            "Your main skill has no mana cost per second in Path of Building.".to_string()
        } else if gap > 0.0 {
            format!(
                "You run dry. Your main skill costs {:.1} mana per second and you get back {:.1}. Your {} mana lasts about {} seconds of non-stop use, not counting flasks.",
                cost, regen + leech, fmt_int(mana), fmt_int((mana / gap).floor())
            )
        } else {
            format!("You are fine. Your main skill costs {:.1} mana per second and you get back {:.1}.", cost, regen + leech)
        };
        let mut facts = vec![
            format!("Mana regeneration {:.1} per second  ·  Mana leech {:.1} per second", regen, leech),
            format!("Life regeneration {:.1} per second  ·  Life leech {:.1} per second", num(vitals, "LifeRegenRecovery"), num(vitals, "LifeLeechGainRate")),
        ];
        for slot in snapshot.get("weakestSlots").and_then(|w| w.as_array()).into_iter().flatten() {
            for warning in slot.get("sustainWarnings").and_then(|w| w.as_array()).into_iter().flatten().filter_map(|w| w.as_str()) {
                if warning.to_lowercase().contains("mana") || warning.contains("Leech") {
                    facts.push(format!("{}: {}", slot.get("slotName").and_then(|s| s.as_str()).unwrap_or("Item"), warning));
                }
            }
        }
        return AskResponse {
            query: query.to_string(),
            headline: "Mana and Recovery".into(),
            body,
            grounded_facts: facts,
            suggested_tab: Some("skills"),
        };
    }

    AskResponse {
        query: query.to_string(),
        headline: "I can't answer that question yet".into(),
        body: "I only answer from this build's own numbers. You can ask me:".into(),
        grounded_facts: [
            "Why do I die to bosses?",
            "How much damage do I do?",
            "What should I buy with my budget?",
            "What should I upgrade?",
            "Why is my resist low?",
            "Do I run out of mana?",
            "What is eHP?",
            "How much Spirit do I have left?",
            "Which weapon set is active?",
            "Show warnings",
        ]
        .map(String::from)
        .to_vec(),
        suggested_tab: None,
    }
}

/// Fixes that cost nothing and are already visible in the snapshot.
fn free_fixes(snapshot: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let points = snapshot.get("survival").map(|s| num(s, "unspentPoints")).unwrap_or(0.0);
    if points > 0.0 {
        out.push(format!("You have about {} unspent passive points", fmt_int(points)));
    }
    for hint in snapshot.get("coachHints").and_then(|h| h.as_array()).into_iter().flatten() {
        // A rune is cheap, not free
        if hint.get("kind").and_then(|k| k.as_str()) == Some("rune") {
            continue;
        }
        if let Some(title) = hint.get("title").and_then(|t| t.as_str()) {
            out.push(title.to_string());
        }
    }
    let advisories = snapshot.get("skills").and_then(|s| s.get("advisories")).and_then(|a| a.as_array());
    for a in advisories.into_iter().flatten().take(3) {
        if num(a, "safeMaxLevel") > num(a, "currentLevel") {
            let name = a.get("gemName").and_then(|n| n.as_str()).unwrap_or("a gem");
            out.push(format!("Level {} from {} to {}", name, fmt_int(num(a, "currentLevel")), fmt_int(num(a, "safeMaxLevel"))));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_b15_real_questions_reach_the_right_answer() {
        use Intent::*;
        for (question, want) in [
            ("why do I die to bosses?", Survival),
            ("is my setup good enough for bosses?", Survival),
            ("How do I stop getting one-shot?", Survival),
            ("oneshot by everything", Survival),
            ("am I tanky enough", Survival),
            ("Why do I take so much damage?", Survival),
            ("why do I die to lightning", Survival),
            ("can I survive a pinnacle boss?", Survival),
            ("how do I do more damage?", Damage),
            ("What's my DPS?", Damage),
            ("how much damage do I do to bosses?", Damage),
            ("how do I hit harder", Damage),
            ("is my fire damage ok", Damage),
            ("what should I buy with 5 divines?", Budget),
            ("best upgrade on a budget", Budget),
            ("I have 20 exalted to spend", Budget),
            ("Do I run out of mana?", Mana),
            ("what is my life leech", Mana),
            ("why am I oom", Mana),
            ("how much does my skill cost", Mana),
            ("Why is my resist low?", Resist),
            ("am I capped", Resist),
            ("do I need chaos res for bosses", Resist),
            ("lightning?", Resist),
            ("How does weapon swap work?", WeaponSet),
            ("what is weapon set III", WeaponSet),
            ("how much spirit is left", Spirit),
            ("What is eHP?", Ehp),
            ("Show warnings", Warnings),
            ("what is wrong with my build", Warnings),
            ("What should I upgrade first?", Upgrade),
            ("which gear slot is weakest", Upgrade),
            ("is my setup good?", Unknown),
            ("what is my stash capacity", Unknown),
            ("can I use a firearm", Unknown),
            ("reset my build", Unknown),
            ("captain", Unknown),
            ("", Unknown),
        ] {
            assert_eq!(intent_of(question), want, "{question}");
        }
    }

    #[test]
    fn test_b15_answers_use_build_facts_and_are_honest_when_lost() {
        let snap = serde_json::json!({
            "meta": { "weaponSet": 3, "weaponSetCount": 3 },
            "vitals": { "CombinedDPS": 1234.0, "ManaPerSecondCost": 50.0, "ManaRegenRecovery": 10.0, "ManaLeechGainRate": 20.0, "ManaUnreserved": 200.0 },
            "survival": {
                "hits": [{ "type": "Lightning", "hit": 2475, "immune": false }, { "type": "Fire", "hit": 9000, "immune": false }],
                "why": "Lightning Resistance is locked at 0% by The Leviathan.",
                "risks": [], "unspentPoints": 4
            },
            "coachHints": [{ "kind": "rune", "title": "Socket a rune" }]
        });
        let die = answer_question("why do I die to bosses?", &snap);
        assert!(die.headline.contains("Lightning") && die.body.contains("2,475") && die.body.contains("The Leviathan"));
        assert_eq!(die.suggested_tab, Some("plan"));
        assert!(answer_question("which weapon set is active", &snap).headline.contains("Set III"));
        assert!(answer_question("do I run out of mana", &snap).body.contains("about 10 seconds"));
        assert!(answer_question("what should I buy", &snap).grounded_facts[0].contains("4 unspent"));
        assert_eq!(answer_question("what should I buy", &snap).grounded_facts.len(), 1, "a rune is not free");
        let lost = answer_question("is my setup good?", &snap);
        assert!(lost.headline.contains("can't answer") && lost.grounded_facts.len() >= 8 && lost.suggested_tab.is_none());
        for example in &lost.grounded_facts {
            assert_ne!(intent_of(example), Intent::Unknown, "{example} is offered, so it must work");
        }
    }
}
