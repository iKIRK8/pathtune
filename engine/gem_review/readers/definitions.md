# What the labels mean (Path of Exile 2 build planner). Judge only from the text shown, never from memory of the game.
Supports
- play. Judge for a skill that is used again and again.
  - free: used as before, and no notable price.
  - adjust: usable, but you must play around it OR pay a notable price the damage number does not show. Notable = 10% or more of maximum or current Life, Mana, Energy Shield, Ward or a Flask per use or per critical hit; harm to yourself or your own minions; losing aim; clearly slower movement or cooldown refill; late damage; the bonus needs a second skill or a player action first; the support stops the skill making the state it feeds on.
  - charge_first: cannot be used until Glory or Combo is built.
  - stops: cannot be used again and again (added cooldown, must move first, locked for a time), or does nothing useful without another specific skill or a nearly dead enemy.
- when: always; average (chance, timer, builds up, on critical hit); build (needs something the build can supply: a state, resource, second skill, stance, support count, minion type); moment (position, kill, enemy Life, several enemies, being hit, something dying). If two apply, the most demanding: moment > build > average > always.
- needs how: pays (always spends) · bonus (works without) · holds (must have, keeps it) · locked (unusable without) · fed (other skills must spend it, this one does not). loses = a loss the damage number does not show. shown = a loss it does show. gives = something OTHER skills or supports can use.
- confidence unclear: the text names an effect and never explains it, so the value cannot be judged.
Skills
- needs how: must (unusable or nearly nothing without it) · bonus · any_of (one of the any_of entries is enough) · self_built (Glory made only for itself). gives = usable by OTHER gems. carries_you yes / no / sometimes.
Report line, one JSON object per proposed change: {"name":"","field":"","now":"","should_be":"","quote":"exact text","harm":"high|medium|low","why":""}
Use the same value format as shown in LABEL; for list fields give the full new list as a JSON list (needs as ["life:pays"]). Only changes the text clearly supports. No duplicates, no style changes.
