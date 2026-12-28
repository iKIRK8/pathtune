# Gem classes: how every skill and support is labelled, and what happens with new ones

- `../gem_classes.json`: the settled label of all 862 gems (572 supports, 290 skills). This is what PathTune would use.
- `game_text.json`: the exact game text each label was made from (PoB 2 v0.28.1).
- `../gem_links.json`: which state brings which other state with it. Made by `build.py`. The app ships this file and the labels, nothing else from here.
- `glossary.json`: the game's own meaning of each term, and which gems use it. Made by `context.py` from PoB's data.
- `web_facts.json`: facts found only online, each with its link and date. Game data always comes first.
- `links.py`: names every link (`needs_state`, `gives`), adds the `context` sentence, and holds the hand decisions. Run it alone for its self-check.
- `partners.py`: which kind of skill each `partner_skill` need means. Run it alone for its self-check.
- `tested_in_game.json`: results from the real game, as {"gem name": "date and what was seen"}. A gem on the test list has `needs_test` true, and the app shows a notice, until it is in this file.
- `checked_numbers.json`: context sentences with a number that is a sum, or from a related term. Checked by hand.
- `build.py`: builds the label file from the readers and audits. Every hand decision is in it. It stops if labels contradict each other.
- `check_new_gems.py [new_text.json new_glossary.json]`: the release gate. Without a file it runs its self-check.
- `first_guess.py`: text rules that suggest a label for a new gem. Never shown to a player.
- `readers/`: the brief, the four blind readings, their reports, the five audit files and `definitions.md`, the exact meaning of each label. Use `definitions.md` for all new gems.

## When the game adds or changes gems
1. **Catch.** Export the new text and run the gate. A gem that is new, or has any changed word, number, cost or cooldown, is listed and the release stops. The same happens when the game changes the meaning of a term: every gem that uses it is listed.
2. **Sort.** The gate shows a first guess, and any word or line the game has never used before. Those go first: they are the ones that may need a new class.
3. **Read twice.** Two readers label each listed gem without seeing each other's answer, using `readers/brief.md` and `readers/definitions.md`. They name the links with `readers/links_brief.md`. If a term has no pop-up text, look it up on poe2db and add it to `web_facts.json`.
4. **Settle.** Agreement is accepted. Every disagreement is decided against the text and written in `build.py`.
5. **Audit.** A third reader tries to prove the result wrong. All `stops`, `charge_first`, `adjust` and "free and always on" gems are checked.
6. **Ship.** The gate passes only when nothing is left to review.

If a gem without a label ever reaches the app, it shows as "Not reviewed yet" and is never put in a plan by itself.

## When a new class is needed
Add one only if a gem fits no class AND one of these is true:
- the player would need a different warning, or a different switch, from every class there is now; or
- three or more gems share the same gap.
Otherwise use the nearest class with a clear note. A new class needs: a one-line meaning in plain words, what the planner does with it, two example gems, one gem that looks similar but does not belong, and a test. Then every old gem is checked against it.
A new resource (as Glory once was) always counts as a reason to look.
