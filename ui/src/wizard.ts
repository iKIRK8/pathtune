import { api } from "./api";
import type { BuildSnapshot, FightLength, LongFightStatus, PassiveStage, WizardInfo, WizardSkill, WizardSnapshot } from "./types";

/** Guided New Build (F09): eight steps from nothing to a build that is legal for its level. */
export interface WizardCtx {
  classes: Array<{ id: number; name: string; ascendancies: Array<{ id: number; name: string }> }>;
  esc: (v: unknown) => string;
  fmtInt: (n: number | undefined) => string;
  fmtSignedPct: (n: number) => string;
  /** Called after each step that changes the open build. `fresh` is true for a new build. */
  onBuild: (snap: BuildSnapshot, fresh: boolean) => Promise<void>;
  onSaved: (relPath: string, xmlHash?: string) => Promise<void>;
  onClose: () => void;
}

type Kind = "melee" | "ranged" | "spells" | "minions";
type Goal = "survive" | "balanced" | "damage";

const STEPS = ["Play Style", "Class", "Main Skill", "Supports", "Passive Tree", "Gear Targets", "Leveling Stages", "Export"];

const KINDS: Array<{ id: Kind; name: string; text: string }> = [
  { id: "melee", name: "Melee", text: "Fight up close with a weapon." },
  { id: "ranged", name: "Ranged", text: "Attack from a distance with a bow, crossbow or spear." },
  { id: "spells", name: "Spells", text: "Cast magic with a wand or staff." },
  { id: "minions", name: "Minions", text: "Summon creatures that fight for you." },
];

const GOALS: Array<{ id: Goal; name: string; text: string }> = [
  { id: "survive", name: "Safe", text: "Puts most points into staying alive." },
  { id: "balanced", name: "Balanced", text: "Half damage, half staying alive." },
  { id: "damage", name: "Damage", text: "Kills faster, dies easier." },
];

const CLASSES: Record<string, { kinds: Kind[]; text: string }> = {
  Warrior: { kinds: ["melee"], text: "Strong and slow. Hits hard with maces and wears heavy armour." },
  Duelist: { kinds: ["melee", "ranged"], text: "Strength and Dexterity. Fast weapon attacks with armour and evasion." },
  Mercenary: { kinds: ["ranged"], text: "Strength and Dexterity. The crossbow class, with many kinds of ammunition." },
  Ranger: { kinds: ["ranged"], text: "Dexterity. The bow class: fast, mobile and hard to hit." },
  Huntress: { kinds: ["ranged", "melee"], text: "Dexterity. The spear class, both in close combat and thrown." },
  Monk: { kinds: ["melee"], text: "Dexterity and Intelligence. Very fast close combat with cold and lightning." },
  Shadow: { kinds: ["melee", "spells", "ranged"], text: "Dexterity and Intelligence. Quick kills, poison and critical hits." },
  Sorceress: { kinds: ["spells"], text: "Intelligence. The pure caster: fire, cold and lightning spells." },
  Witch: { kinds: ["minions", "spells"], text: "Intelligence. Minions, curses, chaos and bone magic." },
  Druid: { kinds: ["spells", "melee"], text: "Strength and Intelligence. Nature spells and animal shapes." },
};

const ASCENDANCIES: Record<string, string> = {
  "Abyssal Lich": "A Lich who draws power from the Abyss.",
  "Acolyte of Chayula": "Turns to chaos damage, chaos resistance and dream powers.",
  Amazon: "Hits precisely, exploits weaknesses and gets more from charges.",
  Assassin: "Stealth, strong poison and more damage against tough enemies.",
  "Blood Mage": "Casts with life instead of mana and steals life back with spells.",
  Chronomancer: "Bends time: stops enemies, resets cooldowns and repeats spells.",
  Deadeye: "Fires extra projectiles and moves and shoots faster.",
  "Disciple of Varashta": "Commands three djinn and gets more from energy shield.",
  "Gemling Legionnaire": "Gets more out of every skill gem and support gem.",
  Infernalist: "Fire, a loyal hellhound and a demon form.",
  Infiltrator: "Steals tricks from famous places: traps, detonations and more skill uses.",
  Invoker: "Cold and lightning strikes that cut through resistances.",
  Knight: "Banners, blocking and a squire at your side.",
  Lich: "Strong curses, and an energy shield that keeps your life from changing.",
  "Martial Artist": "Fights with combos and stone fists, and puts runes on the body.",
  "Master at Arms": "Masters several weapon sets and learns from different warbands.",
  Oracle: "Sees other paths: reaches passives others cannot, and makes enemies unlucky.",
  Pathfinder: "Moves without being slowed, and gets more from poison and flasks.",
  Ritualist: "Wears an extra ring and charm, and gets more from jewellery.",
  Shaman: "Turns rage into spell damage and adapts to the elements.",
  "Smith of Kitava": "Builds everything around one mighty body armour.",
  "Spirit Walker": "Fights beside animal spirits and tamed beasts.",
  Stormweaver: "Shocks and chills harder, and takes damage from mana before life.",
  Tactician: "Banners, totems and allies, with enemies pinned in place.",
  Titan: "Bigger slams with aftershocks, more life and more armour.",
  Warbringer: "Warcries, totems and broken enemy armour.",
  Witchhunter: "Breaks enemy concentration, makes enemies explode and finishes them early.",
};

