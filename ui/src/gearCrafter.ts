import { api } from "./api";
import { playItemEquip, playVerdict } from "./sound";
import type {
  BenchItem,
  BuildSnapshot,
  CrafterCatalog,
  Deltas,
  GearSlot,
  ItemArmourData,
  ItemPreviewPayload,
  ItemRequirements,
  ItemWeaponData,
  RankedUniquesResponse,
  ResistElemState,
  TradeQueryResult,
  Vitals,
} from "./types";

export interface GearViewCtx {
  snapshot: BuildSnapshot;
  selectedSlot: string;
  defaultLeague?: string;
  esc: (v: unknown) => string;
  fmtInt: (n: number | undefined) => string;
  fmtSigned: (n: number, suffix?: string) => string;
  fmtSignedPct: (n: number) => string;
  deltaClass: (n: number) => string;
  onSelectSlot: (slot: string) => void;
  onOpenItemCheck: (slot: string, rawText?: string) => void;
  onSnapshot: (snap: BuildSnapshot) => Promise<void>;
  showToast: (msg: string) => void;
  rerender: () => void;
}

type CandSourceMode = "paste" | "craft" | "bench" | "unique";

const gearState: {
  subTab: "equipped" | "uniques" | "crafter";
  lastActiveSlot: string;
  // Inline Side-by-Side Compare & Replace state
  candMode: CandSourceMode;
  candText: string;
  candSourceLabel: string;
  slotPreview: ItemPreviewPayload | null;
  slotPreviewCached: boolean;
  slotPreviewLoading: boolean;
  slotPreviewErr: string;
  pendingAutoPreview: boolean;
  // Inline Crafter state (separate from standalone Visual Crafter sub-tab)
  inlineCraftFilter: string;
  inlineCraftCatalog: CrafterCatalog | null;
  inlineCraftLoading: boolean;
  inlineCraftName: string;
  inlineCraftBase: string;
  inlineCraftQuality: number;
  inlineCraftSockets: number;
  inlineCraftRollPct: number;
  inlineCraftPrefixes: string[];
  inlineCraftSuffixes: string[];
  inlineCraftRuneLine: string;
  inlineCraftAnoint: string;
  inlineCraftCorruption: string;
  // Inline Unique quick-try state
  inlineUniqSearch: string;
  inlineUniqLoading: boolean;
  inlineUniqResult: RankedUniquesResponse | null;
  // Standalone Unique DB sub-tab state
  uniqSearch: string;
  uniqSlot: string;
  uniqRollPct: number;
  uniqLoading: boolean;
  uniqResult: RankedUniquesResponse | null;
  // Standalone Visual Crafter sub-tab state
  craftSlot: string;
  craftBase: string;
  craftName: string;
  craftQuality: number;
  craftSockets: number;
  craftRollPct: number;
  craftPrefixes: string[];
  craftSuffixes: string[];
  craftRuneLine: string;
  craftAnoint: string;
  craftCorruption: string;
  craftRankAnoints: boolean;
  craftCatalog: CrafterCatalog | null;
  craftLoading: boolean;
  craftPreview: { rawText: string; deltas: Deltas } | null;
  craftErr: string;
  // Official PoE 2 Trade Finder state
  tradeLeague: string;
  tradeLeagueEdited: boolean;
  tradeStatus: "securable" | "online" | "any";
  tradeMode: "dps" | "ehp" | "balanced";
  tradeMaxPrice: string;
  tradeCurrency: string;
  tradeResult: TradeQueryResult | null;
  tradeLoading: boolean;
  tradeErr: string;
} = {
  subTab: "equipped",
  lastActiveSlot: "",
  candMode: "paste",
  candText: "",
  candSourceLabel: "",
  slotPreview: null,
  slotPreviewCached: false,
  slotPreviewLoading: false,
  slotPreviewErr: "",
  pendingAutoPreview: false,
  inlineCraftFilter: "",
  inlineCraftCatalog: null,
  inlineCraftLoading: false,
  inlineCraftName: "Crafted Upgrade",
  inlineCraftBase: "",
  inlineCraftQuality: 20,
  inlineCraftSockets: 1,
  inlineCraftRollPct: 80,
  inlineCraftPrefixes: [],
  inlineCraftSuffixes: [],
  inlineCraftRuneLine: "",
  inlineCraftAnoint: "",
  inlineCraftCorruption: "",
  inlineUniqSearch: "",
  inlineUniqLoading: false,
  inlineUniqResult: null,
  uniqSearch: "",
  uniqSlot: "Any",
  uniqRollPct: 50,
  uniqLoading: false,
  uniqResult: null,
  craftSlot: "Amulet",
  craftBase: "",
  craftName: "Forged Relic",
  craftQuality: 20,
  craftSockets: 0,
  craftRollPct: 80,
  craftPrefixes: [],
  craftSuffixes: [],
  craftRuneLine: "",
  craftAnoint: "",
  craftCorruption: "",
  craftRankAnoints: false,
  craftCatalog: null,
  craftLoading: false,
  craftPreview: null,
  craftErr: "",
  tradeLeague: "Standard",
  tradeLeagueEdited: false,
  tradeStatus: "securable",
  tradeMode: "balanced",
  tradeMaxPrice: "",
  tradeCurrency: "divine",
  tradeResult: null,
  tradeLoading: false,
  tradeErr: "",
};

let pasteDebounceTimer: ReturnType<typeof setTimeout> | null = null;

const POE2_ITEM_FILTER_GROUPS: Array<{ group: string; items: Array<{ value: string; label: string }> }> = [
  {
    group: "1-Handed Weapons",
    items: [
      { value: "One Hand Mace", label: "1H Mace" },
      { value: "One Hand Sword", label: "1H Sword" },
      { value: "One Hand Axe", label: "1H Axe" },
      { value: "Spear", label: "Spear" },
      { value: "Flail", label: "Flail" },
      { value: "Dagger", label: "Dagger" },
      { value: "Claw", label: "Claw" },
      { value: "Wand", label: "Wand" },
      { value: "Sceptre", label: "Sceptre" },
    ],
  },
  {
    group: "2-Handed Weapons",
    items: [
      { value: "Two Hand Mace", label: "2H Mace" },
      { value: "Two Hand Sword", label: "2H Sword" },
      { value: "Two Hand Axe", label: "2H Axe" },
      { value: "Quarterstaff", label: "Quarterstaff" },
      { value: "Bow", label: "Bow" },
      { value: "Crossbow", label: "Crossbow" },
      { value: "Staff", label: "Staff" },
      { value: "Talisman", label: "Talisman" },
    ],
  },
  {
    group: "Off-Hand",
    items: [
      { value: "Shield", label: "Shield (Targe / Crest / Tower)" },
      { value: "Buckler", label: "Buckler" },
      { value: "Focus", label: "Focus" },
      { value: "Quiver", label: "Quiver" },
    ],
  },
  {
    group: "Armour",
    items: [
      { value: "Helmet", label: "Helmet" },
      { value: "Body Armour", label: "Body Armour" },
      { value: "Gloves", label: "Gloves" },
      { value: "Boots", label: "Boots" },
    ],
  },
  {
    group: "Jewellery",
    items: [
      { value: "Amulet", label: "Amulet" },
      { value: "Ring 1", label: "Ring (Left / Ring 1)" },
      { value: "Ring 2", label: "Ring (Right / Ring 2)" },
      { value: "Belt", label: "Belt" },
    ],
  },
  {
    group: "Flasks, Charms & Jewels",
    items: [
      { value: "Flask 1", label: "Flask" },
      { value: "Charm 1", label: "Charm" },
      { value: "Jewel", label: "Jewel" },
    ],
  },
];

const ALL_CRAFT_FILTERS = new Set(POE2_ITEM_FILTER_GROUPS.flatMap((g) => g.items.map((i) => i.value)));

function renderGroupedFilterOptions(selected: string, esc: (v: unknown) => string, includeAny = false): string {
  const anyOpt = includeAny
    ? `<option value="Any" ${selected === "Any" ? "selected" : ""}>Any Item Type / Slot</option>`
    : "";
  return (
    anyOpt +
    POE2_ITEM_FILTER_GROUPS.map(
      (grp) =>
        `<optgroup label="${esc(grp.group)}">${grp.items
          .map((it) => `<option value="${esc(it.value)}" ${selected === it.value ? "selected" : ""}>${esc(it.label)}</option>`)
          .join("")}</optgroup>`
    ).join("")
  );
}

function resolveCraftFilterFromSlot(slotName: string, gear: GearSlot[]): string {
  if (ALL_CRAFT_FILTERS.has(slotName)) return slotName;
  const equipped = gear.find((g) => g.slotName === slotName);
  if (equipped && !equipped.empty && equipped.type) {
    if (ALL_CRAFT_FILTERS.has(equipped.type)) return equipped.type;
    if (["Targe", "Crest Shield", "Tower Shield"].includes(equipped.type)) return "Shield";
  }
  if (slotName.startsWith("Weapon 2")) return "Shield";
  if (slotName.startsWith("Weapon 1")) return "One Hand Mace";
  if (slotName.startsWith("Flask")) return "Flask 1";
  if (slotName.startsWith("Charm")) return "Charm 1";
  return "Ring 1";
}

function isBenchCompatibleWithSlot(it: BenchItem, slotName: string): boolean {
  if (Array.isArray(it.validSlots) && it.validSlots.includes(slotName)) return true;
  if (it.resolvedSlot === slotName) return true;
  if (slotName.startsWith("Ring") && (it.type === "Ring" || it.resolvedSlot.startsWith("Ring"))) return true;
  if (slotName.startsWith("Flask") && it.type === "Flask") return true;
  if (slotName.startsWith("Charm") && it.type === "Charm") return true;
  if (slotName.startsWith("Weapon 1") && it.resolvedSlot.startsWith("Weapon 1")) return true;
  if (slotName.startsWith("Weapon 2") && (it.resolvedSlot.startsWith("Weapon 2") || it.validSlots?.includes("Weapon 2"))) return true;
  return false;
}

function buildSampleStatsForSlot(slotName: string, sel?: GearSlot): string {
  if (slotName.startsWith("Weapon 1") && (!sel?.type || !["Wand", "Staff", "Sceptre"].includes(sel.type))) {
    return [
      "145% increased Physical Damage",
      "Adds 22 to 38 Physical Damage",
      "16% increased Attack Speed",
      "+2 to Level of all Melee Skills",
      "+28 to Strength",
    ].join("\n");
  }
  if (slotName.startsWith("Weapon 1")) {
    return [
      "88% increased Spell Damage",
      "+3 to Level of all Spell Skills",
      "22% increased Cast Speed",
      "+95 to maximum Mana",
      "+28 to Intelligence",
    ].join("\n");
  }
  if (slotName === "Boots") {
    return [
      "30% increased Movement Speed",
      "+120 to maximum Life",
      "+40% to Cold Resistance",
      "+35% to Fire Resistance",
      "+25% to Chaos Resistance",
    ].join("\n");
  }
  if (slotName === "Amulet") {
    return [
      "+105 to maximum Life",
      "+35 to Spirit",
      "+25 to all Attributes",
      "+36% to Fire Resistance",
      "+29% to Chaos Resistance",
    ].join("\n");
  }
  if (slotName.startsWith("Ring") || slotName === "Belt") {
    return [
      "+105 to maximum Life",
      "+42% to Fire Resistance",
      "+38% to Cold Resistance",
      "+27% to Chaos Resistance",
      "+26 to Strength",
    ].join("\n");
  }
  return [
    "+135 to maximum Life",
    "90% increased Armour, Evasion and Energy Shield",
    "+42% to Fire Resistance",
    "+38% to Cold Resistance",
    "+29% to Chaos Resistance",
  ].join("\n");
}

function getQuickRuneChoices(slotName: string): Array<{ label: string; line: string }> {
  if (slotName.startsWith("Weapon 1")) {
    return [
      { label: "Iron Rune (+20% Physical Dmg)", line: "20% increased Physical Damage" },
      { label: "Desert Rune (Adds 7-11 Fire Dmg)", line: "Adds 7 to 11 Fire Damage" },
      { label: "Glacial Rune (Adds 6-10 Cold Dmg)", line: "Adds 6 to 10 Cold Damage" },
      { label: "Storm Rune (Adds 1-20 Lightning Dmg)", line: "Adds 1 to 20 Lightning Damage" },
      { label: "Vision Rune (+80 Accuracy)", line: "+80 to Accuracy Rating" },
    ];
  }
  if (slotName === "Amulet" || slotName.startsWith("Ring") || slotName === "Belt" || slotName.startsWith("Flask") || slotName.startsWith("Charm")) {
    return [];
  }
  return [
    { label: "Desert Rune (+12% Fire Res)", line: "+12% to Fire Resistance" },
    { label: "Glacial Rune (+12% Cold Res)", line: "+12% to Cold Resistance" },
    { label: "Storm Rune (+12% Lightning Res)", line: "+12% to Lightning Resistance" },
    { label: "Soul Core of Tacati (+7% Chaos Res)", line: "+7% to Chaos Resistance" },
    { label: "Iron Rune (+20% Armour/Eva/ES)", line: "20% increased Armour, Evasion and Energy Shield" },
    { label: "Body Rune (+25 Max Life)", line: "+25 to maximum Life" },
  ];
}

