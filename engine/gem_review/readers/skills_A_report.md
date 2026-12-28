# Skill labels: report A

290 labelled: 271 high, 13 medium, 6 low confidence.

How I used the codes: "needs" includes optional extras, with "optional" in the note. Cooldowns of 1 second or less do not get U_COOLDOWN, except Mortar Cannon, which adds its grenades' cooldowns. V_DEBUFF only when the text names the debuff.

## 1. Codes to change
- **Split needs into required and bonus (most important).** Eviscerate cannot be used without a Frenzy Charge; Rain of Arrows only gets better with one. Both are N_CHARGES today.
- **Add N_SKILL_PAIR**: needs another skill or a socketed gem (Magnetic Salvo, Shield Wall, Detonate, Blasphemy).
- **Add N_KILL**: useless or weaker on a lone boss (Reaper's Invocation, Herald of Ice, Contagion).
- **Add N_BEING_HIT** (Barrier Invocation, Iron Ward, Magma Barrier) and **N_DODGE** (Cast on Dodge, Projected Mirage).
- **Add a Darkness/Shade/Stealth pair** (Eclipse, Nightmare, Grim Bargain) and a **Stance/Buried Blade pair** (Seething Metal, Earthrend). N_OTHER is on 102 entries, too many to be useful.
- **Split V_DEBUFF** (119 entries) into ailment, armour break, curse/mark, slow/stun. Despair and Fire Trap look the same today.
- **Add U_TIMING** (Perfect Strike, Snipe) and **U_LIMIT_ONE** for skills that gain little from repeat casts (Firestorm, Tornado, Thunderstorm).
- **U_CONDITION mixes** "cannot press it" (Hammer of the Gods) with "press to release" (Iron Ward). Split it.
- **L_BURST overlaps** L_MAIN and U_COOLDOWN (Boneshatter, Glacial Cascade). Define it as "strong only when a condition is met".
- **carries_you** needs "sometimes": Comet and Lightning Conduit move you only when aiming close, Viper Strike only when far.

## 2. Worst to get wrong
1. Elemental Sundering: zero damage without ailments.
2. Hexblast: nothing without a Curse, and it removes your Curse.
3. Dark Effigy: idle without Chaos damage over time.
4. Hammer of the Gods: one big hit, not a main skill.
5. Eviscerate: locked without a Frenzy Charge.
6. Boneshatter: cannot build the Stun it needs.
7. Shockchain Arrow: eats Shock, cannot Shock.
8. Detonate: has no Sockets, so never suggest supports.
9. Incinerate: runs on Mana spent by other skills.
10. Supercharged Slam: attack speed does nothing.
11. Cast on Minion Death: minions must die.
12. Savage Fury: drains Life and forces animal form.
13. Mana Tempest: stand still and pay Mana.
14. Skewer: full effect once per Heavy Stun.
15. Plasma Blast: must fully charge, one bolt per clip.

## 3. Text cannot settle; test in game
- Flame Breath: can you steer or move while flying?
- Fury of the Mountain: does it spend Rage? Types say yes, text says it gains Rage.
- Magnetic Salvo: any use without lingering bolts or arrows?
- Lingering Illusion: decoy or charge source?
- Skeletal Sniper: can your Detonators use its gas?
- Tame Beast: Spirit cost and role after capture.
- Grim Feast: Spirit cost missing.
- Pain, Bone and Soul Offering: is the Skeleton lost?
- Forge Hammer: real use rate, since recall resets the cooldown.
- Soul Extraction: the damage number is broken in the file (`{0:+}`).

## 4. Wording traps
- "Consumes ... **if possible**" / "**if you have one**": bonus, not a need (Fireball, Explosive Spear). "**Requires** 1 Frenzy Charge" is a need.
- "cooldown can be **bypassed by** expending an Endurance Charge": bonus (Infernal Cry).
- "**Cannot** cause Freeze Buildup", "**Cannot** Shock", "**Cannot** inflict Daze": the opposite of giving it.
- "Skeletal Reavers ... based on **their Rage**": not your Rage.
- "attack **three times** in quick succession" (Ice Strike): not Combo.
- "**Channelling** ends after one group" (Oil Barrage): channels only with Power Charges.
- "Banner ... generates 100% of Monster Power as **Glory**": makes and spends its own Glory; it feeds no other skill.
- "Consume **Heat**", "Energy", "fuel", "Fury", "Seals": private resources, no code.
- "cooldown=0.2" or "0.5" (Invocations, Marks): not a real cooldown. Blink, Convalescence and Mortar Cannon have the opposite problem: the real cooldown is only in the text.
- "does not apply to enemies **above level 20**" (all curses, Frost Bomb, Thunderstorm): probably the gem level used for the export. Do not show it as a rule.
- Spirit cost can be in stats only: "Reserves 60 Spirit per socketed Curse".