/** From short to long. `is` completes "a version that ...". */
const LENGTHS: Array<{ id: FightLength; name: string; is: string }> = [
  { id: "short", name: "Short, 30 seconds", is: "lasts 30 seconds" },
  { id: "boss", name: "Boss Fight, 60 seconds", is: "lasts a 60-second boss fight" },
  { id: "forever", name: "Never Runs Out", is: "never runs out" },
];
const lengthIs = (id: FightLength) => LENGTHS.find((l) => l.id === id)!.is;

const fresh = () => ({
  step: 0,
  busy: "",
  error: "",
  kind: "" as Kind | "",
  classId: 0,
  ascId: 0,
  level: 65,
  skills: [] as WizardSkill[],
  allSkills: false,
  gemId: "",
  goal: "balanced" as Goal,
  /** Result of each finished step. Doing a step again clears the ones after it. */
  done: {} as Record<number, WizardInfo>,
  levels: [5, 15, 30, 45, 60],
  name: "",
  saved: "",
  /** The name the open build has now. */
  named: "",
  told: "",
  /** How long the main skill has to last. */
  length: "boss" as FightLength,
  /** The search for a build that lasts that long, while it runs and until the player decides. */
  fight: undefined as LongFightStatus | undefined,
});

let v = fresh();
let ctx: WizardCtx;
let run = 0;
let fightRun = 0;

const dlg = () => document.getElementById("dlg-wizard") as HTMLDialogElement | null;

export function openWizard(c: WizardCtx): void {
  ctx = c;
  v = fresh();
  let d = dlg();
  if (!d) {
    // Lives outside the page that main.ts redraws, so a redraw never closes it
    d = document.createElement("dialog");
    d.id = "dlg-wizard";
    d.className = "wide-dialog";
    d.setAttribute("aria-labelledby", "dlg-wizard-title");
    d.addEventListener("cancel", (e) => {
      if (v.busy) e.preventDefault();
    });
    d.addEventListener("close", () => {
      run++;
      stopFight();
      ctx.onClose();
    });
    document.body.append(d);
  }
  draw();
  if (!d.open) d.showModal();
}

/** Classes that suit the play style come first. */
function classes() {
  const suits = (name: string) => (v.kind ? (CLASSES[name]?.kinds.indexOf(v.kind) ?? -1) : 0);
  const rank = (name: string) => (suits(name) < 0 ? 99 : suits(name));
  return [...ctx.classes].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name)).map((c) => ({ ...c, suits: suits(c.name) >= 0 }));
}

const chosenClass = () => ctx.classes.find((c) => c.id === v.classId);

function card(attr: string, value: string | number, on: boolean, name: string, text: string, badge = ""): string {
  const { esc } = ctx;
  return `
    <button type="button" class="wizard-card" ${attr}="${esc(value)}" aria-pressed="${on}" ${v.busy ? "disabled" : ""}>
      <strong>${esc(name)}</strong>${badge ? `<span class="badge">${esc(badge)}</span>` : ""}
      <span class="text-muted">${esc(text)}</span>
    </button>`;
}

/** Life and Energy Shield that come back while hitting. It counts when builds are compared, but never as protection from one hit. */
const healing = (heal: number) =>
  heal >= 1 ? `<span title="Regeneration, leech and gain on hit against one enemy, minus the Life your skill costs. It stops when you stop hitting, and it does not help against one big hit.">Healing while you hit <strong>${ctx.fmtInt(heal)}</strong> a second</span>` : "";

function numbers(info: WizardInfo): string {
  const r = info.resists;
  return `
    <div class="plan-numbers tabular">
      <span>${info.measure.minion ? "Minion DPS (each)" : "DPS"} <strong>${ctx.fmtInt(info.measure.dps)}</strong></span>
      <span>eHP <strong>${ctx.fmtInt(info.measure.ehp)}</strong></span>
      <span>Weakest hit <strong>${ctx.fmtInt(info.measure.hit)}</strong> ${ctx.esc(info.measure.hitType)}</span>
      ${healing(info.measure.heal)}
      <span>Resistances: fire ${r.fire}%, cold ${r.cold}%, lightning ${r.lightning}%, chaos ${info.chaosImmune ? "immune" : `${r.chaos}%`}</span>
    </div>
    ${info.part ? `<p class="text-muted" id="wz-part">This skill has several parts. The damage counts only one: <strong>${ctx.esc(info.part)}</strong>. You can choose another in Skills.</p>` : ""}
    ${info.hitRate ? `<p class="text-muted" id="wz-rate">Path of Building counts ${info.hitRate.toFixed(1)} hits a second for this skill, however often you use it. In the game speed may help more or less than shown.</p>` : ""}`;
}

const notes = (info: WizardInfo) =>
  info.notes?.length ? `<ul class="wizard-notes">${info.notes.map((n) => `<li>${ctx.esc(n)}</li>`).join("")}</ul>` : "";