function injectRuneIntoCandidateText(currentText: string, runeLine: string, previewRaw?: string, equippedRaw?: string): string {
  const source = currentText.trim() || previewRaw?.trim() || equippedRaw?.trim() || "";
  if (!source) {
    return `[rune] ${runeLine}`;
  }
  // If we have normalized PoB format with Implicits: N, increment Implicits and insert {rune} cleanly
  const pobSource = source.includes("Implicits:") ? source : previewRaw?.includes("Implicits:") ? previewRaw : "";
  if (pobSource) {
    const lines = pobSource.split(/\r?\n/);
    const impIdx = lines.findIndex((l) => /^Implicits:\s*\d+/i.test(l));
    if (impIdx >= 0) {
      const curCount = Number(lines[impIdx].replace(/[^0-9]/g, "")) || 0;
      lines[impIdx] = `Implicits: ${curCount + 1}`;
      const sockIdx = lines.findIndex((l) => /^Sockets:/i.test(l));
      if (sockIdx >= 0) {
        lines[sockIdx] = `${lines[sockIdx].trim()} S`;
      } else {
        lines.splice(impIdx, 0, "Sockets: S");
        lines.splice(impIdx + 2, 0, `{rune}${runeLine}`);
        return lines.join("\n");
      }
      lines.splice(impIdx + 1, 0, `{rune}${runeLine}`);
      return lines.join("\n");
    }
  }
  return `[rune] ${runeLine}\n${source}`;
}

function renderDeltaBadges(d: Deltas, fmtSigned: GearViewCtx["fmtSigned"], fmtSignedPct: GearViewCtx["fmtSignedPct"], deltaClass: GearViewCtx["deltaClass"]): string {
  return `
    <div class="delta-grid">
      <div class="delta-chip"><span class="muted">DPS</span><strong class="tabular ${deltaClass(d.dpsPct)}">${fmtSignedPct(d.dpsPct)}</strong><span class="small-label muted">${fmtSigned(d.dpsDiff)}</span></div>
      <div class="delta-chip"><span class="muted">eHP</span><strong class="tabular ${deltaClass(d.ehpPct)}">${fmtSignedPct(d.ehpPct)}</strong><span class="small-label muted">${fmtSigned(d.ehpDiff)}</span></div>
      <div class="delta-chip"><span class="muted">Life</span><strong class="tabular ${deltaClass(d.lifeDiff)}">${fmtSigned(d.lifeDiff)}</strong></div>
      <div class="delta-chip"><span class="muted">L.Res</span><strong class="tabular ${deltaClass(d.resDiffs.lightning)}">${fmtSigned(d.resDiffs.lightning, "%")}</strong></div>
    </div>
  `;
}

function renderItemLocalSpecs(
  opts: {
    quality?: number;
    sockets?: number;
    usedRunes?: number;
    corrupted?: boolean;
    requirements?: ItemRequirements | null;
    armourData?: ItemArmourData | null;
    weaponData?: ItemWeaponData | null;
  },
  fmtInt: GearViewCtx["fmtInt"]
): string {
  const chips: string[] = [];
  if (opts.weaponData && opts.weaponData.totalDPS > 0) {
    chips.push(`Weapon DPS: <strong>${fmtInt(opts.weaponData.totalDPS)}</strong>`);
    if (opts.weaponData.physDPS > 0) chips.push(`Phys ${fmtInt(opts.weaponData.physDPS)}`);
    if (opts.weaponData.elemDPS > 0) chips.push(`Elem ${fmtInt(opts.weaponData.elemDPS)}`);
    chips.push(`${opts.weaponData.aps.toFixed(2)} APS · ${opts.weaponData.crit.toFixed(1)}% Crit`);
  }
  if (opts.armourData) {
    if (opts.armourData.armour > 0) chips.push(`Armour <strong>${fmtInt(opts.armourData.armour)}</strong>`);
    if (opts.armourData.evasion > 0) chips.push(`Evasion <strong>${fmtInt(opts.armourData.evasion)}</strong>`);
    if (opts.armourData.es > 0) chips.push(`ES <strong>${fmtInt(opts.armourData.es)}</strong>`);
    if (opts.armourData.block > 0) chips.push(`Block <strong>${opts.armourData.block.toFixed(0)}%</strong>`);
  }
  if (opts.quality && opts.quality > 0) {
    chips.push(`+${opts.quality}% Qual`);
  }
  if (typeof opts.sockets === "number" && opts.sockets > 0) {
    const used = opts.usedRunes || 0;
    const open = Math.max(0, opts.sockets - used);
    chips.push(
      open > 0
        ? `<span class="text-caution">Sockets ${used}/${opts.sockets} (${open} Open)</span>`
        : `Sockets ${used}/${opts.sockets}`
    );
  }
  if (opts.requirements) {
    const rParts: string[] = [];
    if (opts.requirements.level > 0) rParts.push(`Lv ${opts.requirements.level}`);
    if (opts.requirements.str > 0) rParts.push(`${opts.requirements.str} STR`);
    if (opts.requirements.dex > 0) rParts.push(`${opts.requirements.dex} DEX`);
    if (opts.requirements.int > 0) rParts.push(`${opts.requirements.int} INT`);
    if (rParts.length > 0) chips.push(`Req ${rParts.join(" · ")}`);
  }
  if (opts.corrupted) {
    chips.push(`<span class="text-neg">Corrupted</span>`);
  }
  if (chips.length === 0) return "";
  return `<div class="slot-spec-strip tabular">${chips.map((c) => `<span class="slot-spec-chip">${c}</span>`).join("")}</div>`;
}

