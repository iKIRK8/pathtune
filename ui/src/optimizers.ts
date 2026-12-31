import { api } from "./api";
import { gemTip } from "./gemTip";
import type { TradePart, BudgetPlan, BuildSnapshot, SkillJob, SupportChange, SupportCheck, SupportPlan, SupportPlanApply, SupportPlanSkill, SupportResource, SupportSwaps, TreePlan, TreePlans, UpgradeMeasure } from "./types";

/** Optimize Supports (F12) with the older Support Swap Optimizer inside it (F07), and Spend My Points (F08). */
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
  busy: "" as "" | "plan" | "swaps" | "tree" | "apply",
  swaps: null as SupportSwaps | null,
  lineage: false,
  replaceUnseen: false,
  /** What the build has and needs, read once for each build state */
  have: null as SupportCheck | null,
  reading: false,
  plan: null as SupportPlan | null,
  scope: "all" as "all" | "one",
  /** Null until the player touches a switch: then the build's own habits decide */
  use: null as Record<SupportResource, boolean> | null,
  sometimes: false,
  /** One switch for each kind of trade-off */
  parts: { move: false, wait: false, setup: false, area: true, duration: true, control: true, ailment: true, defence: true, damage: true, other: true } as Record<TradePart, boolean>,
  /** Group number to the skill's name. Null = the skills PathTune recommends */
  picked: null as Map<number, string> | null,
  lull: "",
  /** Seconds between the enemy hits the player parries */
  parry: 10 as 2 | 5 | 10 | false,
  focus: "main" as "main" | "finisher" | "balanced",
  /** Group number to the skill's name and its chosen sockets */
  sockets: new Map<number, { skill: string; n: number }>(),
  /** "group|gem place" to the gem's name, so a lock never moves to another gem */
  locked: new Map<string, string>(),
  accept: [] as Array<{ groupIndex: number; gemId: string }>,
  refuse: [] as Array<{ groupIndex: number; gemId: string }>,
  asking: false,
  moreOpen: false,
  ideasOpen: false,
  /** 0 = the main skill */
  group: 0,
  /** The main skill the choice above was made under */
  mainSkill: "",
  tree: null as TreePlans | null,
  treeOpen: false,
  goal: "balanced" as BudgetPlan["goal"],
  points: "",
  refunds: "0",
  /** Plan passives together with the supports */
  passives: false,
  passiveGoal: "damage" as BudgetPlan["goal"],
  error: "",
};

/** Results belong to one exact build, so any change to the build clears them. */
function syncSnapshot(s: BuildSnapshot): void {
  if (view.snapshot === s) return;
  view.snapshot = s;
  view.swaps = null;
  view.plan = null;
  view.have = null;
  view.asking = false;
  view.accept = [];
  view.refuse = [];
  const main = s.skills.mainSocketGroup;
  const mainSkill = `${main}:${s.skills.groups.find((g) => g.index === main)?.gems.find((m) => !m.isSupport && m.enabled)?.name}`;
  if (view.mainSkill !== mainSkill) {
    view.use = null;
    view.lull = "";
  }
  for (const [gi, x] of view.sockets) if (activeName(s, gi) !== x.skill) view.sockets.delete(gi);
  for (const [gi, name] of view.picked || []) if (activeName(s, gi) !== name) view.picked?.delete(gi);
  for (const [key, name] of view.locked) {
    const [gi, i] = key.split("|").map(Number);
    if (s.skills.groups.find((g) => g.index === gi)?.gems[i - 1]?.name !== name) view.locked.delete(key);
  }
  if (view.mainSkill !== mainSkill || !skillChoices(s).some((g) => g.index === view.group)) view.group = 0;
  view.mainSkill = mainSkill;
  view.tree = null;
  view.points = "";
  view.error = "";
}

const activeName = (s: BuildSnapshot, group: number) => s.skills.groups.find((g) => g.index === group)?.gems.find((m) => !m.isSupport && m.enabled)?.name || "";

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
    (d) => `<li data-support-idea="${esc(d.gemId)}"><strong${gemTip(d.gemId, esc)}>${esc(d.name)}.</strong> ${esc(d.why)} <span class="text-muted">${d.text.map(esc).join(". ")}.</span></li>`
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

const TEST_NOTE = "Further testing needed to validate";
const chosenGroup = (s: BuildSnapshot) => view.group || s.skills.mainSocketGroup;
const usesNow = () => view.use || view.have?.resources?.uses || { mana: true, life: false, rage: true, glory: false };
const seconds = (n: number) => (n >= 999 ? "without end" : `about ${Math.floor(n)} second${Math.floor(n) === 1 ? "" : "s"}`);

/** What the build has now, in one short line under each switch. */
function resourceLine(id: SupportResource): string {
  const h = view.have?.resources;
  if (!h) return view.have ? "" : "Reading your build...";
  if (id === "mana") {
    if (h.mana.spent <= 0) return "Your main skill spends none each second.";
    return h.mana.hold >= 999 ? `Does not run dry while you hit. Lasts ${seconds(h.mana.lull)} with nothing to hit.` : `Runs dry after ${seconds(h.mana.hold)}, even while you hit.`;
  }
  if (id === "life") return h.life.spent > 0 ? `${h.skill} spends ${amount(h.life.spent)} a second.` : h.uses.life ? "Some of your skills cost Life." : "None of your skills cost Life now.";
  if (id === "rage") {
    if (!h.rage.covered) return "Nothing PathTune can see gives you Rage.";
    return h.rage.perSec > 0 ? `About ${amount(h.rage.perSec)} a second. Smart Config counts ${amount(h.rage.set)}.` : "Only some of your other skills give it.";
  }
  return h.glory[0] ? `${h.glory[0]}.` : "No support you use needs it.";
}