/** How long the main skill can go on, and what else to know before playing the build. */
function lasting(info: WizardInfo): string {
  const l = info.lasts;
  const time = (s: number) => (s >= 999 ? "does not run out" : `${s < 10 ? s.toFixed(1) : Math.round(s)} seconds`);
  const row = (name: string, hit: number, lull: number) =>
    time(hit) === time(lull) ? `<li>${name}: <strong>${time(hit)}</strong>.</li>` : `<li>${name}: <strong>${time(hit)}</strong> while you hit, <strong>${time(lull)}</strong> with nothing to hit.</li>`;
  const f = l?.fight;
  return `${
    l
      ? `<div id="wz-lasts"><p><strong>How long you can keep using your main skill, without a flask</strong></p>
         <ul class="wizard-notes">${row("Mana", l.manaHit, l.manaLull)}${row("Life", l.lifeHit, l.lifeLull)}</ul>
         ${l.more ? `<p class="text-muted">${ctx.esc(l.more)} also takes a part of your Life or Mana that Path of Building does not count, so the real time is shorter.</p>` : ""}
         ${
           !f
             ? ""
             : f.ok[v.length]
               ? `<p class="text-pos" id="wz-fight-ok">${v.length === "forever" ? "Never runs out while you hit, even without a flask" : `This build ${lengthIs(v.length)}${f.mana < 999 && f.flask ? ` if your ${ctx.esc(f.flask)} is full at the start` : ""}`}. Dodging, moving and taking hits are not counted.</p>`
               : `<p class="text-muted" id="wz-fight-short">Too short for your choice${v.length === "forever" ? ". With" : ", even with"} one full Mana flask${v.length === "forever" ? "," : ":"} ${f.mana <= f.life ? `Mana runs out after ${time(f.mana)}` : `Life runs low after ${time(f.life)}`}.</p>`
         }</div>`
      : ""
  }
  ${v.level >= 65 && info.resists.chaos < 30 && !info.chaosImmune ? `<p class="text-muted" id="wz-chaos">Chaos Resistance is low (${info.resists.chaos}%). Look for some on rings, belt and armour before you start maps.</p>` : ""}
  ${info.questRewards ? `<p class="text-muted">Counts the ${info.questRewards} quest rewards that give no choice. Take the ones with a choice in the Passive Tree.</p>` : v.level < 65 ? `<p class="text-muted">Quest rewards are not counted below level 65, because Path of Building does not say when you get each one.</p>` : ""}`;
}

/** What trying again with the gear on changed. */
function improved(info: WizardInfo): string {
  if (!info.before) return "";
  const gain = (info.measure.dps / Math.max(1, info.before.dps) - 1) * 100;
  if (info.adopted)
    return `<div id="wz-adopted"><p>You use the version that ${lengthIs(info.adopted)}: <strong>${ctx.fmtSignedPct(gain)} damage</strong> against the one before. Undo takes it back.</p>
      <p>Fill the supports in this order: ${(info.supportsNow || []).map((s) => `<strong>${ctx.esc(s.name)}</strong>`).join(", ")}.</p></div>`;
  if (gain < 0.5 && !info.supportsChanged) return `<p class="text-muted">PathTune tried again with this gear on and found nothing better.</p>`;
  return `<div id="wz-improved"><p>PathTune tried again with this gear on: <strong class="${gain < 0 ? "" : "text-pos"}">${ctx.fmtSignedPct(gain)} damage</strong>.</p>
    ${info.supportsChanged ? `<p>Your supports changed. Fill them in this order: ${(info.supportsNow || []).map((s) => `<strong>${ctx.esc(s.name)}</strong>`).join(", ")}.</p>` : ""}
    ${info.notables ? `<p class="text-muted">Your passive tree changed to fit them.</p>` : ""}</div>`;
}

function lengthChoice(): string {
  return `<p id="wz-length-label"><strong>How long must your main skill last without a pause?</strong> Longer usually means less damage.</p>
    <div class="wizard-lengths" role="group" aria-labelledby="wz-length-label">${LENGTHS.map(
      (l) => `<button type="button" class="btn btn-sm" data-wz-length="${l.id}" aria-pressed="${v.length === l.id}" ${v.busy ? "disabled" : ""}>${l.name}</button>`
    ).join("")}</div>`;
}

/** Search when the build is too short, or when it was made for a longer time and may hold back damage. */
function wantsSearch(info: WizardInfo | undefined): boolean {
  if (!info?.lasts) return false;
  const at = (id: FightLength) => LENGTHS.findIndex((l) => l.id === id);
  return !info.lasts.fight.ok[v.length] || (info.adopted !== undefined && at(info.adopted) > at(v.length));
}