function renderCategorizedMods(
  mods: string[],
  implicitMods: string[] | undefined,
  explicitMods: string[] | undefined,
  esc: GearViewCtx["esc"]
): string {
  const impl = implicitMods && implicitMods.length > 0 ? implicitMods : [];
  const expl = explicitMods && explicitMods.length > 0 ? explicitMods : impl.length === 0 ? mods : [];
  if (impl.length === 0 && expl.length === 0) {
    return `<p class="muted small-label" style="margin:6px 0 0;">No modifiers on this item.</p>`;
  }
  return `
    ${
      impl.length > 0
        ? `<ul class="mod-list mod-list-implicit">${impl
            .map((m) => `<li>${esc(m.replace(/^\{(rune|enchant|corrupted)\}/i, "[$1] "))}</li>`)
            .join("")}</ul>`
        : ""
    }
    ${impl.length > 0 && expl.length > 0 ? `<div class="mod-sep-line"></div>` : ""}
    ${expl.length > 0 ? `<ul class="mod-list">${expl.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : ""}
  `;
}

function formatBeforeAfterRow(
  label: string,
  beforeVal: number,
  afterVal: number,
  diffVal: number,
  fmt: "int" | "dec2" | "pct1" | "pct0",
  ctx: GearViewCtx,
  extraBadge = ""
): string {
  const { esc, fmtInt, fmtSigned, deltaClass } = ctx;
  const formatV = (v: number): string => {
    if (fmt === "dec2") return v.toFixed(2);
    if (fmt === "pct1") return `${v.toFixed(1)}%`;
    if (fmt === "pct0") return `${Math.round(v)}%`;
    return fmtInt(v);
  };
  const changed = Math.abs(diffVal) >= (fmt === "dec2" ? 0.005 : fmt === "pct1" ? 0.05 : 0.5);
  const diffStr = !changed
    ? `<span class="muted">0</span>`
    : fmt === "dec2"
      ? `<span class="${deltaClass(diffVal)}">${diffVal > 0 ? "+" : ""}${diffVal.toFixed(2)}</span>`
      : fmt === "pct1"
        ? `<span class="${deltaClass(diffVal)}">${diffVal > 0 ? "+" : ""}${diffVal.toFixed(1)}%</span>`
        : fmt === "pct0"
          ? `<span class="${deltaClass(diffVal)}">${fmtSigned(Math.round(diffVal), "%")}</span>`
          : `<span class="${deltaClass(diffVal)}">${fmtSigned(Math.round(diffVal))}</span>`;

  return `
    <div class="verdict-stat-row ${changed ? "is-changed" : ""}">
      <span class="verdict-stat-label">${esc(label)}${extraBadge ? ` ${extraBadge}` : ""}</span>
      <span class="verdict-stat-vals tabular">
        <span class="muted">${formatV(beforeVal)}</span>
        <span class="verdict-arrow" aria-hidden="true">&rarr;</span>
        <strong>${formatV(afterVal)}</strong>
        <span class="verdict-delta">(${diffStr})</span>
      </span>
    </div>
  `;
}

function renderVerdictPanel(ctx: GearViewCtx, sel: GearSlot | undefined): string {
  const { snapshot: s, esc, fmtInt, fmtSigned, fmtSignedPct, deltaClass } = ctx;
  if (gearState.slotPreviewErr) {
    return `
      <div id="slot-compare-verdict" class="warn-strip" style="margin-top:12px;">
        <strong>Could Not Parse Candidate:</strong> <span>${esc(gearState.slotPreviewErr)}</span>
      </div>
    `;
  }
  const p = gearState.slotPreview;
  if (!p) return "";

  const d = p.deltas;
  const b: Vitals = p.base;
  const a: Vitals = p.preview;
  const reqWarnings = p.reqWarnings || [];
  const rs = s.resistState;

  // Evaluate elemental resistance cap transitions while honoring locked/ignored resistances (e.g. The Leviathan)
  const capNotes: Array<{ kind: "warn" | "good"; text: string }> = [];
  const elemChecks: Array<{
    key: "fire" | "cold" | "lightning";
    label: string;
    bVal: number;
    aVal: number;
    maxVal: number;
    st?: ResistElemState;
  }> = [
    { key: "fire", label: "Fire Res", bVal: b.FireResist, aVal: a.FireResist, maxVal: a.FireResistMax ?? b.FireResistMax ?? rs?.fire.max ?? 75, st: rs?.fire },
    { key: "cold", label: "Cold Res", bVal: b.ColdResist, aVal: a.ColdResist, maxVal: a.ColdResistMax ?? b.ColdResistMax ?? rs?.cold.max ?? 75, st: rs?.cold },
    { key: "lightning", label: "Lightning Res", bVal: b.LightningResist, aVal: a.LightningResist, maxVal: a.LightningResistMax ?? b.LightningResistMax ?? rs?.lightning.max ?? 75, st: rs?.lightning },
  ];
  for (const ec of elemChecks) {
    if (ec.st?.locked || ec.st?.ignored) continue;
    const wasCapped = Math.round(ec.bVal) >= Math.round(ec.maxVal);
    const nowCapped = Math.round(ec.aVal) >= Math.round(ec.maxVal);
    if (wasCapped && !nowCapped) {
      capNotes.push({ kind: "warn", text: `Uncaps ${ec.label} (${Math.round(ec.bVal)}% -> ${Math.round(ec.aVal)}%, cap ${Math.round(ec.maxVal)}%)` });
    } else if (!wasCapped && nowCapped) {
      capNotes.push({ kind: "good", text: `Caps ${ec.label} (${Math.round(ec.bVal)}% -> ${Math.round(ec.aVal)}%)` });
    }
  }

  const equippedLabel = sel && !sel.empty ? sel.name : "Empty Slot";
  const dpsUp = d.dpsPct > 0.35;
  const dpsDown = d.dpsPct < -0.35;
  const ehpUp = d.ehpPct > 0.35;
  const ehpDown = d.ehpPct < -0.35;

  let verdictTone: "upgrade" | "tradeoff" | "downgrade" | "neutral" = "neutral";
  let verdictTitle = `Sidegrade vs. ${equippedLabel}`;
  let verdictSummary = `Negligible change to overall DPS (${fmtSignedPct(d.dpsPct)}) and Survivability (${fmtSignedPct(d.ehpPct)}).`;

  if ((dpsUp && !ehpDown) || (ehpUp && !dpsDown)) {
    verdictTone = "upgrade";
    verdictTitle = `Upgrade vs. ${equippedLabel} — Worth Buying / Equipping`;
    const parts: string[] = [];
    if (Math.abs(d.dpsPct) >= 0.1) parts.push(`${fmtSignedPct(d.dpsPct)} Attack (${fmtSigned(Math.round(d.dpsDiff))} DPS)`);
    if (Math.abs(d.ehpPct) >= 0.1) parts.push(`${fmtSignedPct(d.ehpPct)} Defence (${fmtSigned(Math.round(d.ehpDiff))} eHP)`);
    if (Math.abs(d.lifeDiff) >= 1) parts.push(`${fmtSigned(Math.round(d.lifeDiff))} Life`);
    verdictSummary = parts.length > 0 ? `Gains ${parts.join(", ")} with no major stat loss.` : verdictSummary;
  } else if ((dpsUp && ehpDown) || (ehpUp && dpsDown)) {
    verdictTone = "tradeoff";
    verdictTitle = `Trade-Off vs. ${equippedLabel}`;
    if (dpsUp && ehpDown) {
      verdictSummary = `Gains ${fmtSignedPct(d.dpsPct)} Attack (${fmtSigned(Math.round(d.dpsDiff))} DPS), but loses ${fmtSignedPct(d.ehpPct)} Defence (${fmtSigned(Math.round(d.ehpDiff))} eHP).`;
    } else {
      verdictSummary = `Gains ${fmtSignedPct(d.ehpPct)} Defence (${fmtSigned(Math.round(d.ehpDiff))} eHP), but loses ${fmtSignedPct(d.dpsPct)} Attack (${fmtSigned(Math.round(d.dpsDiff))} DPS).`;
    }
  } else if (dpsDown || ehpDown || d.lifeDiff < -5) {
    verdictTone = "downgrade";
    verdictTitle = `Downgrade vs. ${equippedLabel} — Keep Current / Sell Candidate`;
    const losses: string[] = [];
    if (dpsDown) losses.push(`${fmtSignedPct(d.dpsPct)} Attack (${fmtSigned(Math.round(d.dpsDiff))} DPS)`);
    if (ehpDown) losses.push(`${fmtSignedPct(d.ehpPct)} Defence (${fmtSigned(Math.round(d.ehpDiff))} eHP)`);
    if (d.lifeDiff < -5) losses.push(`${fmtSigned(Math.round(d.lifeDiff))} Life`);
    verdictSummary = `Loses ${losses.join(", ")} compared to what you are wearing.`;
  }

  const resBadge = (key: "fire" | "cold" | "lightning" | "chaos", afterV: number, maxV: number): string => {
    const st = rs?.[key];
    if (st?.locked) return `<span class="badge badge-neutral" title="${esc(st.lockSource || "Fixed resistance")}">Lock</span>`;
    if (st?.ignored) return `<span class="badge badge-neutral">Ign</span>`;
    if (key === "chaos") return "";
    return Math.round(afterV) >= Math.round(maxV)
      ? `<span class="badge badge-accent">Cap</span>`
      : `<span class="badge badge-warn" title="Below ${Math.round(maxV)}% elemental resistance cap">Low</span>`;
  };

  const showCandidatePreviewCard = gearState.candMode !== "paste" || Boolean(p.item.wrappedStats);
  const candBaseSuffix = p.item.baseName && !p.item.name.includes(p.item.baseName) ? ` (${esc(p.item.baseName)})` : "";

  return `
    <section id="slot-compare-verdict" class="verdict-panel verdict-${verdictTone}" aria-label="Side-by-side replacement verdict">
      <div class="verdict-header">
        <div class="verdict-headline-wrap">
          <div class="verdict-kicker">
            <span class="verdict-pill verdict-pill-${verdictTone}">
              ${verdictTone === "upgrade" ? "&uarr; Upgrade" : verdictTone === "tradeoff" ? "&harr; Trade-Off" : verdictTone === "downgrade" ? "&darr; Downgrade" : "= Sidegrade"}
            </span>
            <span class="small-label muted">Comparing <strong>${esc(p.item.name)}</strong>${candBaseSuffix} &rarr; <strong>${esc(p.slotName)}</strong></span>
            ${gearState.slotPreviewCached ? `<span class="badge badge-neutral">Cached</span>` : ""}
          </div>
          <h4 class="verdict-title">${esc(verdictTitle)}</h4>
          <p class="verdict-summary">${esc(verdictSummary)}</p>
        </div>
        <div class="btn-row">
          <button type="button" id="btn-verdict-equip" class="btn btn-sm btn-primary">Equip Replacement</button>
          <button type="button" id="btn-verdict-save-bench" class="btn btn-sm" title="Bookmark this candidate on your Build Item Bench without unequipping your current item">Save to Bench</button>
          ${
            gearState.candMode !== "paste"
              ? `<button type="button" id="btn-verdict-edit-text" class="btn btn-xs" title="Copy candidate text into Paste / Edit box to tweak numbers or test a Rune">Edit Stats</button>`
              : ""
          }
          <button type="button" id="btn-verdict-clear" class="btn btn-xs">Clear</button>
        </div>
      </div>

      ${
        reqWarnings.length > 0 || capNotes.length > 0
          ? `<div class="verdict-alerts">
              ${reqWarnings.map((w) => `<div class="verdict-alert verdict-alert-warn"><strong>Requirement Alert:</strong> ${esc(w)}</div>`).join("")}
              ${capNotes
                .map((n) =>
                  n.kind === "warn"
                    ? `<div class="verdict-alert verdict-alert-warn"><strong>Resistance Alert:</strong> ${esc(n.text)}</div>`
                    : `<div class="verdict-alert verdict-alert-good"><strong>Resistance Cap Reached:</strong> ${esc(n.text)}</div>`
                )
                .join("")}
            </div>`
          : ""
      }

      ${
        showCandidatePreviewCard
          ? `<div class="cand-parsed-summary">
              <div class="btn-row" style="justify-content:space-between;">
                <span class="rarity-${esc((p.item.rarity || "RARE").toLowerCase())}"><strong>${esc(p.item.name)}</strong>${candBaseSuffix ? ` <span class="muted small-label">${candBaseSuffix.trim()}</span>` : ""}</span>
                ${p.item.wrappedStats ? `<span class="small-label muted">Auto-wrapped bare stat lines onto ${esc(p.item.baseName)}</span>` : ""}
              </div>
              ${renderItemLocalSpecs(p.item, fmtInt)}
              ${gearState.candMode !== "paste" ? renderCategorizedMods(p.item.mods, p.item.implicitMods, p.item.explicitMods, esc) : ""}
            </div>`
          : ""
      }

      <div class="verdict-columns">
        <div class="verdict-col">
          <div class="verdict-col-head">
            <h5>Attack</h5>
            <strong class="tabular ${deltaClass(d.dpsPct)}">${fmtSignedPct(d.dpsPct)}</strong>
          </div>
          ${formatBeforeAfterRow("Combined DPS", b.CombinedDPS, a.CombinedDPS, d.dpsDiff, "int", ctx)}
          ${formatBeforeAfterRow("Average Hit", b.AverageDamage, a.AverageDamage, a.AverageDamage - b.AverageDamage, "int", ctx)}
          ${formatBeforeAfterRow("Speed (/s)", b.Speed, a.Speed, a.Speed - b.Speed, "dec2", ctx)}
          ${formatBeforeAfterRow("Crit Chance", b.CritChance, a.CritChance, a.CritChance - b.CritChance, "pct1", ctx)}
          ${formatBeforeAfterRow("Hit Chance", b.HitChance, a.HitChance, a.HitChance - b.HitChance, "pct0", ctx)}
        </div>

        <div class="verdict-col">
          <div class="verdict-col-head">
            <h5>Defence</h5>
            <strong class="tabular ${deltaClass(d.ehpPct)}">${fmtSignedPct(d.ehpPct)}</strong>
          </div>
          ${formatBeforeAfterRow("Effective HP", b.TotalEHP, a.TotalEHP, d.ehpDiff, "int", ctx)}
          ${formatBeforeAfterRow("Max Life", b.Life, a.Life, d.lifeDiff, "int", ctx)}
          ${b.EnergyShield > 0 || a.EnergyShield > 0 ? formatBeforeAfterRow("Energy Shield", b.EnergyShield, a.EnergyShield, d.esDiff, "int", ctx) : ""}
          ${formatBeforeAfterRow("Armour", b.Armour, a.Armour, d.armourDiff, "int", ctx)}
          ${b.Evasion > 0 || a.Evasion > 0 ? formatBeforeAfterRow("Evasion", b.Evasion, a.Evasion, d.evasionDiff, "int", ctx) : ""}
          ${formatBeforeAfterRow("Phys Max Hit", b.PhysicalMaximumHitTaken, a.PhysicalMaximumHitTaken, d.maxHitDiffs.physical, "int", ctx)}
        </div>

        <div class="verdict-col">
          <div class="verdict-col-head">
            <h5>Resistances</h5>
            <span class="small-label muted" style="white-space:nowrap;">Before &rarr; After</span>
          </div>
          ${formatBeforeAfterRow("Fire", b.FireResist, a.FireResist, d.resDiffs.fire, "pct0", ctx, resBadge("fire", a.FireResist, a.FireResistMax ?? 75))}
          ${formatBeforeAfterRow("Cold", b.ColdResist, a.ColdResist, d.resDiffs.cold, "pct0", ctx, resBadge("cold", a.ColdResist, a.ColdResistMax ?? 75))}
          ${formatBeforeAfterRow("Lightning", b.LightningResist, a.LightningResist, d.resDiffs.lightning, "pct0", ctx, resBadge("lightning", a.LightningResist, a.LightningResistMax ?? 75))}
          ${formatBeforeAfterRow("Chaos", b.ChaosResist, a.ChaosResist, d.resDiffs.chaos, "pct0", ctx, resBadge("chaos", a.ChaosResist, a.ChaosResistMax ?? 75))}
          ${formatBeforeAfterRow("Free Spirit", b.SpiritUnreserved, a.SpiritUnreserved, d.spiritUnreservedDiff, "int", ctx)}
          <div class="verdict-stat-row ${(d.strDiff || d.dexDiff || d.intDiff) ? "is-changed" : ""}">
            <span class="verdict-stat-label">STR / DEX / INT</span>
            <span class="verdict-stat-vals tabular">
              <strong>${Math.round(a.Str)} / ${Math.round(a.Dex)} / ${Math.round(a.Int)}</strong>
              ${
                d.strDiff || d.dexDiff || d.intDiff
                  ? `<span class="verdict-delta">(${[
                      d.strDiff ? `${fmtSigned(Math.round(d.strDiff))} STR` : "",
                      d.dexDiff ? `${fmtSigned(Math.round(d.dexDiff))} DEX` : "",
                      d.intDiff ? `${fmtSigned(Math.round(d.intDiff))} INT` : "",
                    ]
                      .filter(Boolean)
                      .join(", ")})</span>`
                  : ""
              }
            </span>
          </div>
        </div>
      </div>
    </section>
  `;
}

export function renderGearCrafterView(ctx: GearViewCtx): string {
  const { snapshot: s } = ctx;
  return `
    <section class="panel-header-row">
      <div>
        <h2>Gear, Compare &amp; Visual Crafter</h2>
        <p class="muted">Click any equipped slot to compare marketplace or crafted items side-by-side, browse 500+ PoE 2 uniques, or launch weighted official trade searches.</p>
      </div>
      <div class="btn-row">
        <button type="button" id="btn-gear-check" class="btn btn-sm">Quick Item Popup</button>
      </div>
    </section>

    <nav class="subtab-bar" role="tablist" aria-label="Gear workspace views">
      <button type="button" class="subtab-btn ${gearState.subTab === "equipped" ? "active" : ""}" data-gsub="equipped" role="tab" aria-selected="${gearState.subTab === "equipped"}">Equipped &amp; Compare</button>
      <button type="button" class="subtab-btn ${gearState.subTab === "uniques" ? "active" : ""}" data-gsub="uniques" role="tab" aria-selected="${gearState.subTab === "uniques"}">Unique Database</button>
      <button type="button" class="subtab-btn ${gearState.subTab === "crafter" ? "active" : ""}" data-gsub="crafter" role="tab" aria-selected="${gearState.subTab === "crafter"}">Full-Page Crafter</button>
    </nav>

    ${
      gearState.subTab === "uniques"
        ? renderUniquesSubTab(ctx)
        : gearState.subTab === "crafter"
          ? renderCrafterSubTab(ctx)
          : renderEquippedSubTab(ctx, s.gear)
    }
  `;
}

function renderInlineCraftPanel(ctx: GearViewCtx, selSlotName: string): string {
  const { esc, fmtSignedPct } = ctx;
  const cat = gearState.inlineCraftCatalog;
  if (gearState.inlineCraftLoading) {
    return `<p class="muted small-label">Loading PoE 2 bases, affixes &amp; runes for ${esc(selSlotName)}…</p>`;
  }
  if (!cat) {
    return `
      <div class="stack-gap" style="gap:8px;">
        <p class="muted small-label">Craft a replacement directly alongside your equipped ${esc(selSlotName)}.</p>
        <div><button type="button" id="btn-inline-craft-load" class="btn btn-xs btn-primary">Load ${esc(selSlotName)} Bases &amp; Affixes</button></div>
      </div>
    `;
  }
  return `
    <div class="inline-craft-box">
      <div class="inline-craft-row">
        <div style="flex:1 1 170px;min-width:0;">
          <label class="field-label" for="inline-craft-base" style="margin-top:0;">Base Item (${esc(gearState.inlineCraftFilter)})</label>
          <select id="inline-craft-base" class="field-select field-xs" style="width:100%;">
            ${cat.bases.map((b) => `<option value="${esc(b.name)}" ${gearState.inlineCraftBase === b.name ? "selected" : ""}>${esc(b.name)} (Lv${b.reqLevel})</option>`).join("")}
          </select>
        </div>
        <label class="inline-mini"><span class="small-label muted">Qual</span><input id="inline-craft-quality" type="number" min="0" max="30" value="${gearState.inlineCraftQuality}" class="field-num" /></label>
        <label class="inline-mini"><span class="small-label muted">Sock</span><input id="inline-craft-sockets" type="number" min="0" max="6" value="${gearState.inlineCraftSockets}" class="field-num" /></label>
        <label class="inline-mini"><span class="small-label muted">Roll ${gearState.inlineCraftRollPct}%</span><input id="inline-craft-roll" type="range" min="0" max="100" value="${gearState.inlineCraftRollPct}" style="width:72px;" /></label>
      </div>

      <div class="inline-craft-affixes">
        <div>
          <label class="field-label" for="inline-craft-prefix">Prefixes (${gearState.inlineCraftPrefixes.length}/3)</label>
          <select id="inline-craft-prefix" class="field-select field-xs" style="width:100%;">
            <option value="">+ Add prefix…</option>
            ${cat.prefixes.map((m) => `<option value="${esc(m.line)}">${esc(m.preview)}</option>`).join("")}
          </select>
          <ul class="pill-mod-list">
            ${gearState.inlineCraftPrefixes
              .map((l, i) => `<li><span>${esc(l)}</span><button type="button" class="btn-rm-mod btn-inline-rm-mod" data-kind="pre" data-idx="${i}" aria-label="Remove prefix">&times;</button></li>`)
              .join("")}
          </ul>
        </div>
        <div>
          <label class="field-label" for="inline-craft-suffix">Suffixes (${gearState.inlineCraftSuffixes.length}/3)</label>
          <select id="inline-craft-suffix" class="field-select field-xs" style="width:100%;">
            <option value="">+ Add suffix…</option>
            ${cat.suffixes.map((m) => `<option value="${esc(m.line)}">${esc(m.preview)}</option>`).join("")}
          </select>
          <ul class="pill-mod-list">
            ${gearState.inlineCraftSuffixes
              .map((l, i) => `<li><span>${esc(l)}</span><button type="button" class="btn-rm-mod btn-inline-rm-mod" data-kind="suf" data-idx="${i}" aria-label="Remove suffix">&times;</button></li>`)
              .join("")}
          </ul>
        </div>
      </div>

      <div class="inline-craft-row" style="margin-top:6px;">
        ${
          cat.runes.length > 0
            ? `<div style="flex:1 1 160px;min-width:0;">
                 <label class="field-label" for="inline-craft-rune" style="margin-top:0;">Socketed Rune / Soul Core</label>
                 <select id="inline-craft-rune" class="field-select field-xs" style="width:100%;">
                   <option value="">None</option>
                   ${cat.runes.map((r) => `<option value="${esc(r.line)}" ${gearState.inlineCraftRuneLine === r.line ? "selected" : ""}>${esc(r.name)}: ${esc(r.line)}</option>`).join("")}
                 </select>
               </div>`
            : ""
        }
        ${
          cat.anoints.length > 0
            ? `<div style="flex:1 1 160px;min-width:0;">
                 <label class="field-label" for="inline-craft-anoint" style="margin-top:0;">Amulet Anoint</label>
                 <select id="inline-craft-anoint" class="field-select field-xs" style="width:100%;">
                   <option value="">None</option>
                   ${cat.anoints.map((a) => `<option value="${esc(a.name)}" ${gearState.inlineCraftAnoint === a.name ? "selected" : ""}>${esc(a.name)}${a.dpsPct !== 0 ? ` (${fmtSignedPct(a.dpsPct)})` : ""}</option>`).join("")}
                 </select>
               </div>`
            : ""
        }
      </div>

      <div class="btn-row" style="margin-top:8px;justify-content:space-between;">
        <button type="button" id="btn-inline-craft-compare" class="btn btn-xs btn-primary">Update Comparison</button>
        <button type="button" id="btn-inline-craft-reset" class="btn btn-xs">Reset Affixes</button>
      </div>
    </div>
  `;
}

function renderEquippedSubTab(ctx: GearViewCtx, gear: GearSlot[]): string {
  const { snapshot: s, selectedSlot, esc, fmtInt, fmtSignedPct, deltaClass } = ctx;
  const sel = gear.find((g) => g.slotName === selectedSlot) || gear[0];
  const selSlotName = sel?.slotName || "Weapon 1";

  // Keep candidate workspace synchronized when user clicks a different equipped slot
  if (gearState.lastActiveSlot && gearState.lastActiveSlot !== selSlotName) {
    gearState.lastActiveSlot = selSlotName;
    gearState.slotPreview = null;
    gearState.slotPreviewErr = "";
    gearState.inlineUniqResult = null;
    gearState.inlineCraftCatalog = null;
    gearState.inlineCraftPrefixes = [];
    gearState.inlineCraftSuffixes = [];
    gearState.inlineCraftRuneLine = "";
    gearState.inlineCraftAnoint = "";
    gearState.inlineCraftCorruption = "";
  } else if (!gearState.lastActiveSlot) {
    gearState.lastActiveSlot = selSlotName;
  }

  const bench = s.benchItems || [];
  const slotBench = bench.filter(
    (it) => isBenchCompatibleWithSlot(it, selSlotName) && !(it.equippedIn || []).includes(selSlotName)
  );
  const jewels = s.jewelSlots || [];
  const quickRunes = getQuickRuneChoices(selSlotName);

  return `
    <div class="gear-layout">
      <div class="card">
        <h3>Equipped Slots</h3>
        <p class="small-label muted" style="margin:0 0 8px;">Click any slot to inspect, paste stats, or craft side-by-side.</p>
        <div class="slot-list">
          ${gear
            .map((g) => {
              const isFC = g.slotName.startsWith("Flask") || g.slotName.startsWith("Charm");
              const slotLabel = g.empty
                ? g.occupiedBy2H
                  ? `(2H: ${g.occupiedByName || "Two-Handed"})`
                  : "(Empty)"
                : g.name;
              return `
              <div class="slot-row ${selSlotName === g.slotName ? "selected" : ""}">
                <button type="button" class="slot-pick-btn" data-slot="${esc(g.slotName)}">
                  <span class="slot-name">${esc(g.slotName)}</span>
                  <span class="slot-item rarity-${esc((g.rarity || "EMPTY").toLowerCase())}">${esc(slotLabel)}</span>
                </button>
                ${
                  isFC
                    ? `<label class="checkbox-inline" title="Toggle ${esc(g.slotName)} active"><input type="checkbox" class="slot-active-toggle" data-slot="${esc(g.slotName)}" ${g.active ? "checked" : ""} /></label>`
                    : ""
                }
              </div>
            `;
            })
            .join("")}
        </div>
      </div>

      <div class="stack-gap">
        <article class="card slot-workspace-card">
          <div class="slot-compare-grid">
            <!-- LEFT PANE: CURRENTLY WEARING (Always visible!) -->
            <section id="slot-equipped-pane" class="slot-pane slot-pane-equipped" aria-label="Currently equipped ${esc(selSlotName)}">
              <div class="slot-pane-kicker">
                <span class="slot-kicker-badge">Currently Wearing &middot; ${esc(selSlotName)}</span>
                ${
                  !sel?.empty
                    ? `<span class="badge badge-muted">${esc(sel?.rarity || "ITEM")}</span>`
                    : ""
                }
              </div>
              <div class="slot-item-header">
                <h3 class="rarity-${esc((sel?.rarity || "EMPTY").toLowerCase())}">
                  ${
                    sel?.empty
                      ? sel.occupiedBy2H
                        ? `Occupied by Two-Handed (${esc(sel.occupiedByName || "Main Hand")})`
                        : "Empty Slot"
                      : esc(sel?.name)
                  }
                </h3>
                ${sel?.baseName && !sel.name.includes(sel.baseName) ? `<div class="small-label muted">${esc(sel.baseName)}</div>` : ""}
              </div>

              ${sel && !sel.empty ? renderItemLocalSpecs(sel, fmtInt) : ""}
              ${
                sel && !sel.empty
                  ? renderCategorizedMods(sel.mods, sel.implicitMods, sel.explicitMods, esc)
                  : `<p class="muted small-label" style="margin-top:6px;">${
                      sel?.occupiedBy2H
                        ? "Off-hand is currently used by your equipped two-handed weapon."
                        : "Nothing equipped in this slot yet — paste or craft a candidate on the right to see your gain."
                    }</p>`
              }

              <div class="btn-row slot-equipped-actions">
                ${
                  sel && !sel.empty
                    ? `<button type="button" class="btn btn-xs" id="btn-slot-clone-equipped" title="Copy your equipped item into the right panel so you can edit a stat or test adding a Rune">Clone &amp; Tweak Stats &rarr;</button>`
                    : ""
                }
                <button type="button" class="btn btn-xs" id="btn-slot-craft" title="Build a replacement rare item right next to this slot">Craft New for Slot &rarr;</button>
              </div>
            </section>

            <!-- RIGHT PANE: CANDIDATE TO COMPARE -->
            <section id="slot-candidate-pane" class="slot-pane slot-pane-candidate" aria-label="Candidate replacement for ${esc(selSlotName)}">
              <div class="slot-pane-kicker">
                <span class="slot-kicker-badge slot-kicker-cand">Compare Replacement &middot; Buy / Sell / Equip Check</span>
              </div>

              <div class="cand-tablist" role="tablist" aria-label="Choose replacement item source">
                <button type="button" role="tab" id="cand-tab-paste" class="cand-tab" data-cand-mode="paste" aria-selected="${gearState.candMode === "paste"}">Paste Stats</button>
                <button type="button" role="tab" id="cand-tab-craft" class="cand-tab" data-cand-mode="craft" aria-selected="${gearState.candMode === "craft"}">Craft</button>
                <button type="button" role="tab" id="cand-tab-bench" class="cand-tab" data-cand-mode="bench" aria-selected="${gearState.candMode === "bench"}">Saved (${slotBench.length})</button>
                <button type="button" role="tab" id="cand-tab-unique" class="cand-tab" data-cand-mode="unique" aria-selected="${gearState.candMode === "unique"}">Uniques</button>
              </div>

              <!-- Panel 1: Paste Item or Bare Marketplace Stat Lines -->
              <div role="tabpanel" aria-labelledby="cand-tab-paste" ${gearState.candMode === "paste" ? "" : "hidden"}>
                <div class="cand-panel-inner">
                  <div class="btn-row" style="justify-content:space-between;">
                    <div class="btn-row">
                      <button type="button" id="btn-cand-paste-clip" class="btn btn-xs btn-primary">Paste Clipboard</button>
                      <button type="button" id="btn-cand-sample" class="btn btn-xs">Sample Stats</button>
                      ${
                        quickRunes.length > 0
                          ? `<select id="cand-quick-rune" class="field-select field-xs" aria-label="Test adding a socketed Rune">
                               <option value="">+ Test Rune…</option>
                               ${quickRunes.map((r) => `<option value="${esc(r.line)}">${esc(r.label)}</option>`).join("")}
                             </select>`
                          : ""
                      }
                    </div>
                    ${
                      gearState.candText.trim()
                        ? `<button type="button" id="btn-cand-clear" class="btn btn-xs">Clear</button>`
                        : ""
                    }
                  </div>
                  <label for="slot-cand-text" class="visually-hidden">Paste PoE 2 item or marketplace stat lines</label>
                  <textarea id="slot-cand-text" class="field-textarea cand-textarea" rows="6" placeholder="Paste PoE 2 item (Ctrl+C), Trade2 Copy Item, OR bare marketplace stat lines:&#10;+130 to maximum Life&#10;+42% to Cold Resistance&#10;+35% to Chaos Resistance">${esc(gearState.candText)}</textarea>
                  <div class="btn-row" style="justify-content:space-between;">
                    <button type="button" id="btn-cand-compare" class="btn btn-xs btn-primary">${gearState.slotPreviewLoading ? "Comparing…" : "Compare vs. Equipped"}</button>
                    <span class="small-label muted">Auto-compares on paste or edit</span>
                  </div>
                </div>
              </div>

              <!-- Panel 2: Inline Crafter (Equipped item stays visible on the left!) -->
              <div role="tabpanel" aria-labelledby="cand-tab-craft" ${gearState.candMode === "craft" ? "" : "hidden"}>
                <div class="cand-panel-inner">
                  ${renderInlineCraftPanel(ctx, selSlotName)}
                </div>
              </div>

              <!-- Panel 3: Saved Bench Items for This Slot -->
              <div role="tabpanel" aria-labelledby="cand-tab-bench" ${gearState.candMode === "bench" ? "" : "hidden"}>
                <div class="cand-panel-inner">
                  ${
                    slotBench.length === 0
                      ? `<p class="muted small-label">No unequipped ${esc(selSlotName)} items on your Bench yet. Paste or craft a candidate and click <strong>Save to Bench</strong> to bookmark marketplace options.</p>`
                      : `<div class="cand-sublist">
                          ${slotBench
                            .map(
                              (it) => `
                              <div class="cand-subrow">
                                <div style="min-width:0;">
                                  <strong class="rarity-${esc(it.rarity.toLowerCase())}">${esc(it.name)}</strong>
                                  <div class="small-label muted">${esc(it.baseName)} &middot; ${it.mods.slice(0, 2).map(esc).join(", ")}</div>
                                </div>
                                <div class="btn-row" style="flex-shrink:0;">
                                  <button type="button" class="btn btn-xs btn-primary btn-slot-bench-compare" data-item-id="${it.id}">Compare</button>
                                  <button type="button" class="btn btn-xs btn-bench-equip" data-item-id="${it.id}" data-slot="${esc(selSlotName)}">Equip</button>
                                </div>
                              </div>`
                            )
                            .join("")}
                        </div>`
                  }
                </div>
              </div>

              <!-- Panel 4: Ranked Uniques for This Slot -->
              <div role="tabpanel" aria-labelledby="cand-tab-unique" ${gearState.candMode === "unique" ? "" : "hidden"}>
                <div class="cand-panel-inner">
                  <div class="btn-row">
                    <input id="inline-uniq-search" type="search" class="field-input field-xs" style="flex:1;min-width:130px;" value="${esc(gearState.inlineUniqSearch)}" placeholder="Filter ${esc(selSlotName)} uniques…" />
                    <button type="button" id="btn-inline-uniq-search" class="btn btn-xs btn-primary">${gearState.inlineUniqLoading ? "Ranking…" : "Rank Uniques"}</button>
                  </div>
                  ${
                    gearState.inlineUniqLoading
                      ? `<p class="muted small-label">Ranking PoE 2 uniques for ${esc(selSlotName)}…</p>`
                      : !gearState.inlineUniqResult
                        ? `<p class="muted small-label">Click <strong>Rank Uniques</strong> to test the best PoE 2 uniques for ${esc(selSlotName)}.</p>`
                        : gearState.inlineUniqResult.uniques.length === 0
                          ? `<p class="muted small-label">No matching uniques found for ${esc(selSlotName)}.</p>`
                          : `<div class="cand-sublist">
                              ${gearState.inlineUniqResult.uniques
                                .slice(0, 10)
                                .map(
                                  (u, idx) => `
                                  <div class="cand-subrow">
                                    <div style="min-width:0;">
                                      <strong class="rarity-unique">${esc(u.name)}</strong>
                                      <div class="small-label muted">${esc(u.baseName)} &middot; <span class="tabular ${deltaClass(u.dpsPct)}">${fmtSignedPct(u.dpsPct)} DPS</span>, <span class="tabular ${deltaClass(u.ehpPct)}">${fmtSignedPct(u.ehpPct)} eHP</span></div>
                                    </div>
                                    <div class="btn-row" style="flex-shrink:0;">
                                      <button type="button" class="btn btn-xs btn-primary btn-inline-uniq-compare" data-idx="${idx}">Compare</button>
                                      <button type="button" class="btn btn-xs btn-inline-uniq-equip" data-idx="${idx}">Equip</button>
                                    </div>
                                  </div>`
                                )
                                .join("")}
                            </div>`
                  }
                </div>
              </div>
            </section>
          </div>

          <!-- FULL-WIDTH BUY / SELL / EQUIP COMPARISON VERDICT (Attack | Defence | Resistances & Requirements) -->
          <div id="slot-compare-verdict-mount">
            ${renderVerdictPanel(ctx, sel)}
          </div>
        </article>

        <!-- OFFICIAL POE 2 TRADE UPGRADE FINDER -->
        <article class="card">
          <h4>Find Upgrade on Official PoE 2 Trade (${esc(selSlotName)})</h4>
          <p class="small-label muted">Generates a weighted <code>pathofexile.com/trade2</code> link ranked for your exact build math — copy any listing's item or stat lines back into <strong>Compare Replacement</strong> above to verify before buying.</p>
          <div class="trade-controls-row">
            <select id="trade-mode" class="field-select field-xs">
              <option value="dps" ${gearState.tradeMode === "dps" ? "selected" : ""}>Priority: DPS</option>
              <option value="balanced" ${gearState.tradeMode === "balanced" ? "selected" : ""}>Priority: Balanced</option>
              <option value="ehp" ${gearState.tradeMode === "ehp" ? "selected" : ""}>Priority: Survivability</option>
            </select>
            <select id="trade-status" class="field-select field-xs" aria-label="Listing Availability">
              <option value="securable" ${gearState.tradeStatus === "securable" ? "selected" : ""}>Instant Buyout</option>
              <option value="online" ${gearState.tradeStatus === "online" ? "selected" : ""}>Online</option>
              <option value="any" ${gearState.tradeStatus === "any" ? "selected" : ""}>Any</option>
            </select>
            <input id="trade-league" type="text" class="field-input field-xs" value="${esc(!gearState.tradeLeagueEdited && ctx.defaultLeague ? ctx.defaultLeague : gearState.tradeLeague)}" placeholder="League" style="width:130px;" />
            <input id="trade-max-price" type="number" min="0" class="field-input field-xs" value="${esc(gearState.tradeMaxPrice)}" placeholder="Max price" style="width:96px;" />
            <select id="trade-currency" class="field-select field-xs">
              <option value="divine" ${gearState.tradeCurrency === "divine" ? "selected" : ""}>divine</option>
              <option value="exalted" ${gearState.tradeCurrency === "exalted" ? "selected" : ""}>exalted</option>
              <option value="chaos" ${gearState.tradeCurrency === "chaos" ? "selected" : ""}>chaos</option>
            </select>
            <button type="button" id="btn-trade-gen" class="btn btn-xs btn-primary">${gearState.tradeLoading ? "Calculating…" : "Find Upgrade"}</button>
            <button type="button" id="btn-trade-similar" class="btn btn-xs">Buy Similar</button>
          </div>
          ${gearState.tradeErr ? `<p class="warn-strip" style="margin-top:8px;">${esc(gearState.tradeErr)}</p>` : ""}
          ${
            gearState.tradeResult
              ? `
            <div class="trade-result-box" id="trade-result-box">
              <div class="btn-row" style="justify-content:space-between;margin-bottom:6px;flex-wrap:wrap;">
                <div class="btn-row">
                  <strong>${gearState.tradeResult.mode === "similar" ? "Similar Items Search Ready" : "Weighted Search Ready"} (${esc(gearState.tradeResult.slotName)})</strong>
                  ${gearState.tradeResult.category ? `<span class="badge badge-neutral">${esc(gearState.tradeResult.category)}</span>` : ""}
                </div>
                <div class="btn-row">
                  <button type="button" id="btn-trade-copy" class="btn btn-xs">Copy Link</button>
                  <button type="button" id="btn-trade-open" class="btn btn-xs btn-primary">Open Trade2 &nearr;</button>
                </div>
              </div>
              ${
                gearState.tradeResult.weights.length === 0
                  ? `<p class="small-label muted" style="margin:4px 0">No positive stat filters matched for this slot yet. Try equipping an active damaging Main Skill or switching priority.</p>`
                  : `<div class="table-wrap" tabindex="0" role="region" aria-label="Trade stat weights">
                      <table class="data-table">
                        <thead><tr><th scope="col">${gearState.tradeResult.mode === "similar" ? "Matched Affix" : "Stat"}</th><th scope="col" class="num">${gearState.tradeResult.mode === "similar" ? "Min" : "Weight"}</th>${gearState.tradeResult.mode === "similar" ? "" : `<th scope="col" class="num">DPS %</th><th scope="col" class="num">eHP %</th>`}</tr></thead>
                        <tbody>
                          ${gearState.tradeResult.weights
                            .map(
                              (w) => gearState.tradeResult!.mode === "similar"
                                ? `<tr><td>${esc(w.label)}</td><td class="num tabular">${w.weight.toFixed(0)}</td></tr>`
                                : `<tr><td>${esc(w.label)}</td><td class="num tabular">${w.weight.toFixed(2)}</td><td class="num tabular">${w.dpsPct.toFixed(2)}%</td><td class="num tabular">${w.ehpPct.toFixed(2)}%</td></tr>`
                            )
                            .join("")}
                        </tbody>
                      </table>
                    </div>`
              }
            </div>
          `
              : ""
          }
        </article>

        ${
          jewels.length > 0
            ? `
          <article class="card">
            <h3>Allocated Passive Tree Jewel Sockets (${jewels.length})</h3>
            <div class="table-wrap" tabindex="0" role="region" aria-label="Allocated passive tree jewel sockets">
              <table class="data-table">
                <thead><tr><th scope="col">Node</th><th scope="col">Jewel</th><th scope="col">Action</th></tr></thead>
                <tbody>
                  ${jewels
                    .map(
                      (j) => `
                    <tr>
                      <td class="tabular">#${j.nodeId}</td>
                      <td>${j.empty ? `<span class="muted">(Empty)</span>` : `<span class="rarity-${esc(j.rarity.toLowerCase())}">${esc(j.name)}</span>`}</td>
                      <td><button type="button" class="btn btn-xs btn-jewel-check" data-node="${j.nodeId}">Socket…</button></td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </article>
        `
            : ""
        }

        <article class="card">
          <h3>All Build Bench Items (${bench.length})</h3>
          <p class="small-label muted" style="margin-bottom:8px;">All saved items in this build. Compare side-by-side or swap with one click.</p>
          <div class="table-wrap" tabindex="0" role="region" aria-label="All build bench items" style="max-height:260px;overflow:auto;">
            <table class="data-table">
              <thead><tr><th scope="col">Item</th><th scope="col">Type</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
              <tbody>
                ${bench
                  .map(
                    (it) => `
                  <tr>
                    <td><strong class="rarity-${esc(it.rarity.toLowerCase())}">${esc(it.name)}</strong></td>
                    <td class="muted">${esc(it.type)}</td>
                    <td>${it.equippedIn && it.equippedIn.length > 0 ? `<span class="badge badge-accent">${esc(it.equippedIn.join(", "))}</span>` : `<span class="muted">Bench</span>`}</td>
                    <td>
                      <div class="btn-row">
                        <button type="button" class="btn btn-xs btn-bench-compare-any" data-item-id="${it.id}" data-slot="${esc(it.resolvedSlot)}">Compare</button>
                        <button type="button" class="btn btn-xs btn-bench-equip" data-item-id="${it.id}" data-slot="${esc(it.resolvedSlot)}">Equip</button>
                        <button type="button" class="btn btn-xs btn-bench-del" data-item-id="${it.id}" aria-label="Delete ${esc(it.name)}">&times;</button>
                      </div>
                    </td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </article>
      </div>
    </div>
  `;
}

function renderUniquesSubTab(ctx: GearViewCtx): string {
  const { esc, fmtSignedPct, deltaClass } = ctx;
  const r = gearState.uniqResult;
  return `
    <article class="card">
      <div class="trade-controls-row" style="margin-bottom:12px;">
        <select id="uniq-slot" class="field-select field-xs" aria-label="Filter Unique Items by Type or Slot">
          ${renderGroupedFilterOptions(gearState.uniqSlot, esc, true)}
        </select>
        <input id="uniq-search" type="search" value="${esc(gearState.uniqSearch)}" placeholder="Search 500+ PoE 2 uniques (e.g. Ingenuity, Astramentis)..." class="field-input" style="flex:1;min-width:200px;" />
        <label class="inline-mini"><span class="small-label muted">Roll ${gearState.uniqRollPct}%</span>
          <input id="uniq-roll" type="range" min="0" max="100" value="${gearState.uniqRollPct}" />
        </label>
        <button type="button" id="btn-uniq-search" class="btn btn-sm btn-primary">${gearState.uniqLoading ? "Ranking…" : "Search & Rank"}</button>
      </div>
      ${
        gearState.uniqLoading
          ? `<p class="muted">Evaluating uniques against your active build…</p>`
          : !r
            ? `<p class="muted">Choose any specific weapon type (1H Mace, 2H Mace, Bow, Crossbow, Quarterstaff, Shield, etc.) or slot above and click <strong>Search &amp; Rank</strong>.</p>`
            : `
            <p class="small-label muted" style="margin-bottom:8px;">Showing top ${r.uniques.length} of ${r.totalScanned} matching uniques at ${r.rollPct}% rolls.</p>
            <div class="table-wrap" tabindex="0" role="region" aria-label="Ranked PoE 2 unique items">
              <table class="data-table">
                <thead><tr><th scope="col">Unique</th><th scope="col">Slot</th><th scope="col" class="num">DPS &Delta;</th><th scope="col" class="num">eHP &Delta;</th><th scope="col">Actions</th></tr></thead>
                <tbody>
                  ${r.uniques
                    .map(
                      (u, idx) => `
                    <tr>
                      <td>
                        <strong class="rarity-unique">${esc(u.name)}</strong>
                        <div class="small-label muted">${esc(u.baseName)}</div>
                      </td>
                      <td>${esc(u.slotName)}</td>
                      <td class="num tabular ${deltaClass(u.dpsPct)}">${fmtSignedPct(u.dpsPct)}</td>
                      <td class="num tabular ${deltaClass(u.ehpPct)}">${fmtSignedPct(u.ehpPct)}</td>
                      <td>
                        <div class="btn-row">
                          <button type="button" class="btn btn-xs btn-uniq-preview" data-idx="${idx}">Compare Side-by-Side</button>
                          <button type="button" class="btn btn-xs btn-primary btn-uniq-equip" data-idx="${idx}">Equip</button>
                        </div>
                      </td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          `
      }
    </article>
  `;
}

function renderCrafterSubTab(ctx: GearViewCtx): string {
  const { esc, fmtSigned, fmtSignedPct, deltaClass } = ctx;
  const cat = gearState.craftCatalog;
  const resolvedEquipSlot = cat?.resolvedSlot || gearState.craftSlot;
  return `
    <article class="card">
      <div class="panel-header-row" style="margin-bottom:10px;">
        <div>
          <h3>3-Step Visual Item Crafter</h3>
          <p class="small-label muted">Build a PoE 2 rare item by exact weapon/armour type with prefixes, suffixes, runes, corruption, or amulet anointments.</p>
        </div>
        <div class="btn-row">
          <select id="craft-slot" class="field-select field-xs" aria-label="Select Item Type to Craft">
            ${renderGroupedFilterOptions(gearState.craftSlot, esc, false)}
          </select>
          <button type="button" id="btn-craft-load-cat" class="btn btn-xs btn-primary">Load Bases</button>
        </div>
      </div>

      ${
        gearState.craftLoading
          ? `<p class="muted">Loading PoE 2 bases, affixes, runes &amp; anointments…</p>`
          : !cat
            ? `<p class="muted">Select an item type and click <strong>Load Bases</strong> to start crafting.</p>`
            : `
          <div class="crafter-grid">
            <div class="crafter-step">
              <h4>1. Base &amp; Quality</h4>
              <label class="field-label">Item Name</label>
              <input id="craft-name" type="text" class="field-input field-xs" value="${esc(gearState.craftName)}" />
              <label class="field-label">Base Item</label>
              <select id="craft-base" class="field-select field-xs">
                ${cat.bases.map((b) => `<option value="${esc(b.name)}" ${gearState.craftBase === b.name ? "selected" : ""}>${esc(b.name)} (Lv${b.reqLevel})</option>`).join("")}
              </select>
              <div class="btn-row" style="margin-top:8px;">
                <label class="inline-mini"><span class="small-label muted">Quality</span><input id="craft-quality" type="number" min="0" max="30" value="${gearState.craftQuality}" class="field-num" /></label>
                <label class="inline-mini"><span class="small-label muted">Sockets</span><input id="craft-sockets" type="number" min="0" max="6" value="${gearState.craftSockets}" class="field-num" /></label>
                <label class="inline-mini"><span class="small-label muted">Roll ${gearState.craftRollPct}%</span><input id="craft-roll" type="range" min="0" max="100" value="${gearState.craftRollPct}" style="width:90px;" /></label>
              </div>
            </div>

            <div class="crafter-step">
              <h4>2. Prefixes &amp; Suffixes (up to 3 + 3)</h4>
              <label class="field-label">Add Prefix (${gearState.craftPrefixes.length}/3)</label>
              <select id="craft-add-prefix" class="field-select field-xs">
                <option value="">+ Choose prefix…</option>
                ${cat.prefixes.map((m) => `<option value="${esc(m.line)}">${esc(m.preview)}</option>`).join("")}
              </select>
              <ul class="pill-mod-list">
                ${gearState.craftPrefixes.map((l, i) => `<li><span>${esc(l)}</span><button type="button" class="btn-rm-mod" data-kind="pre" data-idx="${i}">&times;</button></li>`).join("")}
              </ul>

              <label class="field-label" style="margin-top:8px;">Add Suffix (${gearState.craftSuffixes.length}/3)</label>
              <select id="craft-add-suffix" class="field-select field-xs">
                <option value="">+ Choose suffix…</option>
                ${cat.suffixes.map((m) => `<option value="${esc(m.line)}">${esc(m.preview)}</option>`).join("")}
              </select>
              <ul class="pill-mod-list">
                ${gearState.craftSuffixes.map((l, i) => `<li><span>${esc(l)}</span><button type="button" class="btn-rm-mod" data-kind="suf" data-idx="${i}">&times;</button></li>`).join("")}
              </ul>
            </div>

            <div class="crafter-step">
              <h4>3. Runes, Anoint &amp; Corruption</h4>
              ${
                cat.runes.length > 0
                  ? `<label class="field-label">Rune / Soul Core</label>
                     <select id="craft-rune" class="field-select field-xs">
                       <option value="">None</option>
                       ${cat.runes.map((r) => `<option value="${esc(r.line)}" ${gearState.craftRuneLine === r.line ? "selected" : ""}>${esc(r.name)}: ${esc(r.line)}</option>`).join("")}
                     </select>`
                  : ""
              }
              ${
                cat.anoints.length > 0
                  ? `<div class="btn-row" style="justify-content:space-between;margin-top:6px;">
                       <label class="field-label" style="margin:0;">Amulet Anointment</label>
                       <button type="button" id="btn-craft-rank-anoints" class="btn btn-xs">Rank by DPS</button>
                     </div>
                     <select id="craft-anoint" class="field-select field-xs">
                       <option value="">None</option>
                       ${cat.anoints.map((a) => `<option value="${esc(a.name)}" ${gearState.craftAnoint === a.name ? "selected" : ""}>${esc(a.name)}${a.dpsPct !== 0 ? ` (${fmtSignedPct(a.dpsPct)} DPS)` : ""}</option>`).join("")}
                     </select>`
                  : ""
              }
              <label class="field-label" style="margin-top:6px;">Corruption Implicit</label>
              <select id="craft-corruption" class="field-select field-xs">
                <option value="">None</option>
                ${cat.corruptions.map((c) => `<option value="${esc(c.line)}" ${gearState.craftCorruption === c.line ? "selected" : ""}>${esc(c.line)}</option>`).join("")}
              </select>
            </div>
          </div>

          <div class="btn-row" style="margin-top:12px;">
            <button type="button" id="btn-craft-preview" class="btn btn-sm btn-primary">Preview Impact</button>
            <button type="button" id="btn-craft-equip" class="btn btn-sm">Equip to ${esc(resolvedEquipSlot)}</button>
            <button type="button" id="btn-craft-bench" class="btn btn-sm">Save to Item Bench</button>
          </div>

          ${gearState.craftErr ? `<p class="warn-strip" style="margin-top:8px;">${esc(gearState.craftErr)}</p>` : ""}
          ${
            gearState.craftPreview
              ? `
            <div class="craft-preview-box" style="margin-top:12px;">
              ${renderDeltaBadges(gearState.craftPreview.deltas, fmtSigned, fmtSignedPct, deltaClass)}
              <pre class="code-box" style="margin-top:8px;max-height:160px;overflow:auto;">${esc(gearState.craftPreview.rawText)}</pre>
            </div>
          `
              : ""
          }
        `
      }
    </article>
  `;
}

async function runSlotCandidatePreview(
  ctx: GearViewCtx,
  rawText: string,
  opts: { preserveTextareaFocus?: boolean; playSound?: boolean } = {}
): Promise<void> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    gearState.slotPreview = null;
    gearState.slotPreviewErr = "";
    if (!opts.preserveTextareaFocus) ctx.rerender();
    else mountVerdictOnly(ctx);
    return;
  }
  gearState.slotPreviewLoading = true;
  gearState.slotPreviewErr = "";
  try {
    const res = await api.previewItem(trimmed, ctx.selectedSlot);
    gearState.slotPreview = res.data;
    gearState.slotPreviewCached = res.cached;
    if (opts.playSound !== false) {
      playVerdict(res.data.deltas.dpsDiff > 0 || (res.data.deltas.ehpDiff > 0 && res.data.deltas.dpsDiff >= 0));
    }
  } catch (e) {
    gearState.slotPreview = null;
    gearState.slotPreviewErr = (e as Error).message;
  } finally {
    gearState.slotPreviewLoading = false;
    if (opts.preserveTextareaFocus) {
      mountVerdictOnly(ctx);
    } else {
      ctx.rerender();
    }
  }
}

