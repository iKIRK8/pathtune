# Name the links
A build planner must know which gem feeds which. The labels say only "enemy state", "debuff" or "other". Name them, from the text, terms.txt (the game's own meanings) and the web line. Never from memory. Read every gem; do not decide with a script.

Write one JSON line per gem, in file order:
{"kind":"support|skill","name":"","needs":[{"state":"","by":"self|any|other"}],"gives":[""],"clear":true,"context":"","change":[]}

- `needs`: only if `ask` has NEEDS_STATE. `by`: self = this skill must cause the state itself (for a support: the skill it supports); any = no matter who caused it; other = this skill cannot cause it, so something else must. More than one state means any ONE is enough.
- `gives`: only if `ask` has GIVES. What it leaves behind that ANOTHER skill of yours can use, or a buff that helps your other skills. If it only makes the same skill stronger, or leaves nothing another skill can use, give [].
- `clear`: only if `ask` has UNCLEAR. true if text + terms + web now explain what it does and costs. If false, say in `context` what is still missing.
- `context`: one short plain sentence for a player, ONLY where the gem's own text is not enough to judge it (say what the hidden term really does, with its number, and any catch). Else "".
- `change`: only if the term's meaning shows a LABEL is wrong: {"field","should_be","quote"}. quote = exact words from the text, terms.txt or web.

States: shock freeze chill ignite poison bleed electrocute any_ailment elemental_ailment fully_broken_armour armour_break heavy_stun stun_buildup primed daze blind maim hinder slow pin immobilised curse mark exposure wither decay critical_weakness impale drenched oil parried intimidate wind_blade corrupted_blood knockback crushed taunt low_life full_life rare_enemy dismembered chaos_dot hit
Gives: any state, or: charges flask_charges remnant infusion buff_attack buff_spell buff_all buff_defence minion_buff ally_buff rage mana stealth darkness shade combo ice_crystal buried_blade shocked_ground chilled_ground ignited_ground jagged_ground consecrated_ground gas_cloud corpse
If none fits, write x:<short_name>.

Label meanings: play free = no thought needed; adjust = a real price (10% or more of a resource, harm to you or your minions, or another skill or action must come first); stops = interrupts your flow. when always; average = chance, timer or ramp; build = your build must supply something; moment = only in some fight moments.
