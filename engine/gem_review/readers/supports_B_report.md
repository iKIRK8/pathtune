# Supports, reviewer B

## 1. Codes that do not work

- **S_OTHER is too vague (80 uses).** Split it:
  - **S_MULTI_ENEMY**, needs a second enemy: Chain, Fork, Pierce, Wildfire.
  - **S_TIMER**, bonus every few seconds while the skill stays free to use: Fist of War, Ancestral Call, Vampirism.
  - **S_ON_CRIT**: Blazing Critical, Shocking Leap.
  - **S_TIMING**, needs Perfect Timing: Perfection, Tasalio's Rhythm, Window of Opportunity.
- **Add G_SELF_BLOCK**: the support cannot make the state it needs. Biting Frost, Exploit Weakness, Immolate, Bone Shrapnel. I had to use S_ENEMY_STATE + S_COMBO_PLAY + G_AILMENT.
- **Add F_DELAY**: damage lands late. Long Fuse, Delayed Reaction, Ritualistic Curse.
- **Add R_DETONATOR or similar**: Planned Fuse and Calculated Traps do nothing without another skill.
- **Split R_ into "spends" and "must hold".** Rageforged spends Rage. Charge Inhibitor and Tacati's Ire only need it present.
- **Split R_LIFE.** Atziri's Communion reserves Life once. Extraction charges Life every cast.
- **G_AILMENT mixes full and partial loss.** Elemental Focus is full. Lasting Shock and Innervate are partial. G_CRIT too: Controlled Destruction (none), Garukhan's Resolve (cap), Supercritical (less).
- **G_DAMAGE_TYPE overlaps D_LESS_DAMAGE.** Brutality and Cold Attunement need both.
- **D_LESS_DAMAGE hides scope.** Multishot lowers everything. Deadly Poison lowers only Hits. Spectral Volley lowers only bonus shots.
- **V_OTHER is too wide (79 uses).** Split into enemy debuff (Exposing Cry), buff on you (Ice Bite) and Combo (Practiced Combo).
- **Add G_SLOTS**: Uhtred's Exodus and Uhtred's Augury restrict other supports. A planner filling every slot breaks them.

## 2. Fifteen entries most dangerous to mislabel

1. **Hit and Run**: 40% more speed, unusable until you move 10 metres.
2. **Echoing Cry**: same movement lock.
3. **Hourglass**: 30% more damage, 10 second cooldown.
4. **Breachlord's Amalgam**: the cooldown length is only in the `cooldown=6` field.
5. **Zarokh's Refrain**: three Echoes, five second cooldown.
6. **Cadence**: speed gain, then a 10 second lockout for fast attackers.
7. **Combo Finisher II**: needs 8 Combo each use.
8. **Garukhan's Resolve**: needs 12 Combo.
9. **Zerphi's Infamy**: needs 50 Glory, earned only by spending Life elsewhere.
10. **Einhar's Beastrite**: no damage until the enemy is on Low Life.
11. **Sevira's Devotion**: 25% of current Life on Hit, stated only in the triggered skill.
12. **Atziri's Impatience**: 25% of Life, Mana and Energy Shield per use.
13. **Ratha's Assault**: looks like free bolts, but you must Dodge Roll to load.
14. **Stoicism**: dodging resets the bonus.
15. **Biting Frost**: 40% more damage the skill cannot enable itself.

## 3. What the text cannot settle

- **Undefined effects:** Helbrym's Composure, Khatal's Rejuvenation, Darkness, Puppet Master stacks, Sand-Ingrained, Forged in Flame, Overflowing Chalice, Wind Blade.
- **Ahn's Citadel:** place a wall and see what "Fissure" changes.
- **Dismember, Sharpened Blades:** does Dismember need a kill?
- **Life Drain, Soul Drain, Thrill of the Kill, Amanamu's Tithe:** do they give Culling Strike, or need it?
- **Impaling Blade:** no interval given.
- **Hulking Minions:** no Spirit or damage numbers.
- **Fortress II:** the text says less area, the stats do not.
- **Spectral Twinshot:** does the stored shot fire while attacking fast?
- **Rising Tempest, Shifting Rapid Casting:** does the skill count itself?
- **Meginord's Pride:** can it build its own Glory?
- **Minion Instability:** does the minion die?

## 4. Wording traps

- "Cannot Support Skills which already have a Cooldown" is a limit, not a cost.
- "no more than once every 6 seconds" (Fist of War I) is not a skill cooldown.
- "bypass their Cooldown" (Enraged Warcry) removes a wait.
- "50% less Freeze duration on you" (Warm Blooded), "50% less delay" (Focused Curse) and "25% less Movement Speed penalty" (Mobility) are benefits. "30% more Movement Speed penalty" (Deliberation) is a cost.
- "require 50% less Glory to use" (Daresso's Passion) is a benefit.
- "60% increased Crossbow Reload speed" (Nimble Reload) is good; "30% less Reload speed" is bad.
- "After moving at least 2 metres during a single use" (Momentum) is not Hit and Run's lock.
- "Consume Freeze" needs Freeze; "Corpses consumed" (Corpse Conservation) adds no new cost.
- "cannot Extract Impale" loses something without the word "less".
- "if possible" (Rageforged, Profanity) means still usable, no bonus.