function mountVerdictOnly(ctx: GearViewCtx): void {
  const mount = document.getElementById("slot-compare-verdict-mount");
  if (!mount) {
    ctx.rerender();
    return;
  }
  const sel = ctx.snapshot.gear.find((g) => g.slotName === ctx.selectedSlot) || ctx.snapshot.gear[0];
  mount.innerHTML = renderVerdictPanel(ctx, sel);
  bindVerdictActions(ctx);
}

async function loadInlineCraftCatalog(ctx: GearViewCtx): Promise<void> {
  const filter = resolveCraftFilterFromSlot(ctx.selectedSlot, ctx.snapshot.gear);
  gearState.inlineCraftFilter = filter;
  gearState.inlineCraftLoading = true;
  gearState.slotPreviewErr = "";
  ctx.rerender();
  try {
    const cat = await api.crafterCatalog({ slotName: filter, rankAnoints: ctx.selectedSlot === "Amulet" });
    gearState.inlineCraftCatalog = cat;
    const equipped = ctx.snapshot.gear.find((g) => g.slotName === ctx.selectedSlot);
    if (equipped && !equipped.empty && cat.bases.some((b) => b.name === equipped.baseName)) {
      gearState.inlineCraftBase = equipped.baseName;
    } else if (!gearState.inlineCraftBase || !cat.bases.some((b) => b.name === gearState.inlineCraftBase)) {
      gearState.inlineCraftBase = cat.bases[0]?.name || "";
    }
  } catch (e) {
    gearState.slotPreviewErr = (e as Error).message;
  } finally {
    gearState.inlineCraftLoading = false;
    ctx.rerender();
    if (gearState.inlineCraftBase) {
      void previewInlineCraft(ctx);
    }
  }
}

