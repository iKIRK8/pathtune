# Skills, labeller B

290 entries: 270 high, 9 medium, 11 low. Rules I used: an optional "if possible" cost goes in the note, not in NEEDS. `carries_you` is true when ordinary use can move you (Comet cast close), false when only a special state does (Blade of Night).

## 1. Codes to change

- **Split NEEDS into must-have and bonus.** Echoing Strikes cannot be used without a Frenzy Charge; Lightning Spear only gets better with one. The codes cannot show this. 61 notes say "optional". Boneshatter and Lightning Conduit also differ: one is nearly pointless without the enemy state, the other only weaker.
- **Break up N_OTHER (57 uses).** Add N_DARKNESS (Cloak of Darkness, Eclipse), N_CRIT (Cast on Critical, Sniper's Mark), N_KILL (Herald of Ash, Reaper's Invocation), N_DODGE (Cast on Dodge, Projected Mirage), N_BEING_HIT (Barrier Invocation, Iron Ward), N_PARTNER_SKILL (Magnetic Salvo, Detonate).
- **Break up V_DEBUFF (122 uses).** A Curse, a Chill and Armour Break feed different things. Name the state: Despair, Frostbolt, Armour Breaker.
- **Add U_LIMITED**: no cooldown, but only one or a few can exist. Firestorm, Tornado and Siege Ballista look like "use freely" and are not.
- **Add a delayed-damage code**: Toxic Growth, Ice Shards, Spearfield.
- **Split carries_you** into forward, backward and only sometimes: Rake, Escape Shot, Comet.
- **Split L_TOTEM_TRAP**: Shockwave Totem fights alone; Explosive Grenade is a cooldown attack.
- **Define L_BUFF against L_SETUP** for skills that Empower the next attack: Barrage, Infernal Cry.
- **U_COMBO always came with U_CONDITION**: Tempest Bell, Mantra of Destruction. Drop one.
- **Hold for a stance is not a channelled attack**: Bloodied Blade, Sand Scour.

## 2. Fifteen worst entries to get wrong

1. Toxic Growth: 15 second fuse without Poison.
2. Hammer of the Gods: big hit, but needs Heavy Stuns for Glory.
3. Barrage: its cooldown can grow to 30 seconds.
4. Freezing Salvo: spamming wastes the Seals.
5. Hailstorm Rounds: bolts build up over time.
6. Shockchain Arrow: eats Shock and cannot Shock.
7. Blade Vortex: needs Impales and cannot Impale.
8. Cobra Lash: needs Poison from elsewhere.
9. Eviscerate: no charge, no skill.
10. Skewer: main effect once per enemy until Heavy Stunned.
11. Iron Ward: sounds defensive, prevents nothing.
12. Mana Tempest: stand still and watch Mana drain.
13. Savage Fury: loses Life and locks animal form.
14. Escape Shot: no cooldown, but throws you back every time.
15. Elemental Conflux: random Element, so its bonus is often on the wrong one.

## 3. What the text cannot settle

- Rain of Arrows, Firestorm, Thrashing Vines, Tornado: recast early. Does the old one vanish, or is the cast wasted?
- Explosive Spear: throw a second before the first explodes.
- Bone Offering (also Pain and Soul Offering): is the Skeleton lost?
- Flame Breath: does flying move you?
- Fury of the Mountain: tagged ConsumesRage, but the text only gives Rage.
- Soul Extraction: the damage number is an unfilled `{0:+}`. Fix the data export.
- Grim Feast: reserves something, but no Spirit amount is listed.
- Curses and Thunderstorm: "enemies above level 20" is probably this gem level only. The planner must read the real level.

## 4. Wording traps

- "Limit 1", "Maximum 1 arrow rain": limits, not cooldowns.
- `cooldown=0.5` on Marks and `cooldown=0.2` on Invocations: not real waits.
- "Requires 1 Frenzy Charge" is hard; "Consumes a Frenzy Charge if possible" is not; "Consumes your Power Charges" (Falling Thunder) is unclear.
- "cooldown can be bypassed by expending an Endurance Charge": optional.
- "Cannot inflict Bleeding", "Cannot cause Freeze Buildup", "Cannot Shock": the state is named but not given.
- "Consumes Fully Broken Armour": spends it, does not break it.
- "based on their Rage" (Skeletal Reaver): the Minion's Rage.
- "Reviving Skeletal Clerics" and "Reviving Minions": a Minion type, not healing.
- "Final Strike", "three times in quick succession": not Combo.
- "Channel to maintain a readied stance" sits in an `also:` line, not in the skill.
- "Banner ... builds Glory": spends its own Glory; feeds nothing else.
- "Combust on death", "Killing Blows": useless on a lone boss.
- `types: UsableWhileMoving`: does not mean the skill moves you.
