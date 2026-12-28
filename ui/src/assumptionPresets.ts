import type { AverageSettings, BuildSnapshot, ConfigOption } from "./types";

/** Worst / Average / Typical / Best case settings (F04). Only temporary combat conditions and stacks are touched. */
export type PresetId = "worst" | "average" | "typical" | "best";
type Values = Record<string, ConfigOption["value"]>;
export interface PresetPatch {
  options: Values;
  unset: string[];
}

const SECTIONS = ["When In Combat", "For Effective DPS"];
const key = (build: string) => `pathtune-typical:${build}`;
const beforePreset = new Map<string, Values>();

const averages = new Map<string, { gear: string; res: AverageSettings }>();
/** The answer belongs to one set of gems, gear and passives. Settings may change, because the engine starts from neutral ones. */
const madeFrom = (s: BuildSnapshot) =>
  JSON.stringify([s.skills.mainSocketGroup, s.config.enemyIsBoss, s.skills.groups.map((g) => [g.enabled, g.gems.map((m) => [m.name, m.level, m.enabled])]), s.gear.map((g) => [g.name, g.mods]), s.tree.allocNodes.map((n) => n.id)]);

function temporary(s: BuildSnapshot): ConfigOption[] {
  return s.config.options.filter(
    (o) =>
      SECTIONS.includes(o.section) &&
      ((o.type === "check" && /^(condition|buff|use\w*Charges|minionsUse)/.test(o.var)) ||
        (o.type.startsWith("count") && /^multiplier/.test(o.var)))
  );
}

function current(s: BuildSnapshot): Values {
  return Object.fromEntries(temporary(s).map((o) => [o.var, o.value ?? null]));
}

function savedTypical(build: string): Values | null {
  try {
    return JSON.parse(localStorage.getItem(key(build)) || "null") as Values | null;
  } catch {
    return null;
  }
}

function diff(s: BuildSnapshot, want: Values): PresetPatch {
  const patch: PresetPatch = { options: {}, unset: [] };
  const now = Object.fromEntries(s.config.options.map((o) => [o.var, o.value ?? null]));
  for (const [name, value] of Object.entries(want)) {
    if ((now[name] || null) === (value || null) && (value !== 0 || now[name] === 0)) continue;
    if (value === null) patch.unset.push(name);
    else patch.options[name] = value;
  }
  return patch;
}

/** Every temporary bonus off */
function neutral(s: BuildSnapshot): Values {
  const out: Values = {};
  for (const o of temporary(s)) {
    if (o.type === "check") out[o.var] = false;
    // A plain "count" treats 0 as "not set" and falls back to its placeholder, so only the others can be zeroed
    else if (o.type === "countAllowZero" || !o.placeholder) out[o.var] = 0;
  }
  return out;
}

/** Path of Building assumes the ones with a placeholder itself, so Average leaves those alone. */
export function averageRequest(s: BuildSnapshot): Values {
  const out = neutral(s);
  for (const o of temporary(s)) if (o.placeholder) delete out[o.var];
  return out;
}

export function rememberAverage(s: BuildSnapshot, build: string, res: AverageSettings): void {
  averages.set(build, { gear: madeFrom(s), res });
}

export function knownAverage(s: BuildSnapshot, build: string): AverageSettings | null {
  const a = averages.get(build);
  return a && a.gear === madeFrom(s) ? a.res : null;
}

/** What Average leaves off, by the name Path of Building gives it */
export function notInAverage(s: BuildSnapshot, a: AverageSettings): string[] {
  const on = new Set([...a.rows.map((r) => r.var), ...a.keep]);
  return Object.keys(averageRequest(s)).filter((v) => !on.has(v)).map((v) => s.config.options.find((o) => o.var === v)?.label || v);
}

function wanted(s: BuildSnapshot, build: string, id: PresetId): Values | null {
  if (id === "typical") return savedTypical(build);
  if (id === "worst") return neutral(s);
  if (id === "average") {
    const a = knownAverage(s, build);
    if (!a) return null;
    const out = averageRequest(s);
    for (const v of a.keep) delete out[v];
    for (const r of a.rows) out[r.var] = r.value;
    return out;
  }
  const out: Values = { ...(savedTypical(build) || beforePreset.get(build) || current(s)) };
  for (const o of temporary(s)) {
    if (o.max && !/Self$/.test(o.var)) out[o.var] = o.max;
  }
  return out;
}

const isEmpty = (p: PresetPatch) => p.unset.length === 0 && Object.keys(p.options).length === 0;

export function presetPatch(s: BuildSnapshot, build: string, id: PresetId): PresetPatch | null {
  const want = wanted(s, build, id);
  return want && diff(s, want);
}

export function activePreset(s: BuildSnapshot, build: string): PresetId | null {
  if (temporary(s).length === 0) return null;
  for (const id of ["typical", "average", "worst", "best"] as const) {
    if (id === "best" && !temporary(s).some((o) => o.max)) continue;
    const patch = presetPatch(s, build, id);
    if (patch && isEmpty(patch)) return id;
  }
  return null;
}

/** Keeps the player's own settings, so "Best case" after "Worst case" brings their toggles back. */
export function rememberBeforePreset(s: BuildSnapshot, build: string): void {
  if (activePreset(s, build) === null) beforePreset.set(build, current(s));
}

export function saveTypical(s: BuildSnapshot, build: string): void {
  localStorage.setItem(key(build), JSON.stringify(current(s)));
}

export const hasTypical = (build: string) => savedTypical(build) !== null;
export const patchIsEmpty = isEmpty;
