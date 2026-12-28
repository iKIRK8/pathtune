import { api } from "./api";
import { currentLeague, leagueSelect, loadLeagues } from "./leagues";
import type { BudgetPlan, BuildSnapshot, HitType, SurvivalFixes, UpgradeStep } from "./types";

/** Survival Coach (F02) and Upgrade Planner (F03). */
export interface PlanViewCtx {
  snapshot: BuildSnapshot;
  esc: (v: unknown) => string;
  fmtInt: (n: number | undefined) => string;
  fmtSignedPct: (n: number) => string;
  deltaClass: (n: number) => string;
  showToast: (msg: string) => void;
  onApplied: (snap: BuildSnapshot, title: string) => Promise<void>;
  onOpenConfig: () => void;
  rerender: () => void;
}

const HIT_TYPES: HitType[] = ["Physical", "Fire", "Cold", "Lightning", "Chaos"];
const EFFORT = { free: ["badge-ok", "Free"], craft: ["badge-caution", "Cheap craft"], trade: ["badge-neutral", "Trade upgrade"] } as const;

const KINDS: Array<[UpgradeStep["kind"], string]> = [
  ["passive", "Passives"],
  ["support", "Gems"],
  ["rune", "Runes"],
  ["quality", "Quality"],
  ["anoint", "Anoints"],
  ["trade", "Items to buy"],
];
const HIDDEN_KEY = "pathtune-hidden-upgrades";
function savedHidden(): string[] {
  try {
    return JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]") as string[];
  } catch {
    return [];
  }
}
const wantedKind = (st: UpgradeStep) => !view.hidden.has(st.kind);

function renderFilters(id: string): string {
  return `<div class="btn-row plan-filters" role="group" aria-label="Upgrades to show" style="flex-wrap:wrap">
      <span class="small-label muted">Show:</span>
      ${KINDS.map(([kind, label]) => `<button type="button" class="btn btn-xs" data-plan-kind-filter="${kind}" aria-pressed="${!view.hidden.has(kind)}">${label}</button>`).join("")}
      <label class="checkbox-inline small-label"><input type="checkbox" id="${id}" data-plan-later ${view.showLater ? "checked" : ""} /> Also what I can't take yet</label>
    </div>`;
}

/** The best three that are left after the filters */
function shownFixes(): UpgradeStep[] {
  const f = view.fixes;
  if (!f) return [];
  const best = [...f.fixes, ...f.more].filter(wantedKind).slice(0, 3).sort((a, b) => b.score - a.score);
  return view.showLater ? [...best, ...f.later.filter(wantedKind)] : best;
}

const view = {
  snapshot: null as BuildSnapshot | null,
  fixes: null as SurvivalFixes | null,
  plan: null as BudgetPlan | null,
  busy: "" as "" | "fixes" | "plan" | "apply",
  fixesError: "",
  planError: "",
  goal: "balanced" as BudgetPlan["goal"],
  budget: "",
  currency: "exalted" as BudgetPlan["currency"],
  league: "",
  /** Kinds of upgrade the player does not want to see */
  hidden: new Set<string>(savedHidden()),
  /** Also show what needs more points */
  showLater: false,
  hitAmount: "",
  hitType: "Physical" as HitType,
};

/** Results belong to one exact build, so any change to the build clears them. */
function syncSnapshot(s: BuildSnapshot): void {
  if (view.snapshot === s) return;
  view.snapshot = s;
  view.fixes = null;
  view.plan = null;
  view.fixesError = "";
  view.planError = "";
}

function hitVerdict(ctx: PlanViewCtx): string {
  const amount = Number(view.hitAmount);
  if (!view.hitAmount || !Number.isFinite(amount) || amount <= 0) return "";
  const h = ctx.snapshot.survival?.hits.find((x) => x.type === view.hitType);
  if (!h) return "";
  if (h.immune) return `<strong class="text-pos">Survives.</strong> ${h.type} hits do no damage to this build.`;
  const margin = h.hit - amount;
  return margin >= 0
    ? `<strong class="text-pos">Survives.</strong> The hit could be about ${ctx.fmtInt(margin)} bigger before it kills you.`
    : `<strong class="text-neg">Dies.</strong> The hit is about ${ctx.fmtInt(-margin)} too big.`;
}