async function previewInlineCraft(ctx: GearViewCtx): Promise<void> {
  if (!gearState.inlineCraftBase) return;
  gearState.slotPreviewErr = "";
  try {
    const res = await api.crafterBuildItem({
      action: "preview",
      slotName: gearState.inlineCraftFilter || resolveCraftFilterFromSlot(ctx.selectedSlot, ctx.snapshot.gear),
      targetSlot: ctx.selectedSlot,
      name: gearState.inlineCraftName || "Crafted Upgrade",
      baseName: gearState.inlineCraftBase,
      quality: gearState.inlineCraftQuality,
      sockets: Math.max(gearState.inlineCraftSockets, gearState.inlineCraftRuneLine ? 1 : 0),
      rollPct: gearState.inlineCraftRollPct,
      prefixes: gearState.inlineCraftPrefixes,
      suffixes: gearState.inlineCraftSuffixes,
      runeLines: gearState.inlineCraftRuneLine ? [gearState.inlineCraftRuneLine] : [],
      anointName: gearState.inlineCraftAnoint,
      corruptionLine: gearState.inlineCraftCorruption,
      corrupted: Boolean(gearState.inlineCraftCorruption),
    });
    if (res.deltas && res.base && res.preview) {
      gearState.slotPreview = {
        item: res.item,
        rawText: res.rawText,
        equippedItem: res.equippedItem || null,
        reqWarnings: res.reqWarnings || [],
        slotName: res.slotName || ctx.selectedSlot,
        base: res.base,
        preview: res.preview,
        deltas: res.deltas,
      };
      gearState.slotPreviewCached = false;
      ctx.rerender();
    }
  } catch (e) {
    gearState.slotPreviewErr = (e as Error).message;
    ctx.rerender();
  }
}

