# Supports, labeller A

572 labelled: 503 high, 50 medium, 19 low confidence. 87 have no code. R_INFUSION and V_INFUSION were never used.

## 1. Changes to the codes

**Split**
- S_ENEMY_STATE mixes three cases:
  - The skill makes the state itself: Ice Bite, Fire Exposure.
  - Another skill must make it: Immolate, Compound Fracture.
  - The support eats it: Biting Frost, Exploit Weakness. This is the costly one, because other skills lose the Freeze or Armour Break.
- D_SLOWER: slower use (Heavy Swing, Spell Echo) differs from slower projectiles or a later blast (Heavy Projectiles, Long Fuse), which DPS may not show.
- G_CONTROL covers lost aim (Salvo, Nova Projectiles) and moved placement (Advancing Storm, Skitterbots).

**Add**
- Perfect Timing: Perfection, Tasalio's Rhythm, Window of Opportunity.
- Internal timer, skill still usable: Fist of War, Ancestral Call, Vampirism. Must not be F_COOLDOWN.
- Needs several enemies: Chain, Fork, Pierce, Impact Shockwave.
- Enemy must hit you: Retaliate, Barbs, Quill Burst, Deadly Resolve.
- Delayed effect: Controlled Hazard, Remnant Resonance, Delayed Reaction.
- Loses own melee or projectile damage: Retreat, Pursuit. I used G_DAMAGE_TYPE, which fits badly.
- Must own a resource but not spend it: Charge Inhibitor, Infusion Inhibitor.
- Uses up support slots: Uhtred's Exodus, Uhtred's Omen.

**Merge or clarify**
- R_COMBO and S_COMBO_PLAY nearly always overlap: Combo Finisher, Culmination. Say whether the skill is unusable without Combo (Finisher) or only weaker (Culmination).
- Optional and mandatory costs share one code. Rageforged pays "if possible"; Extraction always pays.
- V_OTHER is on 105 entries, so it says little. Split into enemy debuff (Exposing Cry, Maim) and buff to you (Ice Bite, Overpowering Fury).
- G_CRIT and G_AILMENT need "all" or "part": Controlled Destruction against Supercritical, Elemental Focus against Lasting Shock.

## 2. Worst if labelled wrong

1. Hit and Run: 10 metres of movement before every use.
2. Echoing Cry: same, plus less damage and area.
3. Hourglass: 10 second cooldown for 30% damage.
4. Expanse: 8 second cooldown.
5. Breachlord's Amalgam: 6 second cooldown.
6. Zarokh's Refrain: 5 second cooldown.
7. Burst Nova: 4 second cooldown, half damage.
8. Cadence: 10 second lockout, looks like free speed.
9. Combo Finisher: unusable without Combo.
10. Garukhan's Resolve: needs 12 Combo.
11. Zerphi's Infamy: needs Glory gained from Life spent on other skills.
12. Einhar's Beastrite: no damage until Low Life.
13. Ratha's Assault: reloads only by dodging.
14. Planned Fuse: grenades never explode without a Detonator.
15. Sevira's Devotion: eats 25% of current Life per trigger, stated only in the "also" line.

## 3. Needs a test in the game

- Unexplained buffs: Khatal's Rejuvenation, Helbrym's Composure, Blood-Soaked, Sand-Ingrained, Puppet Master, Vampiric Boost, Ancestral Boost, Unholy Might, Pacified, Jagged Ground. Look for hidden costs.
- Chaos Attunement: extra Mana cost has no number.
- Hulking Minions: no Life, damage or Spirit numbers.
- Fortress II: description lowers area, stats do not.
- Controlled Hazard: no benefit is named.
- Ambrosia, Concoct: is the skill usable with an empty flask?
- Olroth's Hubris: what happens without Runic Ward?
- Spectral Twinshot: does a fast attacker ever trigger the copy (0.35 second gap)?
- Brutality: description says all other damage types, stats say only Elemental.

## 4. Wording traps

- "less" as a benefit: "50% less delay" (Focused Curse), "50% less Freeze duration on you" (Warm Blooded), "25% less Movement Speed penalty" (Mobility), "require 50% less Glory" (Daresso's Passion).
- "more" as a cost: "30% more Movement Speed penalty" (Deliberation), "take 20% more Damage" (Feeding Frenzy).
- "Cannot Support Skills which already have a Cooldown" is a restriction. So is "Supports Skills with Cooldowns" (Cooldown Recovery).
- "no more than once every 6 seconds" limits the bonus, not the skill (Fist of War III says 10).
- "bypass their Cooldown" removes one (Enraged Warcry).
- "cannot consume Charges" (Charge Inhibitor) is not a charge cost.
- "50% less Damage when Repeating" and "after Chaining" hit only the copies.
- "Deals 10% of slain target's Maximum Life" is damage, not a Life cost.
- Spirit costs usually sit in spirit=, not the sentence.
- "Cooldown" costs also hide as "70% reduced Cooldown Recovery Rate" (Payload).