function renderStep(ctx: PlanViewCtx, st: UpgradeStep, list: string): string {
  const { esc, fmtInt, fmtSignedPct, deltaClass } = ctx;
  const [badge, label] = EFFORT[st.effort];
  const hitDiff = st.after.hit - st.before.hit;
  const button = st.apply
    ? `<button type="button" class="btn btn-xs btn-primary" data-plan-apply="${list}:${esc(st.id)}" ${view.busy ? "disabled" : ""}>Apply</button>`
    : st.kind === "trade"
      ? `<button type="button" class="btn btn-xs" data-plan-trade="${list}:${esc(st.id)}" ${view.busy ? "disabled" : ""}>Open Trade Search</button>`
      : "";
  return `
    <div class="gem-advisor-row plan-step" data-plan-kind="${st.kind}">
      <div>
        <span class="badge ${badge}">${label}</span>${st.ready ? "" : ` <span class="badge badge-warn">Not yet</span>`}
        <strong>${esc(st.title)}</strong>
        <div class="text-muted plan-detail">${esc(st.detail)}</div>
        ${st.emotions?.length ? `<div class="plan-detail">Needs: <strong>${st.emotions.map((e) => `Distilled ${esc(e)}`).join(" + ")}</strong>. Check their price first.</div>` : ""}
        <div class="plan-numbers tabular">
          <span>Weakest hit ${fmtInt(st.before.hit)} &rarr; <strong class="${deltaClass(hitDiff)}">${fmtInt(st.after.hit)}</strong></span>
          <span>DPS <strong class="${deltaClass(st.dpsPct)}">${fmtSignedPct(st.dpsPct)}</strong></span>
          <span>eHP <strong class="${deltaClass(st.ehpPct)}">${fmtSignedPct(st.ehpPct)}</strong></span>
          ${st.maxPrice ? `<span>Price limit ${st.maxPrice} ${esc(st.currency)}</span>` : ""}
        </div>
      </div>
      ${button}
    </div>`;
}

function renderGroup(ctx: PlanViewCtx, title: string, note: string, key: "free" | "craft" | "trade" | "later"): string {
  const steps = (view.plan?.[key] || []).filter(wantedKind);
  if (steps.length === 0) return "";
  return `<h3 class="plan-group">${title}</h3><p class="text-muted plan-detail">${note}</p>
    <div class="stack-gap" style="gap:6px">${steps.map((st) => renderStep(ctx, st, key)).join("")}</div>`;
}

function renderPlan(ctx: PlanViewCtx): string {
  const p = view.plan;
  if (!p) return "";
  const all = [...p.free, ...p.craft, ...p.trade, ...p.later];
  const empty = all.length === 0;
  const away = all.filter((st) => !wantedKind(st)).length;
  return `
    <div id="plan-results">
      ${empty ? `<p class="text-muted">I tested passives, gems, runes, quality, anoints and gear. None helps this goal without breaking your resistances, attributes, Spirit or mana.</p>` : ""}
      ${renderGroup(ctx, "1. Free right now", "Do these first.", "free")}
      ${
        p.settings.length
          ? `<h3 class="plan-group">Check a setting</h3>${p.settings
              .map(
                (h) => `<div class="gem-advisor-row plan-step"><div><strong>${ctx.esc(h.title)}</strong>
                  <div class="text-muted plan-detail">${ctx.esc(h.detail)} This changes what PathTune assumes, not your character.</div></div>
                  <button type="button" class="btn btn-xs" data-plan-config>Open Smart Config</button></div>`
              )
              .join("")}`
          : ""
      }
      ${renderGroup(ctx, "2. Cheap crafts", "PathTune has no live prices, so check the price of each material first.", "craft")}
      ${renderGroup(
        ctx,
        "3. Buy an item",
        p.budget ? `Your ${p.budget} ${p.currency} is shared across these searches.` : "No budget entered, so these searches have no price limit.",
        "trade"
      )}
      ${view.showLater ? renderGroup(ctx, "Later, when you have more points", "You cannot take these yet.", "later") : ""}
      ${away ? `<p class="text-muted plan-detail">${away} hidden by your filters.</p>` : ""}
      <p class="text-muted plan-detail">Each step is measured on its own against your build as it is now. After you apply one, make a new plan.</p>
    </div>`;
}