async function runInlineUniqSearch(ctx: GearViewCtx): Promise<void> {
  const filter = resolveCraftFilterFromSlot(ctx.selectedSlot, ctx.snapshot.gear);
  gearState.inlineUniqSearch = (document.getElementById("inline-uniq-search") as HTMLInputElement | null)?.value.trim() || gearState.inlineUniqSearch;
  gearState.inlineUniqLoading = true;
  ctx.rerender();
  try {
    gearState.inlineUniqResult = await api.searchUniquesRanked({
      slotName: filter,
      search: gearState.inlineUniqSearch,
      rollPct: 75,
      limit: 12,
    });
  } catch (e) {
    ctx.showToast((e as Error).message);
  } finally {
    gearState.inlineUniqLoading = false;
    ctx.rerender();
  }
}

async function loadCrafterCatalog(ctx: GearViewCtx, rankAnoints = false): Promise<void> {
  gearState.craftLoading = true;
  gearState.craftErr = "";
  gearState.craftRankAnoints = rankAnoints;
  ctx.rerender();
  try {
    const cat = await api.crafterCatalog({ slotName: gearState.craftSlot, rankAnoints });
    gearState.craftCatalog = cat;
    if (!gearState.craftBase || !cat.bases.some((b) => b.name === gearState.craftBase)) {
      gearState.craftBase = cat.bases[0]?.name || "";
    }
  } catch (e) {
    gearState.craftErr = (e as Error).message;
  } finally {
    gearState.craftLoading = false;
    ctx.rerender();
  }
}