/** The search for a build that lasts as long as the player wants, as it stands now. */
function fightPanel(): string {
  const { esc, fmtInt, fmtSignedPct } = ctx;
  const f = v.fight;
  const now = v.done[5];
  if (!f || f.state === "none" || !now) return "";
  const off = v.busy ? "disabled" : "";
  const best = f.best;
  if (f.state === "running")
    return `<div class="card wizard-fight"><p><strong>Looking for a version that ${lengthIs(v.length)}.</strong> This takes one to three minutes. You can go on while it runs.</p>
      <progress max="1" value="${f.progress ?? 0}" aria-label="Search done"></progress>
      <p class="text-muted">${f.finished} of ${f.starts} tries done.${best ? ` Best so far: ${fmtInt(best.measure.dps)} DPS.` : ""}</p>
      <button type="button" id="wz-fight-stop" class="btn btn-sm">Stop Looking</button></div>`;
  // The build already lasts this long, so only more damage is worth a change
  if (best && now.lasts?.fight.ok[v.length] && best.measure.dps <= now.measure.dps)
    return `<div class="card wizard-fight"><p>PathTune found nothing with more damage that ${lengthIs(v.length)}. Your build stays as it is.</p>
      <button type="button" id="wz-fight-again" class="btn btn-sm" ${off}>Look Again</button></div>`;
  if (!best)
    return `<div class="card wizard-fight"><p>${f.error ? `The search stopped: ${esc(f.error)}` : `PathTune found no version that ${lengthIs(v.length)} and is as hard to kill.`} Your build stays as it is.</p>
      <button type="button" id="wz-fight-again" class="btn btn-sm" ${off}>Look Again</button></div>`;
  const row = (name: string, was: number, is: number) =>
    `<tr><td>${name}</td><td>${fmtInt(was)}</td><td><strong>${fmtInt(is)}</strong></td><td>${fmtSignedPct((is / Math.max(1, was) - 1) * 100)}</td></tr>`;
  const less = best.measure.dps < now.measure.dps;
  const [was, is] = [now.measure.heal, best.measure.heal].map((h) => Math.max(0, h));
  const heal = was >= 1 || is >= 1 ? `<tr><td>Healing a second while you hit</td><td>${fmtInt(was)}</td><td><strong>${fmtInt(is)}</strong></td><td>${was >= 1 ? fmtSignedPct((is / was - 1) * 100) : "new"}</td></tr>` : "";
  return `<div class="card wizard-fight"><p><strong>Found a version that ${lengthIs(v.length)}.</strong></p>
    <table class="wizard-table"><thead><tr><th></th><th>Your build now</th><th>New version</th><th>Change</th></tr></thead><tbody>
      ${row("DPS", now.measure.dps, best.measure.dps)}${row("eHP", now.measure.ehp, best.measure.ehp)}${row("Weakest hit", now.measure.hit, best.measure.hit)}${heal}</tbody></table>
    ${less && !now.lasts?.fight.ok[v.length] ? `<p class="text-muted">The damage number is lower, but your build now reaches its number only until it runs dry.</p>` : ""}
    <p class="text-muted">Supports, passives and gear targets change together.${v.done[6] ? " Your leveling stages have to be made again." : ""}</p>
    <div class="btn-row"><button type="button" id="wz-fight-use" class="btn btn-primary btn-sm" ${off}>Use This Version</button>
      <button type="button" id="wz-fight-keep" class="btn btn-sm" ${off}>Keep Mine</button>
      <button type="button" id="wz-fight-again" class="btn btn-sm" ${off}>Look Again</button></div>
    <p class="text-muted">Look Again tries three new starts and keeps this version unless it finds a better one.</p></div>`;
}

/** Redraws only the panel, so what the player types or reads elsewhere stays put. */
function drawFight(): void {
  const el = dlg()?.querySelector<HTMLElement>("#wz-fight");
  if (!el) return;
  const focused = document.activeElement?.id;
  el.innerHTML = fightPanel();
  const on = (id: string, fn: () => void) => el.querySelector(`#${id}`)?.addEventListener("click", fn);
  on("wz-fight-stop", stopLooking);
  on("wz-fight-keep", stopFight);
  on("wz-fight-again", () => void startFight(v.fight?.best));
  on("wz-fight-use", () => void useFight());
  if (focused?.startsWith("wz-fight")) el.querySelector<HTMLElement>(`#${focused}`)?.focus();
}

function stopFight(): void {
  if (!v.fight) return;
  fightRun++;
  v.fight = undefined;
  void api.longFight({ op: "stop" }).catch(() => undefined);
  drawFight();
}

/** Stops the search but keeps on offer what it found so far. */
function stopLooking(): void {
  if (!v.fight?.best) return stopFight();
  fightRun++;
  v.fight = { ...v.fight, state: "done" };
  void api.longFight({ op: "stop", keep: true }).catch(() => undefined);
  drawFight();
}

async function startFight(best?: LongFightStatus["best"]): Promise<void> {
  const mine = ++fightRun;
  v.fight = { state: "running", starts: 3, finished: 0, progress: 0, best };
  drawFight();
  try {
    let next = await api.longFight({ op: "start", length: v.length, targets: v.done[5]?.targets || [] });
    while (mine === fightRun) {
      v.fight = next;
      drawFight();
      if (next.state !== "running") return;
      await new Promise((r) => setTimeout(r, 1000));
      if (mine === fightRun) next = await api.longFight({ op: "status" });
    }
  } catch (e) {
    if (mine !== fightRun) return;
    v.fight = { state: "done", best: null, error: (e as Error).message };
    drawFight();
  }
}

