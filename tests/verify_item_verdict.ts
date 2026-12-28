// Self-check for the item verdict. Usage: node tests/verify_item_verdict.ts
import assert from "node:assert/strict";
import { itemVerdict } from "../ui/src/verdict.ts";

const v = (dpsPct: number, ehpPct: number, reqWarnings: string[] = [], uncapsResist = false) =>
  itemVerdict({ dpsPct, ehpPct, dpsDiff: dpsPct * 100, ehpDiff: ehpPct * 100, lifeDiff: 0, reqWarnings, uncapsResist, equipped: "Old Item" });
const MANA = "Mana sustain drops below cost (81.6/s spend vs 21.7/s regen+leech)";
const SPIRIT = "Spirit would be 10 short (-10 / 100) — one or more Spirit buffs would turn off";

assert.equal(v(-45.4, 0.5).tone, "downgrade");
assert.equal(v(0.5, -45.4).tone, "downgrade");
assert.equal(v(-10, 8).tone, "tradeoff");
assert.equal(v(8, -10).tone, "tradeoff");
assert.equal(v(10, 0).tone, "upgrade");
assert.equal(v(0, 0).tone, "neutral");

const reported = v(-45.4, 0.5, [MANA]);
assert.equal(reported.tone, "downgrade");
assert.match(reported.title, /^Downgrade/);
assert.match(reported.title, /Mana Runs Out/);
for (const t of [reported, v(-45.4, 0.5, [SPIRIT]), v(-45.4, 0.5, [], true)]) assert.doesNotMatch(t.title, /Upgrade|Spirit \/ Requirements.*Mana/);
assert.doesNotMatch(reported.title, /Spirit/);
assert.match(v(20, 0, [MANA]).title, /^Mana Runs Out/);
assert.equal(v(20, 0, [MANA]).tone, "tradeoff");
assert.match(v(20, 0, [SPIRIT, MANA]).title, /^Breaks Spirit \/ Requirements/);
assert.match(v(20, 0, [], true).title, /^Uncaps Resistance/);
assert.match(v(-20, 0, [], true).title, /^Uncaps Resistance/);
console.log("item verdict: OK");