async function buildCrafted(ctx: GearViewCtx, action: "preview" | "equip" | "bench"): Promise<void> {
  gearState.craftErr = "";
  try {
    const res = await api.crafterBuildItem({
      action,
      slotName: gearState.craftSlot,
      name: gearState.craftName || "Crafted Item",
      baseName: gearState.craftBase,
      quality: gearState.craftQuality,
      sockets: gearState.craftSockets,
      rollPct: gearState.craftRollPct,
      prefixes: gearState.craftPrefixes,
      suffixes: gearState.craftSuffixes,
      runeLines: gearState.craftRuneLine ? [gearState.craftRuneLine] : [],
      anointName: gearState.craftAnoint,
      corruptionLine: gearState.craftCorruption,
      corrupted: Boolean(gearState.craftCorruption),
    });
    if (action === "preview" && res.deltas) {
      gearState.craftPreview = { rawText: res.rawText, deltas: res.deltas };
      playVerdict(res.deltas.dpsDiff > 0 || (res.deltas.ehpDiff > 0 && res.deltas.dpsDiff >= 0));
      ctx.rerender();
    } else if (res.snapshot) {
      playItemEquip();
      await ctx.onSnapshot(res.snapshot);
      const destSlot = gearState.craftCatalog?.resolvedSlot || gearState.craftSlot;
      ctx.showToast(action === "equip" ? `Equipped crafted item to ${destSlot}` : "Saved crafted item to Bench");
    }
  } catch (e) {
    gearState.craftErr = (e as Error).message;
    ctx.rerender();
  }
}

export function openSlotCompare(slot: string, rawText?: string): void {
  gearState.subTab = "equipped";
  if (slot) {
    gearState.lastActiveSlot = slot;
  }
  if (rawText !== undefined) {
    gearState.candMode = "paste";
    gearState.candText = rawText;
    gearState.slotPreviewErr = "";
    gearState.pendingAutoPreview = true;
  }
}

export function prepareCrafterSlot(slot: string): void {
  gearState.subTab = "crafter";
  gearState.craftSlot = slot;
  gearState.craftCatalog = null;
  gearState.craftPrefixes = [];
  gearState.craftSuffixes = [];
  gearState.craftRuneLine = "";
  gearState.craftAnoint = "";
  gearState.craftCorruption = "";
  gearState.craftPreview = null;
}

function bindVerdictActions(ctx: GearViewCtx): void {
  document.getElementById("btn-verdict-equip")?.addEventListener("click", async () => {
    const p = gearState.slotPreview;
    const raw = p?.rawText || p?.item.raw || gearState.candText;
    if (!p || !raw) return;
    try {
      const snap = await api.equipItem(raw, p.slotName || ctx.selectedSlot);
      gearState.slotPreview = null;
      gearState.slotPreviewErr = "";
      playItemEquip();
      await ctx.onSnapshot(snap);
      ctx.showToast(`Equipped ${p.item.name} to ${p.slotName || ctx.selectedSlot} (previous item kept on Bench)`);
    } catch (e) {
      ctx.showToast((e as Error).message);
    }
  });

  document.getElementById("btn-verdict-save-bench")?.addEventListener("click", async () => {
    const p = gearState.slotPreview;
    const raw = p?.rawText || p?.item.raw || gearState.candText;
    if (!p || !raw) return;
    try {
      const snap = await api.itemBenchAction({
        op: "save_raw",
        rawText: raw,
        slotName: p.slotName || ctx.selectedSlot,
      });
      await ctx.onSnapshot(snap);
      ctx.showToast(`Saved ${p.item.name} to Build Item Bench`);
    } catch (e) {
      ctx.showToast((e as Error).message);
    }
  });

  document.getElementById("btn-verdict-edit-text")?.addEventListener("click", () => {
    const p = gearState.slotPreview;
    const raw = p?.rawText || p?.item.raw || "";
    if (!raw) return;
    gearState.candMode = "paste";
    gearState.candText = raw;
    ctx.rerender();
  });

  document.getElementById("btn-verdict-clear")?.addEventListener("click", () => {
    gearState.slotPreview = null;
    gearState.slotPreviewErr = "";
    if (gearState.candMode === "paste") {
      gearState.candText = "";
    }
    ctx.rerender();
  });
}