function renderSkillRows(ctx: OptimizerCtx): string {
  const { esc, snapshot: s } = ctx;
  const off = view.busy ? "disabled" : "";
  const only = view.scope === "one" ? chosenGroup(s) : 0;
  const all = view.have?.skills || [];
  const rows = only ? all.filter((k) => k.groupIndex === only) : all;
  return `${rows
    .map((k) => {
      const gems = s.skills.groups.find((g) => g.index === k.groupIndex)?.gems || [];
      const supports = gems.map((m, i) => ({ m, i: i + 1 })).filter((x) => x.m.isSupport);
      const n = view.sockets.get(k.groupIndex)?.n ?? Math.min(supports.length, k.maxSockets);
      return `
        <div class="plan-skill-row" data-plan-skill="${k.groupIndex}">
          ${
            only
              ? `<span><strong>${esc(k.name)}${k.isMain ? " (main)" : ""}</strong>${jobLine(k, esc)}</span>`
              : `<label class="checkbox-inline"><input type="checkbox" data-plan-pick="${k.groupIndex}" ${isPicked(k) ? "checked" : ""} ${off} />
                  <span><strong>${esc(k.name)}${k.isMain ? " (main)" : ""}</strong>${jobLine(k, esc)}</span></label>`
          }
          <label class="checkbox-inline"><span class="small-label">Support sockets</span>
            <select class="field-input field-xs" data-plan-sockets="${k.groupIndex}" aria-label="Support sockets on ${esc(k.name)}" ${off}>
              ${Array.from({ length: k.maxSockets + 1 }, (_, v) => `<option ${v === n ? "selected" : ""}>${v}</option>`).join("")}
            </select>
          </label>
          <span class="plan-locks">${supports
            .map((x) => {
              const key = `${k.groupIndex}|${x.i}`;
              const on = view.locked.has(key);
              return `<button type="button" class="btn btn-xs"${gemTip(x.m.gemId, esc, false)} data-plan-lock="${key}" aria-pressed="${on}" ${off}>${on ? "Locked: " : ""}${esc(x.m.name)}</button>`;
            })
            .join("")}</span>
        </div>`;
    })
    .join("")}
    ${view.picked && !only ? `<button type="button" id="btn-plan-recommended" class="btn btn-xs" ${off}>Back to Recommended Skills</button>` : ""}`;
}

const isPicked = (k: SupportCheck["skills"][number]) => (view.picked ? view.picked.has(k.groupIndex) : k.planned);
const pickedSkills = () => (view.have?.skills || []).filter(isPicked);

const JOB_WORDS: Record<string, string> = { damage: "Damage", feeds: "Feeds other skills", strengthens: "Strengthens you", weakens: "Weakens enemies", protects: "Keeps you alive", unmeasured: "Not measured" };
/** What the skill does for the build, in one or two short lines */
function jobLine(k: SkillJob, esc: (s: string) => string): string {
  if (!k.job) return "";
  const word = (job: string) => (job === "feeds" && k.serves?.length ? `Feeds ${k.serves.map(esc).join(", ")}` : JOB_WORDS[job] || esc(job));
  const text = k.job === "unmeasured" ? "Path of Building cannot calculate what this skill does for the others. The supports it has stay as they are." : k.jobText || "";
  return `<span class="plan-detail text-muted plan-job"><strong>${word(k.job)}.</strong> ${esc(text)}${k.also?.length ? ` Also: ${k.also.map(word).join(", ")}.` : ""}</span>`;
}

const PART_WORDS: Record<TradePart, string> = {
  move: "Must move first",
  wait: "Must wait between uses",
  setup: "Changes how you use the skill",
  area: "Smaller area",
  duration: "Shorter duration",
  control: "Less control over where it hits",
  ailment: "No Ignite, Shock or other ailments",
  defence: "Less defence",
  damage: "No Critical Hits, or loses a damage type",
  other: "Loses something else",
};

const TRADE_WORDS: Record<string, string> = {
  flow: "Breaks your flow",
  sometimes: "Only works sometimes",
  givesup: "Gives something up",
  life: "Costs Life",
  mana: "Costs Mana",
  rage: "Uses Rage",
  glory: "Must be charged up first",
  pool: "Spends something else",
  condition: "Needs something first",
  unclear: "Not clear",
};

/** The exact parts when PathTune knows them, so it is clear which tick lets the support in. */
function tradeWords(x: SupportPlan["leftOut"][number]): string {
  const parts = [...new Set(x.parts || [])].map((p) => PART_WORDS[p]);
  const groups = x.groups.filter((g) => !(parts.length && (g === "flow" || g === "givesup"))).map((g) => TRADE_WORDS[g] || g);
  return [...parts, ...groups].join(", ");
}

