import { api } from "./api";
import { gemTip } from "./gemTip";
import type { ActGuide, BuildSnapshot, DefenceAdvice, DefenceVersion } from "./types";

/** Armour, Evasion or Energy Shield, and the build act by act (2.3). Both only read the build. */
export interface AdviceCtx {
  snapshot: BuildSnapshot;
  esc: (v: unknown) => string;
  fmtInt: (n: number | undefined) => string;
  deltaClass: (n: number) => string;
  onShowPlan: (add: number[], remove: number[]) => void;
  onFocusNode: (nodeId: number) => void;
  rerender: () => void;
}

const view = {
  snapshot: null as BuildSnapshot | null,
  busy: "" as "" | "defence" | "guide",
  defence: null as DefenceAdvice | null,
  guide: null as ActGuide | null,
  refunds: "8",
  /** Acts the player opened or closed by hand. The others follow the character's level. */
  acts: new Map<string, boolean>(),
  defenceError: "",
  guideError: "",
};

/** Results belong to one exact build, so any change to the build clears them. */
function syncSnapshot(s: BuildSnapshot): void {
  if (view.snapshot === s) return;
  Object.assign(view, { snapshot: s, defence: null, guide: null, defenceError: "", guideError: "" });
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const shortText = (v: DefenceVersion) => v.short.map((x) => `${x.missing} more ${x.attribute}`).join(" and ");

function verdict(ctx: AdviceCtx, r: DefenceAdvice): string {
  const stay = r.versions.find((v) => v.stay)!;
  const best = r.versions.find((v) => v.id === r.best) || stay;
  if (best === stay) return `<strong>Stay with ${stay.label}.</strong> None of the others makes this build clearly harder to kill.`;
  const need = shortText(best);
  return `<strong>${best.label} looks ${r.close ? "a little stronger" : "stronger"} for this build.</strong> You would need ${plural(best.pieces.length, "new item")}${
    need ? ` and <strong class="text-caution">${ctx.esc(need)}</strong>. What you give up to get that is not counted here` : ""
  }.`;
}

function renderNow(ctx: AdviceCtx, r: DefenceAdvice): string {
  const now = r.versions.find((x) => x.stay)!.gear;
  return `<tr data-defence="now"><th scope="row">Your build now</th>${[now.hit, now.ehp, now.dps].map((n) => `<td class="num tabular">${ctx.fmtInt(n)}</td>`).join("")}</tr>`;
}

function renderVersion(ctx: AdviceCtx, r: DefenceAdvice, v: DefenceVersion, i: number): string {
  const { esc, fmtInt, deltaClass } = ctx;
  const stay = r.versions.find((x) => x.stay)!;
  const cell = (key: "hit" | "ehp" | "dps") => {
    const d = v.full[key] - stay.full[key];
    return `<td class="num tabular">${fmtInt(v.full[key])}${v.stay || Math.abs(d) < 0.005 * stay.full[key] ? "" : ` <span class="${deltaClass(d)}">(${d > 0 ? "+" : ""}${((d / Math.max(1, stay.full[key])) * 100).toFixed(0)}%)</span>`}</td>`;
  };
  const notables = v.take.filter((n) => n.type === "Notable").map((n) => esc(n.name));
  const need = shortText(v);
  return `
    <tr data-defence="${v.id}"><th scope="row">${v.stay ? `Stay with ${v.label}` : v.label}${v.id === r.best ? ` <span class="badge badge-ok">Best</span>` : ""}</th>${cell("hit")}${cell("ehp")}${cell("dps")}</tr>
    <tr class="defence-cost"><td colspan="4">
      <div class="plan-detail">${v.stay ? "Your gear stays." : `Gear like yours, but: ${v.pieces.map((p) => `${esc(p.baseName)} (${esc(p.slotName)})`).join(", ")}.`}
        ${v.take.length ? ` Refund ${plural(v.back.length, "passive")} and take ${notables.length ? notables.join(", ") : plural(v.take.length, "small passive")}. <button type="button" class="btn-link" data-defence-tree="${i}">Show on Tree</button>` : " No passive swap helps."}</div>
      ${need ? `<div class="plan-detail text-caution">Needs ${esc(need)} before you can wear it.</div>` : ""}
      ${v.lostResist ? `<div class="plan-detail text-caution">You lose some resistance.</div>` : ""}
    </td></tr>`;
}

export function renderDefenceCard(ctx: AdviceCtx): string {
  syncSnapshot(ctx.snapshot);
  const r = view.defence;
  const off = view.busy ? "disabled" : "";
  return `
    <section class="section-card" id="defence-advice">
      <h2><span>Armour, Evasion or Energy Shield?</span></h2>
      <p class="text-muted plan-detail">Tests your own rare gear as if it had rolled the other defence, with the same tiers and rolls, and then moves passives to match.</p>
      <div class="plan-form">
        <label>Refunds allowed <input id="defence-refunds" class="field-input field-xs" type="number" min="0" max="16" value="${ctx.esc(view.refunds)}" style="width:62px" ${off} /></label>
        <button type="button" id="btn-defence" class="btn btn-sm btn-primary" ${off}>Compare Them</button>
      </div>
      ${view.busy === "defence" ? `<p class="text-muted" role="status">Testing each version. This takes up to 30 seconds.</p>` : ""}
      ${view.defenceError ? `<p class="warn-strip" role="alert">${ctx.esc(view.defenceError)}</p>` : ""}
      ${
        !r
          ? ""
          : r.emptyReason
            ? `<p class="text-muted" id="defence-result">${ctx.esc(r.emptyReason)}</p>`
            : `<div id="defence-result">
          <p>${verdict(ctx, r)}</p>
          <div class="table-wrap" tabindex="0" role="region" aria-label="Defences compared"><table class="data-table">
            <thead><tr><th scope="col">Version</th><th scope="col" class="num">Weakest hit</th><th scope="col" class="num">eHP</th><th scope="col" class="num">DPS</th></tr></thead>
            <tbody>${renderNow(ctx, r)}${r.versions.map((v, i) => renderVersion(ctx, r, v, i)).join("")}</tbody>
          </table></div>
          ${r.kept.length ? `<p class="text-muted plan-detail">Unique items stay on in every version: ${r.kept.map(ctx.esc).join(", ")}.</p>` : ""}
          <p class="text-muted plan-detail">Not counted: how fast Energy Shield or Life comes back, keystones, and what the new items cost to buy. Shields stay as they are.</p>
        </div>`
      }
    </section>`;
}

function renderAct(ctx: AdviceCtx, g: ActGuide, a: ActGuide["acts"][number]): string {
  const { esc } = ctx;
  const now = g.level >= a.from && g.level <= a.to;
  const at = (l: number) => `<span class="text-muted">level ${l}</span>`;
  const supports = new Map<string, { gemId: string; level: number; lineage?: boolean; skills: string[] }>();
  for (const x of a.supports) {
    const row = supports.get(x.name) || { ...x, skills: [] };
    if (!row.skills.includes(x.skill)) row.skills.push(x.skill);
    supports.set(x.name, row);
  }
  const row = (label: string, items: string[]) => (items.length ? `<div class="act-row"><strong>${label}</strong><ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul></div>` : "");
  const body = [
    row("Play", a.stages.map((x) => `${x.skill ? `<strong>${esc(x.skill)}</strong>, ` : ""}see your stage "${esc(x.name)}"`)),
    row(
      "Passives",
      a.passives.map((x) => `<button type="button" class="btn-link" data-guide-node="${x.nodeId}">${esc(x.name)}</button>${x.type === "Keystone" ? " (keystone)" : ""} <span class="text-muted">${plural(x.points, "point")}, done at level ${x.level}</span>`)
    ),
    row("Skills you can use now", a.skills.map((x) => `<span${gemTip(x.gemId, esc)}>${esc(x.name)}</span>${x.main ? " (main)" : ""} ${at(x.level)}`)),
    row("Supports you can find now", [...supports].map(([name, x]) => `<span${gemTip(x.gemId, esc)}>${esc(name)}</span> for ${x.skills.map(esc).join(", ")} ${x.lineage ? `<span class="text-muted">Lineage gem, a rare find</span>` : at(x.level)}`)),
    row("Your gear you can wear now", a.items.map((x) => `${esc(x.slotName)}: ${esc(x.name)} ${at(x.level)}`)),
  ].join("");
  return `<details class="act-card" data-act="${esc(a.name)}" ${view.acts.get(a.name) ?? now ? "open" : ""}>
    <summary><strong>${esc(a.name)}</strong> <span class="text-muted">level ${a.from} to ${a.to}</span>${now ? ` <span class="badge badge-accent">You are here</span>` : ""}</summary>
    ${body || `<p class="text-muted plan-detail">Nothing new for this build. Keep going with what you have.</p>`}
  </details>`;
}

export function renderGuideCard(ctx: AdviceCtx): string {
  syncSnapshot(ctx.snapshot);
  const g = view.guide;
  const main = g?.main;
  return `
    <section class="section-card" id="act-guide">
      <h2><span>Your Build, Act by Act</span></h2>
      <p class="text-muted plan-detail">Which passives come first, and from which act you can use each gem and item of this build.</p>
      ${g ? "" : `<button type="button" id="btn-act-guide" class="btn btn-sm btn-primary" ${view.busy ? "disabled" : ""}>Make My Guide</button>`}
      ${view.busy === "guide" ? `<p class="text-muted" role="status">Working out the order of your passives. This takes a few seconds.</p>` : ""}
      ${view.guideError ? `<p class="warn-strip" role="alert">${ctx.esc(view.guideError)}</p>` : ""}
      ${
        g
          ? `<div id="act-guide-result">
          ${main && main.level > 1 && !g.stages ? `<p class="plan-detail">You can use ${ctx.esc(main.name)} from level ${main.level}. To see what to play before that, open Stages at the top and choose Make Leveling Stages.</p>` : ""}
          ${g.acts.map((a) => renderAct(ctx, g, a)).join("")}
          <p class="text-muted plan-detail">Act levels are the ones Path of Building uses. Gems also need the right attributes. Ascendancy and weapon set passives are not in this list.</p>
        </div>`
          : ""
      }
    </section>`;
}

export function bindAdvice(ctx: AdviceCtx): void {
  const run = async (kind: "defence" | "guide", work: () => Promise<void>) => {
    if (view.busy) return;
    const asked = view.snapshot;
    view.busy = kind;
    view[`${kind}Error`] = "";
    ctx.rerender();
    try {
      await work();
    } catch (e) {
      if (view.snapshot === asked) view[`${kind}Error`] = (e as Error).message;
    } finally {
      view.busy = "";
      ctx.rerender();
    }
  };
  document.getElementById("defence-refunds")?.addEventListener("input", (e) => (view.refunds = (e.target as HTMLInputElement).value));
  document.getElementById("btn-defence")?.addEventListener("click", () => {
    const asked = view.snapshot;
    void run("defence", async () => {
      const res = await api.defenceAdvice(Math.max(0, Math.min(16, Number(view.refunds) || 0)));
      if (view.snapshot === asked) view.defence = res;
    });
  });
  document.getElementById("btn-act-guide")?.addEventListener("click", () => {
    const asked = view.snapshot;
    void run("guide", async () => {
      const res = await api.actGuide();
      if (view.snapshot === asked) view.guide = res;
    });
  });
  document.querySelectorAll<HTMLDetailsElement>(".act-card").forEach((el) => el.addEventListener("toggle", () => view.acts.set(el.dataset.act || "", el.open)));
  document.querySelectorAll<HTMLButtonElement>("[data-defence-tree]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const v = view.defence?.versions[Number(btn.dataset.defenceTree)];
      if (v) ctx.onShowPlan(v.take.map((n) => n.nodeId), v.back.map((n) => n.nodeId));
    })
  );
  document.querySelectorAll<HTMLButtonElement>("[data-guide-node]").forEach((btn) => btn.addEventListener("click", () => ctx.onFocusNode(Number(btn.dataset.guideNode))));
}