export function bindGearCrafterView(ctx: GearViewCtx): void {
  if (gearState.pendingAutoPreview && gearState.subTab === "equipped" && gearState.candText.trim()) {
    gearState.pendingAutoPreview = false;
    void runSlotCandidatePreview(ctx, gearState.candText);
  }

  document.getElementById("btn-gear-check")?.addEventListener("click", () => ctx.onOpenItemCheck(""));

  // Clone equipped item into right-hand candidate editor so user can tweak numbers or test a Rune side-by-side
  document.getElementById("btn-slot-clone-equipped")?.addEventListener("click", () => {
    const sel = ctx.snapshot.gear.find((g) => g.slotName === ctx.selectedSlot);
    if (!sel || sel.empty || !sel.raw) return;
    gearState.candMode = "paste";
    gearState.candText = sel.raw;
    void runSlotCandidatePreview(ctx, sel.raw, { playSound: false });
  });

  // Open Inline Crafter right inside the side-by-side slot workspace (keeping equipped item visible on the left!)
  document.getElementById("btn-slot-craft")?.addEventListener("click", () => {
    gearState.candMode = "craft";
    void loadInlineCraftCatalog(ctx);
  });

  // Candidate source tablist (Modern Web Guidance: selection + scrollIntoView inline nearest)
  const candTabs = Array.from(document.querySelectorAll<HTMLButtonElement>(".cand-tab[data-cand-mode]"));
  const activateCandTab = (mode: CandSourceMode) => {
    gearState.candMode = mode;
    if (mode === "craft" && (!gearState.inlineCraftCatalog || gearState.inlineCraftFilter !== resolveCraftFilterFromSlot(ctx.selectedSlot, ctx.snapshot.gear))) {
      void loadInlineCraftCatalog(ctx);
      return;
    }
    if (mode === "unique" && !gearState.inlineUniqResult) {
      void runInlineUniqSearch(ctx);
      return;
    }
    ctx.rerender();
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLButtonElement>(`.cand-tab[data-cand-mode="${mode}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  };
  candTabs.forEach((tab, idx) => {
    tab.addEventListener("click", () => activateCandTab(tab.dataset.candMode as CandSourceMode));
    tab.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
      e.preventDefault();
      let nextIdx = idx;
      if (e.key === "ArrowRight") nextIdx = (idx + 1) % candTabs.length;
      else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + candTabs.length) % candTabs.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = candTabs.length - 1;
      const nextMode = candTabs[nextIdx].dataset.candMode as CandSourceMode;
      activateCandTab(nextMode);
      requestAnimationFrame(() => {
        document.querySelector<HTMLButtonElement>(`.cand-tab[data-cand-mode="${nextMode}"]`)?.focus();
      });
    });
  });

  // Paste / Marketplace Candidate handlers
  document.getElementById("btn-cand-paste-clip")?.addEventListener("click", async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        ctx.showToast("Clipboard is empty");
        return;
      }
      gearState.candText = clip;
      await runSlotCandidatePreview(ctx, clip);
    } catch {
      ctx.showToast("Press Ctrl+V directly inside the Candidate box");
      document.getElementById("slot-cand-text")?.focus();
    }
  });

  document.getElementById("btn-cand-sample")?.addEventListener("click", () => {
    const sel = ctx.snapshot.gear.find((g) => g.slotName === ctx.selectedSlot);
    const sample = buildSampleStatsForSlot(ctx.selectedSlot, sel);
    gearState.candText = sample;
    void runSlotCandidatePreview(ctx, sample);
  });

  document.getElementById("cand-quick-rune")?.addEventListener("change", (e) => {
    const select = e.target as HTMLSelectElement;
    const runeLine = select.value;
    if (!runeLine) return;
    select.value = "";
    const sel = ctx.snapshot.gear.find((g) => g.slotName === ctx.selectedSlot);
    gearState.candText = injectRuneIntoCandidateText(
      gearState.candText,
      runeLine,
      gearState.slotPreview?.rawText,
      sel && !sel.empty ? sel.raw : undefined
    );
    void runSlotCandidatePreview(ctx, gearState.candText);
  });

  document.getElementById("btn-cand-clear")?.addEventListener("click", () => {
    gearState.candText = "";
    gearState.slotPreview = null;
    gearState.slotPreviewErr = "";
    ctx.rerender();
  });

  const candTa = document.getElementById("slot-cand-text") as HTMLTextAreaElement | null;
  candTa?.addEventListener("input", () => {
    gearState.candText = candTa.value;
    if (pasteDebounceTimer) clearTimeout(pasteDebounceTimer);
    pasteDebounceTimer = setTimeout(() => {
      void runSlotCandidatePreview(ctx, gearState.candText, { preserveTextareaFocus: true, playSound: false });
    }, 260);
  });
  candTa?.addEventListener("paste", () => {
    setTimeout(() => {
      gearState.candText = candTa.value;
      if (pasteDebounceTimer) clearTimeout(pasteDebounceTimer);
      void runSlotCandidatePreview(ctx, gearState.candText, { preserveTextareaFocus: true });
    }, 20);
  });

  document.getElementById("btn-cand-compare")?.addEventListener("click", () => {
    gearState.candText = candTa?.value ?? gearState.candText;
    void runSlotCandidatePreview(ctx, gearState.candText);
  });

  // Inline Crafter handlers
  document.getElementById("btn-inline-craft-load")?.addEventListener("click", () => void loadInlineCraftCatalog(ctx));
  document.getElementById("inline-craft-base")?.addEventListener("change", (e) => {
    gearState.inlineCraftBase = (e.target as HTMLSelectElement).value;
    void previewInlineCraft(ctx);
  });
  document.getElementById("inline-craft-quality")?.addEventListener("change", (e) => {
    gearState.inlineCraftQuality = Number((e.target as HTMLInputElement).value) || 0;
    void previewInlineCraft(ctx);
  });
  document.getElementById("inline-craft-sockets")?.addEventListener("change", (e) => {
    gearState.inlineCraftSockets = Number((e.target as HTMLInputElement).value) || 0;
    void previewInlineCraft(ctx);
  });
  document.getElementById("inline-craft-roll")?.addEventListener("change", (e) => {
    gearState.inlineCraftRollPct = Number((e.target as HTMLInputElement).value);
    void previewInlineCraft(ctx);
  });
  document.getElementById("inline-craft-prefix")?.addEventListener("change", (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (val && gearState.inlineCraftPrefixes.length < 3) {
      gearState.inlineCraftPrefixes.push(val);
      void previewInlineCraft(ctx);
    }
  });
  document.getElementById("inline-craft-suffix")?.addEventListener("change", (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (val && gearState.inlineCraftSuffixes.length < 3) {
      gearState.inlineCraftSuffixes.push(val);
      void previewInlineCraft(ctx);
    }
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-inline-rm-mod").forEach((el) => {
    el.addEventListener("click", () => {
      const idx = Number(el.dataset.idx);
      if (el.dataset.kind === "pre") gearState.inlineCraftPrefixes.splice(idx, 1);
      else gearState.inlineCraftSuffixes.splice(idx, 1);
      void previewInlineCraft(ctx);
    });
  });
  document.getElementById("inline-craft-rune")?.addEventListener("change", (e) => {
    gearState.inlineCraftRuneLine = (e.target as HTMLSelectElement).value;
    void previewInlineCraft(ctx);
  });
  document.getElementById("inline-craft-anoint")?.addEventListener("change", (e) => {
    gearState.inlineCraftAnoint = (e.target as HTMLSelectElement).value;
    void previewInlineCraft(ctx);
  });
  document.getElementById("btn-inline-craft-compare")?.addEventListener("click", () => void previewInlineCraft(ctx));
  document.getElementById("btn-inline-craft-reset")?.addEventListener("click", () => {
    gearState.inlineCraftPrefixes = [];
    gearState.inlineCraftSuffixes = [];
    gearState.inlineCraftRuneLine = "";
    gearState.inlineCraftAnoint = "";
    gearState.inlineCraftCorruption = "";
    void previewInlineCraft(ctx);
  });

  // Saved Bench & Inline Unique Compare handlers
  document.querySelectorAll<HTMLButtonElement>(".btn-slot-bench-compare").forEach((el) => {
    el.addEventListener("click", () => {
      const itemId = Number(el.dataset.itemId);
      const it = (ctx.snapshot.benchItems || []).find((b) => b.id === itemId);
      if (it?.raw) {
        void runSlotCandidatePreview(ctx, it.raw);
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".btn-bench-compare-any").forEach((el) => {
    el.addEventListener("click", () => {
      const itemId = Number(el.dataset.itemId);
      const it = (ctx.snapshot.benchItems || []).find((b) => b.id === itemId);
      if (!it?.raw) return;
      const targetSlot = isBenchCompatibleWithSlot(it, ctx.selectedSlot)
        ? ctx.selectedSlot
        : it.validSlots?.[0] || it.resolvedSlot || ctx.selectedSlot;
      gearState.lastActiveSlot = targetSlot;
      gearState.candMode = "paste";
      gearState.candText = it.raw;
      gearState.pendingAutoPreview = true;
      ctx.onSelectSlot(targetSlot);
    });
  });

  document.getElementById("btn-inline-uniq-search")?.addEventListener("click", () => void runInlineUniqSearch(ctx));
  document.getElementById("inline-uniq-search")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runInlineUniqSearch(ctx);
    }
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-inline-uniq-compare").forEach((el) => {
    el.addEventListener("click", () => {
      const u = gearState.inlineUniqResult?.uniques[Number(el.dataset.idx)];
      if (u?.raw) {
        void runSlotCandidatePreview(ctx, u.raw);
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-inline-uniq-equip").forEach((el) => {
    el.addEventListener("click", async () => {
      const u = gearState.inlineUniqResult?.uniques[Number(el.dataset.idx)];
      if (!u) return;
      try {
        const snap = await api.equipItem(u.raw, ctx.selectedSlot);
        gearState.slotPreview = null;
        playItemEquip();
        await ctx.onSnapshot(snap);
        ctx.showToast(`Equipped ${u.name} to ${ctx.selectedSlot}`);
      } catch (e) {
        ctx.showToast((e as Error).message);
      }
    });
  });

  bindVerdictActions(ctx);

  // Top-level Gear workspace sub-tabs
  document.querySelectorAll<HTMLButtonElement>("[data-gsub]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.gsub as "equipped" | "uniques" | "crafter";
      gearState.subTab = target;
      if (target === "crafter" && !gearState.craftCatalog) {
        void loadCrafterCatalog(ctx, false);
      } else {
        ctx.rerender();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".slot-pick-btn").forEach((el) => {
    el.addEventListener("click", () => {
      if (el.dataset.slot) {
        gearState.tradeResult = null;
        gearState.tradeErr = "";
        ctx.onSelectSlot(el.dataset.slot);
      }
    });
  });
  document.querySelectorAll<HTMLInputElement>(".slot-active-toggle").forEach((el) => {
    el.addEventListener("change", async () => {
      try {
        const snap = await api.itemBenchAction({ op: "toggle_slot_active", slotName: el.dataset.slot, active: el.checked });
        await ctx.onSnapshot(snap);
      } catch (e) {
        ctx.showToast((e as Error).message);
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-bench-equip").forEach((el) => {
    el.addEventListener("click", async () => {
      try {
        const snap = await api.itemBenchAction({
          op: "equip_existing",
          itemId: Number(el.dataset.itemId),
          slotName: el.dataset.slot || undefined,
        });
        playItemEquip();
        await ctx.onSnapshot(snap);
        ctx.showToast("Equipped bench item");
      } catch (e) {
        ctx.showToast((e as Error).message);
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-bench-del").forEach((el) => {
    el.addEventListener("click", async () => {
      try {
        const snap = await api.itemBenchAction({ op: "delete_item", itemId: Number(el.dataset.itemId) });
        await ctx.onSnapshot(snap);
        ctx.showToast("Removed item from bench");
      } catch (e) {
        ctx.showToast((e as Error).message);
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-jewel-check").forEach((el) => {
    el.addEventListener("click", () => ctx.onOpenItemCheck(`Jewel ${el.dataset.node}`));
  });

  // Official PoE 2 Trade Finder
  document.getElementById("trade-league")?.addEventListener("input", (e) => {
    gearState.tradeLeague = (e.target as HTMLInputElement).value;
    gearState.tradeLeagueEdited = true;
  });
  document.getElementById("trade-status")?.addEventListener("change", (e) => {
    gearState.tradeStatus = ((e.target as HTMLSelectElement).value as "securable" | "online" | "any") || "securable";
  });
  const runTrade = async (similar: boolean) => {
    gearState.tradeMode = ((document.getElementById("trade-mode") as HTMLSelectElement)?.value as any) || "balanced";
    gearState.tradeStatus = ((document.getElementById("trade-status") as HTMLSelectElement)?.value as "securable" | "online" | "any") || "securable";
    const leagueInp = (document.getElementById("trade-league") as HTMLInputElement)?.value.trim();
    gearState.tradeLeague = leagueInp || ctx.defaultLeague || "Standard";
    gearState.tradeMaxPrice = (document.getElementById("trade-max-price") as HTMLInputElement)?.value.trim() || "";
    gearState.tradeCurrency = (document.getElementById("trade-currency") as HTMLSelectElement)?.value || "divine";
    gearState.tradeLoading = true;
    gearState.tradeErr = "";
    ctx.rerender();
    try {
      const payload = {
        slotName: ctx.selectedSlot,
        league: gearState.tradeLeague,
        mode: gearState.tradeMode,
        status: gearState.tradeStatus,
        maxPrice: gearState.tradeMaxPrice ? Number(gearState.tradeMaxPrice) : undefined,
        currency: gearState.tradeCurrency,
      };
      gearState.tradeResult = similar
        ? await api.tradeBuySimilar(payload)
        : await api.tradeGenerateQuery(payload);
    } catch (e) {
      gearState.tradeErr = (e as Error).message;
    } finally {
      gearState.tradeLoading = false;
      ctx.rerender();
    }
  };
  document.getElementById("btn-trade-gen")?.addEventListener("click", () => void runTrade(false));
  document.getElementById("btn-trade-similar")?.addEventListener("click", () => void runTrade(true));
  document.getElementById("btn-trade-copy")?.addEventListener("click", async () => {
    if (!gearState.tradeResult) return;
    await navigator.clipboard.writeText(gearState.tradeResult.url);
    ctx.showToast("Weighted trade2 search link copied");
  });
  document.getElementById("btn-trade-open")?.addEventListener("click", async () => {
    if (!gearState.tradeResult) return;
    try {
      await api.openExternalUrl(gearState.tradeResult.url);
      ctx.showToast("Opened PoE 2 Trade in your browser");
    } catch (e) {
      ctx.showToast(`Could not open browser: ${(e as Error).message}`);
    }
  });

  // Standalone Unique DB sub-tab
  const runUniqSearch = async () => {
    gearState.uniqSlot = (document.getElementById("uniq-slot") as HTMLSelectElement)?.value || "Any";
    gearState.uniqSearch = (document.getElementById("uniq-search") as HTMLInputElement)?.value.trim() || "";
    gearState.uniqRollPct = Number((document.getElementById("uniq-roll") as HTMLInputElement)?.value ?? 50);
    gearState.uniqLoading = true;
    ctx.rerender();
    try {
      gearState.uniqResult = await api.searchUniquesRanked({
        slotName: gearState.uniqSlot,
        search: gearState.uniqSearch,
        rollPct: gearState.uniqRollPct,
        limit: 20,
      });
    } catch (e) {
      ctx.showToast((e as Error).message);
    } finally {
      gearState.uniqLoading = false;
      ctx.rerender();
    }
  };
  document.getElementById("btn-uniq-search")?.addEventListener("click", () => void runUniqSearch());
  document.getElementById("uniq-slot")?.addEventListener("change", () => void runUniqSearch());
  document.getElementById("uniq-search")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runUniqSearch();
    }
  });
  document.getElementById("uniq-roll")?.addEventListener("input", (e) => {
    gearState.uniqRollPct = Number((e.target as HTMLInputElement).value);
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-uniq-preview").forEach((el) => {
    el.addEventListener("click", () => {
      const u = gearState.uniqResult?.uniques[Number(el.dataset.idx)];
      if (u) {
        openSlotCompare(u.slotName, u.raw);
        ctx.onSelectSlot(u.slotName);
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-uniq-equip").forEach((el) => {
    el.addEventListener("click", async () => {
      const u = gearState.uniqResult?.uniques[Number(el.dataset.idx)];
      if (!u) return;
      try {
        const snap = await api.equipItem(u.raw, u.slotName);
        playItemEquip();
        await ctx.onSnapshot(snap);
        ctx.showToast(`Equipped ${u.name}`);
      } catch (e) {
        ctx.showToast((e as Error).message);
      }
    });
  });

  // Standalone Visual Crafter sub-tab
  document.getElementById("craft-slot")?.addEventListener("change", (e) => {
    gearState.craftSlot = (e.target as HTMLSelectElement).value;
    gearState.craftPrefixes = [];
    gearState.craftSuffixes = [];
    gearState.craftRuneLine = "";
    gearState.craftAnoint = "";
    gearState.craftCorruption = "";
    gearState.craftPreview = null;
    void loadCrafterCatalog(ctx, false);
  });
  document.getElementById("btn-craft-load-cat")?.addEventListener("click", () => void loadCrafterCatalog(ctx, false));
  document.getElementById("btn-craft-rank-anoints")?.addEventListener("click", () => void loadCrafterCatalog(ctx, true));
  document.getElementById("craft-name")?.addEventListener("input", (e) => (gearState.craftName = (e.target as HTMLInputElement).value));
  document.getElementById("craft-base")?.addEventListener("change", (e) => (gearState.craftBase = (e.target as HTMLSelectElement).value));
  document.getElementById("craft-quality")?.addEventListener("change", (e) => (gearState.craftQuality = Number((e.target as HTMLInputElement).value) || 0));
  document.getElementById("craft-sockets")?.addEventListener("change", (e) => (gearState.craftSockets = Number((e.target as HTMLInputElement).value) || 0));
  document.getElementById("craft-roll")?.addEventListener("input", (e) => (gearState.craftRollPct = Number((e.target as HTMLInputElement).value)));
  document.getElementById("craft-add-prefix")?.addEventListener("change", (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (val && gearState.craftPrefixes.length < 3) {
      gearState.craftPrefixes.push(val);
      ctx.rerender();
    }
  });
  document.getElementById("craft-add-suffix")?.addEventListener("change", (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (val && gearState.craftSuffixes.length < 3) {
      gearState.craftSuffixes.push(val);
      ctx.rerender();
    }
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-rm-mod:not(.btn-inline-rm-mod)").forEach((el) => {
    el.addEventListener("click", () => {
      const idx = Number(el.dataset.idx);
      if (el.dataset.kind === "pre") gearState.craftPrefixes.splice(idx, 1);
      else gearState.craftSuffixes.splice(idx, 1);
      ctx.rerender();
    });
  });
  document.getElementById("craft-rune")?.addEventListener("change", (e) => (gearState.craftRuneLine = (e.target as HTMLSelectElement).value));
  document.getElementById("craft-anoint")?.addEventListener("change", (e) => (gearState.craftAnoint = (e.target as HTMLSelectElement).value));
  document.getElementById("craft-corruption")?.addEventListener("change", (e) => (gearState.craftCorruption = (e.target as HTMLSelectElement).value));
  document.getElementById("btn-craft-preview")?.addEventListener("click", () => void buildCrafted(ctx, "preview"));
  document.getElementById("btn-craft-equip")?.addEventListener("click", () => void buildCrafted(ctx, "equip"));
  document.getElementById("btn-craft-bench")?.addEventListener("click", () => void buildCrafted(ctx, "bench"));
}