async function useFight(): Promise<void> {
  await busyRun("Putting this version into your build…", async (live) => {
    const snap = await api.longFight<WizardSnapshot>({ op: "use" });
    if (live()) {
      const info = { ...snap.wizard, adopted: v.length };
      const checked = v.done[3]?.checked;
      if (v.done[3]) v.done[3] = { ...info, checked, supports: info.supportsNow };
      if (v.done[4]) v.done[4] = info;
      v.done[5] = info;
      delete v.done[6];
      delete v.done[7];
      fightRun++;
      v.fight = undefined;
    }
    await ctx.onBuild(snap, false);
  });
  if (v.step === 7 && !v.done[7] && !v.error) await go(7);
}

function body(): string {
  const { esc, fmtSignedPct, fmtInt } = ctx;
  const info = v.done[v.step];
  switch (v.step) {
    case 0:
      return `<p>How do you like to play?</p>
        <div class="wizard-grid">${KINDS.map((k) => card("data-wz-kind", k.id, v.kind === k.id, k.name, k.text)).join("")}</div>`;
    case 1: {
      const cls = chosenClass();
      return `<p>Choose a class. The ones that suit your play style come first.</p>
        <div class="wizard-grid">${classes()
          .map((c) => card("data-wz-class", c.id, v.classId === c.id, c.name, CLASSES[c.name]?.text || "", v.kind && c.suits ? "Suits you" : ""))
          .join("")}</div>
        ${
          cls
            ? `<p>Choose an ascendancy for your ${esc(cls.name)}. It is a special tree you unlock later.</p>
               <div class="wizard-grid">${cls.ascendancies
                 .filter((a) => a.id > 0)
                 .map((a) => card("data-wz-asc", a.id, v.ascId === a.id, a.name, ASCENDANCIES[a.name] || ""))
                 .join("")}</div>`
            : ""
        }
        <label class="wizard-field">Plan the build for level
          <input id="wz-level" class="field-input" type="number" min="10" max="100" value="${v.level}" />
        </label>
        <p class="text-muted">65 is about the end of the story. You can raise it later.</p>`;
    }
    case 2: {
      const good = v.skills.filter((s) => s.fits && !s.setup);
      const list = v.allSkills || !good.length ? v.skills : good.slice(0, 8);
      return `<p>Choose the skill you will use most.</p>
        <p class="text-muted">Sorted by damage in Path of Building with a plain weapon and no other gear. That is only a first hint: read how the skill plays.</p>
        <div class="wizard-grid" id="wz-skills">${list
          .map((s) => card("data-wz-skill", s.gemId, v.gemId === s.gemId, s.name, s.detail, s.setup ? "Needs a setup" : !s.fits ? `Needs ${s.attribute}` : ""))
          .join("")}</div>
        ${v.skills.length > list.length ? `<button type="button" id="wz-all-skills" class="btn btn-sm" ${v.busy ? "disabled" : ""}>Show All ${v.skills.length}</button>` : ""}`;
    }
    case 3:
      return !info
        ? `<p>Support gems make your main skill stronger. PathTune tests every support that fits and drops by level ${v.level}, and keeps the best five.</p>
           <p class="text-muted">Rare Lineage supports are left out.</p>`
        : `<p>Tested ${info.checked} supports. Fill them in this order, because sockets come one by one:</p>
           <ol class="wizard-list">${(info.supports || []).map((x) => `<li><strong>${esc(x.name)}</strong> ${x.gain === undefined ? "" : `<span class="text-pos">${fmtSignedPct(x.gain)} damage</span>`}</li>`).join("") || "<li>No support raises the damage PoB 2 counts.</li>"}</ol>
           ${info.unmet.length ? `<p class="text-muted">Your gems need more attributes. The passive tree and gear steps take care of that.</p>` : ""}`;
    case 4:
      return `<p>What should your passive points do?</p>
        <div class="wizard-grid">${GOALS.map((g) => card("data-wz-goal", g.id, !!info && v.goal === g.id, g.name, g.text)).join("")}</div>
        ${
          info
            ? `${numbers(info)}${notes(info)}
               <p>${info.pointsUsed} points used${info.pointsLeft ? `, ${info.pointsLeft} left` : ""}. ${info.ascUsed} of 8 ascendancy points used.</p>
               ${info.ascUsed < 8 && v.ascId ? `<p class="text-muted">PoB 2 measures no gain for the other ascendancy passives. Choose those by how you like to play.</p>` : ""}
               <p class="text-muted">Main passives: ${esc((info.notables || []).map((n) => n.name).join(", "))}</p>`
            : ""
        }`;
    case 5:
      return !info
        ? `<p>PathTune picks a goal for each gear slot: an item you can wear at level ${v.level}, the stats to look for, and a rune. Then it tries your supports again with the gear on, and keeps the best build it finds.</p>
           <p class="text-muted">These are examples to search for, not items you own. Each stat is a middle roll.</p>`
        : `${numbers(info)}${improved(info)}${notes(info)}${info.lasts ? lengthChoice() : ""}${lasting(info)}
           <div class="wizard-table-wrap"><table class="wizard-table"><thead><tr><th>Slot</th><th>Look for</th><th>Rune</th></tr></thead><tbody>
           ${(info.targets || [])
             .map((t) => `<tr><td><strong>${esc(t.slotName)}</strong><div class="text-muted">${esc(t.baseName)}</div></td><td>${t.stats.map((s) => esc(s.line)).join("<br>")}</td><td>${esc(t.rune || "None")}</td></tr>`)
             .join("")}
           </tbody></table></div>
           <p class="text-muted">These examples are now in the build, so its numbers show what you are aiming for. Swap in your real items as you find them.</p>`;
    case 6: {
      const list = [5, 15, 30, 45, 60, 75].filter((l) => l < v.level);
      return !v.gemId
        ? `<p>Leveling stages need a main skill. Go back to choose one, or go on without stages.</p>`
        : !info
          ? `<p>Stages show what the build looks like on the way: only the points, gems and gear you can have at each level.</p>
             <div class="btn-row" style="flex-wrap:wrap">${list.map((l) => `<label class="wizard-check"><input type="checkbox" data-wz-level="${l}" ${v.levels.includes(l) ? "checked" : ""} ${v.busy ? "disabled" : ""} /> Level ${l}</label>`).join("")}</div>`
          : `${stageTable(info, esc, fmtInt)}
             <p class="text-muted">Early stages use 2 or 3 supports, because more sockets need Jeweller's Orbs. Ascendancy points are not counted before the final stage.</p>`;
    }
    default: {
      const skipped = [2, 3, 4, 5, 6].filter((s) => (s === 2 ? !v.gemId : !v.done[s])).map((s) => STEPS[s]);
      return `${
        !v.gemId
          ? `<p class="warn-strip" id="wz-no-skill">This build has no main skill yet, so its damage means nothing. Go back to Main Skill to choose one.</p>`
          : info
          ? info.unmet.length
            ? `<div class="warn-strip" role="alert"><strong>Still needed</strong><ul>${info.unmet.map((u) => `<li>${esc(u)}</li>`).join("")}</ul></div>`
            : `<p class="text-pos" id="wz-legal"><strong>Ready. Nothing in this build needs more than level ${v.level} gives.</strong></p>`
          : ""
      }
      ${info ? numbers(info) + notes(info) + (v.gemId ? lasting(info) : "") : ""}
      ${skipped.length ? `<p class="text-muted">You skipped: ${skipped.join(", ")}. Go back to do them now.</p>` : ""}
      <label class="wizard-field">Name <input id="wz-name" class="field-input" type="text" maxlength="80" value="${esc(v.name)}" /></label>
      <div class="btn-row" style="flex-wrap:wrap">
        <button type="button" id="wz-save" class="btn btn-primary" ${v.busy ? "disabled" : ""}>Save to My Builds</button>
        <button type="button" id="wz-planner" class="btn" ${v.busy ? "disabled" : ""}>Download for the In-Game Planner</button>
        <button type="button" id="wz-code" class="btn" ${v.busy ? "disabled" : ""}>Copy Share Code</button>
      </div>
      ${v.told ? `<p class="text-pos" role="status">${esc(v.told)}</p>` : ""}
      <p class="text-muted">Put the planner file in Documents, My Games, Path of Exile 2, BuildPlanner. The game then shows it in its Build Planner.</p>`;
    }
  }
}

