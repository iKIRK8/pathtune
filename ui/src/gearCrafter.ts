import { api } from "./api";
import { bindLeague, leagueSelect } from "./leagues";
import { playItemEquip, playVerdict } from "./sound";
import { itemVerdict } from "./verdict";
import type {
  BenchItem,
  BuildSnapshot,
  CrafterCatalog,
  CrafterMod,
  CrafterModTier,
  Deltas,
  GearSlot,
  ItemArmourData,
  ItemPreviewPayload,
  ItemRequirements,
  ItemWeaponData,
  RankedUniquesResponse,
  ResistElemState,
  TradeQueryResult,
  TradeSlotSuggestion,
  ModValue,
  Vitals,
} from "./types";

interface SelectedCraftMod {
  group: string;
  id: string;
  line: string;
  affix: string;
  tier: number;
  level: number;
  tiers: CrafterModTier[];
}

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
type SortStat = "dps" | "ehp" | "physHit" | "weakestHit";
type TradeMode = "dps" | "ehp" | "balanced" | "physHit" | "weakestHit";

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
  inlineCraftItemLevel: number;
  inlineCraftAllowFantasy: boolean;
  inlineCraftQuality: number;
  inlineCraftSockets: number;
  inlineCraftRollPct: number;
  inlineCraftPrefixSearch: string;
  inlineCraftSuffixSearch: string;
  inlineCraftPrefixes: SelectedCraftMod[];
  inlineCraftSuffixes: SelectedCraftMod[];
  inlineCraftRuneLine: string;
  inlineCraftAnoint: string;
  inlineCraftAnointSort: SortStat;
  inlineCraftCorruption: string;
  // Inline Unique quick-try state
  inlineUniqSearch: string;
  inlineUniqSortBy: SortStat;
  inlineUniqShowAllWeapons: boolean;
  inlineUniqLoading: boolean;
  inlineUniqResult: RankedUniquesResponse | null;
  // Standalone Unique DB sub-tab state
  uniqSearch: string;
  uniqSlot: string;
  uniqRollPct: number;
  uniqSortBy: SortStat;
  uniqShowAllWeapons: boolean;
  uniqLoading: boolean;
  uniqResult: RankedUniquesResponse | null;
  // Standalone Visual Crafter sub-tab state
  craftSlot: string;
  craftBase: string;
  craftName: string;
  craftItemLevel: number;
  craftAllowFantasy: boolean;
  craftQuality: number;
  craftSockets: number;
  craftRollPct: number;
  craftPrefixSearch: string;
  craftSuffixSearch: string;
  craftPrefixes: SelectedCraftMod[];
  craftSuffixes: SelectedCraftMod[];
  craftRuneLine: string;
  craftAnoint: string;
  craftAnointSort: SortStat;
  craftCorruption: string;
  craftRankAnoints: boolean;
  craftCatalog: CrafterCatalog | null;
  craftLoading: boolean;
  craftPreview: { rawText: string; deltas: Deltas } | null;
  craftErr: string;
  // Guided PoE 2 Trade Filter Builder state
  tradeLeague: string;
  tradeLeagueEdited: boolean;
  tradeSkillLevels: number;
  tradeStatus: "securable" | "online" | "any";
  tradeMode: TradeMode;
  tradeFilterMode: "weighted" | "manual";
  tradeMaxPrice: string;
  tradeCurrency: string;
  tradeSuggest: TradeSlotSuggestion | null;
  tradeSuggestKey: string;
  tradeSuggestLoading: boolean;
  tradeMinWeaponDpsEnabled: boolean;
  tradeMinWeaponDps: string;
  tradeMaxReqLevelEnabled: boolean;
  tradeMaxReqLevel: string;
  tradeBaseType: string;
  tradeMinIlvl: number;
  tradeKeepResistsCapped: boolean;
  tradeKeepSpiritNonNegative: boolean;
  tradeFilterStates: Record<string, { state: "weight" | "require" | "off"; min: string }>;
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
  inlineCraftItemLevel: 82,
  inlineCraftAllowFantasy: false,
  inlineCraftQuality: 20,
  inlineCraftSockets: 1,
  inlineCraftRollPct: 80,
  inlineCraftPrefixSearch: "",
  inlineCraftSuffixSearch: "",
  inlineCraftPrefixes: [],
  inlineCraftSuffixes: [],
  inlineCraftRuneLine: "",
  inlineCraftAnoint: "",
  inlineCraftAnointSort: "dps",
  inlineCraftCorruption: "",
  inlineUniqSearch: "",
  inlineUniqSortBy: "dps",
  inlineUniqShowAllWeapons: false,
  inlineUniqLoading: false,
  inlineUniqResult: null,
  uniqSearch: "",
  uniqSlot: "Any",
  uniqRollPct: 50,
  uniqSortBy: "dps",
  uniqShowAllWeapons: false,
  uniqLoading: false,
  uniqResult: null,
  craftSlot: "Amulet",
  craftBase: "",
  craftName: "Forged Relic",
  craftItemLevel: 82,
  craftAllowFantasy: false,
  craftQuality: 20,
  craftSockets: 0,
  craftRollPct: 80,
  craftPrefixSearch: "",
  craftSuffixSearch: "",
  craftPrefixes: [],
  craftSuffixes: [],
  craftRuneLine: "",
  craftAnoint: "",
  craftAnointSort: "dps",
  craftCorruption: "",
  craftRankAnoints: false,
  craftCatalog: null,
  craftLoading: false,
  craftPreview: null,
  craftErr: "",
  tradeLeague: "",
  tradeLeagueEdited: false,
  tradeSkillLevels: 0,
  tradeStatus: "securable",
  tradeMode: "balanced",
  tradeFilterMode: "weighted",
  tradeMaxPrice: "",
  tradeCurrency: "divine",
  tradeSuggest: null,
  tradeSuggestKey: "",
  tradeSuggestLoading: false,
  tradeMinWeaponDpsEnabled: true,
  tradeMinWeaponDps: "",
  tradeMaxReqLevelEnabled: true,
  tradeMaxReqLevel: "",
  tradeBaseType: "",
  tradeMinIlvl: 0,
  tradeKeepResistsCapped: true,
  tradeKeepSpiritNonNegative: true,
  tradeFilterStates: {},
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

  const uncapsResist = capNotes.some((n) => n.kind === "warn");
  const unrecognizedLines = p.unrecognizedLines || [];

  const equippedLabel = sel && !sel.empty ? sel.name : "Empty Slot";
  const { tone: verdictTone, title: verdictTitle, summary: verdictSummary } = itemVerdict({ ...d, reqWarnings, uncapsResist, equipped: equippedLabel });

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
        reqWarnings.length > 0 || capNotes.length > 0 || unrecognizedLines.length > 0
          ? `<div class="verdict-alerts">
              ${reqWarnings.map((w) => `<div class="verdict-alert verdict-alert-danger"><strong>Warning:</strong> ${esc(w)}</div>`).join("")}
              ${capNotes
                .map((n) =>
                  n.kind === "warn"
                    ? `<div class="verdict-alert verdict-alert-danger"><strong>Resistance Alert:</strong> ${esc(n.text)}</div>`
                    : `<div class="verdict-alert verdict-alert-good"><strong>Resistance Cap Reached:</strong> ${esc(n.text)}</div>`
                )
                .join("")}
              ${
                unrecognizedLines.length > 0
                  ? `<div class="verdict-alert verdict-alert-warn"><strong>${unrecognizedLines.length} line(s) not understood:</strong> ${unrecognizedLines.map(esc).join(" · ")}</div>`
                  : ""
              }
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
          ${formatBeforeAfterRow((b.MinionDPS || 0) > 0 ? "Minion DPS (each)" : "Combined DPS", b.CombinedDPS, a.CombinedDPS, d.dpsDiff, "int", ctx)}
          ${formatBeforeAfterRow("Average Damage (with misses)", b.AverageDamage, a.AverageDamage, a.AverageDamage - b.AverageDamage, "int", ctx)}
          ${formatBeforeAfterRow("Speed (/s)", b.Speed, a.Speed, a.Speed - b.Speed, "dec2", ctx)}
          ${formatBeforeAfterRow("Effective Crit Chance", b.CritChance, a.CritChance, a.CritChance - b.CritChance, "pct1", ctx)}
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
          ${a.ChaosImmune && b.ChaosImmune ? "" : formatBeforeAfterRow("Chaos", b.ChaosResist, a.ChaosResist, d.resDiffs.chaos, "pct0", ctx, resBadge("chaos", a.ChaosResist, a.ChaosResistMax ?? 75))}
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
      ${
        p.modValues?.length || p.equippedModValues?.length
          ? `<details class="mod-values-pair"><summary>What each line gives this build</summary>
              <div class="mod-values-cols">
                ${renderModValues(p.item.name, p.modValues, ctx)}
                ${renderModValues(`Yours: ${equippedLabel}`, p.equippedModValues, ctx)}
              </div></details>`
          : ""
      }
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


function toSelectedCraftMod(m: CrafterMod): SelectedCraftMod {
  const tiers = m.tiers && m.tiers.length > 0
    ? m.tiers
    : [{ id: m.id, tier: 1, level: m.level, affix: m.affix, line: m.line, preview: m.preview }];
  const top = tiers[0];
  return {
    group: m.group,
    id: top.id,
    line: top.line,
    affix: top.affix,
    tier: top.tier,
    level: top.level,
    tiers,
  };
}

function pruneInvalidMods(selected: SelectedCraftMod[], catalogMods: CrafterMod[]): SelectedCraftMod[] {
  const byGroup = new Map<string, CrafterMod>();
  for (const m of catalogMods) byGroup.set(m.group, m);
  const kept: SelectedCraftMod[] = [];
  for (const s of selected) {
    const cm = byGroup.get(s.group);
    if (!cm) continue;
    const tiers = cm.tiers && cm.tiers.length > 0 ? cm.tiers : [{ id: cm.id, tier: 1, level: cm.level, affix: cm.affix, line: cm.line, preview: cm.preview }];
    const exact = tiers.find((t) => t.id === s.id) || tiers[0];
    kept.push({ group: cm.group, id: exact.id, line: exact.line, affix: exact.affix, tier: exact.tier, level: exact.level, tiers });
  }
  return kept;
}

function renderMetaBadge(tier: string | undefined): string {
  if (tier === "core") return `<span class="meta-badge-core">&starf; Meta Core</span>`;
  if (tier === "popular" || tier === "meta") return `<span class="meta-badge-pop">Meta</span>`;
  return "";
}

function filterCraftMods(list: CrafterMod[], query: string): CrafterMod[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (m) =>
      m.preview.toLowerCase().includes(q) ||
      m.affix.toLowerCase().includes(q) ||
      m.group.toLowerCase().includes(q)
  );
}

function renderCraftModRows(
  scope: "inline" | "full",
  kind: "pre" | "suf",
  mods: CrafterMod[],
  selected: SelectedCraftMod[],
  query: string,
  allowFantasy: boolean,
  esc: (v: unknown) => string
): string {
  const filtered = filterCraftMods(mods, query);
  const usedGroups = new Set(selected.map((s) => s.group));
  const atLimit = selected.length >= 3 && !allowFantasy;
  if (filtered.length === 0) {
    return `<div class="craft-search-empty small-label muted">No matching modifiers for this base at the selected item level.</div>`;
  }
  return filtered
    .slice(0, 120)
    .map((m) => {
      const taken = usedGroups.has(m.group);
      const disabled = taken || (atLimit && !allowFantasy);
      const tCount = m.tiers?.length || 1;
      const topLvl = m.tiers?.[0]?.level ?? m.level;
      return `
        <button
          type="button"
          class="craft-mod-row ${taken ? "is-taken" : ""}"
          data-craft-add-scope="${scope}"
          data-craft-add-kind="${kind}"
          data-craft-add-group="${esc(m.group)}"
          ${disabled ? "disabled" : ""}
        >
          <span class="craft-mod-main">
            ${renderMetaBadge(m.metaTier)}
            <span class="craft-mod-preview">${esc(m.preview)}</span>
          </span>
          <span class="craft-mod-meta tabular">${taken ? "Added" : `T1${tCount > 1 ? `/${tCount}` : ""} &middot; iLvl ${topLvl}`}</span>
        </button>
      `;
    })
    .join("");
}

function renderSelectedModPills(
  scope: "inline" | "full",
  kind: "pre" | "suf",
  selected: SelectedCraftMod[],
  esc: (v: unknown) => string
): string {
  if (selected.length === 0) return "";
  return `<ul class="pill-mod-list">
    ${selected
      .map(
        (m, i) => `
      <li class="pill-mod-item">
        <span class="pill-mod-text">${esc(m.line.replace(/^\+/, "+"))}</span>
        <span class="pill-mod-controls">
          ${
            m.tiers.length > 1
              ? `<select class="field-select field-xs craft-tier-sel" data-tier-scope="${scope}" data-tier-kind="${kind}" data-tier-idx="${i}" aria-label="Select modifier tier">
                  ${m.tiers
                    .map(
                      (t) =>
                        `<option value="${esc(t.id)}" ${t.id === m.id ? "selected" : ""}>T${t.tier} (iLvl ${t.level})</option>`
                    )
                    .join("")}
                 </select>`
              : `<span class="small-label muted tabular">T${m.tier}</span>`
          }
          <button type="button" class="btn-rm-mod ${scope === "inline" ? "btn-inline-rm-mod" : ""}" data-kind="${kind}" data-idx="${i}" aria-label="Remove modifier">&times;</button>
        </span>
      </li>`
      )
      .join("")}
  </ul>`;
}

function renderBaseSpecsSummary(cat: CrafterCatalog, esc: (v: unknown) => string): string {
  const b = cat.selectedBase;
  if (!b) return "";
  const reqs: string[] = [`Lv ${b.reqLevel}`];
  if (b.reqStr) reqs.push(`${b.reqStr} STR`);
  if (b.reqDex) reqs.push(`${b.reqDex} DEX`);
  if (b.reqInt) reqs.push(`${b.reqInt} INT`);
  return `
    <div class="craft-base-summary">
      <span><strong>${esc(b.name)}</strong> &middot; ${reqs.join(", ")} &middot; Max ${b.socketLimit} sock</span>
      ${b.weaponStats ? `<span class="muted tabular">${esc(b.weaponStats)}</span>` : ""}
      ${b.armourStats ? `<span class="muted tabular">${esc(b.armourStats)}</span>` : ""}
      ${b.implicit ? `<span class="muted">Implicit: ${esc(b.implicit)}</span>` : ""}
    </div>
  `;
}

function formatAnointMetric(
  a: { dpsPct: number; ehpPct: number; physHitPct?: number; weakestHitPct?: number },
  sortBy: SortStat,
  fmtSignedPct: GearViewCtx["fmtSignedPct"]
): string {
  if (sortBy === "ehp") return `${fmtSignedPct(a.ehpPct)} eHP`;
  if (sortBy === "physHit") return `${fmtSignedPct(a.physHitPct ?? 0)} Phys Hit`;
  if (sortBy === "weakestHit") return `${fmtSignedPct(a.weakestHitPct ?? 0)} Weakest Hit`;
  return `${fmtSignedPct(a.dpsPct)} DPS`;
}

function renderAnointBlock(
  scope: "inline" | "full",
  cat: CrafterCatalog,
  selectedAnoint: string,
  sortBy: SortStat,
  fmtSignedPct: GearViewCtx["fmtSignedPct"],
  esc: (v: unknown) => string
): string {
  if (cat.slotName !== "Amulet") return "";
  const checked = cat.anointCheckedCount ?? 0;
  const total = cat.anointTotalCount ?? cat.anoints.length;
  const chosenObj = cat.anoints.find((a) => a.name === selectedAnoint);
  const idPrefix = scope === "inline" ? "inline-craft" : "craft";
  return `
    <div class="craft-anoint-box">
      <div class="btn-row" style="justify-content:space-between;flex-wrap:wrap;gap:6px;">
        <label class="field-label" for="${idPrefix}-anoint" style="margin:0;">Amulet Anointment</label>
        <div class="btn-row" style="gap:4px;">
          <select id="${idPrefix}-anoint-sort" class="field-select field-xs" aria-label="Sort anoints by">
            <option value="dps" ${sortBy === "dps" ? "selected" : ""}>Sort: DPS</option>
            <option value="ehp" ${sortBy === "ehp" ? "selected" : ""}>Sort: eHP</option>
            <option value="physHit" ${sortBy === "physHit" ? "selected" : ""}>Sort: Phys Hit</option>
            <option value="weakestHit" ${sortBy === "weakestHit" ? "selected" : ""}>Sort: Weakest Hit</option>
          </select>
          <button type="button" id="btn-${idPrefix}-rank-anoints" class="btn btn-xs">Rank All</button>
        </div>
      </div>
      <div class="small-label muted" style="margin:2px 0 4px;">
        ${checked > 0 ? `Checked ${checked} of ${total} anointable notables` : `${total} recipe-verified notables (click Rank All to score)`}
      </div>
      <select id="${idPrefix}-anoint" class="field-select field-xs" style="width:100%;">
        <option value="">None</option>
        ${cat.anoints
          .map(
            (a) =>
              `<option value="${esc(a.name)}" ${selectedAnoint === a.name ? "selected" : ""}>${esc(a.name)}${
                checked > 0 ? ` (${formatAnointMetric(a, sortBy, fmtSignedPct)})` : ""
              }</option>`
          )
          .join("")}
      </select>
      ${
        chosenObj && chosenObj.recipe && chosenObj.recipe.length > 0
          ? `<div class="anoint-recipe-row">
              <span class="small-label muted">Distilled Emotions:</span>
              ${chosenObj.recipe.map((em) => `<span class="badge badge-neutral">${esc(em)}</span>`).join("")}
             </div>`
          : ""
      }
    </div>
  `;
}

function renderInlineCraftPanel(ctx: GearViewCtx, selSlotName: string): string {
  const { esc, fmtSignedPct } = ctx;
  const cat = gearState.inlineCraftCatalog;
  if (gearState.inlineCraftLoading) {
    return `<p class="muted small-label">Loading PoE 2 bases, valid affixes &amp; runes for ${esc(selSlotName)}…</p>`;
  }
  if (!cat) {
    return `
      <div class="stack-gap" style="gap:8px;">
        <p class="muted small-label">Craft a replacement directly alongside your equipped ${esc(selSlotName)} — filtered strictly to modifiers that can roll on your chosen base.</p>
        <div><button type="button" id="btn-inline-craft-load" class="btn btn-xs btn-primary">Start Crafting ${esc(selSlotName)}</button></div>
      </div>
    `;
  }
  const maxSock = cat.selectedBase?.socketLimit ?? 6;
  return `
    <div class="inline-craft-box">
      <div class="inline-craft-row">
        <div style="flex:1 1 170px;min-width:0;">
          <label class="field-label" for="inline-craft-base" style="margin-top:0;">Base Item (${esc(gearState.inlineCraftFilter)})</label>
          <select id="inline-craft-base" class="field-select field-xs" style="width:100%;">
            ${cat.bases.map((b) => `<option value="${esc(b.name)}" ${gearState.inlineCraftBase === b.name ? "selected" : ""}>${esc(b.name)} (Lv${b.reqLevel})</option>`).join("")}
          </select>
        </div>
        <label class="inline-mini"><span class="small-label muted">iLvl</span><input id="inline-craft-ilvl" type="number" min="1" max="100" value="${gearState.inlineCraftItemLevel}" class="field-num" /></label>
        <label class="inline-mini"><span class="small-label muted">Qual</span><input id="inline-craft-quality" type="number" min="0" max="30" value="${gearState.inlineCraftQuality}" class="field-num" /></label>
        <label class="inline-mini"><span class="small-label muted">Sock</span><input id="inline-craft-sockets" type="number" min="0" max="${gearState.inlineCraftAllowFantasy ? 6 : maxSock}" value="${gearState.inlineCraftSockets}" class="field-num" /></label>
        <label class="inline-mini"><span class="small-label muted">Roll ${gearState.inlineCraftRollPct}%</span><input id="inline-craft-roll" type="range" min="0" max="100" value="${gearState.inlineCraftRollPct}" style="width:72px;" /></label>
      </div>
      ${renderBaseSpecsSummary(cat, esc)}

      <div class="btn-row" style="justify-content:space-between;margin:6px 0 4px;">
        ${cat.archetype ? `<span class="badge badge-neutral">${esc(cat.archetype.label)}</span>` : `<span></span>`}
        <label class="checkbox-inline small-label" title="Allow mods outside this base's normal PoE 2 pool">
          <input id="inline-craft-fantasy" type="checkbox" ${gearState.inlineCraftAllowFantasy ? "checked" : ""} />
          <span>Fantasy / Theorycraft Mods</span>
        </label>
      </div>

      <div class="inline-craft-affixes">
        <div>
          <label class="field-label" for="inline-craft-prefix-search">Prefixes (${gearState.inlineCraftPrefixes.length}/3 &middot; ${cat.prefixes.length} valid)</label>
          <input id="inline-craft-prefix-search" type="search" class="field-input field-xs craft-search-input" value="${esc(gearState.inlineCraftPrefixSearch)}" placeholder="Type to search prefixes…" autocorrect="off" autocapitalize="none" spellcheck="false" />
          <div id="inline-craft-prefix-list" class="craft-search-list">
            ${renderCraftModRows("inline", "pre", cat.prefixes, gearState.inlineCraftPrefixes, gearState.inlineCraftPrefixSearch, gearState.inlineCraftAllowFantasy, esc)}
          </div>
          ${renderSelectedModPills("inline", "pre", gearState.inlineCraftPrefixes, esc)}
        </div>
        <div>
          <label class="field-label" for="inline-craft-suffix-search">Suffixes (${gearState.inlineCraftSuffixes.length}/3 &middot; ${cat.suffixes.length} valid)</label>
          <input id="inline-craft-suffix-search" type="search" class="field-input field-xs craft-search-input" value="${esc(gearState.inlineCraftSuffixSearch)}" placeholder="Type to search suffixes…" autocorrect="off" autocapitalize="none" spellcheck="false" />
          <div id="inline-craft-suffix-list" class="craft-search-list">
            ${renderCraftModRows("inline", "suf", cat.suffixes, gearState.inlineCraftSuffixes, gearState.inlineCraftSuffixSearch, gearState.inlineCraftAllowFantasy, esc)}
          </div>
          ${renderSelectedModPills("inline", "suf", gearState.inlineCraftSuffixes, esc)}
        </div>
      </div>

      <div class="inline-craft-row" style="margin-top:6px;">
        ${
          cat.runes.length > 0
            ? `<div style="flex:1 1 160px;min-width:0;">
                 <label class="field-label" for="inline-craft-rune" style="margin-top:0;">Socketed Rune / Soul Core (${cat.runes.length})</label>
                 <select id="inline-craft-rune" class="field-select field-xs" style="width:100%;">
                   <option value="">None</option>
                   ${cat.runes.map((r) => `<option value="${esc(r.line)}" ${gearState.inlineCraftRuneLine === r.line ? "selected" : ""}>${esc(r.name)}: ${esc(r.line)}</option>`).join("")}
                 </select>
               </div>`
            : ""
        }
        ${renderAnointBlock("inline", cat, gearState.inlineCraftAnoint, gearState.inlineCraftAnointSort, fmtSignedPct, esc)}
      </div>

      <div class="btn-row" style="margin-top:8px;justify-content:space-between;">
        <button type="button" id="btn-inline-craft-compare" class="btn btn-xs btn-primary">Update Comparison</button>
        <button type="button" id="btn-inline-craft-reset" class="btn btn-xs">Reset Affixes</button>
      </div>
    </div>
  `;
}

/** What each line of an item gives this build. A line PoB sees no DPS or survival in is said so, not hidden. */
function renderModValues(title: string, rows: ModValue[] | undefined, ctx: GearViewCtx): string {
  if (!rows || rows.length === 0) return "";
  const { esc, fmtSignedPct, deltaClass } = ctx;
  const none = (n: number) => Math.abs(n) < 0.05;
  const cell = (n: number) => `<td class="num tabular ${none(n) ? "muted" : deltaClass(n)}">${none(n) ? "0" : fmtSignedPct(n)}</td>`;
  return `<div class="table-wrap mod-values" tabindex="0" role="region" aria-label="${esc(title)}">
    <table class="data-table">
      <thead><tr><th scope="col">${esc(title)}</th><th scope="col" class="num">DPS</th><th scope="col" class="num">eHP</th></tr></thead>
      <tbody>${rows
        .map(
          (r) =>
            `<tr><td class="${none(r.dpsPct) && none(r.ehpPct) ? "muted" : ""}">${esc(r.line)}${none(r.dpsPct) && none(r.ehpPct) ? ` <span class="badge badge-neutral" title="PoB sees no DPS or eHP from this line. It can still have another use.">No DPS or eHP</span>` : ""}</td>${cell(r.dpsPct)}${cell(r.ehpPct)}</tr>`
        )
        .join("")}</tbody>
    </table>
  </div>`;
}

const LEVEL_STAT: Record<string, string> = { melee: "explicit.stat_9187492", projectile: "explicit.stat_1202301673" };

/** Weapon DPS leaves out skill levels, leech and the like, so the floor depends on what else the item has. */
function renderWeaponTarget(ctx: GearViewCtx, sugg: TradeSlotSuggestion): string {
  const { esc, fmtInt } = ctx;
  const targets = sugg.weaponTargets || [];
  if (targets.length === 0) return "";
  const cur = targets.find((t) => t.levels === gearState.tradeSkillLevels) || targets[0];
  const own = ctx.snapshot.gear?.find((g) => g.slotName === ctx.selectedSlot)?.name || "your weapon";
  return `<div class="weapon-target">
    <label class="small-label">Skill levels on the item
      <select id="trade-skill-levels" class="field-select field-xs">
        ${targets.map((t) => `<option value="${t.levels}" ${t === cur ? "selected" : ""}>${t.levels ? `+${t.levels} or more to ${t.word} skills` : "None"}</option>`).join("")}
      </select>
    </label>
    <p class="small-label" style="margin:0;">A rare ${cur.levels ? `with +${cur.levels} ${cur.word} skill levels` : "without skill levels"} needs about <strong>${fmtInt(cur.weaponDps)} weapon DPS</strong> to equal ${esc(own)} on this build. Other lines on the rare can lower that.</p>
    ${(sugg.weaponMods || []).length ? `<details><summary class="small-label">What each line of ${esc(own)} gives you</summary>${renderModValues("How much higher you are with this line", sugg.weaponMods, ctx)}</details>` : ""}
  </div>`;
}

function renderGuidedTradeCard(ctx: GearViewCtx, selSlotName: string): string {
  const { esc, fmtSignedPct, deltaClass } = ctx;
  const sugg = gearState.tradeSuggest;
  const isWeapon = selSlotName.startsWith("Weapon 1");
  const showLeaguePrompt = Boolean(sugg && !sugg.leagueKnown && !gearState.tradeLeagueEdited);
  const leagueVal = gearState.tradeLeagueEdited
    ? gearState.tradeLeague
    : sugg?.leagueKnown
      ? sugg.league
      : ctx.defaultLeague || gearState.tradeLeague || "";

  const prefixes = (sugg?.suggestions || []).filter((x) => x.affixType === "Prefix");
  const suffixes = (sugg?.suggestions || []).filter((x) => x.affixType !== "Prefix");

  const renderSuggestRow = (st: NonNullable<TradeSlotSuggestion["suggestions"]>[number]) => {
    const cur = gearState.tradeFilterStates[st.id] || { state: st.defaultState, min: "" };
    return `
      <div class="trade-chip-row is-${cur.state}">
        <div class="trade-chip-info">
          <div class="trade-chip-title">
            ${renderMetaBadge(st.metaTag)}
            <span>${esc(st.label)}</span>
            ${
              st.onCurrent
                ? `<span class="badge badge-neutral" title="${esc(st.currentLine)}">On Current</span>`
                : `<span class="badge badge-accent">Not on Yours</span>`
            }
            ${Math.abs(st.dpsPct) < 0.05 && Math.abs(st.ehpPct) < 0.05 ? `<span class="badge badge-neutral">No DPS or eHP</span>` : ""}
          </div>
          <div class="small-label muted tabular">
            DPS <span class="${deltaClass(st.dpsPct)}">${fmtSignedPct(st.dpsPct)}</span> &middot;
            eHP <span class="${deltaClass(st.ehpPct)}">${fmtSignedPct(st.ehpPct)}</span> &middot;
            Weight ${st.weight.toFixed(2)}
          </div>
        </div>
        <div class="trade-chip-actions">
          <div class="trade-state-group" role="group" aria-label="Filter mode for ${esc(st.label)}">
            <button type="button" class="trade-state-pill ${cur.state === "weight" ? "active" : ""}" data-tf-id="${esc(st.id)}" data-tf-state="weight">Weight</button>
            <button type="button" class="trade-state-pill ${cur.state === "require" ? "active" : ""}" data-tf-id="${esc(st.id)}" data-tf-state="require">Require</button>
            <button type="button" class="trade-state-pill ${cur.state === "off" ? "active" : ""}" data-tf-id="${esc(st.id)}" data-tf-state="off">Off</button>
          </div>
          ${
            cur.state === "require"
              ? `<input type="number" min="1" class="field-num trade-min-inp" data-tf-min="${esc(st.id)}" value="${esc(cur.min)}" placeholder="min" aria-label="Minimum value for ${esc(st.label)}" />`
              : ""
          }
        </div>
      </div>
    `;
  };

  return `
    <article class="card" id="guided-trade-card">
      <div class="panel-header-row" style="margin-bottom:6px;gap:8px;flex-wrap:wrap;">
        <div>
          <h4 style="margin:0;">Guided PoE 2 Trade Upgrade Finder (${esc(selSlotName)})</h4>
          <p class="small-label muted" style="margin:2px 0 0;">Build-aware &amp; slot-valid filters only — pick which affixes to weight or require, then copy any listing back into <strong>Compare Replacement</strong> above.</p>
        </div>
        ${sugg?.archetype ? `<span class="badge badge-neutral">${esc(sugg.archetype.label)}</span>` : ""}
      </div>

      ${
        sugg?.unsupported
          ? `<p class="muted small-label" style="margin:8px 0;">${esc(sugg.unsupportedReason || "Weighted search is not used for this slot.")}</p>`
          : `
        <div class="trade-controls-row">
          <select id="trade-mode" class="field-select field-xs" aria-label="Upgrade priority">
            <option value="dps" ${gearState.tradeMode === "dps" ? "selected" : ""}>Priority: DPS</option>
            <option value="balanced" ${gearState.tradeMode === "balanced" ? "selected" : ""}>Priority: Balanced</option>
            <option value="ehp" ${gearState.tradeMode === "ehp" ? "selected" : ""}>Priority: Survivability</option>
            <option value="physHit" ${gearState.tradeMode === "physHit" ? "selected" : ""}>Priority: Biggest Phys Hit</option>
            <option value="weakestHit" ${gearState.tradeMode === "weakestHit" ? "selected" : ""}>Priority: Weakest Max Hit</option>
          </select>
          <select id="trade-filter-mode" class="field-select field-xs" aria-label="Search strategy">
            <option value="weighted" ${gearState.tradeFilterMode === "weighted" ? "selected" : ""}>App-Weighted + Floors</option>
            <option value="manual" ${gearState.tradeFilterMode === "manual" ? "selected" : ""}>My Selected Filters Only</option>
          </select>
          <select id="trade-status" class="field-select field-xs" aria-label="Listing Availability">
            <option value="securable" ${gearState.tradeStatus === "securable" ? "selected" : ""}>Instant Buyout</option>
            <option value="online" ${gearState.tradeStatus === "online" ? "selected" : ""}>Online</option>
            <option value="any" ${gearState.tradeStatus === "any" ? "selected" : ""}>Any</option>
          </select>
          ${leagueSelect("trade-league", leagueVal, esc, showLeaguePrompt ? `title="Check that this is your league"` : "")}
          <input id="trade-max-price" type="number" min="0" class="field-input field-xs" value="${esc(gearState.tradeMaxPrice)}" placeholder="Max price" style="width:88px;" />
          <select id="trade-currency" class="field-select field-xs">
            <option value="divine" ${gearState.tradeCurrency === "divine" ? "selected" : ""}>divine</option>
            <option value="exalted" ${gearState.tradeCurrency === "exalted" ? "selected" : ""}>exalted</option>
            <option value="chaos" ${gearState.tradeCurrency === "chaos" ? "selected" : ""}>chaos</option>
          </select>
          <button type="button" id="btn-trade-gen" class="btn btn-xs btn-primary">${gearState.tradeLoading ? "Building…" : "Build PoE 2 Trade Link"}</button>
          <button type="button" id="btn-trade-similar" class="btn btn-xs">Buy Similar</button>
        </div>
        ${showLeaguePrompt ? `<p class="small-label text-warn" style="margin:4px 0 0;">Your build does not say which league it is in. Check the league above before you search.</p>` : ""}

        ${isWeapon && sugg ? renderWeaponTarget(ctx, sugg) : ""}
        ${sugg?.defenceNote ? `<p class="small-label muted" style="margin:6px 0 0;">${esc(sugg.defenceNote)}</p>` : ""}
        <div class="trade-floors-row">
          ${
            isWeapon
              ? `<label class="checkbox-inline small-label" title="The weapon DPS a rare needs to equal your weapon on this build">
                   <input id="trade-min-wdps-on" type="checkbox" ${gearState.tradeMinWeaponDpsEnabled ? "checked" : ""} />
                   <span>Min Weapon DPS</span>
                 </label>
                 <input id="trade-min-wdps" type="number" min="0" class="field-num" style="width:74px;" value="${esc(gearState.tradeMinWeaponDps)}" placeholder="e.g. 520" />`
              : ""
          }
          <label class="checkbox-inline small-label">
            <input id="trade-max-reqlvl-on" type="checkbox" ${gearState.tradeMaxReqLevelEnabled ? "checked" : ""} />
            <span>Max Req Lv</span>
          </label>
          <input id="trade-max-reqlvl" type="number" min="1" max="100" class="field-num" style="width:56px;" value="${esc(gearState.tradeMaxReqLevel)}" />
          <select id="trade-base-type" class="field-select field-xs" aria-label="Filter by base type">
            <option value="">Any Base Type</option>
            ${(sugg?.baseOptions || []).map((bn) => `<option value="${esc(bn)}" ${gearState.tradeBaseType === bn ? "selected" : ""}>${esc(bn)}</option>`).join("")}
          </select>
          <div class="btn-row" style="gap:3px;" role="group" aria-label="Minimum item level">
            ${(sugg?.ilvlPresets || [0, 75, 79, 82])
              .map(
                (il) =>
                  `<button type="button" class="btn btn-xs ${gearState.tradeMinIlvl === il ? "btn-primary" : ""}" data-trade-ilvl="${il}">${il === 0 ? "Any iLvl" : `${il}+`}</button>`
              )
              .join("")}
          </div>
          <label class="checkbox-inline small-label" title="Add required resistance floors so replacing this slot won't uncap Fire, Cold, or Lightning">
            <input id="trade-keep-res" type="checkbox" ${gearState.tradeKeepResistsCapped ? "checked" : ""} />
            <span>Keep Resists Capped${sugg && sugg.resistDeficits.length > 0 ? ` (${sugg.resistDeficits.length})` : ""}</span>
          </label>
          <label class="checkbox-inline small-label" title="Require enough Spirit to keep unreserved Spirit >= 0">
            <input id="trade-keep-spirit" type="checkbox" ${gearState.tradeKeepSpiritNonNegative ? "checked" : ""} />
            <span>Keep Free Spirit &ge; 0${sugg && sugg.spiritNeeded > 0 ? ` (+${sugg.spiritNeeded})` : ""}</span>
          </label>
        </div>

        ${
          gearState.tradeSuggestLoading
            ? `<p class="muted small-label" style="margin:8px 0;">Analyzing slot-valid PoE 2 modifiers for ${esc(selSlotName)}…</p>`
            : sugg && sugg.suggestions.length > 0
              ? `<div class="trade-chip-columns">
                  <div>
                    <div class="small-label muted" style="font-weight:600;margin-bottom:4px;">Suggested Prefixes (${prefixes.length})</div>
                    <div class="trade-chip-grid">${prefixes.map(renderSuggestRow).join("") || `<span class="small-label muted">No prefix suggestions</span>`}</div>
                  </div>
                  <div>
                    <div class="small-label muted" style="font-weight:600;margin-bottom:4px;">Suggested Suffixes (${suffixes.length})</div>
                    <div class="trade-chip-grid">${suffixes.map(renderSuggestRow).join("") || `<span class="small-label muted">No suffix suggestions</span>`}</div>
                  </div>
                 </div>`
              : `<div class="btn-row" style="margin-top:8px;"><button type="button" id="btn-trade-reload-suggest" class="btn btn-xs">Analyze Slot Modifiers</button></div>`
        }
      `
      }
      ${gearState.tradeErr ? `<p class="warn-strip" style="margin-top:8px;">${esc(gearState.tradeErr)}</p>` : ""}
      ${
        gearState.tradeResult
          ? `
        <div class="trade-result-box" id="trade-result-box">
          <div class="btn-row" style="justify-content:space-between;margin-bottom:6px;flex-wrap:wrap;">
            <div class="btn-row">
              <strong>${
                gearState.tradeResult.mode === "similar"
                  ? "Similar Items Search Ready"
                  : gearState.tradeResult.filterMode === "manual"
                    ? "Selected Filters Search Ready"
                    : "Weighted Search Ready"
              } (${esc(gearState.tradeResult.slotName)})</strong>
              ${gearState.tradeResult.category ? `<span class="badge badge-neutral">${esc(gearState.tradeResult.category)}</span>` : ""}
              ${gearState.tradeResult.floors?.minWeaponDps ? `<span class="badge badge-accent">DPS &ge; ${gearState.tradeResult.floors.minWeaponDps}</span>` : ""}
              ${gearState.tradeResult.floors?.maxReqLevel ? `<span class="badge badge-neutral">Req Lv &le; ${gearState.tradeResult.floors.maxReqLevel}</span>` : ""}
            </div>
            <div class="btn-row">
              <button type="button" id="btn-trade-copy" class="btn btn-xs">Copy Link</button>
              <button type="button" id="btn-trade-open" class="btn btn-xs btn-primary">Open Trade2 &nearr;</button>
            </div>
          </div>
          ${
            gearState.tradeResult.weights.length === 0 && (gearState.tradeResult.requiredFilters?.length || 0) === 0
              ? `<p class="small-label muted" style="margin:4px 0">No stat filters selected yet. Mark at least one Prefix/Suffix as <strong>Weight</strong> or <strong>Require</strong>.</p>`
              : `<div class="table-wrap" tabindex="0" role="region" aria-label="Trade stat weights">
                  <table class="data-table">
                    <thead><tr><th scope="col">${gearState.tradeResult.mode === "similar" ? "Matched Affix" : "Stat"}</th><th scope="col" class="num">${gearState.tradeResult.mode === "similar" ? "Min" : "Weight / Min"}</th>${gearState.tradeResult.mode === "similar" ? "" : `<th scope="col" class="num">DPS %</th><th scope="col" class="num">eHP %</th>`}</tr></thead>
                    <tbody>
                      ${(gearState.tradeResult.requiredFilters || [])
                        .map(
                          (rf) =>
                            `<tr><td>${esc(rf.label)} <span class="badge badge-accent">Req</span></td><td class="num tabular">${rf.min ? `&ge; ${rf.min}` : "Any"}</td>${gearState.tradeResult!.mode === "similar" ? "" : `<td class="num muted">&mdash;</td><td class="num muted">&mdash;</td>`}</tr>`
                        )
                        .join("")}
                      ${gearState.tradeResult.weights
                        .map((w) =>
                          gearState.tradeResult!.mode === "similar"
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
    gearState.inlineCraftPrefixSearch = "";
    gearState.inlineCraftSuffixSearch = "";
    gearState.inlineCraftRuneLine = "";
    gearState.inlineCraftAnoint = "";
    gearState.inlineCraftCorruption = "";
    gearState.tradeBaseType = "";
    gearState.tradeSuggest = null;
    gearState.tradeSuggestKey = "";
    gearState.tradeFilterStates = {};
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
      <div class="card gear-slots-card">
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
                ${!sel?.empty ? `<span class="badge badge-muted">${esc(sel?.rarity || "ITEM")}</span>` : ""}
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
                    ${gearState.candText.trim() ? `<button type="button" id="btn-cand-clear" class="btn btn-xs">Clear</button>` : ""}
                  </div>
                  <label for="slot-cand-text" class="visually-hidden">Paste PoE 2 item or marketplace stat lines</label>
                  <textarea id="slot-cand-text" class="field-textarea cand-textarea" rows="6" placeholder="Paste PoE 2 item (Ctrl+C), Trade2 Copy Item, OR bare marketplace stat lines:&#10;+130 to maximum Life&#10;+42% to Cold Resistance&#10;+35% to Chaos Resistance">${esc(gearState.candText)}</textarea>
                  <div class="btn-row" style="justify-content:space-between;">
                    <button type="button" id="btn-cand-compare" class="btn btn-xs btn-primary">${gearState.slotPreviewLoading ? "Comparing…" : "Compare vs. Equipped"}</button>
                    <span class="small-label muted">Auto-compares on paste or edit</span>
                  </div>
                </div>
              </div>

              <div role="tabpanel" aria-labelledby="cand-tab-craft" ${gearState.candMode === "craft" ? "" : "hidden"}>
                <div class="cand-panel-inner">${renderInlineCraftPanel(ctx, selSlotName)}</div>
              </div>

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

              <div role="tabpanel" aria-labelledby="cand-tab-unique" ${gearState.candMode === "unique" ? "" : "hidden"}>
                <div class="cand-panel-inner">
                  <div class="btn-row" style="flex-wrap:wrap;gap:6px;">
                    <input id="inline-uniq-search" type="search" class="field-input field-xs" style="flex:1;min-width:120px;" value="${esc(gearState.inlineUniqSearch)}" placeholder="Filter ${esc(selSlotName)} uniques…" />
                    <select id="inline-uniq-sort" class="field-select field-xs" aria-label="Sort uniques by">
                      <option value="dps" ${gearState.inlineUniqSortBy === "dps" ? "selected" : ""}>DPS</option>
                      <option value="ehp" ${gearState.inlineUniqSortBy === "ehp" ? "selected" : ""}>eHP</option>
                      <option value="physHit" ${gearState.inlineUniqSortBy === "physHit" ? "selected" : ""}>Phys Hit</option>
                      <option value="weakestHit" ${gearState.inlineUniqSortBy === "weakestHit" ? "selected" : ""}>Weakest Hit</option>
                    </select>
                    <button type="button" id="btn-inline-uniq-search" class="btn btn-xs btn-primary">${gearState.inlineUniqLoading ? "Ranking…" : "Rank Uniques"}</button>
                  </div>
                  ${
                    gearState.inlineUniqLoading
                      ? `<p class="muted small-label">Ranking all PoE 2 uniques for ${esc(selSlotName)}…</p>`
                      : !gearState.inlineUniqResult
                        ? `<p class="muted small-label">Click <strong>Rank Uniques</strong> to score every matching PoE 2 unique for ${esc(selSlotName)}.</p>`
                        : gearState.inlineUniqResult.uniques.length === 0
                          ? `<p class="muted small-label">No matching uniques found for ${esc(selSlotName)}.</p>`
                          : `<div class="small-label muted" style="margin:4px 0;">Checked ${gearState.inlineUniqResult.checkedCount ?? gearState.inlineUniqResult.totalScanned} of ${gearState.inlineUniqResult.totalMatches ?? gearState.inlineUniqResult.totalScanned} matching uniques</div>
                             <div class="cand-sublist">
                              ${gearState.inlineUniqResult.uniques
                                .slice(0, 12)
                                .map(
                                  (u, idx) => `
                                  <div class="cand-subrow">
                                    <div style="min-width:0;">
                                      <strong class="rarity-unique">${esc(u.name)}</strong>
                                      ${u.variants && u.variants.length > 1 ? `<span class="badge badge-neutral" title="Current variant shown">v${u.selectedVariant ?? u.variants.length}/${u.variants.length}</span>` : ""}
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

          <div id="slot-compare-verdict-mount">${renderVerdictPanel(ctx, sel)}</div>
        </article>

        ${renderGuidedTradeCard(ctx, selSlotName)}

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
  const checked = r?.checkedCount ?? r?.totalScanned ?? 0;
  const total = r?.totalMatches ?? r?.totalScanned ?? 0;
  return `
    <article class="card">
      <div class="trade-controls-row" style="margin-bottom:10px;flex-wrap:wrap;">
        <select id="uniq-slot" class="field-select field-xs" aria-label="Filter Unique Items by Type or Slot">
          ${renderGroupedFilterOptions(gearState.uniqSlot, esc, true)}
        </select>
        <input id="uniq-search" type="search" value="${esc(gearState.uniqSearch)}" placeholder="Search 500+ PoE 2 uniques (e.g. Ingenuity, Astramentis)..." class="field-input" style="flex:1;min-width:190px;" />
        <select id="uniq-sort" class="field-select field-xs" aria-label="Rank uniques by">
          <option value="dps" ${gearState.uniqSortBy === "dps" ? "selected" : ""}>Sort: Combined DPS</option>
          <option value="ehp" ${gearState.uniqSortBy === "ehp" ? "selected" : ""}>Sort: Total eHP</option>
          <option value="physHit" ${gearState.uniqSortBy === "physHit" ? "selected" : ""}>Sort: Biggest Phys Hit</option>
          <option value="weakestHit" ${gearState.uniqSortBy === "weakestHit" ? "selected" : ""}>Sort: Weakest Max Hit</option>
        </select>
        <label class="checkbox-inline small-label">
          <input id="uniq-show-all-weapons" type="checkbox" ${gearState.uniqShowAllWeapons ? "checked" : ""} />
          <span>Show all weapon types</span>
        </label>
        <label class="inline-mini"><span class="small-label muted">Roll ${gearState.uniqRollPct}%</span>
          <input id="uniq-roll" type="range" min="0" max="100" value="${gearState.uniqRollPct}" />
        </label>
        <button type="button" id="btn-uniq-search" class="btn btn-sm btn-primary">${gearState.uniqLoading ? "Ranking…" : "Search & Rank"}</button>
      </div>
      ${
        gearState.uniqLoading
          ? `<p class="muted">Evaluating all matching PoE 2 uniques against your active build…</p>`
          : !r
            ? `<p class="muted">Choose any specific weapon type (1H Mace, 2H Mace, Bow, Crossbow, Wand, Shield, etc.) or slot above and click <strong>Search &amp; Rank</strong>.</p>`
            : `
            <p class="small-label muted" style="margin-bottom:8px;">Checked ${checked} of ${total} matching uniques at ${r.rollPct}% rolls (showing top ${r.uniques.length}). Current patch versions shown by default.</p>
            <div class="table-wrap" tabindex="0" role="region" aria-label="Ranked PoE 2 unique items">
              <table class="data-table">
                <thead><tr><th scope="col">Unique</th><th scope="col">Slot</th><th scope="col" class="num">DPS &Delta;</th><th scope="col" class="num">eHP &Delta;</th><th scope="col" class="num">Phys Hit</th><th scope="col">Actions</th></tr></thead>
                <tbody>
                  ${r.uniques
                    .map(
                      (u, idx) => `
                    <tr>
                      <td>
                        <div class="btn-row" style="gap:6px;flex-wrap:wrap;">
                          <strong class="rarity-unique">${esc(u.name)}</strong>
                          ${
                            u.variants && u.variants.length > 1
                              ? `<select class="field-select field-xs uniq-variant-sel" data-idx="${idx}" aria-label="Select version of ${esc(u.name)}">
                                  ${u.variants
                                    .map(
                                      (vl, vi) =>
                                        `<option value="${vi + 1}" ${(u.selectedVariant ?? u.variants!.length) === vi + 1 ? "selected" : ""}>${esc(vl)}</option>`
                                    )
                                    .join("")}
                                 </select>`
                              : ""
                          }
                        </div>
                        <div class="small-label muted">${esc(u.baseName)}</div>
                      </td>
                      <td>${esc(u.slotName)}</td>
                      <td class="num tabular ${deltaClass(u.dpsPct)}">${fmtSignedPct(u.dpsPct)}</td>
                      <td class="num tabular ${deltaClass(u.ehpPct)}">${fmtSignedPct(u.ehpPct)}</td>
                      <td class="num tabular ${deltaClass(u.physHitPct ?? 0)}">${fmtSignedPct(u.physHitPct ?? 0)}</td>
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
  const maxSock = cat?.selectedBase?.socketLimit ?? 6;
  return `
    <article class="card">
      <div class="panel-header-row" style="margin-bottom:10px;gap:8px;flex-wrap:wrap;">
        <div>
          <h3>3-Step Visual Item Crafter</h3>
          <p class="small-label muted">Filtered strictly to modifiers that can legally roll on your chosen base &amp; item level. Type to search prefixes/suffixes instantly.</p>
        </div>
        <div class="btn-row" style="flex-wrap:wrap;">
          <select id="craft-slot" class="field-select field-xs" aria-label="Select Item Type to Craft">
            ${renderGroupedFilterOptions(gearState.craftSlot, esc, false)}
          </select>
          <label class="checkbox-inline small-label" title="Override PoE 2 base-tag, socket, and mod-limit rules">
            <input id="craft-fantasy" type="checkbox" ${gearState.craftAllowFantasy ? "checked" : ""} />
            <span>Fantasy / Theorycraft Mods</span>
          </label>
        </div>
      </div>

      ${
        gearState.craftLoading
          ? `<p class="muted">Loading valid PoE 2 bases, affixes, runes &amp; anointments…</p>`
          : !cat
            ? `<p class="muted">Preparing item crafter catalog…</p>`
            : `
          ${gearState.craftAllowFantasy ? `<p class="warn-strip" style="margin-bottom:10px;"><strong>Fantasy Mode Active:</strong> Item legality rules are disabled for theorycrafting. Items built in this mode may not exist in Path of Exile 2.</p>` : ""}
          <div class="crafter-grid">
            <div class="crafter-step">
              <h4>1. Base &amp; Quality</h4>
              <label class="field-label" for="craft-name">Item Name</label>
              <input id="craft-name" type="text" class="field-input field-xs" value="${esc(gearState.craftName)}" />
              <label class="field-label" for="craft-base">Base Item</label>
              <select id="craft-base" class="field-select field-xs">
                ${cat.bases.map((b) => `<option value="${esc(b.name)}" ${gearState.craftBase === b.name ? "selected" : ""}>${esc(b.name)} (Lv${b.reqLevel})</option>`).join("")}
              </select>
              ${renderBaseSpecsSummary(cat, esc)}
              <div class="btn-row" style="margin-top:8px;flex-wrap:wrap;">
                <label class="inline-mini"><span class="small-label muted">iLvl</span><input id="craft-ilvl" type="number" min="1" max="100" value="${gearState.craftItemLevel}" class="field-num" /></label>
                <label class="inline-mini"><span class="small-label muted">Quality</span><input id="craft-quality" type="number" min="0" max="30" value="${gearState.craftQuality}" class="field-num" /></label>
                <label class="inline-mini"><span class="small-label muted">Sockets</span><input id="craft-sockets" type="number" min="0" max="${gearState.craftAllowFantasy ? 6 : maxSock}" value="${gearState.craftSockets}" class="field-num" /></label>
                <label class="inline-mini"><span class="small-label muted">Roll ${gearState.craftRollPct}%</span><input id="craft-roll" type="range" min="0" max="100" value="${gearState.craftRollPct}" style="width:90px;" /></label>
              </div>
              ${cat.archetype ? `<div style="margin-top:8px;"><span class="badge badge-neutral">Meta Hints: ${esc(cat.archetype.label)}</span></div>` : ""}
            </div>

            <div class="crafter-step">
              <h4>2. Prefixes &amp; Suffixes (up to 3 + 3)</h4>
              <label class="field-label" for="craft-prefix-search">Prefixes (${gearState.craftPrefixes.length}/3 &middot; ${cat.prefixes.length} valid for base)</label>
              <input id="craft-prefix-search" type="search" class="field-input field-xs craft-search-input" value="${esc(gearState.craftPrefixSearch)}" placeholder="Type to search prefixes (e.g. Physical, Life, Movement)…" autocorrect="off" autocapitalize="none" spellcheck="false" />
              <div id="craft-prefix-list" class="craft-search-list">
                ${renderCraftModRows("full", "pre", cat.prefixes, gearState.craftPrefixes, gearState.craftPrefixSearch, gearState.craftAllowFantasy, esc)}
              </div>
              ${renderSelectedModPills("full", "pre", gearState.craftPrefixes, esc)}

              <label class="field-label" for="craft-suffix-search" style="margin-top:10px;">Suffixes (${gearState.craftSuffixes.length}/3 &middot; ${cat.suffixes.length} valid for base)</label>
              <input id="craft-suffix-search" type="search" class="field-input field-xs craft-search-input" value="${esc(gearState.craftSuffixSearch)}" placeholder="Type to search suffixes (e.g. Resistance, Attack Speed, Strength)…" autocorrect="off" autocapitalize="none" spellcheck="false" />
              <div id="craft-suffix-list" class="craft-search-list">
                ${renderCraftModRows("full", "suf", cat.suffixes, gearState.craftSuffixes, gearState.craftSuffixSearch, gearState.craftAllowFantasy, esc)}
              </div>
              ${renderSelectedModPills("full", "suf", gearState.craftSuffixes, esc)}
            </div>

            <div class="crafter-step">
              <h4>3. Runes, Anoint &amp; Corruption</h4>
              ${
                cat.runes.length > 0
                  ? `<label class="field-label" for="craft-rune">Rune / Soul Core (${cat.runes.length} valid)</label>
                     <select id="craft-rune" class="field-select field-xs">
                       <option value="">None</option>
                       ${cat.runes.map((r) => `<option value="${esc(r.line)}" ${gearState.craftRuneLine === r.line ? "selected" : ""}>${esc(r.name)}: ${esc(r.line)}</option>`).join("")}
                     </select>`
                  : ""
              }
              ${renderAnointBlock("full", cat, gearState.craftAnoint, gearState.craftAnointSort, fmtSignedPct, esc)}
              <label class="field-label" for="craft-corruption" style="margin-top:8px;">Corruption Implicit (${cat.corruptions.length} valid)</label>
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
      const broken = (res.data.reqWarnings?.length ?? 0) > 0;
      playVerdict(!broken && (res.data.deltas.dpsDiff > 0 || (res.data.deltas.ehpDiff > 0 && res.data.deltas.dpsDiff >= 0)));
    }
  } catch (e) {
    gearState.slotPreview = null;
    gearState.slotPreviewErr = (e as Error).message;
  } finally {
    gearState.slotPreviewLoading = false;
    if (opts.preserveTextareaFocus) mountVerdictOnly(ctx);
    else ctx.rerender();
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

async function loadInlineCraftCatalog(ctx: GearViewCtx, opts: { rankAnoints?: boolean; keepBase?: boolean } = {}): Promise<void> {
  const filter = resolveCraftFilterFromSlot(ctx.selectedSlot, ctx.snapshot.gear);
  gearState.inlineCraftFilter = filter;
  gearState.inlineCraftLoading = true;
  gearState.slotPreviewErr = "";
  ctx.rerender();
  try {
    const equipped = ctx.snapshot.gear.find((g) => g.slotName === ctx.selectedSlot);
    const reqBase = opts.keepBase ? gearState.inlineCraftBase : (equipped && !equipped.empty ? equipped.baseName : gearState.inlineCraftBase);
    const cat = await api.crafterCatalog({
      slotName: filter,
      baseName: reqBase || undefined,
      itemLevel: gearState.inlineCraftItemLevel,
      allowFantasy: gearState.inlineCraftAllowFantasy,
      rankAnoints: opts.rankAnoints ?? false,
      anointSortBy: gearState.inlineCraftAnointSort,
    });
    gearState.inlineCraftCatalog = cat;
    gearState.inlineCraftBase = cat.selectedBase?.name || cat.bases[0]?.name || "";
    gearState.inlineCraftPrefixes = pruneInvalidMods(gearState.inlineCraftPrefixes, cat.prefixes);
    gearState.inlineCraftSuffixes = pruneInvalidMods(gearState.inlineCraftSuffixes, cat.suffixes);
    if (!gearState.inlineCraftAllowFantasy && cat.selectedBase) {
      gearState.inlineCraftSockets = Math.min(gearState.inlineCraftSockets, cat.selectedBase.socketLimit);
    }
  } catch (e) {
    gearState.slotPreviewErr = (e as Error).message;
  } finally {
    gearState.inlineCraftLoading = false;
    ctx.rerender();
    if (gearState.inlineCraftBase && !opts.rankAnoints) {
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
      itemLevel: gearState.inlineCraftItemLevel,
      allowFantasy: gearState.inlineCraftAllowFantasy,
      quality: gearState.inlineCraftQuality,
      sockets: Math.max(gearState.inlineCraftSockets, gearState.inlineCraftRuneLine ? 1 : 0),
      rollPct: gearState.inlineCraftRollPct,
      prefixes: gearState.inlineCraftPrefixes.map((m) => m.line),
      suffixes: gearState.inlineCraftSuffixes.map((m) => m.line),
      prefixIds: gearState.inlineCraftPrefixes.map((m) => m.id),
      suffixIds: gearState.inlineCraftSuffixes.map((m) => m.id),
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
  gearState.inlineUniqSearch = (document.getElementById("inline-uniq-search") as HTMLInputElement | null)?.value.trim() ?? gearState.inlineUniqSearch;
  gearState.inlineUniqLoading = true;
  ctx.rerender();
  try {
    gearState.inlineUniqResult = await api.searchUniquesRanked({
      slotName: filter,
      search: gearState.inlineUniqSearch,
      rollPct: 75,
      sortBy: gearState.inlineUniqSortBy,
      showAllWeapons: gearState.inlineUniqShowAllWeapons,
      limit: 16,
    });
  } catch (e) {
    ctx.showToast((e as Error).message);
  } finally {
    gearState.inlineUniqLoading = false;
    ctx.rerender();
  }
}

async function loadCrafterCatalog(ctx: GearViewCtx, rankAnoints = false, keepBase = false): Promise<void> {
  gearState.craftLoading = true;
  gearState.craftErr = "";
  gearState.craftRankAnoints = rankAnoints;
  ctx.rerender();
  try {
    const cat = await api.crafterCatalog({
      slotName: gearState.craftSlot,
      baseName: keepBase ? gearState.craftBase || undefined : undefined,
      itemLevel: gearState.craftItemLevel,
      allowFantasy: gearState.craftAllowFantasy,
      rankAnoints,
      anointSortBy: gearState.craftAnointSort,
    });
    gearState.craftCatalog = cat;
    gearState.craftBase = cat.selectedBase?.name || cat.bases[0]?.name || "";
    gearState.craftPrefixes = pruneInvalidMods(gearState.craftPrefixes, cat.prefixes);
    gearState.craftSuffixes = pruneInvalidMods(gearState.craftSuffixes, cat.suffixes);
    if (!gearState.craftAllowFantasy && cat.selectedBase) {
      gearState.craftSockets = Math.min(gearState.craftSockets, cat.selectedBase.socketLimit);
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
      itemLevel: gearState.craftItemLevel,
      allowFantasy: gearState.craftAllowFantasy,
      quality: gearState.craftQuality,
      sockets: gearState.craftSockets,
      rollPct: gearState.craftRollPct,
      prefixes: gearState.craftPrefixes.map((m) => m.line),
      suffixes: gearState.craftSuffixes.map((m) => m.line),
      prefixIds: gearState.craftPrefixes.map((m) => m.id),
      suffixIds: gearState.craftSuffixes.map((m) => m.id),
      runeLines: gearState.craftRuneLine ? [gearState.craftRuneLine] : [],
      anointName: gearState.craftAnoint,
      corruptionLine: gearState.craftCorruption,
      corrupted: Boolean(gearState.craftCorruption),
    });
    if (action === "preview" && res.deltas) {
      gearState.craftPreview = { rawText: res.rawText, deltas: res.deltas };
      const broken = (res.reqWarnings?.length ?? 0) > 0;
      playVerdict(!broken && (res.deltas.dpsDiff > 0 || (res.deltas.ehpDiff > 0 && res.deltas.dpsDiff >= 0)));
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

async function loadTradeSuggest(ctx: GearViewCtx, force = false): Promise<void> {
  const s = ctx.snapshot;
  const key = `${ctx.selectedSlot}|${gearState.tradeMode}|${s.meta.name}|${s.meta.level}|${Math.round(s.vitals.CombinedDPS)}|${gearState.tradeBaseType}`;
  if (!force && (gearState.tradeSuggestLoading || gearState.tradeSuggestKey === key)) return;
  gearState.tradeSuggestKey = key;
  gearState.tradeSuggestLoading = true;
  gearState.tradeErr = "";
  try {
    const sugg = await api.tradeSuggestSlot({
      slotName: ctx.selectedSlot,
      mode: gearState.tradeMode,
      baseType: gearState.tradeBaseType || undefined,
    });
    gearState.tradeSuggest = sugg;
    if (!gearState.tradeLeagueEdited && sugg.leagueKnown) {
      gearState.tradeLeague = sugg.league;
    }
    const nextStates: Record<string, { state: "weight" | "require" | "off"; min: string }> = {};
    for (const st of sugg.suggestions) {
      const prev = gearState.tradeFilterStates[st.id];
      nextStates[st.id] = prev && !force ? prev : { state: st.defaultState, min: "" };
    }
    gearState.tradeFilterStates = nextStates;
    gearState.tradeSkillLevels = 0;
    if (sugg.suggestedMinWeaponDps && sugg.suggestedMinWeaponDps > 0) {
      gearState.tradeMinWeaponDps = String(sugg.suggestedMinWeaponDps);
    } else {
      gearState.tradeMinWeaponDps = "";
    }
    if (sugg.maxReqLevel && sugg.maxReqLevel > 0) {
      gearState.tradeMaxReqLevel = String(sugg.maxReqLevel);
    }
  } catch (e) {
    gearState.tradeErr = (e as Error).message;
  } finally {
    gearState.tradeSuggestLoading = false;
    ctx.rerender();
  }
}

export function openSlotCompare(slot: string, rawText?: string): void {
  gearState.subTab = "equipped";
  if (slot) gearState.lastActiveSlot = slot;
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
  gearState.craftPrefixSearch = "";
  gearState.craftSuffixSearch = "";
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
    if (gearState.candMode === "paste") gearState.candText = "";
    ctx.rerender();
  });
}

function bindCraftModPickers(ctx: GearViewCtx): void {
  const wireSearch = (inputId: string, listId: string, scope: "inline" | "full", kind: "pre" | "suf") => {
    const inp = document.getElementById(inputId) as HTMLInputElement | null;
    inp?.addEventListener("input", () => {
      const q = inp.value;
      const cat = scope === "inline" ? gearState.inlineCraftCatalog : gearState.craftCatalog;
      if (!cat) return;
      if (scope === "inline") {
        if (kind === "pre") gearState.inlineCraftPrefixSearch = q;
        else gearState.inlineCraftSuffixSearch = q;
      } else {
        if (kind === "pre") gearState.craftPrefixSearch = q;
        else gearState.craftSuffixSearch = q;
      }
      const listEl = document.getElementById(listId);
      if (listEl) {
        const mods = kind === "pre" ? cat.prefixes : cat.suffixes;
        const selected = scope === "inline"
          ? kind === "pre" ? gearState.inlineCraftPrefixes : gearState.inlineCraftSuffixes
          : kind === "pre" ? gearState.craftPrefixes : gearState.craftSuffixes;
        const allowFantasy = scope === "inline" ? gearState.inlineCraftAllowFantasy : gearState.craftAllowFantasy;
        listEl.innerHTML = renderCraftModRows(scope, kind, mods, selected, q, allowFantasy, ctx.esc);
        bindAddButtons(listEl);
      }
    });
  };

  const bindAddButtons = (root: ParentNode) => {
    root.querySelectorAll<HTMLButtonElement>("[data-craft-add-group]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const scope = btn.dataset.craftAddScope as "inline" | "full";
        const kind = btn.dataset.craftAddKind as "pre" | "suf";
        const grp = btn.dataset.craftAddGroup || "";
        const cat = scope === "inline" ? gearState.inlineCraftCatalog : gearState.craftCatalog;
        if (!cat) return;
        const src = kind === "pre" ? cat.prefixes : cat.suffixes;
        const found = src.find((m) => m.group === grp);
        if (!found) return;
        const target = scope === "inline"
          ? kind === "pre" ? gearState.inlineCraftPrefixes : gearState.inlineCraftSuffixes
          : kind === "pre" ? gearState.craftPrefixes : gearState.craftSuffixes;
        const allowFantasy = scope === "inline" ? gearState.inlineCraftAllowFantasy : gearState.craftAllowFantasy;
        if (target.some((t) => t.group === grp)) return;
        if (target.length >= 3 && !allowFantasy) return;
        target.push(toSelectedCraftMod(found));
        if (scope === "inline") void previewInlineCraft(ctx);
        else ctx.rerender();
      });
    });
  };

  wireSearch("inline-craft-prefix-search", "inline-craft-prefix-list", "inline", "pre");
  wireSearch("inline-craft-suffix-search", "inline-craft-suffix-list", "inline", "suf");
  wireSearch("craft-prefix-search", "craft-prefix-list", "full", "pre");
  wireSearch("craft-suffix-search", "craft-suffix-list", "full", "suf");
  bindAddButtons(document);

  document.querySelectorAll<HTMLSelectElement>(".craft-tier-sel").forEach((sel) => {
    sel.addEventListener("change", () => {
      const scope = sel.dataset.tierScope as "inline" | "full";
      const kind = sel.dataset.tierKind as "pre" | "suf";
      const idx = Number(sel.dataset.tierIdx);
      const target = scope === "inline"
        ? kind === "pre" ? gearState.inlineCraftPrefixes : gearState.inlineCraftSuffixes
        : kind === "pre" ? gearState.craftPrefixes : gearState.craftSuffixes;
      const item = target[idx];
      if (!item) return;
      const chosen = item.tiers.find((t) => t.id === sel.value);
      if (!chosen) return;
      item.id = chosen.id;
      item.line = chosen.line;
      item.affix = chosen.affix;
      item.tier = chosen.tier;
      item.level = chosen.level;
      if (scope === "inline") void previewInlineCraft(ctx);
      else ctx.rerender();
    });
  });
}

export function bindGearCrafterView(ctx: GearViewCtx): void {
  if (gearState.pendingAutoPreview && gearState.subTab === "equipped" && gearState.candText.trim()) {
    gearState.pendingAutoPreview = false;
    void runSlotCandidatePreview(ctx, gearState.candText);
  }

  // Auto-load Guided Trade suggestions when viewing Equipped sub-tab
  if (gearState.subTab === "equipped" && !gearState.tradeSuggestLoading) {
    const expectedKey = `${ctx.selectedSlot}|${gearState.tradeMode}|${ctx.snapshot.meta.name}|${ctx.snapshot.meta.level}|${Math.round(ctx.snapshot.vitals.CombinedDPS)}|${gearState.tradeBaseType}`;
    if (gearState.tradeSuggestKey !== expectedKey) {
      void loadTradeSuggest(ctx, false);
    }
  }

  // Auto-load Full-Page Crafter catalog when entering sub-tab
  if (gearState.subTab === "crafter" && !gearState.craftCatalog && !gearState.craftLoading) {
    void loadCrafterCatalog(ctx, false, false);
  }

  document.getElementById("btn-gear-check")?.addEventListener("click", () => ctx.onOpenItemCheck(""));

  document.getElementById("btn-slot-clone-equipped")?.addEventListener("click", () => {
    const sel = ctx.snapshot.gear.find((g) => g.slotName === ctx.selectedSlot);
    if (!sel || sel.empty || !sel.raw) return;
    gearState.candMode = "paste";
    gearState.candText = sel.raw;
    void runSlotCandidatePreview(ctx, sel.raw, { playSound: false });
  });

  document.getElementById("btn-slot-craft")?.addEventListener("click", () => {
    gearState.candMode = "craft";
    void loadInlineCraftCatalog(ctx);
  });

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
      document.querySelector<HTMLButtonElement>(`.cand-tab[data-cand-mode="${mode}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
    gearState.candText = injectRuneIntoCandidateText(gearState.candText, runeLine, gearState.slotPreview?.rawText, sel && !sel.empty ? sel.raw : undefined);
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
    void loadInlineCraftCatalog(ctx, { keepBase: true });
  });
  document.getElementById("inline-craft-ilvl")?.addEventListener("change", (e) => {
    gearState.inlineCraftItemLevel = Math.max(1, Math.min(100, Number((e.target as HTMLInputElement).value) || 82));
    void loadInlineCraftCatalog(ctx, { keepBase: true });
  });
  document.getElementById("inline-craft-fantasy")?.addEventListener("change", (e) => {
    gearState.inlineCraftAllowFantasy = (e.target as HTMLInputElement).checked;
    void loadInlineCraftCatalog(ctx, { keepBase: true });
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
  document.getElementById("inline-craft-anoint-sort")?.addEventListener("change", (e) => {
    gearState.inlineCraftAnointSort = (e.target as HTMLSelectElement).value as SortStat;
    void loadInlineCraftCatalog(ctx, { rankAnoints: true, keepBase: true });
  });
  document.getElementById("btn-inline-craft-rank-anoints")?.addEventListener("click", () => void loadInlineCraftCatalog(ctx, { rankAnoints: true, keepBase: true }));
  document.getElementById("btn-inline-craft-compare")?.addEventListener("click", () => void previewInlineCraft(ctx));
  document.getElementById("btn-inline-craft-reset")?.addEventListener("click", () => {
    gearState.inlineCraftPrefixes = [];
    gearState.inlineCraftSuffixes = [];
    gearState.inlineCraftRuneLine = "";
    gearState.inlineCraftAnoint = "";
    gearState.inlineCraftCorruption = "";
    void previewInlineCraft(ctx);
  });

  bindCraftModPickers(ctx);

  // Saved Bench & Inline Unique Compare handlers
  document.querySelectorAll<HTMLButtonElement>(".btn-slot-bench-compare").forEach((el) => {
    el.addEventListener("click", () => {
      const itemId = Number(el.dataset.itemId);
      const it = (ctx.snapshot.benchItems || []).find((b) => b.id === itemId);
      if (it?.raw) void runSlotCandidatePreview(ctx, it.raw);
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
  document.getElementById("inline-uniq-sort")?.addEventListener("change", (e) => {
    gearState.inlineUniqSortBy = (e.target as HTMLSelectElement).value as SortStat;
    void runInlineUniqSearch(ctx);
  });
  document.getElementById("inline-uniq-search")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runInlineUniqSearch(ctx);
    }
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-inline-uniq-compare").forEach((el) => {
    el.addEventListener("click", () => {
      const u = gearState.inlineUniqResult?.uniques[Number(el.dataset.idx)];
      if (u?.raw) void runSlotCandidatePreview(ctx, u.raw);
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
      if (target === "crafter" && !gearState.craftCatalog) void loadCrafterCatalog(ctx, false, false);
      else ctx.rerender();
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

  // Guided PoE 2 Trade Filter Builder handlers
  document.getElementById("trade-mode")?.addEventListener("change", (e) => {
    gearState.tradeMode = ((e.target as HTMLSelectElement).value as TradeMode) || "balanced";
    void loadTradeSuggest(ctx, true);
  });
  document.getElementById("trade-filter-mode")?.addEventListener("change", (e) => {
    gearState.tradeFilterMode = ((e.target as HTMLSelectElement).value as "weighted" | "manual") || "weighted";
    ctx.rerender();
  });
  const setLeague = (league: string) => {
    gearState.tradeLeague = league;
    gearState.tradeLeagueEdited = true;
  };
  bindLeague("trade-league", setLeague, ctx.rerender);
  document.getElementById("trade-status")?.addEventListener("change", (e) => {
    gearState.tradeStatus = ((e.target as HTMLSelectElement).value as "securable" | "online" | "any") || "securable";
  });
  document.getElementById("trade-max-price")?.addEventListener("input", (e) => {
    gearState.tradeMaxPrice = (e.target as HTMLInputElement).value.trim();
  });
  document.getElementById("trade-currency")?.addEventListener("change", (e) => {
    gearState.tradeCurrency = (e.target as HTMLSelectElement).value || "divine";
  });
  document.getElementById("trade-skill-levels")?.addEventListener("change", (e) => {
    const levels = Number((e.target as HTMLSelectElement).value);
    const target = gearState.tradeSuggest?.weaponTargets?.find((t) => t.levels === levels);
    if (!target) return;
    gearState.tradeSkillLevels = levels;
    gearState.tradeMinWeaponDps = String(target.weaponDps);
    const id = LEVEL_STAT[target.word];
    if (id) gearState.tradeFilterStates[id] = levels > 0 ? { state: "require", min: String(levels) } : { state: "weight", min: "" };
    ctx.rerender();
  });
  document.getElementById("trade-min-wdps-on")?.addEventListener("change", (e) => {
    gearState.tradeMinWeaponDpsEnabled = (e.target as HTMLInputElement).checked;
  });
  document.getElementById("trade-min-wdps")?.addEventListener("input", (e) => {
    gearState.tradeMinWeaponDps = (e.target as HTMLInputElement).value;
  });
  document.getElementById("trade-max-reqlvl-on")?.addEventListener("change", (e) => {
    gearState.tradeMaxReqLevelEnabled = (e.target as HTMLInputElement).checked;
  });
  document.getElementById("trade-max-reqlvl")?.addEventListener("input", (e) => {
    gearState.tradeMaxReqLevel = (e.target as HTMLInputElement).value;
  });
  document.getElementById("trade-base-type")?.addEventListener("change", (e) => {
    gearState.tradeBaseType = (e.target as HTMLSelectElement).value;
    void loadTradeSuggest(ctx, true);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-trade-ilvl]").forEach((btn) => {
    btn.addEventListener("click", () => {
      gearState.tradeMinIlvl = Number(btn.dataset.tradeIlvl) || 0;
      ctx.rerender();
    });
  });
  document.getElementById("trade-keep-res")?.addEventListener("change", (e) => {
    gearState.tradeKeepResistsCapped = (e.target as HTMLInputElement).checked;
  });
  document.getElementById("trade-keep-spirit")?.addEventListener("change", (e) => {
    gearState.tradeKeepSpiritNonNegative = (e.target as HTMLInputElement).checked;
  });
  document.getElementById("btn-trade-reload-suggest")?.addEventListener("click", () => void loadTradeSuggest(ctx, true));
  document.querySelectorAll<HTMLButtonElement>(".trade-state-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.tfId || "";
      const st = (btn.dataset.tfState || "off") as "weight" | "require" | "off";
      if (!id) return;
      const prev = gearState.tradeFilterStates[id] || { state: "off", min: "" };
      gearState.tradeFilterStates[id] = { state: st, min: prev.min };
      ctx.rerender();
    });
  });
  document.querySelectorAll<HTMLInputElement>("[data-tf-min]").forEach((inp) => {
    inp.addEventListener("input", () => {
      const id = inp.dataset.tfMin || "";
      if (!id) return;
      const prev = gearState.tradeFilterStates[id] || { state: "require", min: "" };
      gearState.tradeFilterStates[id] = { ...prev, min: inp.value };
    });
  });

  const runTrade = async (similar: boolean) => {
    const leagueInp = (document.getElementById("trade-league") as HTMLSelectElement)?.value || "";
    gearState.tradeLeague = leagueInp || ctx.defaultLeague || gearState.tradeSuggest?.league || "Standard";
    gearState.tradeLoading = true;
    gearState.tradeErr = "";
    ctx.rerender();
    try {
      const selectedFilters = (gearState.tradeSuggest?.suggestions || []).map((st) => {
        const cur = gearState.tradeFilterStates[st.id] || { state: st.defaultState, min: "" };
        return {
          id: st.id,
          state: cur.state,
          weight: st.weight,
          min: cur.min ? Number(cur.min) : undefined,
        };
      });
      const payload = {
        slotName: ctx.selectedSlot,
        league: gearState.tradeLeague,
        mode: gearState.tradeMode,
        filterMode: gearState.tradeFilterMode,
        status: gearState.tradeStatus,
        maxPrice: gearState.tradeMaxPrice ? Number(gearState.tradeMaxPrice) : undefined,
        currency: gearState.tradeCurrency,
        selectedFilters: similar ? undefined : selectedFilters,
        minWeaponDps: gearState.tradeMinWeaponDpsEnabled && gearState.tradeMinWeaponDps ? Number(gearState.tradeMinWeaponDps) : undefined,
        maxReqLevel: gearState.tradeMaxReqLevelEnabled && gearState.tradeMaxReqLevel ? Number(gearState.tradeMaxReqLevel) : undefined,
        minIlvl: gearState.tradeMinIlvl > 0 ? gearState.tradeMinIlvl : undefined,
        baseType: gearState.tradeBaseType || undefined,
        keepResistsCapped: gearState.tradeKeepResistsCapped,
        keepSpiritNonNegative: gearState.tradeKeepSpiritNonNegative,
      };
      gearState.tradeResult = similar ? await api.tradeBuySimilar(payload) : await api.tradeGenerateQuery(payload);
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
    ctx.showToast("PoE 2 Trade link copied");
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
    gearState.uniqSortBy = ((document.getElementById("uniq-sort") as HTMLSelectElement)?.value as SortStat) || gearState.uniqSortBy;
    gearState.uniqLoading = true;
    ctx.rerender();
    try {
      gearState.uniqResult = await api.searchUniquesRanked({
        slotName: gearState.uniqSlot,
        search: gearState.uniqSearch,
        rollPct: gearState.uniqRollPct,
        sortBy: gearState.uniqSortBy,
        showAllWeapons: gearState.uniqShowAllWeapons,
        limit: 25,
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
  document.getElementById("uniq-sort")?.addEventListener("change", () => void runUniqSearch());
  document.getElementById("uniq-show-all-weapons")?.addEventListener("change", (e) => {
    gearState.uniqShowAllWeapons = (e.target as HTMLInputElement).checked;
    void runUniqSearch();
  });
  document.getElementById("uniq-search")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runUniqSearch();
    }
  });
  document.getElementById("uniq-roll")?.addEventListener("input", (e) => {
    gearState.uniqRollPct = Number((e.target as HTMLInputElement).value);
  });
  document.querySelectorAll<HTMLSelectElement>(".uniq-variant-sel").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const idx = Number(sel.dataset.idx);
      const u = gearState.uniqResult?.uniques[idx];
      if (!u) return;
      try {
        const res = await api.searchUniquesRanked({
          slotName: u.slotName,
          search: u.name,
          rollPct: gearState.uniqRollPct,
          variant: Number(sel.value),
          showAllWeapons: true,
          limit: 5,
        });
        const match = res.uniques.find((x) => x.name === u.name);
        if (match && gearState.uniqResult) {
          gearState.uniqResult.uniques[idx] = match;
          ctx.rerender();
        }
      } catch (e) {
        ctx.showToast((e as Error).message);
      }
    });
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
    gearState.craftPrefixSearch = "";
    gearState.craftSuffixSearch = "";
    gearState.craftRuneLine = "";
    gearState.craftAnoint = "";
    gearState.craftCorruption = "";
    gearState.craftPreview = null;
    void loadCrafterCatalog(ctx, false, false);
  });
  document.getElementById("craft-fantasy")?.addEventListener("change", (e) => {
    gearState.craftAllowFantasy = (e.target as HTMLInputElement).checked;
    void loadCrafterCatalog(ctx, gearState.craftRankAnoints, true);
  });
  document.getElementById("craft-base")?.addEventListener("change", (e) => {
    gearState.craftBase = (e.target as HTMLSelectElement).value;
    void loadCrafterCatalog(ctx, gearState.craftRankAnoints, true);
  });
  document.getElementById("craft-ilvl")?.addEventListener("change", (e) => {
    gearState.craftItemLevel = Math.max(1, Math.min(100, Number((e.target as HTMLInputElement).value) || 82));
    void loadCrafterCatalog(ctx, gearState.craftRankAnoints, true);
  });
  document.getElementById("craft-anoint-sort")?.addEventListener("change", (e) => {
    gearState.craftAnointSort = (e.target as HTMLSelectElement).value as SortStat;
    void loadCrafterCatalog(ctx, true, true);
  });
  document.getElementById("btn-craft-rank-anoints")?.addEventListener("click", () => void loadCrafterCatalog(ctx, true, true));
  document.getElementById("craft-name")?.addEventListener("input", (e) => (gearState.craftName = (e.target as HTMLInputElement).value));
  document.getElementById("craft-quality")?.addEventListener("change", (e) => (gearState.craftQuality = Number((e.target as HTMLInputElement).value) || 0));
  document.getElementById("craft-sockets")?.addEventListener("change", (e) => (gearState.craftSockets = Number((e.target as HTMLInputElement).value) || 0));
  document.getElementById("craft-roll")?.addEventListener("input", (e) => (gearState.craftRollPct = Number((e.target as HTMLInputElement).value)));
  document.querySelectorAll<HTMLButtonElement>(".btn-rm-mod:not(.btn-inline-rm-mod)").forEach((el) => {
    el.addEventListener("click", () => {
      const idx = Number(el.dataset.idx);
      if (el.dataset.kind === "pre") gearState.craftPrefixes.splice(idx, 1);
      else gearState.craftSuffixes.splice(idx, 1);
      ctx.rerender();
    });
  });
  document.getElementById("craft-rune")?.addEventListener("change", (e) => (gearState.craftRuneLine = (e.target as HTMLSelectElement).value));
  document.getElementById("craft-anoint")?.addEventListener("change", (e) => {
    gearState.craftAnoint = (e.target as HTMLSelectElement).value;
    ctx.rerender();
  });
  document.getElementById("craft-corruption")?.addEventListener("change", (e) => (gearState.craftCorruption = (e.target as HTMLSelectElement).value));
  document.getElementById("btn-craft-preview")?.addEventListener("click", () => void buildCrafted(ctx, "preview"));
  document.getElementById("btn-craft-equip")?.addEventListener("click", () => void buildCrafted(ctx, "equip"));
  document.getElementById("btn-craft-bench")?.addEventListener("click", () => void buildCrafted(ctx, "bench"));
}