function renderPlanSkill(ctx: OptimizerCtx, k: SupportPlanSkill): string {
  const { esc, fmtInt, fmtSignedPct, deltaClass } = ctx;
  const pct = k.before > 0 ? (k.after / k.before - 1) * 100 : 0;
  const off = view.busy ? "disabled" : "";
  const same = !k.in.length && !k.out.length;
  const helper = k.role === "helper";
  const keep = k.keep.filter((g) => !helper || g.measured);
  const unseen = k.keep.filter((g) => helper && !g.measured);
  return `
    <div class="gem-advisor-row plan-step" data-plan-result="${k.groupIndex}">
      <div style="flex:1;min-width:0">
        <strong>${esc(k.name)}${k.isMain ? " (main)" : ""}${k.part ? `, ${esc(k.part)}` : ""}</strong>
        ${helper ? jobLine(k, esc) : ""}
        <div class="plan-numbers tabular"${helper && k.before <= 0 && k.after <= 0 ? " hidden" : ""}>
          <span>${helper ? "Its own DPS" : "DPS"} ${fmtInt(k.before)} &rarr; <strong class="${deltaClass(pct)}">${fmtInt(k.after)}</strong> (${fmtSignedPct(pct)})</span>
          ${k.supportsOnly !== undefined ? `<span>Supports alone: ${fmtInt(k.supportsOnly)}</span>` : ""}
          ${k.ifMet ? `<span>Up to ${fmtInt(k.ifMet)} when ${esc((k.waitsFor || []).join(" and "))} ${k.waitsFor?.length === 1 ? "is" : "are"} active</span>` : ""}
          ${k.isMain && k.lullAfter !== undefined && k.lullBefore !== undefined && k.lullBefore < 999 ? `<span>With nothing to hit: ${seconds(k.lullBefore)} &rarr; ${seconds(k.lullAfter)}</span>` : ""}
        </div>
        ${helper && !same ? `<div class="plan-detail">Chosen for what the whole build gains, not for this skill's own damage.</div>` : ""}
        ${same && k.job !== "unmeasured" ? `<div class="plan-detail">${k.supportsOnly !== undefined ? "The supports stay as they are." : "No change. Nothing better was found with these choices."}</div>` : ""}
        ${k.out.length ? `<div class="plan-detail">Take out: ${k.out.map(esc).join(", ")}</div>` : ""}
        ${k.in
          .map(
            (g) => `
          <div class="plan-gem" data-plan-in="${esc(g.gemId)}">
            <div><strong class="text-pos"${gemTip(g.gemId, esc)}>Put in: ${esc(g.name)}</strong>${g.lineage ? ` <span class="text-muted">Lineage gem, so check the price first</span>` : ""}
              <div class="plan-detail">${g.text.map(esc).join(". ")}.</div>
              ${g.why ? `<div class="plan-detail">${esc(g.why)}</div>` : ""}
              ${g.cost && g.cost !== g.why ? `<div class="plan-detail text-caution"><strong>What it costs you:</strong> ${esc(g.cost)}${g.everySeconds ? ` One use every ${amount(g.everySeconds)} seconds.` : ""}</div>` : ""}
              ${g.needsTest ? `<div class="plan-detail text-caution">${TEST_NOTE}</div>` : ""}
            </div>
            <button type="button" class="btn btn-xs" data-plan-refuse="${k.groupIndex}|${esc(g.gemId)}" ${off}>Don't Use This</button>
          </div>`
          )
          .join("")}
        ${unseen.length ? `<div class="plan-detail">${unseen.map((g) => esc(g.name)).join(", ")}. <span class="text-muted">Kept: ${unseen.length === 1 ? "its effect" : "their effect"} cannot be measured.</span></div>` : ""}
        ${keep.length ? `<div class="plan-detail">Keep: ${keep.map((g) => `${esc(g.name)}${g.why ? ` <span class="text-muted">(${esc(g.why.replace(/\.$/, ""))})</span>` : ""}`).join(", ")}</div>` : ""}
        ${k.notes.map((n) => `<div class="plan-detail text-caution">${esc(n)}</div>`).join("")}
      </div>
    </div>`;
}

const gainText = (gain: number, words: string) => (Math.abs(gain) < 0.5 ? "No change in the damage number" : `${gain > 0 ? "+" : ""}${Math.round(gain)}% damage${words && ` ${words}`}`);

/** Notables by name, small passives as a number */
function passiveNames(ctx: OptimizerCtx, nodes: TreePlan["add"]): string {
  const notable = nodes.filter((n) => n.type === "Notable");
  const small = nodes.length - notable.length;
  return [
    ...notable.map((n) => `<strong>${ctx.esc(n.name)}</strong>${n.noChange ? ` <span class="text-muted">(No change in DPS or eHP)</span>` : ""}`),
    ...(small ? [`${small} small passive${small === 1 ? "" : "s"}`] : []),
  ].join(", ");
}
const pointCost = (p: TreePlan) =>
  (p.points > 0 ? `Uses ${p.points} point${p.points === 1 ? "" : "s"}` : p.points === 0 ? "Uses no new points" : `Gives back ${-p.points} point${p.points === -1 ? "" : "s"}`) + (p.remove.length ? ` and refunds ${p.remove.length}` : "");
const pointsWarning = (points: number, free: number) =>
  points > free ? `<p class="plan-detail text-caution" style="margin:0">Your level suggests about ${free} free point${free === 1 ? "" : "s"}. Check the number the game shows before you use a plan with ${points}.</p>` : "";

/** Passives that help the other skills do not show in the main skill's DPS */
function wholeLine(ctx: OptimizerCtx, p: TreePlan): string {
  if (!p.wholeBefore || p.wholeAfter === undefined) return "";
  const { fmtInt, fmtSignedPct } = ctx;
  return `<div class="plan-detail" data-plan-whole><strong>Whole build (estimate): ${fmtInt(p.wholeBefore)} &rarr; ${fmtInt(p.wholeAfter)}</strong> (${fmtSignedPct((p.wholeAfter / p.wholeBefore - 1) * 100)})</div>`;
}

function renderPlanPassives(ctx: OptimizerCtx, r: NonNullable<SupportPlan["passives"]>): string {
  const p = r.plan;
  if (!p) return `<p class="plan-detail" id="plan-passives" style="margin:0">${r.points + r.refunds === 0 ? "No passives were planned. Allow at least one new point or one refund." : "No passive change helps here without breaking your resistances, attributes, Spirit or mana."}</p>`;
  const { fmtSignedPct, deltaClass } = ctx;
  return `
    <div class="gem-advisor-row plan-step" id="plan-passives">
      <div>
        <strong>Passives.</strong> ${pointCost(p)}.
        ${wholeLine(ctx, p)}
        <div class="plan-numbers tabular"><span>On top of the supports: main skill DPS <strong class="${deltaClass(p.dpsPct)}">${fmtSignedPct(p.dpsPct)}</strong></span><span>eHP <strong class="${deltaClass(p.ehpPct)}">${fmtSignedPct(p.ehpPct)}</strong></span><span>Weakest hit <strong class="${deltaClass(p.hitPct)}">${fmtSignedPct(p.hitPct)}</strong></span></div>
        <div class="plan-detail">Take: ${passiveNames(ctx, p.add)}</div>
        ${p.remove.length ? `<div class="plan-detail">Refund: ${passiveNames(ctx, p.remove)}</div>` : ""}
      </div>
      <button type="button" class="btn btn-xs" id="btn-passives-show">Show on Tree</button>
    </div>
    ${pointsWarning(r.points, r.unspentPoints)}`;
}

function renderSupportPlanResult(ctx: OptimizerCtx, p: SupportPlan): string {
  const { esc, fmtInt } = ctx;
  if (p.emptyReason) return `<p class="text-muted" id="support-plan" role="status">${esc(p.emptyReason)}</p>`;
  const off = view.busy ? "disabled" : "";
  const skills = p.skills.filter((k) => k.role !== "skipped");
  const skipped = p.skills.filter((k) => k.role === "skipped");
  const untested = [...new Set(skills.flatMap((k) => k.in.filter((g) => g.needsTest && !g.accepted).map((g) => g.name)))];
  const main = view.scope === "one" && p.main && !skills.some((k) => k.isMain) ? p.main : null;
  const left = p.leftOut.map((x) => {
    const words = x.play === "stops" ? "if you could use it nonstop" : x.hidden ? "while its condition is met" : "";
    return `
      <div class="plan-gem" data-plan-left="${esc(x.gemId)}">
        <div><strong${gemTip(x.gemId, esc)}>${esc(x.name)}</strong> on ${esc(x.skill)}. <span class="text-caution">${tradeWords(x)}.</span>
          <div class="plan-detail">${esc(x.cost)}${x.everySeconds ? ` One use every ${amount(x.everySeconds)} seconds.` : ""}</div>
          <div class="plan-detail">${gainText(x.gain, words)}.${x.lineage ? " Lineage gem, so check the price first." : ""}${x.usedNow ? " You use this now. Lock it to keep it." : ""}</div>
          ${x.needsTest ? `<div class="plan-detail text-caution">${TEST_NOTE}</div>` : ""}
        </div>
        <button type="button" class="btn btn-xs" data-plan-accept="${x.groupIndex}|${esc(x.gemId)}" ${off}>${x.usedNow ? "Lock It" : "Use It Anyway"}</button>
      </div>`;
  });
  const helpers = p.helpers.map(
    (x, i) => `
      <div class="plan-gem" data-plan-helper="${i}">
        <div><strong>${esc(x.change)}</strong>
          <div class="plan-detail">${esc(x.why)}</div>
          <div class="plan-detail">${gainText(x.gain, `once ${esc(x.wants)} is charged and in use`)}. It needs a free support socket.</div>
          ${x.needsTest ? `<div class="plan-detail text-caution">${esc(x.wants)}: ${TEST_NOTE.toLowerCase()}</div>` : ""}
        </div>
        <button type="button" class="btn btn-xs" data-plan-help="${i}" ${off}>Make This Change</button>
      </div>`
  );
  const ask = `
    <div class="warn-strip" id="plan-ask" role="alertdialog" aria-label="${TEST_NOTE}">
      <span><strong>${TEST_NOTE}: ${untested.map(esc).join(", ")}.</strong> PathTune read how ${untested.length === 1 ? "this works" : "these work"} from the game's text, but nobody has confirmed it in the game yet.</span>
      <span class="btn-row">
        <button type="button" class="btn btn-xs" id="btn-plan-back" ${off}>Go Back</button>
        <button type="button" class="btn btn-xs btn-primary" id="btn-plan-anyway" ${off}>Use Anyway</button>
      </span>
    </div>`;
  return `
    <div id="support-plan" class="stack-gap" style="gap:6px">
      ${
        p.whole
          ? `<div id="plan-whole"><strong>Whole build (estimate): ${fmtInt(p.whole.before)} &rarr; ${fmtInt(p.whole.after)}.</strong> Counts bursts and effects that are on part of the time.
        <div class="plan-detail text-muted">For one boss. Effects that need a kill are not counted.${p.whole.notCounted.length ? ` Not counted: ${p.whole.notCounted.map(esc).join(", ")}.` : ""}</div>
        ${p.whole.early ? `<div class="plan-detail text-caution">PathTune ran out of time and shows the best plan so far.</div>` : ""}</div>`
          : ""
      }
      ${skills.map((k) => renderPlanSkill(ctx, k)).join("")}
      ${p.passives ? renderPlanPassives(ctx, p.passives) : ""}
      ${main ? `<p class="plan-detail" style="margin:0">Your main skill, ${esc(main.name)}: DPS ${fmtInt(main.before)} &rarr; ${fmtInt(main.after)}.</p>` : ""}
      ${p.glory ? `<p class="plan-detail" style="margin:0"><strong>Glory for ${esc(p.glory.support)}:</strong> ${esc(p.glory.fedBy)}${p.glory.seconds ? ` Your main skill alone fills it in ${seconds(Math.ceil(p.glory.seconds))}.` : ""}</p>` : ""}
      ${skipped.length ? `<p class="text-muted plan-detail" style="margin:0">Left as they are, because you did not tick them: ${skipped.map((k) => esc(k.name)).join(", ")}.</p>` : ""}
      ${view.asking && untested.length ? ask : ""}
      <div class="btn-row">
        ${p.apply.groups.length || p.apply.tree ? `<button type="button" id="btn-plan-apply" class="btn btn-sm btn-primary" ${off || (view.asking ? "disabled" : "")}>Use This Plan</button>` : ""}
        <button type="button" id="btn-plan-clear" class="btn btn-sm" ${off}>Clear</button>
      </div>
      ${helpers.length ? `<div><strong>Changes to other skills that would help</strong>${helpers.join("")}</div>` : ""}
      ${left.length ? `<div id="plan-left-out"><strong>Left out because of a trade-off</strong>${left.join("")}</div>` : ""}
      <p class="text-muted plan-detail" style="margin:0">New gems are counted at a level you can use and 0% quality. DPS is the number PathTune shows after you use the plan.</p>
    </div>`;
}

const WAIT_TEXT = "Testing supports on every skill, judged by your whole build. This often takes 30 seconds, and up to 2 minutes for a build with many skills. Your build does not change until you apply the plan.";

/** The older search for one skill: cooldown, area, duration and other things that are not damage. */
function renderMoreIdeas(ctx: OptimizerCtx): string {
  const off = view.busy ? "disabled" : "";
  const body =
    view.busy === "swaps"
      ? `<p class="text-muted" role="status">Testing every support that fits. This takes about 10 seconds.</p>`
      : view.swaps
        ? renderSwapResult(ctx, view.swaps)
        : `<p class="text-muted plan-detail">Looks for a shorter Cooldown, larger area, longer duration and other uses besides damage.</p>`;
  return `
    <details id="support-ideas" class="plan-drawer" ${view.ideasOpen ? "open" : ""}>
      <summary><strong>More ideas for this skill</strong></summary>
      <button type="button" id="btn-find-swaps" class="btn btn-sm" ${off}>Find More Ideas</button>
      ${body}
    </details>`;
}

export function renderSupportPlanner(ctx: OptimizerCtx): string {
  const { esc, snapshot: s } = ctx;
  syncSnapshot(s);
  const off = view.busy ? "disabled" : "";
  const main = s.skills.mainSocketGroup;
  const use = usesNow();
  const lull = view.lull || String(Math.floor(view.have?.lullSeconds ?? 8));
  const seg = (attr: string, id: string, now: string, label: string) => `<button type="button" class="seg-btn" ${attr}="${id}" aria-pressed="${now === id}" ${off}>${label}</button>`;
  const tick = (id: string, on: boolean, label: string) => `<label class="checkbox-inline"><input type="checkbox" id="${id}" ${on ? "checked" : ""} ${off} /> <span class="small-label">${label}</span></label>`;
  const part = (id: TradePart) => `<label class="checkbox-inline"><input type="checkbox" data-plan-part="${id}" ${view.parts[id] ? "checked" : ""} ${off} /> <span class="small-label">${PART_WORDS[id]}</span></label>`;
  const nothing = view.scope === "all" && Boolean(view.have?.skills.length) && pickedSkills().length === 0;
  const summary = [
    `Lasts ${esc(lull)} seconds with nothing to hit.`,
    view.lineage && view.scope === "all" ? { main: "Main skill first.", finisher: "Finisher first.", balanced: "Balanced." }[view.focus] : "",
    view.lineage ? "Lineage gems too." : "No Lineage gems.",
    `${Object.values(view.parts).filter(Boolean).length + (view.sometimes ? 1 : 0)} of 11 trade-offs allowed.`,
  ];
  return `
    <section class="card" id="support-optimizer" style="margin-bottom:12px">
      <div class="panel-header-row" style="margin-bottom:4px">
        <strong>Optimize Supports</strong>
        <div class="btn-row">
          <div class="seg-group" role="group" aria-label="Which skills">${seg("data-plan-scope", "all", view.scope, "All Skills")}${seg("data-plan-scope", "one", view.scope, "One Skill")}</div>
          ${
            view.scope === "one"
              ? `<select id="swap-skill" class="field-input field-xs" aria-label="Skill" ${off}>
              ${skillChoices(s)
                .map((g) => `<option value="${g.index}" ${g.index === chosenGroup(s) ? "selected" : ""}>${esc(activeName(s, g.index))}${g.index === main ? " (main)" : ""}</option>`)
                .join("")}
            </select>`
              : ""
          }
        </div>
      </div>
      <p class="text-muted plan-detail" style="margin:0 0 8px">${view.scope === "all" ? "Tick the skills you want to improve. You see the plan before anything changes." : "Changes only this skill. Your other skills still count as sources of Rage, Glory and more."}</p>
      <div class="plan-resources" role="group" aria-label="What supports may spend">
        ${(["mana", "life", "rage", "glory"] as SupportResource[])
          .map((id) => `<label class="checkbox-inline"><input type="checkbox" data-plan-use-res="${id}" ${use[id] ? "checked" : ""} ${off} /> <span><strong>${id[0].toUpperCase() + id.slice(1)}</strong><span class="plan-detail text-muted" style="display:block">${esc(resourceLine(id))}</span></span></label>`)
          .join("")}
      </div>
      <div id="plan-with-passives">
        ${tick("plan-passives-on", view.passives, "Plan my passives too")}
        ${
          view.passives
            ? `<div class="plan-form" style="margin-top:6px">
          <div class="seg-group" role="group" aria-label="What the passives are for">${seg("data-passive-goal", "damage", view.passiveGoal, "Damage")}${seg("data-passive-goal", "balanced", view.passiveGoal, "Balanced")}${seg("data-passive-goal", "survive", view.passiveGoal, "Survive")}</div>
          <label>New points <input id="passive-points" class="field-input field-xs" type="number" min="0" max="12" value="${esc(view.points || "0")}" style="width:62px" ${off} /></label>
          <label>Refunds allowed <input id="passive-refunds" class="field-input field-xs" type="number" min="0" max="8" value="${esc(view.refunds)}" style="width:62px" ${off} /></label>
        </div>
        <p class="text-muted plan-detail" style="margin:4px 0 0">Passives are picked for your whole build, with the new supports in place. Keystones, jewel sockets, ascendancy passives and passives that give Rage or Glory are never refunded.</p>`
            : ""
        }
      </div>
      ${
        view.have?.whole?.needsParry
          ? `<div id="plan-parry" class="plan-form" style="margin-top:8px"><span class="plan-detail">How often do you parry an enemy hit?</span>
          <div class="seg-group" role="group" aria-label="How often do you parry an enemy hit?">${([2, 5, 10, false] as const).map((n) => seg("data-plan-parry", String(n), String(view.parry), n ? `About every ${n}&nbsp;s` : "Never")).join("")}</div></div>`
          : ""
      }
      <details id="plan-more" class="plan-drawer" ${view.moreOpen ? "open" : ""}>
        <summary><strong>More options</strong> <span class="text-muted">${summary.filter(Boolean).join(" ")}</span></summary>
        <div class="stack-gap" style="gap:8px;margin-top:8px">
          <label class="plan-detail">Keep going for <input id="plan-lull" class="field-input field-xs" type="number" min="0" max="60" value="${esc(lull)}" style="width:62px" ${off} /> seconds with nothing to hit.</label>
          ${tick("swap-lineage", view.lineage, "Include rare Lineage gems")}
          ${view.lineage && view.scope === "all" ? `<div class="plan-detail">Who gets a gem you can only have once: <div class="seg-group" role="group" aria-label="Most important" style="display:inline-flex;width:auto">${seg("data-plan-focus", "main", view.focus, "Main Skill")}${seg("data-plan-focus", "finisher", view.focus, "Finisher")}${seg("data-plan-focus", "balanced", view.focus, "Balanced")}</div></div>` : ""}
          ${tick("swap-unseen", view.replaceUnseen, "Also swap out supports that help in ways the DPS number does not count, such as area, duration or mana")}
          <div role="group" aria-label="Trade-offs I'm fine with"><span class="small-label">Trade-offs I'm fine with</span>
            <div class="plan-trades"><span class="plan-detail">How it plays:</span>${(["move", "wait", "setup"] as TradePart[]).map(part).join("")}${tick("plan-sometimes", view.sometimes, "Only works sometimes")}</div>
            <div class="plan-trades"><span class="plan-detail">What you lose:</span>${(["area", "duration", "control", "ailment", "defence", "damage", "other"] as TradePart[]).map(part).join("")}</div>
          </div>
        </div>
      </details>
      <div id="plan-skills">${view.have?.skills.length ? `<p class="text-muted plan-detail" style="margin:8px 0 0">Click a support to lock it, so it stays. PathTune cannot see empty sockets, so set how many each skill gem has.</p>` : ""}${renderSkillRows(ctx)}</div>
      <div class="btn-row" style="margin:8px 0">
        <button type="button" id="btn-find-plan" class="btn btn-sm btn-primary" ${nothing ? "disabled" : off}>${view.passives ? "Find My Supports and Passives" : "Find My Supports"}</button>
        ${nothing ? `<span class="plan-detail">Tick at least one skill.</span>` : ""}
      </div>
      ${view.busy === "plan" ? `<p class="text-muted" role="status">${WAIT_TEXT}${view.passives ? " With passives it can take up to 4 minutes, because supports and passives take turns until nothing gets better." : ""}</p>` : view.plan ? renderSupportPlanResult(ctx, view.plan) : ""}
      ${view.scope === "one" ? renderMoreIdeas(ctx) : ""}
      ${errorLine(ctx)}
    </section>`;
}

function renderPlan(ctx: OptimizerCtx, p: TreePlan, i: number): string {
  return `
    <div class="gem-advisor-row plan-step" data-tree-plan="${i}">
      <div>
        <strong>Plan ${i + 1}.</strong> ${pointCost(p)}.
        ${wholeLine(ctx, p)}
        ${numbers(ctx, p)}
        <div class="plan-detail">Take: ${passiveNames(ctx, p.add)}</div>
        ${p.remove.length ? `<div class="plan-detail">Refund: ${passiveNames(ctx, p.remove)}</div>` : ""}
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
  const r = view.tree;
  const off = view.busy ? "disabled" : "";
  const goal = (id: BudgetPlan["goal"], label: string) =>
    `<button type="button" class="seg-btn" data-tree-goal="${id}" aria-pressed="${view.goal === id}" ${off}>${label}</button>`;
  let body = `<p class="text-muted plan-detail">Type the number of points the game shows. Refunding takes back every passive that depends on it. Keystones, jewel sockets and ascendancy passives are left alone.</p>`;
  if (view.busy === "tree") {
    body = `<p class="text-muted" role="status">Building connected plans, judged by your whole build. This takes a few seconds, and up to 2 minutes for a build with many skills.</p>`;
  } else if (r) {
    body = `
      <div id="tree-plans" class="stack-gap" style="gap:6px">
        ${r.plans.map((p, i) => renderPlan(ctx, p, i)).join("") || `<p class="text-muted" style="margin:0">${r.points + r.refunds === 0 ? "Allow at least one new point or one refund." : "No plan helps this goal without breaking your resistances, attributes, Spirit or mana. Try more points or more refunds."}</p>`}
        ${pointsWarning(r.points, r.unspentPoints)}
        ${r.early ? `<p class="plan-detail text-caution" style="margin:0">PathTune ran out of time and shows the best plans so far.</p>` : ""}
        ${
          r.noChange.length
            ? `<p class="text-muted plan-detail" style="margin:0"><strong>No change in DPS or eHP:</strong> ${r.noChange.map((n) => esc(n.name)).join(", ")}. These can still help in ways the numbers miss, such as speed, mana or comfort.</p>`
            : ""
        }
      </div>`;
  }
  return `
    <details id="tree-planner" class="section-card tree-planner" ${view.treeOpen ? "open" : ""}>
      <summary><strong>Spend My Points</strong> <span class="text-muted">about ${free} free point${free === 1 ? "" : "s"}, guessed from your level</span></summary>
      <div class="plan-form" style="margin-top:8px">
        <div class="seg-group" role="group" aria-label="Goal">${goal("survive", "Survive")}${goal("damage", "Damage")}${goal("balanced", "Balanced")}</div>
        <label>New points <input id="tree-points" class="field-input field-xs" type="number" min="0" max="12" value="${esc(view.points || "0")}" style="width:62px" ${off} /></label>
        <label>Refunds allowed <input id="tree-refunds" class="field-input field-xs" type="number" min="0" max="8" value="${esc(view.refunds)}" style="width:62px" ${off} /></label>
        <button type="button" id="btn-tree-plan" class="btn btn-sm btn-primary" ${off}>Find Plans</button>
      </div>
      ${body}
      ${errorLine(ctx)}
    </details>`;
}