export function stageTable(info: WizardInfo, esc: (v: unknown) => string, fmtInt: (n: number | undefined) => string): string {
  return `<div class="wizard-table-wrap"><table class="wizard-table" id="wz-stages"><thead><tr><th>Stage</th><th>Main skill</th><th>Points</th><th>DPS</th><th>eHP</th></tr></thead><tbody>
    ${(info.stages || [])
      .map((s) => `<tr><td><strong>${esc(s.name)}</strong></td><td>${esc(s.skill)}${s.instead ? ` <span class="text-muted">until yours unlocks</span>` : ""}</td><td>${s.points}</td><td>${fmtInt(s.dps)}</td><td>${fmtInt(s.ehp)}</td></tr>`)
      .join("")}
    </tbody></table></div>`;
}

/** Notables in the order to take them, stage by stage. With `links`, each one shows itself on the tree. */
export function passiveOrder(stages: PassiveStage[], esc: (v: unknown) => string, links = false): string {
  return `${stages
    .map(
      (st) => `<h4>${esc(st.stage)}</h4>${
        st.steps.length
          ? `<ol>${st.steps
              .map(
                (x) =>
                  `<li>${links ? `<button type="button" class="btn-link" data-focus-node="${x.nodeId}">${esc(x.name)}</button>` : `<strong>${esc(x.name)}</strong>`}${x.type === "Keystone" ? " (keystone)" : ""} <span class="text-muted">${x.points} point${x.points === 1 ? "" : "s"}, done at level ${x.level}</span></li>`
              )
              .join("")}</ol>`
          : `<p class="text-muted">No new passives.</p>`
      }`
    )
    .join("")}
    <p class="text-muted">The points include the small passives on the way. Ascendancy and weapon set passives are not in this list.</p>`;
}

