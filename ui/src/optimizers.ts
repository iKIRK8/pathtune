import { api } from "./api";
import type { BudgetPlan, BuildSnapshot, SupportChange, SupportSwaps, TreePlan, TreePlans, UpgradeMeasure } from "./types";

/** Support Swap Optimizer (F07) and Spend My Points (F08). */
export interface OptimizerCtx {
  snapshot: BuildSnapshot;
  esc: (v: unknown) => string;
  fmtInt: (n: number | undefined) => string;
  fmtSignedPct: (n: number) => string;
  deltaClass: (n: number) => string;
  showToast: (msg: string) => void;
  onApplied: (snap: BuildSnapshot, title: string) => Promise<void>;
  onShowPlan: (add: number[], remove: number[]) => void;
  rerender: () => void;
}

const view = {
  snapshot: null as BuildSnapshot | null,
  busy: "" as "" | "swaps" | "tree" | "apply",
  swaps: null as SupportSwaps | null,
  lineage: false,
  replaceUnseen: false,
  /** 0 = the main skill */
  group: 0,
  /** The main skill the choice above was made under */
  mainSkill: "",
  tree: null as TreePlans | null,
  treeOpen: false,
  goal: "balanced" as BudgetPlan["goal"],
  points: "",
  refunds: "0",
  error: "",
};

/** Results belong to one exact build, so any change to the build clears them. */
function syncSnapshot(s: BuildSnapshot): void {
  if (view.snapshot === s) return;
  view.snapshot = s;
  view.swaps = null;
  const main = s.skills.mainSocketGroup;
  const mainSkill = `${main}:${s.skills.groups.find((g) => g.index === main)?.gems.find((m) => !m.isSupport && m.enabled)?.name}`;
  if (view.mainSkill !== mainSkill || !skillChoices(s).some((g) => g.index === view.group)) view.group = 0;
  view.mainSkill = mainSkill;
  view.tree = null;
  view.points = "";
  view.error = "";
}

const skillChoices = (s: BuildSnapshot) => s.skills.groups.filter((g) => g.enabled && g.gems.some((m) => !m.isSupport && m.enabled));

type Measured = { before: UpgradeMeasure; after: UpgradeMeasure; dpsPct: number; ehpPct: number; hitPct: number };

function numbers(ctx: OptimizerCtx, m: Measured): string {
  const { fmtInt, fmtSignedPct, deltaClass } = ctx;
  return `
    <div class="plan-numbers tabular">
      <span>DPS ${fmtInt(m.before.dps)} &rarr; <strong class="${deltaClass(m.dpsPct)}">${fmtInt(m.after.dps)}</strong> (${fmtSignedPct(m.dpsPct)})</span>
      <span>eHP <strong class="${deltaClass(m.ehpPct)}">${fmtSignedPct(m.ehpPct)}</strong></span>
      <span>Weakest hit <strong class="${deltaClass(m.hitPct)}">${fmtSignedPct(m.hitPct)}</strong></span>
    </div>`;
}

const errorLine = (ctx: OptimizerCtx) => (view.error ? `<p class="warn-strip" role="alert">${ctx.esc(view.error)}</p>` : "");

const changeTitle = (ctx: OptimizerCtx, x: SupportChange) =>
  x.changes.map((c) => (c.from ? `Swap ${ctx.esc(c.from)} for ${ctx.esc(c.to)}` : `Add ${ctx.esc(c.to)}`)).join(", and ");

/** The gem's own words, so nothing it asks for is hidden behind a number. */
function changeNotes(ctx: OptimizerCtx, x: SupportChange): string {
  const { esc } = ctx;
  return `
    ${x.changes.map((c) => `<div class="plan-detail"><strong>${esc(c.to)}:</strong> ${c.text.map(esc).join(". ")}.</div>`).join("")}
    ${x.changes
      .filter((c) => c.fromUnseen?.length)
      .map((c) => `<div class="plan-detail text-caution">The DPS number does not show what ${esc(c.from)} does: ${(c.fromUnseen || []).map(esc).join(". ")}. Decide if you need it.</div>`)
      .join("")}
    ${x.changes.some((c) => c.lineage) ? `<div class="plan-detail">Includes a Lineage gem. These are rare, so check the price first.</div>` : ""}`;
}

