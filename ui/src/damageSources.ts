import { gemTip } from "./gemTip";
import type { DamageSource, DamageSources } from "./types";

type Esc = (v: unknown) => string;
type Fmt = (n: number | undefined) => string;

const GROUPS: Array<{ title: string; note: string; kinds: DamageSource["kind"][] }> = [
  { title: "Support gems", note: "On your main skill.", kinds: ["support"] },
  { title: "Items and jewels", note: "", kinds: ["item", "jewel"] },
  { title: "Passives", note: "", kinds: ["passive", "small"] },
  { title: "Other skills", note: "Buffs, curses and other help for your main skill.", kinds: ["skill"] },
  { title: "Settings", note: "From Smart Config. This damage is only there while these are true in the game.", kinds: ["setting"] },
];
const SHOWN = 5;

const name = (r: DamageSource, esc: Esc) =>
  `${r.gemId ? `<span${gemTip(r.gemId, esc)}>${esc(r.name)}</span>` : esc(r.name)}${r.slot ? ` <span class="text-muted">(${esc(r.slot)})</span>` : ""}`;

function bar(r: DamageSource, esc: Esc): string {
  const lowers = r.pct < 0;
  return `<div class="dmg-row">
      <span class="dmg-name">${name(r, esc)}</span>
      <span class="plan-bar" aria-hidden="true"><span class="${lowers ? "is-weakest" : ""}" style="width:${Math.max(1, Math.min(100, Math.abs(r.pct)))}%"></span></span>
      <span class="tabular">${Math.abs(r.pct).toFixed(1)}%${lowers ? " lower with it" : ""}</span>
    </div>`;
}

export function renderDamageSources(d: DamageSources, esc: Esc, fmtInt: Fmt): string {
  if (!d.skill) return `<p class="text-muted">This build has no main skill yet. Choose one at the top.</p>`;
  if (!d.rows.length) return `<p class="text-muted">${esc(d.skill)} deals no damage right now, so there is nothing to split up. Choose a damaging main skill at the top.</p>`;
  const total = d.types.reduce((a, t) => a + t.value, 0);
  const types = [...d.types]
    .sort((a, b) => b.value - a.value)
    .filter((t) => t.value / total >= 0.01)
    .map((t) => `${Math.round((t.value / total) * 100)}% ${t.type}`)
    .join(", ");
  return `
    <p><strong>${esc(d.skill)} deals ${fmtInt(d.dps)} DPS${d.minion ? " with each minion" : ""}.</strong> ${d.speed > 0 ? `${d.minion ? "The minion attacks" : "You use it"} ${d.speed.toFixed(1)} times a second.` : ""} ${types ? `Its hits are ${types}.` : ""}</p>
    <p class="text-muted">Each number is how much damage you would lose without that one thing. They overlap, so together they are more than 100%.</p>
    <div class="dmg-groups">
      ${GROUPS.map((g) => {
        const rows = d.rows.filter((r) => g.kinds.includes(r.kind));
        if (!rows.length) return "";
        const more = rows.slice(SHOWN);
        return `<div><h3 class="plan-group">${g.title}</h3>${g.note ? `<p class="small-label muted">${g.note}</p>` : ""}
          ${rows.slice(0, SHOWN).map((r) => bar(r, esc)).join("")}
          ${more.length ? `<details><summary class="small-label">${more.length} more</summary>${more.map((r) => bar(r, esc)).join("")}</details>` : ""}</div>`;
      }).join("")}
    </div>`;
}

/** What a build asks of the player, in words */
function playNotes(d: DamageSources, esc: Esc): string[] {
  const out: string[] = [];
  const gem = (g: DamageSources["gems"][number]) => `<strong${gemTip(g.gemId, esc)}>${esc(g.name)}</strong>`;
  for (const [what, cost, back] of [["mana", d.manaCost, d.manaBack], ["Life", d.lifeCost, d.lifeBack]] as const) {
    if (cost > 0) out.push(`Costs ${cost.toFixed(0)} ${what} a second and gets back ${back.toFixed(0)}.`);
  }
  if (d.holdSeconds) out.push(`It can keep going for about ${Math.floor(d.holdSeconds)} seconds before that runs out.`);
  const seen = new Set<string>();
  for (const g of d.gems) {
    if (!g.cost || seen.has(g.gemId) || (!g.main && g.play === "free")) continue;
    seen.add(g.gemId);
    out.push(`${gem(g)}${g.main ? "" : " (on another skill)"}: ${esc(g.cost)}${g.needsTest ? " Further testing needed." : ""}`);
  }
  const lineage = [...new Map(d.gems.filter((g) => g.lineage).map((g) => [g.gemId, g])).values()];
  if (lineage.length) out.push(`Lineage supports: ${lineage.map(gem).join(", ")}. These are rare and can cost a lot.`);
  return out;
}