/** The main button does the step's work first and becomes Next once there is a result. */
function mainButton(): { label: string; act: () => void; off?: boolean } {
  const next = () => void go(v.step + 1);
  switch (v.step) {
    case 0:
      return { label: "Next", act: next, off: !v.kind };
    case 1:
      return { label: "Next", act: () => void startBuild(), off: !v.classId };
    case 2:
      return { label: "Next", act: next, off: !v.gemId };
    case 3:
      return v.done[3] ? { label: "Next", act: next } : { label: "Find the Best Supports", act: () => void work("Testing supports…", 3, { op: "supports" }) };
    case 4:
      return { label: "Next", act: next, off: !v.done[4] };
    case 5:
      return v.done[5] ? { label: "Next", act: next } : { label: "Set Gear Targets", act: () => void work("Testing gear for every slot, then trying again with it on. This takes up to a minute…", 5, { op: "gear", goal: v.goal }) };
    case 6:
      return v.done[6] || !v.gemId
        ? { label: "Next", act: next }
        : { label: "Make Leveling Stages", off: !v.levels.some((l) => l < v.level), act: () => void work("Making the stages. This takes about 15 seconds…", 6, { op: "stages", goal: v.goal, levels: v.levels.filter((l) => l < v.level) }) };
    default:
      return { label: "Finish", act: () => dlg()?.close() };
  }
}

function draw(): void {
  const d = dlg();
  if (!d) return;
  const { esc } = ctx;
  const main = mainButton();
  const scroll = d.querySelector(".wizard-body")?.scrollTop || 0;
  const drawnStep = d.dataset.step;
  d.dataset.step = String(v.step);
  d.innerHTML = `
    <div class="dialog-head">
      <h1 id="dlg-wizard-title">Start a New Build</h1>
      <button type="button" id="wz-close" class="btn btn-sm" ${v.busy ? "disabled" : ""}>Close</button>
    </div>
    <p class="wizard-progress" id="wz-step" tabindex="-1"><strong>Step ${v.step + 1} of ${STEPS.length}: ${STEPS[v.step]}</strong></p>
    <progress max="${STEPS.length}" value="${v.step + 1}" aria-label="Steps done"></progress>
    ${v.busy ? `<p role="status" class="wizard-progress">${esc(v.busy)}</p>` : v.error ? `<p class="warn-strip" role="alert">${esc(v.error)}</p>` : ""}
    <div class="wizard-body">${v.step >= 5 ? `<div id="wz-fight"></div>` : ""}${body()}</div>
    <div class="wizard-foot">
      <button type="button" id="wz-back" class="btn" ${v.busy || v.step === 0 ? "disabled" : ""}>Back</button>
      ${v.step < STEPS.length - 1 ? `<button type="button" id="wz-skip" class="btn" ${v.busy ? "disabled" : ""}>Skip</button>` : ""}
      <button type="button" id="wz-next" class="btn btn-primary" ${v.busy || main.off ? "disabled" : ""}>${main.label}</button>
    </div>`;
  const wrap = d.querySelector<HTMLElement>(".wizard-body")!;
  wrap.scrollTop = drawnStep === String(v.step) ? scroll : 0;
  if (drawnStep !== String(v.step)) d.querySelector<HTMLElement>("#wz-step")?.focus();

  drawFight();
  const on = (id: string, fn: () => void) => d.querySelector(`#${id}`)?.addEventListener("click", fn);
  const each = (attr: string, fn: (value: string) => void) =>
    d.querySelectorAll<HTMLElement>(`[${attr}]`).forEach((el) => el.addEventListener("click", () => fn(el.getAttribute(attr)!)));
  on("wz-close", () => d.close());
  on("wz-next", main.act);
  on("wz-back", () => void go(v.step === 4 && !v.gemId ? 2 : v.step - 1));
  on("wz-skip", () => void skip());
  each("data-wz-kind", (k) => {
    if (v.kind !== k) v.classId = v.ascId = 0;
    v.kind = k as Kind;
    draw();
  });
  each("data-wz-class", (id) => {
    if (v.classId !== Number(id)) v.ascId = 0;
    v.classId = Number(id);
    draw();
  });
  each("data-wz-asc", (id) => {
    v.ascId = Number(id);
    draw();
  });
  each("data-wz-skill", (id) => {
    v.gemId = id;
    void work("Setting up the skill…", 2, { op: "skill", gemId: id });
  });
  each("data-wz-goal", (g) => {
    v.goal = g as Goal;
    void work("Planning your passive tree. This takes about 10 seconds…", 4, { op: "tree", goal: g });
  });
  each("data-wz-length", (l) => {
    if (l === v.length) return;
    stopFight();
    v.length = l as FightLength;
    draw();
    d.querySelector<HTMLElement>(`[data-wz-length="${l}"]`)?.focus();
    if (wantsSearch(v.done[5])) void startFight();
  });
  on("wz-all-skills", () => {
    v.allSkills = true;
    draw();
  });
  d.querySelector<HTMLInputElement>("#wz-level")?.addEventListener("change", (e) => {
    const n = Math.round(Number((e.target as HTMLInputElement).value));
    v.level = Math.max(10, Math.min(100, n || 65));
    draw();
  });
  d.querySelectorAll<HTMLInputElement>("[data-wz-level]").forEach((el) =>
    el.addEventListener("change", () => {
      const l = Number(el.dataset.wzLevel);
      v.levels = el.checked ? [...v.levels, l].sort((a, b) => a - b) : v.levels.filter((x) => x !== l);
      draw();
    })
  );
  d.querySelector<HTMLInputElement>("#wz-name")?.addEventListener("input", (e) => {
    v.name = (e.target as HTMLInputElement).value;
  });
  on("wz-save", () => void save());
  on("wz-planner", () =>
    void busyRun("Writing the planner file…", async () => {
      await rename();
      const { json } = await api.exportPoe2Planner();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      a.download = `${fileName()}.build`;
      a.click();
      URL.revokeObjectURL(a.href);
      v.told = "Planner file downloaded. Look in your Downloads folder.";
    })
  );
  on("wz-code", () =>
    void busyRun("Making the share code…", async () => {
      await rename();
      await navigator.clipboard.writeText((await api.exportCode()).code);
      v.told = "Share code copied.";
    })
  );
}