export function renderPlanView(ctx: PlanViewCtx): string {
  const { snapshot: s, esc, fmtInt } = ctx;
  syncSnapshot(s);
  if (!view.league && s.meta.league) view.league = s.meta.league;
  const sv = s.survival;
  const biggest = Math.max(1, ...(sv?.hits || []).map((h) => h.hit));
  const seg = (goal: BudgetPlan["goal"], label: string) =>
    `<button type="button" class="seg-btn" data-plan-goal="${goal}" aria-pressed="${view.goal === goal}">${label}</button>`;
  const wait = `<p class="text-muted" role="status">Testing hundreds of changes on your build. This takes up to 20 seconds.</p>`;

  return `
    <section class="section-card" id="survival-coach">
      <h2><span>Why Do I Die to Bosses?</span></h2>
      ${
        sv && sv.hits.length
          ? `<p style="margin:0"><strong>${sv.hits[0].immune ? "No hit type can kill this build in one blow." : `Your weakest point is ${sv.hits[0].type}. One ${sv.hits[0].type} hit above ${fmtInt(sv.hits[0].hit)} kills you from full.`}</strong> ${esc(sv.why)}</p>
             <div class="plan-hits" role="list" aria-label="Biggest single hit survived, weakest first">
               ${sv.hits
                 .map(
                   (h, i) => `<div class="plan-hit" role="listitem"><span>${h.type}${i === 0 && !h.immune ? ` <span class="badge badge-warn">Weakest</span>` : ""}</span>
                     <span class="plan-bar" aria-hidden="true"><span class="${i === 0 ? "is-weakest" : ""}" style="width:${h.immune ? 100 : Math.max(2, (h.hit / biggest) * 100)}%"></span></span>
                     <strong class="tabular">${h.immune ? "Any" : fmtInt(h.hit)}</strong></div>`
                 )
                 .join("")}
             </div>
             ${
               sv.risks.length
                 ? `<h3 class="plan-group">Other risks</h3><ul class="plan-risks">${sv.risks.map((r) => `<li><strong>${esc(r.title)}.</strong> ${esc(r.detail)}</li>`).join("")}</ul>`
                 : ""
             }`
          : `<p class="text-muted">No survival numbers for this build yet.</p>`
      }

      <h3 class="plan-group">Test a hit</h3>
      <p class="text-muted plan-detail">Path of Building does not list exact boss damage, so PathTune cannot tell you what a certain boss hits for. Enter a number to see if you live. It counts one hit from full Life and Energy Shield, with no dodge, block or evade.</p>
      <div class="plan-form">
        <label>Incoming hit <input id="hit-amount" class="field-input field-xs" type="number" min="1" step="100" value="${esc(view.hitAmount)}" placeholder="5000" style="width:110px" /></label>
        <label>Type <select id="hit-type" class="field-select field-xs">${HIT_TYPES.map((t) => `<option ${t === view.hitType ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <span id="hit-verdict" role="status">${hitVerdict(ctx)}</span>
      </div>

      <h3 class="plan-group">Best fixes</h3>
      ${view.fixes ? renderFilters("fixes-later") : ""}
      ${
        view.busy === "fixes"
          ? wait
          : view.fixes
            ? shownFixes().length
              ? `<div class="stack-gap" style="gap:6px" id="survival-fixes">${shownFixes().map((st) => renderStep(ctx, st, "fixes")).join("")}</div>`
              : view.fixes.fixes.length + view.fixes.later.length
                ? `<p class="text-muted" id="survival-fixes">Your filters hide every fix. Show more kinds above.</p>`
                : `<p class="text-muted" id="survival-fixes">I tested passives, runes, anoints and gear. None raises your weakest hit without breaking something else.</p>`
            : `<button type="button" id="btn-find-fixes" class="btn btn-sm btn-primary" ${view.busy ? "disabled" : ""}>Find My Top 3 Fixes</button>`
      }
      ${view.fixesError ? `<p class="warn-strip" role="alert">${esc(view.fixesError)}</p>` : ""}
    </section>

    <section class="section-card" id="budget-planner">
      <h2><span>What Should I Do or Buy Next?</span></h2>
      <div class="plan-form">
        <div class="seg-group" role="group" aria-label="Goal">${seg("survive", "Survive")}${seg("damage", "Damage")}${seg("balanced", "Balanced")}</div>
        <label>Total budget <input id="plan-budget" class="field-input field-xs" type="number" min="0" step="1" value="${esc(view.budget)}" placeholder="Optional" style="width:100px" /></label>
        <select id="plan-currency" class="field-select field-xs" aria-label="Currency">
          <option value="exalted" ${view.currency === "exalted" ? "selected" : ""}>Exalted</option>
          <option value="divine" ${view.currency === "divine" ? "selected" : ""}>Divine</option>
        </select>
        <label>League ${leagueSelect("plan-league", view.league || currentLeague(), esc)}</label>
        <button type="button" id="btn-make-plan" class="btn btn-sm btn-primary" ${view.busy ? "disabled" : ""}>Make My Plan</button>
      </div>
      ${view.plan ? renderFilters("plan-later") : ""}
      ${view.busy === "plan" ? wait : renderPlan(ctx)}
      ${view.planError ? `<p class="warn-strip" role="alert">${esc(view.planError)}</p>` : ""}
    </section>`;
}

function findStep(ref: string | undefined): UpgradeStep | undefined {
  const at = (ref || "").indexOf(":");
  const list = (ref || "").slice(0, at);
  const steps = list === "fixes" ? shownFixes() : view.plan?.[list as "free" | "craft" | "trade" | "later"];
  return steps?.find((st) => st.id === ref?.slice(at + 1));
}

async function applyStep(st: UpgradeStep): Promise<BuildSnapshot> {
  const a = st.apply!;
  if (a.kind === "passive") return api.toggleTreeNode(a.nodeId);
  if (a.kind === "item") return api.equipItem(a.rawText, a.slotName);
  const gem = { groupIndex: a.groupIndex, gemId: a.gemId, level: a.level };
  return a.replaceGemIndex
    ? api.skillAction({ op: "replace_gem", gemIndex: a.replaceGemIndex, ...gem })
    : api.skillAction({ op: "add_gem", ...gem });
}

export function bindPlanView(ctx: PlanViewCtx): void {
  const run = async (kind: "fixes" | "plan" | "apply", work: () => Promise<void>) => {
    view.busy = kind;
    view.fixesError = "";
    view.planError = "";
    ctx.rerender();
    try {
      await work();
    } catch (e) {
      if (kind === "fixes") view.fixesError = (e as Error).message;
      else if (kind === "plan") view.planError = (e as Error).message;
      else ctx.showToast(`Could not apply: ${(e as Error).message}`);
    } finally {
      view.busy = "";
      ctx.rerender();
    }
  };

  const amount = document.getElementById("hit-amount") as HTMLInputElement | null;
  const type = document.getElementById("hit-type") as HTMLSelectElement | null;
  const updateVerdict = () => {
    view.hitAmount = amount?.value || "";
    view.hitType = (type?.value || "Physical") as HitType;
    const out = document.getElementById("hit-verdict");
    if (out) out.innerHTML = hitVerdict(ctx);
  };
  amount?.addEventListener("input", updateVerdict);
  type?.addEventListener("change", updateVerdict);

  document.getElementById("plan-budget")?.addEventListener("input", (e) => {
    view.budget = (e.target as HTMLInputElement).value;
  });
  document.getElementById("plan-currency")?.addEventListener("change", (e) => {
    view.currency = (e.target as HTMLSelectElement).value as BudgetPlan["currency"];
  });
  document.getElementById("plan-league")?.addEventListener("change", (e) => {
    view.league = (e.target as HTMLSelectElement).value;
  });
  loadLeagues(ctx.rerender);
  document.querySelectorAll<HTMLButtonElement>("[data-plan-goal]").forEach((btn) =>
    btn.addEventListener("click", () => {
      view.goal = btn.dataset.planGoal as BudgetPlan["goal"];
      view.plan = null;
      ctx.rerender();
    })
  );

  document.querySelectorAll<HTMLButtonElement>("[data-plan-kind-filter]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const kind = btn.dataset.planKindFilter || "";
      if (!view.hidden.delete(kind)) view.hidden.add(kind);
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...view.hidden]));
      const place = btn.closest("section")?.id;
      ctx.rerender();
      document.querySelector<HTMLElement>(`#${place} [data-plan-kind-filter="${kind}"]`)?.focus({ preventScroll: true });
    })
  );
  document.querySelectorAll<HTMLInputElement>("[data-plan-later]").forEach((el) =>
    el.addEventListener("change", () => {
      view.showLater = el.checked;
      ctx.rerender();
      document.getElementById(el.id)?.focus({ preventScroll: true });
    })
  );
  document.getElementById("btn-find-fixes")?.addEventListener("click", () => {
    const asked = view.snapshot;
    void run("fixes", async () => {
      const res = await api.survivalFixes();
      if (view.snapshot === asked) view.fixes = res;
    });
  });
  document.getElementById("btn-make-plan")?.addEventListener("click", () => {
    const asked = view.snapshot;
    const budget = Number(view.budget);
    void run("plan", async () => {
      const res = await api.budgetPlan({ goal: view.goal, budget: budget > 0 ? budget : undefined, currency: view.currency });
      if (view.snapshot === asked && res.goal === view.goal) view.plan = res;
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-plan-apply]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const st = findStep(btn.dataset.planApply);
      if (st?.apply) void run("apply", async () => ctx.onApplied(await applyStep(st), st.title));
    })
  );
  document.querySelectorAll<HTMLButtonElement>("[data-plan-trade]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const st = findStep(btn.dataset.planTrade);
      if (!st?.slotName) return;
      try {
        const res = await api.tradeGenerateQuery({
          slotName: st.slotName,
          league: view.league || currentLeague(),
          mode: st.tradeMode || "weakestHit",
          maxPrice: st.maxPrice,
          currency: st.currency,
          keepResistsCapped: true,
          keepSpiritNonNegative: true,
          maxReqLevel: ctx.snapshot.meta.level,
        });
        await api.openExternalUrl(res.url);
        ctx.showToast(`Opened a ${st.slotName} search in the ${res.league} league`);
      } catch (e) {
        ctx.showToast(`Trade search failed: ${(e as Error).message}`);
      }
    })
  );
  document.querySelectorAll("[data-plan-config]").forEach((btn) => btn.addEventListener("click", ctx.onOpenConfig));
}