export function renderWhyAhead(w: { mine: DamageSources; reference: DamageSources }, comparable: boolean, esc: Esc, signed: (n: number) => string, cls: (n: number) => string): string {
  const { mine, reference: ref } = w;
  const keyOf = (r: DamageSource) => `${r.kind}:${r.key}`;
  // Items always differ in some way, so they get a real test below instead
  const only = (a: DamageSources, b: DamageSources) => {
    const has = new Set(b.rows.map(keyOf));
    return a.rows.filter((r) => ["support", "skill", "passive", "setting"].includes(r.kind) && !has.has(keyOf(r)));
  };
  const [notesMine, notesRef] = [playNotes(mine, esc), playNotes(ref, esc)];
  const both = notesMine.filter((x) => notesRef.includes(x));
  const notes = (rows: string[]) => {
    const own = rows.filter((x) => !both.includes(x));
    return own.length ? `<ul class="mod-list">${own.map((x) => `<li>${x}</li>`).join("")}</ul>` : `<p class="text-muted">Nothing the other build does not also have.</p>`;
  };
  const LABEL: Record<string, string> = { support: "support", skill: "skill", passive: "passive", setting: "setting" };
  const list = (rows: DamageSource[], none: string) =>
    rows.length
      ? `<table class="data-table"><tbody>${rows
          .slice(0, 8)
          .map((r) => `<tr><td>${name(r, esc)} <span class="text-muted">${LABEL[r.kind]}</span></td><td class="num tabular">${r.pct.toFixed(1)}%</td></tr>`)
          .join("")}</tbody></table>${rows.length > 8 ? `<p class="small-label muted">${rows.length - 8} smaller ones not shown.</p>` : ""}`
      : `<p class="text-muted">${none}</p>`;
  const items = [...mine.items].filter((i) => Math.abs(i.dps) >= 0.1 || Math.abs(i.ehp) >= 0.1).sort((a, b) => b.dps - a.dps);
  const more = (label: string, a: number, b: number) => {
    const pct = b > 0 && a > 0 ? (b / a - 1) * 100 : 0;
    return Math.abs(pct) >= 1 ? `${label} ${Math.abs(pct).toFixed(0)}% ${pct > 0 ? "more" : "less"}` : "";
  };
  const shape = comparable ? [more("Their hits deal", mine.hit, ref.hit), more("they use it", mine.speed, ref.speed) && `${more("they use it", mine.speed, ref.speed)} often`].filter(Boolean).join(", and ") : "";
  return `
    ${shape ? `<p><strong>${esc(shape[0].toUpperCase() + shape.slice(1))}.</strong></p>` : ""}
    ${comparable ? "" : `<p class="text-muted">The main skills are not the same, so each side shows its own skill: ${esc(mine.skill || "none")} and ${esc(ref.skill || "none")}.</p>`}
    <div class="compare-grid">
      <div><h4>Only yours has</h4>${list(only(mine, ref), "Nothing that changes your damage.")}</div>
      <div><h4>Only theirs has</h4>${list(only(ref, mine), "Nothing that changes their damage.")}</div>
    </div>
    <p class="small-label muted">The number is how much damage that build would lose without it. The numbers overlap, so do not add them up.</p>
    ${
      items.length
        ? `<h4>Their items on your build</h4><table class="data-table"><thead><tr><th>Slot</th><th class="num">DPS</th><th class="num">eHP</th><th></th></tr></thead><tbody>
            ${items.map((i) => `<tr><td>${esc(i.slotName)}</td><td class="num tabular ${cls(i.dps)}">${signed(i.dps)}</td><td class="num tabular ${cls(i.ehp)}">${signed(i.ehp)}</td><td class="small-label">${i.short ? `You would be short of: ${esc(i.short)}` : ""}</td></tr>`).join("")}
          </tbody></table>`
        : ""
    }
    <div class="compare-grid" style="margin-top:10px">
      <div><h4>How yours plays</h4>${notes(notesMine)}</div>
      <div><h4>How theirs plays</h4>${notes(notesRef)}</div>
    </div>
    ${both.length ? `<details><summary class="small-label">${both.length} the same for both</summary><ul class="mod-list">${both.map((x) => `<li>${x}</li>`).join("")}</ul></details>` : ""}`;
}