const fileName = () => (v.name.trim() || "New Build").replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "New Build";

/** Runs one job with the buttons off, and shows its error in the window. A closed or restarted wizard ignores late answers. */
async function busyRun(text: string, job: (live: () => boolean) => Promise<void>): Promise<void> {
  const mine = ++run;
  v.busy = text;
  v.error = "";
  v.told = "";
  draw();
  try {
    await job(() => mine === run);
  } catch (e) {
    if (mine === run) v.error = (e as Error).message;
  }
  if (mine !== run) return;
  v.busy = "";
  draw();
}

async function work(text: string, step: number, params: Record<string, unknown>): Promise<void> {
  if (step <= 5) stopFight();
  // The later steps were made for the old choice
  for (let s = step; s < STEPS.length; s++) delete v.done[s];
  if (params.op === "start") v.named = "";
  await busyRun(text, async (live) => {
    const snap = await api.wizard(params);
    if (live()) {
      v.done[step] = snap.wizard;
      // The gear step can change the supports and the tree, so going back shows them as they are now
      const { supportsNow, supportsChanged, notables } = snap.wizard;
      if (supportsChanged && v.done[3]) v.done[3] = { ...snap.wizard, checked: v.done[3].checked, supports: supportsNow };
      if (params.op === "gear" && notables && v.done[4]) v.done[4] = { ...snap.wizard };
    }
    await ctx.onBuild(snap, params.op === "start");
    if (live() && params.op === "gear" && wantsSearch(snap.wizard)) void startFight();
  });
}

async function startBuild(): Promise<void> {
  const cls = chosenClass();
  if (!cls) return;
  v.gemId = "";
  v.skills = [];
  v.allSkills = false;
  v.name = `New ${cls.ascendancies.find((a) => a.id === v.ascId && a.id > 0)?.name || cls.name}`;
  await work("Making a new build…", 1, { op: "start", classId: v.classId, ascendClassId: v.ascId, level: v.level, name: v.name });
  if (v.done[1]) await go(2);
}

async function go(step: number): Promise<void> {
  v.step = Math.max(0, Math.min(STEPS.length - 1, step));
  v.error = "";
  draw();
  if (v.step === 2 && !v.skills.length) {
    await busyRun("Measuring skills…", async (live) => {
      const { skills } = await api.wizardSkills(v.kind);
      if (live()) v.skills = skills;
    });
  }
  if (v.step === 7) {
    const cls = chosenClass();
    const who = cls?.ascendancies.find((a) => a.id === v.ascId && a.id > 0)?.name || cls?.name || "Build";
    const skill = v.skills.find((s) => s.gemId === v.gemId)?.name;
    if (v.name === `New ${who}` && skill) v.name = `${who} ${skill}`;
    await work("Checking every requirement…", 7, { op: "finish" });
  }
}

/** Skip leaves the step undone. A build still needs a class, so skipping that one takes the best match. */
async function skip(): Promise<void> {
  if (v.step === 0) v.kind = "";
  if (v.step === 1) {
    v.classId ||= classes()[0].id;
    return startBuild();
  }
  if (v.step === 2 && !v.gemId) return go(4);
  return go(v.step + 1);
}

async function rename(): Promise<void> {
  const name = v.name.trim() || "New Build";
  if (name === v.named) return;
  await ctx.onBuild(await api.setCharacter({ name }), false);
  v.named = name;
}

async function save(): Promise<void> {
  await busyRun("Saving…", async (live) => {
    await rename();
    const taken = new Set((await api.libraryList()).builds.map((b) => b.relPath.toLowerCase()));
    // Never write over a build that is already there
    let name = fileName();
    for (let i = 2; taken.has(`${name}.xml`.toLowerCase()) && v.saved !== name; i++) name = `${fileName()} (${i})`;
    const res = await api.librarySave(`${name}.xml`, v.name.trim() || name);
    if (live()) {
      v.saved = name;
      v.told = `Saved as ${name}.`;
    }
    await ctx.onSaved(res.saved.relPath, res.saved.xmlHash);
  });
}