const amount = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: Math.abs(n) < 100 ? 1 : 0 });

function renderSwapResult(ctx: OptimizerCtx, r: SupportSwaps): string {
  const { esc, fmtSignedPct, deltaClass } = ctx;
  if (r.emptyReason) return `<p class="text-muted" id="support-swaps">${esc(r.emptyReason)}</p>`;
  const off = view.busy ? "disabled" : "";
  const now = r.current.map((g) => `<li>${esc(g.name)}</li>`).join("");
  const button = (list: string, i: number, label: string) =>
    `<button type="button" class="btn btn-xs btn-primary" data-swap-apply="${i}" data-swap-list="${list}" ${off}>${label}</button>`;
  const swaps = r.swaps.map((sw, i) => {
    const incoming = new Map(sw.apply.gems.map((g, n) => [g.gemIndex, sw.changes[n]]));
    const next = r.current.map((g) => {
      const c = incoming.get(g.gemIndex);
      incoming.delete(g.gemIndex);
      return c ? `<li><strong class="text-pos">${esc(c.to)}</strong></li>` : `<li>${esc(g.name)}</li>`;
    });
    for (const c of incoming.values()) next.push(`<li><strong class="text-pos">${esc(c.to)}</strong></li>`);
    return `
      <div class="gem-advisor-row plan-step" data-support-swap="${sw.changes.length}">
        <div>
          <strong>${changeTitle(ctx, sw)}</strong>
          ${numbers(ctx, sw)}
          ${changeNotes(ctx, sw)}
          <div class="swap-sets">
            <div><span class="rail-label">Now</span><ul>${now || "<li>No supports</li>"}</ul></div>
            <div><span class="rail-label">After</span><ul>${next.join("")}</ul></div>
          </div>
        </div>
        ${button("swaps", i, "Use This")}
      </div>`;
  });
  const aspects = r.aspects.map(
    (a, i) => `
      <div class="gem-advisor-row plan-step" data-support-aspect="${esc(a.id)}">
        <div>
          <strong>${esc(a.label)}:</strong> ${changeTitle(ctx, a)}
          <div class="plan-numbers tabular">
            <span>${amount(a.before)} &rarr; <strong class="text-pos">${amount(a.after)}</strong>${esc(a.unit)}</span>
            ${a.ownPct === undefined ? "" : `<span>This skill's DPS <strong class="${deltaClass(a.ownPct)}">${fmtSignedPct(a.ownPct)}</strong></span>`}
          </div>
          ${changeNotes(ctx, a)}
        </div>
        ${button("aspects", i, "Use This")}
      </div>`
  );
  const setups = r.setups.map(
    (s, i) => `
      <div class="gem-advisor-row plan-step" data-support-setup="${esc(s.needs.map((n) => n.id).join(" "))}">
        <div>
          <strong>${changeTitle(ctx, s)}</strong>
          <div class="plan-detail text-caution"><strong>${s.needs.map((n) => esc(n.text)).join(" ")}</strong></div>
          ${s.now.length ? `<div class="plan-detail"><strong>Your build now:</strong> ${s.now.map(esc).join(" ")}</div>` : ""}
          ${s.helps.length ? `<div class="plan-detail"><strong>What could help:</strong><ul style="margin:2px 0 0;padding-left:16px">${s.helps.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></div>` : ""}
          <div class="plan-detail">DPS if you could use it non-stop: ${amount(s.before.dps)} &rarr; ${amount(s.after.dps)} (${fmtSignedPct(s.dpsPct)})</div>
          ${changeNotes(ctx, s)}
        </div>
        ${button("setups", i, "Try It Anyway")}
      </div>`
  );
  const ideas = r.ideas.map(
    (d) => `<li data-support-idea="${esc(d.gemId)}"><strong>${esc(d.name)}.</strong> ${esc(d.why)} <span class="text-muted">${d.text.map(esc).join(". ")}.</span></li>`
  );
  const part = (title: string, note: string, rows: string) => `
    <div>
      <h4 style="margin:10px 0 2px;font-size:13px">${title}</h4>
      ${note ? `<p class="text-muted plan-detail">${note}</p>` : ""}
      ${rows}
    </div>`;
  const stays = (id: string, title: string, gems: SupportSwaps["kept"]) =>
    gems.length
      ? `<div class="plan-detail" id="${id}"><strong>${title}:</strong><ul style="margin:2px 0 0;padding-left:16px">${gems.map((k) => `<li><strong>${esc(k.name)}.</strong> ${esc(k.text)}</li>`).join("")}</ul></div>`
      : "";
  const list = (rows: string[]) => `<div class="stack-gap" style="gap:6px">${rows.join("")}</div>`;
  return `
    <div id="support-swaps">
      ${r.part ? `<p class="text-muted plan-detail">Damage is measured on the &ldquo;${esc(r.part)}&rdquo; part of ${esc(r.skillName)}.</p>` : ""}
      ${stays("support-kept", "Kept, because your other skills need them", r.kept)}
      ${stays("support-left", "Left in place, because the DPS number does not show what they do", r.left)}
      ${
        !r.deals
          ? `<p class="text-muted plan-detail">${esc(r.skillName)} has no damage of its own in Path of Building, so supports are compared on what else they do.</p>`
          : swaps.length
            ? part("Most Damage", "", list(swaps))
            : `<p class="text-muted">No support adds damage without breaking your attributes, Spirit or mana${r.left.length || r.kept.length ? ", as long as the supports above stay in place" : ""}.</p>`
      }
      ${aspects.length ? part("Good for Something Else", "The best single support for each goal.", list(aspects)) : ""}
      ${setups.length ? part("Strong, but Need a Different Setup", "These add a cost or a rule that the DPS number does not show. They can weaken your build if it is not made for them.", list(setups)) : ""}
      ${ideas.length ? part("The Numbers Cannot Judge These", "They fit how your skills work together. Try them in the game.", `<ul class="plan-detail" style="padding-left:16px;margin:0">${ideas.join("")}</ul>`) : ""}
      ${!swaps.length && !aspects.length && !setups.length && !ideas.length ? `<p class="text-muted">Nothing better found.</p>` : ""}
      <p class="text-muted plan-detail">Checked ${r.checkedGems} supports that fit${r.checkedPairs ? `, and ${r.checkedPairs} pairs made from the 12 strongest` : ""}. A new support needs a free socket on your skill gem.</p>
    </div>`;
}

export function renderSupportSwaps(ctx: OptimizerCtx): string {
  const { esc, snapshot: s } = ctx;
  syncSnapshot(s);
  const off = view.busy ? "disabled" : "";
  const main = s.skills.mainSocketGroup;
  const chosen = view.group || main;
  const body =
    view.busy === "swaps"
      ? `<p class="text-muted" role="status">Testing every support that fits. This takes about 10 seconds.</p>`
      : view.swaps
        ? renderSwapResult(ctx, view.swaps)
        : `<p class="text-muted plan-detail" style="margin:0">Pick any skill. It looks at damage, other uses, and what your other skills need. New gems are counted at a level you can use and 0% quality.</p>`;
  return `
    <section class="card" id="support-optimizer" style="margin-bottom:12px">
      <div class="panel-header-row" style="margin-bottom:4px">
        <strong>Better Supports</strong>
        <div class="btn-row">
          <label class="checkbox-inline"><span class="small-label">Skill</span>
            <select id="swap-skill" class="field-input field-xs" ${off}>
              ${skillChoices(s)
                .map((g) => `<option value="${g.index}" ${g.index === chosen ? "selected" : ""}>${esc(g.gems.find((m) => !m.isSupport && m.enabled)?.name)}${g.index === main ? " (main)" : ""}</option>`)
                .join("")}
            </select>
          </label>
          <label class="checkbox-inline"><input type="checkbox" id="swap-lineage" ${view.lineage ? "checked" : ""} ${off} /> <span class="small-label">Include rare Lineage gems</span></label>
          <label class="checkbox-inline"><input type="checkbox" id="swap-unseen" ${view.replaceUnseen ? "checked" : ""} ${off} /> <span class="small-label">Also replace supports DPS does not show</span></label>
          <button type="button" id="btn-find-swaps" class="btn btn-sm btn-primary" ${off}>Find Better Supports</button>
        </div>
      </div>
      ${body}
      ${errorLine(ctx)}
    </section>`;
}

function renderPlan(ctx: OptimizerCtx, p: TreePlan, i: number): string {
  const { esc } = ctx;
  const names = (nodes: TreePlan["add"]) => {
    const notable = nodes.filter((n) => n.type === "Notable");
    const small = nodes.length - notable.length;
    return [
      ...notable.map((n) => `<strong>${esc(n.name)}</strong>${n.noChange ? ` <span class="text-muted">(No change in DPS or eHP)</span>` : ""}`),
      ...(small ? [`${small} small passive${small === 1 ? "" : "s"}`] : []),
    ].join(", ");
  };
  const cost = p.points > 0 ? `Uses ${p.points} point${p.points === 1 ? "" : "s"}` : p.points === 0 ? "Uses no new points" : `Gives back ${-p.points} point${p.points === -1 ? "" : "s"}`;
  return `
    <div class="gem-advisor-row plan-step" data-tree-plan="${i}">
      <div>
        <strong>Plan ${i + 1}.</strong> ${cost}${p.remove.length ? ` and refunds ${p.remove.length}` : ""}.
        ${numbers(ctx, p)}
        <div class="plan-detail">Take: ${names(p.add)}</div>
        ${p.remove.length ? `<div class="plan-detail">Refund: ${names(p.remove)}</div>` : ""}
      </div>
      <div class="btn-row">
        <button type="button" class="btn btn-xs" data-plan-show="${i}">Show on Tree</button>
        <button type="button" class="btn btn-xs btn-primary" data-plan-use="${i}" ${view.busy ? "disabled" : ""}>Use This Plan</button>
      </div>
    </div>`;
}

export function renderTreePlanner(ctx: OptimizerCtx): string {
  const { esc, snapshot: s } = ctx;
  syncSnapshot(s);
  const free = s.survival?.unspentPoints ?? 0;
  if (view.points === "") view.points = String(Math.min(12, free));
  const r = view.tree;
  const off = view.busy ? "disabled" : "";
  const goal = (id: BudgetPlan["goal"], label: string) =>
    `<button type="button" class="seg-btn" data-tree-goal="${id}" aria-pressed="${view.goal === id}" ${off}>${label}</button>`;
  let body = `<p class="text-muted plan-detail">Refunding takes back every passive that depends on it. Keystones, jewel sockets and ascendancy passives are left alone.</p>`;
  if (view.busy === "tree") {
    body = `<p class="text-muted" role="status">Building connected plans. This takes up to 15 seconds.</p>`;
  } else if (r) {
    body = `
      <div id="tree-plans" class="stack-gap" style="gap:6px">
        ${r.plans.map((p, i) => renderPlan(ctx, p, i)).join("") || `<p class="text-muted" style="margin:0">${r.points + r.refunds === 0 ? "Allow at least one new point or one refund." : "No plan helps this goal without breaking your resistances, attributes, Spirit or mana. Try more points or more refunds."}</p>`}
        ${r.points > r.unspentPoints ? `<p class="plan-detail text-caution" style="margin:0">You have ${r.unspentPoints} free point${r.unspentPoints === 1 ? "" : "s"} now, so a plan with ${r.points} is for later levels.</p>` : ""}
        ${
          r.noChange.length
            ? `<p class="text-muted plan-detail" style="margin:0"><strong>No change in DPS or eHP:</strong> ${r.noChange.map((n) => esc(n.name)).join(", ")}. These can still help in ways the numbers miss, such as speed, mana or comfort.</p>`
            : ""
        }
      </div>`;
  }
  return `
    <details id="tree-planner" class="section-card tree-planner" ${view.treeOpen ? "open" : ""}>
      <summary><strong>Spend My Points</strong> <span class="text-muted">${free} free point${free === 1 ? "" : "s"}</span></summary>
      <div class="plan-form" style="margin-top:8px">
        <div class="seg-group" role="group" aria-label="Goal">${goal("survive", "Survive")}${goal("damage", "Damage")}${goal("balanced", "Balanced")}</div>
        <label>New points <input id="tree-points" class="field-input field-xs" type="number" min="0" max="12" value="${esc(view.points)}" style="width:62px" ${off} /></label>
        <label>Refunds allowed <input id="tree-refunds" class="field-input field-xs" type="number" min="0" max="8" value="${esc(view.refunds)}" style="width:62px" ${off} /></label>
        <button type="button" id="btn-tree-plan" class="btn btn-sm btn-primary" ${off}>Find Plans</button>
      </div>
      ${body}
      ${errorLine(ctx)}
    </details>`;
}

export function bindOptimizers(ctx: OptimizerCtx): void {
  const run = async (kind: "swaps" | "tree" | "apply", work: () => Promise<void>) => {
    if (view.busy) return;
    view.busy = kind;
    view.error = "";
    ctx.rerender();
    try {
      await work();
    } catch (e) {
      view.error = (e as Error).message;
    } finally {
      view.busy = "";
      ctx.rerender();
    }
  };
  const on = (id: string, type: string, fn: (el: HTMLInputElement) => void) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    el?.addEventListener(type, () => fn(el));
  };

  on("swap-lineage", "change", (el) => {
    view.lineage = el.checked;
    view.swaps = null;
    ctx.rerender();
  });
  on("swap-skill", "change", (el) => {
    view.group = Number(el.value);
    view.swaps = null;
    ctx.rerender();
  });
  on("swap-unseen", "change", (el) => {
    view.replaceUnseen = el.checked;
    view.swaps = null;
    ctx.rerender();
  });
  on("btn-find-swaps", "click", () => {
    const asked = view.snapshot;
    void run("swaps", async () => {
      const res = await api.supportSwaps({
        lineage: view.lineage,
        groupIndex: view.group || ctx.snapshot.skills.mainSocketGroup,
        replaceUnseen: view.replaceUnseen,
      });
      if (view.snapshot === asked) view.swaps = res;
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-swap-apply]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const sw: SupportChange | undefined = view.swaps?.[btn.dataset.swapList as "swaps" | "aspects" | "setups"][Number(btn.dataset.swapApply)];
      if (sw) {
        void run("apply", async () =>
          ctx.onApplied(await api.skillAction({ op: "apply_supports", ...sw.apply }), sw.changes.map((c) => c.to).join(" and "))
        );
      }
    })
  );

  document.getElementById("tree-planner")?.addEventListener("toggle", (e) => {
    view.treeOpen = (e.currentTarget as HTMLDetailsElement).open;
  });
  on("tree-points", "input", (el) => (view.points = el.value));
  on("tree-refunds", "input", (el) => (view.refunds = el.value));
  document.querySelectorAll<HTMLButtonElement>("[data-tree-goal]").forEach((btn) =>
    btn.addEventListener("click", () => {
      view.goal = btn.dataset.treeGoal as BudgetPlan["goal"];
      view.tree = null;
      ctx.rerender();
    })
  );
  on("btn-tree-plan", "click", () => {
    const asked = view.snapshot;
    void run("tree", async () => {
      const res = await api.treePlan({ goal: view.goal, points: Number(view.points) || 0, refunds: Number(view.refunds) || 0 });
      if (view.snapshot === asked) view.tree = res;
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-plan-show]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const p = view.tree?.plans[Number(btn.dataset.planShow)];
      if (p) ctx.onShowPlan(p.add.map((n) => n.nodeId), p.remove.map((n) => n.nodeId));
    })
  );
  document.querySelectorAll<HTMLButtonElement>("[data-plan-use]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const p = view.tree?.plans[Number(btn.dataset.planUse)];
      if (p) void run("apply", async () => ctx.onApplied(await api.treeApplyPlan(p.apply), `Plan ${Number(btn.dataset.planUse) + 1}`));
    })
  );
}
