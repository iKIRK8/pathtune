import { api } from "./api";
import { playItemEquip, playVerdict } from "./sound";
import type {
  BuildSnapshot,
  CrafterCatalog,
  Deltas,
  GearSlot,
  RankedUniquesResponse,
  TradeQueryResult,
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

const gearState: {
  subTab: "equipped" | "uniques" | "crafter";
  uniqSearch: string;
  uniqSlot: string;
  uniqRollPct: number;
  uniqLoading: boolean;
  uniqResult: RankedUniquesResponse | null;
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

export function renderGearCrafterView(ctx: GearViewCtx): string {
  const { snapshot: s } = ctx;
  return `
    <section class="panel-header-row">
      <div>
        <h2>Gear, Uniques &amp; Visual Crafter</h2>
        <p class="muted">Test pasted items in 3 seconds, browse 500+ PoE 2 uniques, craft items visually, or open weighted official trade searches.</p>
      </div>
      <div class="btn-row">
        <button type="button" id="btn-gear-check" class="btn btn-primary btn-sm">Paste Item Check</button>
      </div>
    </section>

    <nav class="subtab-bar" role="tablist" aria-label="Gear workspace views">
      <button type="button" class="subtab-btn ${gearState.subTab === "equipped" ? "active" : ""}" data-gsub="equipped" role="tab" aria-selected="${gearState.subTab === "equipped"}">Equipped &amp; Bench</button>
      <button type="button" class="subtab-btn ${gearState.subTab === "uniques" ? "active" : ""}" data-gsub="uniques" role="tab" aria-selected="${gearState.subTab === "uniques"}">Unique Database</button>
      <button type="button" class="subtab-btn ${gearState.subTab === "crafter" ? "active" : ""}" data-gsub="crafter" role="tab" aria-selected="${gearState.subTab === "crafter"}">Visual Crafter</button>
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

function renderEquippedSubTab(ctx: GearViewCtx, gear: GearSlot[]): string {
  const { snapshot: s, selectedSlot, esc } = ctx;
  const sel = gear.find((g) => g.slotName === selectedSlot) || gear[0];
  const bench = s.benchItems || [];
  const jewels = s.jewelSlots || [];

  return `
    <div class="gear-layout">
      <div class="card">
        <h3>Equipped Slots</h3>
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
              <div class="slot-row ${sel?.slotName === g.slotName ? "selected" : ""}">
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
        <article class="card">
          <div class="panel-header-row" style="margin-bottom:8px;">
            <div>
              <h3>${esc(sel?.slotName || "Slot")}</h3>
              <div class="rarity-${esc((sel?.rarity || "EMPTY").toLowerCase())}">
                <strong>${
                  sel?.empty
                    ? sel.occupiedBy2H
                      ? `Occupied by Two-Handed (${esc(sel.occupiedByName || "Main Hand")})`
                      : "Empty Slot"
                    : esc(sel?.name)
                }</strong>
              </div>
              ${sel?.baseName && sel.baseName !== sel.name ? `<div class="small-label muted">${esc(sel.baseName)}</div>` : ""}
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-xs btn-primary" id="btn-slot-paste-check">Check Replacement</button>
              <button type="button" class="btn btn-xs" id="btn-slot-craft">Craft for Slot</button>
            </div>
          </div>
          ${
            sel?.mods && sel.mods.length > 0
              ? `<ul class="mod-list">${sel.mods.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>`
              : `<p class="muted small-label">${sel?.occupiedBy2H ? "Off-hand is currently used by your equipped two-handed weapon." : "No modifiers on this slot."}</p>`
          }

          <div class="divider-line"></div>
          <h4>Find Upgrade on Official PoE 2 Trade</h4>
          <p class="small-label muted">Generates a weighted <code>pathofexile.com/trade2</code> link ranked for your exact build math — no cookies or login required.</p>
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
                  : `<div class="table-wrap">
                      <table class="data-table">
                        <thead><tr><th>${gearState.tradeResult.mode === "similar" ? "Matched Affix" : "Stat"}</th><th class="num">${gearState.tradeResult.mode === "similar" ? "Min" : "Weight"}</th>${gearState.tradeResult.mode === "similar" ? "" : `<th class="num">DPS %</th><th class="num">eHP %</th>`}</tr></thead>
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
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Node</th><th>Jewel</th><th>Action</th></tr></thead>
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
          <h3>Build Item Bench (${bench.length})</h3>
          <p class="small-label muted" style="margin-bottom:8px;">All saved items in this build. Swap between options with one click.</p>
          <div class="table-wrap" style="max-height:260px;overflow:auto;">
            <table class="data-table">
              <thead><tr><th>Item</th><th>Type</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                ${bench
                  .map(
                    (it) => `
                  <tr>
                    <td><strong class="rarity-${esc(it.rarity.toLowerCase())}">${esc(it.name)}</strong></td>
                    <td class="muted">${esc(it.type)}</td>
                    <td>${it.equippedIn && it.equippedIn.length > 0 ? `<span class="badge badge-accent">${esc(it.equippedIn.join(", "))}</span>` : `<span class="muted">Bench</span>`}</td>
                    <td>
                      <button type="button" class="btn btn-xs btn-bench-equip" data-item-id="${it.id}" data-slot="${esc(it.resolvedSlot)}">Equip</button>
                      <button type="button" class="btn btn-xs btn-bench-del" data-item-id="${it.id}">&times;</button>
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
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Unique</th><th>Slot</th><th class="num">DPS &Delta;</th><th class="num">eHP &Delta;</th><th>Actions</th></tr></thead>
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
                        <button type="button" class="btn btn-xs btn-uniq-preview" data-idx="${idx}">Inspect</button>
                        <button type="button" class="btn btn-xs btn-primary btn-uniq-equip" data-idx="${idx}">Equip</button>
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

export function bindGearCrafterView(ctx: GearViewCtx): void {
  document.getElementById("btn-gear-check")?.addEventListener("click", () => ctx.onOpenItemCheck(""));
  document.getElementById("btn-slot-paste-check")?.addEventListener("click", () => ctx.onOpenItemCheck(ctx.selectedSlot));
  document.getElementById("btn-slot-craft")?.addEventListener("click", () => {
    gearState.craftSlot = resolveCraftFilterFromSlot(ctx.selectedSlot, ctx.snapshot.gear);
    gearState.subTab = "crafter";
    void loadCrafterCatalog(ctx, false);
  });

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

  // Trade Finder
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

  // Unique DB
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
      if (u) ctx.onOpenItemCheck(u.slotName, u.raw);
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

  // Visual Crafter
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
  document.querySelectorAll<HTMLButtonElement>(".btn-rm-mod").forEach((el) => {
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