export function bindOptimizers(outer: OptimizerCtx): void {
  // Drawing again replaces every button, so the keyboard would lose its place
  const rerender = () => {
    const el = document.activeElement;
    const attr = el?.getAttributeNames().find((n) => /^data-plan-(scope|focus|use-res|sockets|lock|pick|part|parry)$/.test(n));
    const at = attr ? `[${attr}="${el?.getAttribute(attr)}"]` : el?.id && el.closest("#support-optimizer") ? `#${el.id}` : "";
    outer.rerender();
    if (at) document.querySelector<HTMLElement>(at)?.focus({ preventScroll: true });
  };
  const ctx: OptimizerCtx = { ...outer, rerender };
  const run = async (kind: "plan" | "swaps" | "tree" | "apply", work: () => Promise<void>) => {
    if (view.busy) return;
    const from = document.activeElement?.id;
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
      if (from && document.activeElement === document.body) document.getElementById(from)?.focus({ preventScroll: true });
    }
  };
  const on = (id: string, type: string, fn: (el: HTMLInputElement) => void) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    el?.addEventListener(type, () => fn(el));
  };

  /** Any changed choice makes the old answers wrong */
  const choose = (change: () => void) => {
    change();
    view.swaps = null;
    view.plan = null;
    view.asking = false;
    view.accept = [];
    view.refuse = [];
    ctx.rerender();
  };
  const all = (attr: string, type: string, fn: (el: HTMLInputElement, value: string) => void) =>
    document.querySelectorAll<HTMLInputElement>(`[${attr}]`).forEach((el) => el.addEventListener(type, () => fn(el, el.getAttribute(attr) || "")));

  if (document.getElementById("support-optimizer") && !view.have && !view.reading && !view.busy) {
    const asked = view.snapshot;
    view.reading = true;
    api
      .supportCheck(view.parry)
      .then((res) => {
        if (view.snapshot === asked) view.have = res;
      })
      .catch((e) => {
        if (view.snapshot === asked) {
          view.have = { lullSeconds: 8, skills: [] };
          view.error = (e as Error).message;
        }
      })
      .finally(() => {
        view.reading = false;
        ctx.rerender();
      });
  }
  const findPlan = () => {
    const asked = view.snapshot;
    void run("plan", async () => {
      view.asking = false;
      const res = await api.supportPlan({
        groupIndex: view.scope === "one" ? chosenGroup(ctx.snapshot) : undefined,
        use: usesNow(),
        groups: view.scope === "all" && view.picked ? pickedSkills().map((k) => k.groupIndex) : undefined,
        allow: { sometimes: view.sometimes, parts: view.parts },
        lullSeconds: view.lull === "" ? undefined : Math.min(60, Math.max(0, Number(view.lull) || 0)),
        lineage: view.lineage,
        replaceUnseen: view.replaceUnseen,
        focus: view.focus,
        parryEvery: view.parry,
        sockets: Object.fromEntries([...view.sockets].map(([gi, x]) => [String(gi), x.n])),
        locked: [...view.locked.keys()].map((k) => ({ groupIndex: Number(k.split("|")[0]), gemIndex: Number(k.split("|")[1]) })),
        accept: view.accept,
        refuse: view.refuse,
        passives: view.passives ? { goal: view.passiveGoal, points: Number(view.points) || 0, refunds: Number(view.refunds) || 0 } : undefined,
      });
      if (view.snapshot === asked) view.plan = res;
    });
  };
  const usePlan = (plan: SupportPlanApply, one: boolean, title: string) =>
    void run("apply", async () => ctx.onApplied(await api.skillAction({ op: "apply_support_plan", one, ...plan }), title));

  all("data-plan-scope", "click", (_, v) => choose(() => (view.scope = v as "all" | "one")));
  all("data-plan-focus", "click", (_, v) => choose(() => (view.focus = v as typeof view.focus)));
  all("data-plan-parry", "click", (_, v) => {
    const parry = v === "false" ? false : (Number(v) as 2 | 5 | 10);
    if (parry === view.parry) return;
    choose(() => (view.parry = parry));
    // the jobs say how often a skill is used, so they are read again
    const asked = view.snapshot;
    api
      .supportCheck(parry)
      .then((res) => {
        if (view.snapshot !== asked || view.parry !== parry) return;
        view.have = res;
        ctx.rerender();
      })
      .catch((e) => {
        view.error = (e as Error).message;
        ctx.rerender();
      });
  });
  all("data-plan-use-res", "change", (el, v) => choose(() => (view.use = { ...usesNow(), [v]: el.checked })));
  all("data-plan-sockets", "change", (el, v) => choose(() => view.sockets.set(Number(v), { skill: activeName(ctx.snapshot, Number(v)), n: Number(el.value) })));
  const lockGem = (key: string) => {
    const [gi, i] = key.split("|").map(Number);
    const name = ctx.snapshot.skills.groups.find((g) => g.index === gi)?.gems[i - 1]?.name;
    if (view.locked.has(key)) view.locked.delete(key);
    else if (name) view.locked.set(key, name);
  };
  all("data-plan-lock", "click", (_, v) => choose(() => lockGem(v)));
  on("plan-passives-on", "change", (el) =>
    choose(() => {
      view.passives = el.checked;
      if (view.points === "") view.points = String(Math.min(12, ctx.snapshot.survival?.unspentPoints ?? 0));
    })
  );
  all("data-passive-goal", "click", (_, v) => choose(() => (view.passiveGoal = v as BudgetPlan["goal"])));
  on("passive-points", "change", (el) => choose(() => (view.points = el.value)));
  on("passive-refunds", "change", (el) => choose(() => (view.refunds = el.value)));
  on("btn-passives-show", "click", () => {
    const p = view.plan?.passives?.plan;
    if (p) ctx.onShowPlan(p.add.map((n) => n.nodeId), p.remove.map((n) => n.nodeId));
  });
  on("swap-lineage", "change", (el) => choose(() => (view.lineage = el.checked)));
  on("swap-skill", "change", (el) => choose(() => (view.group = Number(el.value))));
  on("swap-unseen", "change", (el) => choose(() => (view.replaceUnseen = el.checked)));
  on("plan-sometimes", "change", (el) => choose(() => (view.sometimes = el.checked)));
  all("data-plan-part", "change", (el, v) => choose(() => (view.parts = { ...view.parts, [v]: el.checked })));
  all("data-plan-pick", "change", (el, v) =>
    choose(() => {
      view.picked ??= new Map(pickedSkills().map((k) => [k.groupIndex, activeName(ctx.snapshot, k.groupIndex)]));
      if (el.checked) view.picked.set(Number(v), activeName(ctx.snapshot, Number(v)));
      else view.picked.delete(Number(v));
    })
  );
  on("btn-plan-recommended", "click", () => choose(() => (view.picked = null)));
  on("plan-lull", "change", (el) => choose(() => (view.lull = el.value)));
  document.getElementById("plan-more")?.addEventListener("toggle", (e) => (view.moreOpen = (e.currentTarget as HTMLDetailsElement).open));
  document.getElementById("support-ideas")?.addEventListener("toggle", (e) => (view.ideasOpen = (e.currentTarget as HTMLDetailsElement).open));
  on("btn-find-plan", "click", findPlan);
  on("btn-plan-clear", "click", () => choose(() => undefined));
  const gemOf = (v: string) => ({ groupIndex: Number(v.slice(0, v.indexOf("|"))), gemId: v.slice(v.indexOf("|") + 1) });
  all("data-plan-refuse", "click", (_, v) => {
    const g = gemOf(v);
    view.accept = view.accept.filter((x) => x.gemId !== g.gemId || x.groupIndex !== g.groupIndex);
    view.refuse.push(g);
    findPlan();
  });
  all("data-plan-accept", "click", (_, v) => {
    const g = gemOf(v);
    const left = view.plan?.leftOut.find((x) => x.gemId === g.gemId && x.groupIndex === g.groupIndex);
    if (left?.usedNow) {
      const at = (ctx.snapshot.skills.groups.find((x) => x.index === g.groupIndex)?.gems || []).findIndex((m) => m.isSupport && m.name === left.name);
      if (at >= 0) lockGem(`${g.groupIndex}|${at + 1}`);
    } else {
      view.accept.push(g);
    }
    findPlan();
  });
  all("data-plan-help", "click", (_, v) => {
    const x = view.plan?.helpers[Number(v)];
    if (x) usePlan(x.apply, true, x.change.replace(/\.$/, ""));
  });
  const applyPlan = () => {
    if (view.plan?.apply.tree) usePlan(view.plan.apply, view.scope === "one", "supports and passives changed");
    else if (view.plan) usePlan(view.plan.apply, view.scope === "one", view.scope === "one" ? "supports changed on this skill" : "supports changed on your skills");
  };
  on("btn-plan-apply", "click", () => {
    if (!view.plan?.skills.some((k) => k.in.some((g) => g.needsTest && !g.accepted))) return applyPlan();
    view.asking = true;
    ctx.rerender();
    document.getElementById("btn-plan-back")?.focus();
  });
  on("btn-plan-back", "click", () => {
    view.asking = false;
    ctx.rerender();
    document.getElementById("btn-plan-apply")?.focus();
  });
  on("btn-plan-anyway", "click", applyPlan);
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
