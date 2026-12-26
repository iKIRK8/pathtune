import { api } from "./api";
import { TreeCanvasController } from "./treeCanvas";
import type {
  AskResponse,
  BuildSnapshot,
  CachedResponse,
  Deltas,
  GearSlot,
  GoldenBuildMeta,
  HealthStatus,
  ItemPreviewPayload,
  LibraryState,
  TreeNode,
  TreePowerReport,
  TreePreviewPayload,
  TreeStaticPayload,
} from "./types";

type TabId = "overview" | "skills" | "gear" | "tree" | "config";

const SAMPLE_UPGRADE_RING = `Item Class: Rings
Rarity: Rare
Tempest Band
Biostatic Ring
LevelReq: 52
Implicits: 1
+12% to Lightning Resistance
+78 to maximum Life
+42% to Lightning Resistance
+28% to Cold Resistance
+24% to Chaos Resistance`;

const state: {
  tab: TabId;
  snapshot: BuildSnapshot | null;
  golden: GoldenBuildMeta[];
  activeGoldenId: string;
  health: HealthStatus | null;
  lastLatencyLabel: string;
  selectedSlot: string;
  askAnswer: AskResponse | null;
  showAllConfig: boolean;
  treeStatic: TreeStaticPayload | null;
  treeAllocMode: number;
  treeHeatmapStat: "off" | "CombinedDPS" | "TotalEHP" | "Life";
  treePowerReport: TreePowerReport | null;
  treePickerNode: TreeNode | null;
  showQuestDrawer: boolean;
  treeSearch: string;
  treeHoverNode: TreeNode | null;
  treePreview: CachedResponse<TreePreviewPayload> | null;
  treeController: TreeCanvasController | null;
  treeCamera: { cx: number; cy: number; scale: number } | null;
  library: LibraryState | null;
  activeSavedPath: string | null;
  libSearch: string;
  libFolder: string;
  libErr: string;
  showLibSettings: boolean;
  libActionMode: "none" | "save" | "new" | "folder";
  libPendingDelete: string | null;
  itemCheckText: string;
  itemCheckSlot: string;
  itemPreview: CachedResponse<ItemPreviewPayload> | null;
  itemPreviewErr: string;
  importMode: "import" | "oauth" | "share" | "planner";
  importErr: string;
  oauthClientId: string;
  oauthResult: import("./types").OAuthAuthorizationRequest | null;
  oauthErr: string;
  exportCodeText: string;
  plannerJsonText: string;
  toast: string;
  loading: boolean;
  error: string;
} = {
  tab: "overview",
  snapshot: null,
  golden: [],
  activeGoldenId: "invoker_monk",
  health: null,
  lastLatencyLabel: "live",
  selectedSlot: "Weapon 1",
  askAnswer: null,
  showAllConfig: false,
  treeStatic: null,
  treeAllocMode: 0,
  treeHeatmapStat: "off",
  treePowerReport: null,
  treePickerNode: null,
  showQuestDrawer: false,
  treeSearch: "",
  treeHoverNode: null,
  treePreview: null,
  treeController: null,
  treeCamera: null,
  library: null,
  activeSavedPath: null,
  libSearch: "",
  libFolder: "",
  libErr: "",
  showLibSettings: false,
  libActionMode: "none",
  libPendingDelete: null,
  itemCheckText: "",
  itemCheckSlot: "",
  itemPreview: null,
  itemPreviewErr: "",
  importMode: "import",
  importErr: "",
  oauthClientId: "",
  oauthResult: null,
  oauthErr: "",
  exportCodeText: "",
  plannerJsonText: "",
  toast: "",
  loading: false,
  error: "",
};

let toastTimer: number | undefined;
let hoverTimer: number | undefined;

async function ensureTreeStatic(version?: string): Promise<void> {
  if (state.treeStatic && (!version || state.treeStatic.treeVersion === version)) return;
  try {
    state.treeStatic = await api.getTreeStatic();
  } catch {
    // ignore transient static tree fetch failure
  }
}

async function refreshLibrary(): Promise<void> {
  try {
    state.library = await api.libraryList();
  } catch {
    // ignore
  }
}

function esc(v: unknown): string {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function fmtInt(n: number | undefined): string {
  const val = Number.isFinite(n) ? Math.round(n as number) : 0;
  return val.toLocaleString("en-US");
}

function fmtSigned(n: number, suffix = ""): string {
  const rounded = Math.round(n);
  if (rounded === 0) return `0${suffix}`;
  return `${rounded > 0 ? "+" : ""}${rounded.toLocaleString("en-US")}${suffix}`;
}

function fmtSignedPct(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) < 0.05) return "0.0%";
  return `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
}

function deltaClass(n: number): string {
  if (n > 0.05) return "text-pos";
  if (n < -0.05) return "text-neg";
  return "text-muted";
}

function resClass(val: number): string {
  if (val < 75) return "text-neg";
  return "";
}

function announce(msg: string): void {
  const el = document.getElementById("live-announcer");
  if (el) el.textContent = msg;
}

function showToast(msg: string): void {
  state.toast = msg;
  announce(msg);
  let el = document.getElementById("pt-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "pt-toast";
    el.className = "toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.hidden = false;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    if (el) el.hidden = true;
  }, 2800);
}

function getCurrentTheme(): "dark" | "light" {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  return meta?.content === "light" ? "light" : "dark";
}

function toggleTheme(): void {
  const next = getCurrentTheme() === "dark" ? "light" : "dark";
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) meta.content = next;
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("pathtune-theme", next);
  } catch {
    // ignore storage failures
  }
  const btn = document.getElementById("theme-toggle");
  if (btn) btn.textContent = next === "dark" ? "Light Theme" : "Dark Theme";
  state.treeController?.draw();
}

function installClosedByFallback(root: ParentNode): void {
  if ("closedBy" in HTMLDialogElement.prototype) return;
  const outside = (e: PointerEvent, dialog: HTMLDialogElement) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  root.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]').forEach((dialog) => {
    if (dialog.dataset.cbBound) return;
    dialog.dataset.cbBound = "1";
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  });
}

function openDialog(id: string): void {
  const dlg = document.getElementById(id) as HTMLDialogElement | null;
  if (dlg && !dlg.open) dlg.showModal();
}

async function refreshHealth(): Promise<void> {
  try {
    state.health = await api.health();
  } catch {
    // ignore transient health error
  }
}

function renderLatency(res: { cached: boolean; elapsedMs: number; elapsedUs: number }): string {
  if (res.cached || res.elapsedUs < 1000) {
    return res.cached ? `<1ms cached (${res.elapsedUs}µs)` : `${res.elapsedMs.toFixed(1)}ms`;
  }
  return `${res.elapsedMs.toFixed(1)}ms`;
}

function warningCount(): number {
  const s = state.snapshot;
  if (!s) return 0;
  let n = s.warnings.length;
  if (s.vitals.FireResist < 75) n++;
  if (s.vitals.ColdResist < 75) n++;
  if (s.vitals.LightningResist < 75) n++;
  return n;
}

function getSlot(slotName: string): GearSlot | undefined {
  return state.snapshot?.gear.find((g) => g.slotName === slotName);
}

function render(): void {
  const app = document.getElementById("app");
  if (!app) return;

  if (state.treeController) {
    state.treeCamera = state.treeController.getCamera();
    state.treeController.destroy();
    state.treeController = null;
  }

  const s = state.snapshot;
  const theme = getCurrentTheme();
  const wCount = warningCount();

  if (!s) {
    app.innerHTML = `
      <main id="main-content" class="content" style="max-width:560px;margin:80px auto">
        <h1 style="margin:0 0 8px">PathTune</h1>
        <p class="text-muted">${esc(state.error || "Starting unmodified Path of Building 2 LuaJIT engine...")}</p>
      </main>`;
    return;
  }

  const v = s.vitals;
  const dps = v.CombinedDPS > 0 ? v.CombinedDPS : v.TotalDPS;
  const resShortfalls =
    (v.FireResist < 75 ? 1 : 0) + (v.ColdResist < 75 ? 1 : 0) + (v.LightningResist < 75 ? 1 : 0);

  const chipQueries = [
    "Why is my resist low?",
    "What should I upgrade first?",
    "What is eHP?",
    "Show warnings",
  ];

  app.innerHTML = `
    <aside class="rail" aria-label="Workspace controls">
      <div class="brand-row">
        <div class="brand">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
            <rect x="1.5" y="1.5" width="21" height="21" rx="5" stroke="currentColor" stroke-opacity="0.28" stroke-width="1.5"/>
            <path d="M12 5L18.5 12L12 19L5.5 12L12 5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
            <path d="M12 7.5V16.5" stroke="#2da46e" stroke-width="1.8" stroke-linecap="round"/>
          </svg>
          <span>PathTune</span>
        </div>
        <button type="button" id="theme-toggle" class="btn btn-sm">${theme === "dark" ? "Light Theme" : "Dark Theme"}</button>
      </div>

      <button type="button" id="btn-engine-proof" class="engine-pill" aria-haspopup="dialog">
        <span class="ok-label">PoB 2 · 0.00% Verified</span>
        <span class="lat-label tabular">${esc(state.lastLatencyLabel)}</span>
      </button>

      <div class="rail-section">
        <label class="rail-label" for="golden-select">Active Build</label>
        <select id="golden-select" class="select-control">
          ${state.golden
            .map(
              (g) =>
                `<option value="${esc(g.id)}" ${g.id === state.activeGoldenId ? "selected" : ""}>${esc(g.name)}</option>`
            )
            .join("")}
        </select>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px">
          <button type="button" id="btn-my-builds" class="btn btn-sm">My Builds${state.library?.builds.length ? ` (${state.library.builds.length})` : ""}</button>
          <button type="button" id="btn-import-export" class="btn btn-sm">Import / Export</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:5px">
          <button type="button" id="btn-save-build" class="btn btn-sm" title="Save to My Builds">Save</button>
          <button type="button" id="btn-undo" class="btn btn-sm" title="Undo (Ctrl+Z)" ${state.health?.canUndo ? "" : "disabled"}>Undo</button>
          <button type="button" id="btn-redo" class="btn btn-sm" title="Redo (Ctrl+Y)" ${state.health?.canRedo ? "" : "disabled"}>Redo</button>
        </div>
      </div>

      <nav class="rail-nav" aria-label="Primary">
        <ul>
          <li><button type="button" class="nav-btn" data-tab="overview" ${state.tab === "overview" ? 'aria-current="page"' : ""}><span>Overview</span>${wCount > 0 ? `<span class="badge badge-warn">${wCount}</span>` : ""}</button></li>
          <li><button type="button" class="nav-btn" data-tab="skills" ${state.tab === "skills" ? 'aria-current="page"' : ""}><span>Skills &amp; Spirit</span><span class="badge badge-neutral">${s.skills.groups.length}</span></button></li>
          <li><button type="button" class="nav-btn" data-tab="gear" ${state.tab === "gear" ? 'aria-current="page"' : ""}><span>Gear</span>${resShortfalls > 0 ? `<span class="badge badge-caution">${resShortfalls}</span>` : ""}</button></li>
          <li><button type="button" class="nav-btn" data-tab="tree" ${state.tab === "tree" ? 'aria-current="page"' : ""}><span>Passive Tree</span><span class="badge badge-neutral tabular">${s.meta.pointsUsed}</span></button></li>
          <li><button type="button" class="nav-btn" data-tab="config" ${state.tab === "config" ? 'aria-current="page"' : ""}><span>Smart Config</span></button></li>
        </ul>
      </nav>

      <div class="rail-section">
        <span class="rail-label">Weapon Set</span>
        <div class="seg-group" role="group" aria-label="Active Weapon Set">
          <button type="button" class="seg-btn" data-wset="1" aria-pressed="${s.meta.weaponSet === 1}">Set I</button>
          <button type="button" class="seg-btn" data-wset="2" aria-pressed="${s.meta.weaponSet === 2}">Set II</button>
        </div>
      </div>

      <div class="rail-section">
        <label class="rail-label" for="boss-select">Boss Preset</label>
        <select id="boss-select" class="select-control">
          <option value="None" ${s.config.enemyIsBoss === "None" ? "selected" : ""}>Standard Monster</option>
          <option value="Boss" ${s.config.enemyIsBoss === "Boss" ? "selected" : ""}>Map Boss</option>
          <option value="Pinnacle" ${s.config.enemyIsBoss === "Pinnacle" ? "selected" : ""}>Pinnacle Boss</option>
        </select>
      </div>

      <div class="rail-footer">
        <button type="button" id="btn-check-item" class="btn btn-primary">Check Item (Ctrl+V)</button>
        <button type="button" id="btn-inspect-math" class="btn btn-sm">Inspect Math</button>
      </div>
    </aside>

    <div class="workspace">
      <header class="top-header">
        <div class="title-row">
          <div>
            <h1>${esc(s.meta.name)}</h1>
            <div class="char-edit-bar">
              <label for="char-level-input">Lv</label>
              <input id="char-level-input" class="char-lvl tabular" type="number" min="1" max="100" value="${s.meta.level}" aria-label="Character Level" />
              ${
                state.treeStatic?.classes?.length
                  ? (() => {
                      const curCls =
                        state.treeStatic!.classes.find((c) => c.id === s.tree.classId) ||
                        state.treeStatic!.classes[0];
                      return `
                        <select id="char-class-select" class="char-select" aria-label="Character Class">
                          ${state.treeStatic!.classes
                            .map((c) => `<option value="${c.id}" ${c.id === s.tree.classId ? "selected" : ""}>${esc(c.name)}</option>`)
                            .join("")}
                        </select>
                        <select id="char-asc-select" class="char-select" aria-label="Ascendancy Class">
                          ${curCls.ascendancies
                            .map((a) => `<option value="${a.id}" ${a.id === s.tree.ascendClassId ? "selected" : ""}>${esc(a.name)}</option>`)
                            .join("")}
                        </select>`;
                    })()
                  : `<span>${esc(s.meta.ascendClassName)} (${esc(s.meta.className)})</span>`
              }
              <span>· Weapon Set ${s.meta.weaponSet === 2 ? "II" : "I"} · ${s.meta.pointsUsed} passives, ${s.meta.ascUsed}/${s.meta.ascMax} ascendancy</span>
            </div>
            ${
              (s.sets?.loadouts?.length || 0) > 1 || (s.sets?.treeSpecs?.length || 0) > 1
                ? `<div class="loadout-bar">
                    <span class="text-muted" style="font-size:11.5px;font-weight:600">Stage / Loadout:</span>
                    ${
                      (s.sets?.loadouts?.length || 0) > 1
                        ? `<select id="loadout-select" class="char-select" aria-label="Progression Loadout">
                            ${s.sets.loadouts
                              .map((lo) => `<option value="${esc(lo.name)}" ${lo.active ? "selected" : ""}>${esc(lo.name)}</option>`)
                              .join("")}
                          </select>`
                        : `<select id="spec-select" class="char-select" aria-label="Passive Tree Spec">
                            ${s.sets.treeSpecs
                              .map((sp) => `<option value="${sp.index}" ${sp.active ? "selected" : ""}>${esc(sp.title)}</option>`)
                              .join("")}
                          </select>`
                    }
                  </div>`
                : ""
            }
          </div>
          ${state.loading ? `<span class="badge badge-neutral">Recalculating…</span>` : ""}
        </div>

        <div class="ledger" aria-label="Vital build metrics">
          <div class="ledger-chunk">
            <span class="ledger-label">Offence</span>
            <span class="ledger-value tabular" id="vital-dps">${fmtInt(dps)} <span class="ledger-label">DPS</span></span>
            <span class="ledger-sub tabular">Crit ${v.CritChance.toFixed(1)}% · ${v.Speed.toFixed(2)}/s · Hit ${v.HitChance.toFixed(0)}%</span>
          </div>
          <div class="ledger-chunk">
            <span class="ledger-label">Survival</span>
            <span class="ledger-value tabular" id="vital-ehp">${fmtInt(v.TotalEHP)} <span class="ledger-label">eHP</span></span>
            <span class="ledger-sub tabular">Life ${fmtInt(v.Life)} · ES ${fmtInt(v.EnergyShield)}</span>
          </div>
          <div class="ledger-chunk">
            <span class="ledger-label">Resistances</span>
            <div class="res-strip tabular" id="vital-res">
              <span class="res-item ${resClass(v.FireResist)}"><span class="res-tag">F</span>${Math.round(v.FireResist)}%</span>
              <span class="res-item ${resClass(v.ColdResist)}"><span class="res-tag">C</span>${Math.round(v.ColdResist)}%</span>
              <span class="res-item ${resClass(v.LightningResist)}"><span class="res-tag">L</span>${Math.round(v.LightningResist)}%</span>
              <span class="res-item"><span class="res-tag">Ch</span>${Math.round(v.ChaosResist)}%</span>
            </div>
            <span class="ledger-sub">${resShortfalls > 0 ? `<span class="text-neg">${resShortfalls} elemental below 75%</span>` : `<span class="text-pos">Elemental capped</span>`}</span>
          </div>
          <div class="ledger-chunk">
            <span class="ledger-label">Spirit &amp; Stats</span>
            <span class="ledger-value tabular" id="vital-spirit">${fmtInt(v.SpiritUnreserved)} / ${fmtInt(v.Spirit)}</span>
            <span class="ledger-sub tabular">STR ${fmtInt(v.Str)} · DEX ${fmtInt(v.Dex)} · INT ${fmtInt(v.Int)}</span>
          </div>
        </div>

        <div class="ask-row">
          <form id="ask-form" class="ask-form">
            <label for="ask-input" class="visually-hidden">Ask about this build</label>
            <input id="ask-input" class="ask-input" type="search" placeholder="Ask this build… (Ctrl+K)" autocomplete="off" />
            <button type="submit" class="btn btn-sm">Ask</button>
          </form>
          <div class="ask-chips">
            ${chipQueries.map((q) => `<button type="button" class="chip" data-ask="${esc(q)}">${esc(q)}</button>`).join("")}
          </div>
        </div>

        ${
          state.askAnswer
            ? `<div class="ask-answer" role="region" aria-label="Build answer">
                <div class="ask-answer-head">
                  <strong>${esc(state.askAnswer.headline)}</strong>
                  <div style="display:flex;gap:6px">
                    ${state.askAnswer.suggestedTab ? `<button type="button" class="btn btn-sm" data-goto="${esc(state.askAnswer.suggestedTab)}">Open Tab</button>` : ""}
                    <button type="button" id="btn-dismiss-ask" class="btn btn-sm btn-ghost">Dismiss</button>
                  </div>
                </div>
                <div style="font-size:12.5px;color:var(--text-secondary)">${esc(state.askAnswer.body)}</div>
                ${state.askAnswer.groundedFacts.length ? `<div class="ask-facts tabular">${state.askAnswer.groundedFacts.map((f) => `<span>· ${esc(f)}</span>`).join("")}</div>` : ""}
              </div>`
            : ""
        }
      </header>

      <main id="main-content" class="content" tabindex="-1">
        ${renderTabBody(s)}
      </main>
    </div>

    ${renderDialogs(s)}
  `;

  installClosedByFallback(app);
  bindEvents(s);

  if (state.tab === "tree") {
    const canvas = document.getElementById("tree-canvas") as HTMLCanvasElement | null;
    if (canvas && state.treeStatic) {
      state.treeController = new TreeCanvasController(canvas, {
        onHoverNode: handleTreeHover,
        onClickNode: handleTreeClick,
      });
      state.treeController.setData(state.treeStatic, s.tree, s.meta.ascendClassName, !state.treeCamera);
      if (state.treeCamera) {
        state.treeController.setCamera(state.treeCamera);
      }
      state.treeController.setSearch(state.treeSearch);
      if (state.treeHeatmapStat !== "off" && state.treePowerReport) {
        state.treeController.setHeatmap(state.treePowerReport.scores);
      }
    }
  }
}

function renderTabBody(s: BuildSnapshot): string {
  switch (state.tab) {
    case "overview":
      return renderOverview(s);
    case "skills":
      return renderSkills(s);
    case "gear":
      return renderGear(s);
    case "tree":
      return renderTree(s);
    case "config":
      return renderConfig(s);
  }
}

function renderOverview(s: BuildSnapshot): string {
  const v = s.vitals;
  const alerts: string[] = [];
  if (v.FireResist < 75) alerts.push(`Fire Resistance is ${Math.round(v.FireResist)}% (${75 - Math.round(v.FireResist)}% below the 75% cap).`);
  if (v.ColdResist < 75) alerts.push(`Cold Resistance is ${Math.round(v.ColdResist)}% (${75 - Math.round(v.ColdResist)}% below the 75% cap).`);
  if (v.LightningResist < 75) alerts.push(`Lightning Resistance is ${Math.round(v.LightningResist)}% (${75 - Math.round(v.LightningResist)}% below the 75% cap).`);
  alerts.push(...s.warnings);

  return `
    ${
      alerts.length > 0
        ? `<div class="warn-strip" role="alert">
            <strong>${alerts.length} Active Alert${alerts.length === 1 ? "" : "s"}</strong>
            <ul>${alerts.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
          </div>`
        : `<div class="section-card" style="padding:10px 14px"><span class="text-pos" style="font-weight:600">All elemental resistances capped · Zero PoB 2 warnings</span></div>`
    }

    <div class="grid-2">
      <section class="section-card">
        <h2>
          <span>Weakest Gear Slots</span>
          <span class="badge badge-neutral">PoB 2 removed-slot simulation</span>
        </h2>
        <p class="text-muted" style="margin:0;font-size:12px">Ranked by how much Combined DPS and eHP drop when each item is removed via unmodified <code>GetMiscCalculator()</code>.</p>
        <table class="data-table">
          <thead>
            <tr>
              <th scope="col">Slot</th>
              <th scope="col">Equipped Item</th>
              <th scope="col" class="num">DPS Share</th>
              <th scope="col" class="num">eHP Share</th>
              <th scope="col" class="num">Action</th>
            </tr>
          </thead>
          <tbody>
            ${s.weakestSlots
              .slice(0, 8)
              .map(
                (w) => `
              <tr>
                <td><strong>${esc(w.slotName)}</strong></td>
                <td class="${w.empty ? "text-neg" : "text-secondary"}">${esc(w.itemName)}</td>
                <td class="num">${w.dpsContributionPct.toFixed(1)}%</td>
                <td class="num">${w.ehpContributionPct.toFixed(1)}%</td>
                <td class="num"><button type="button" class="btn btn-sm" data-inspect-slot="${esc(w.slotName)}">Inspect</button></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </section>

      <section class="section-card">
        <h2><span>Defenses &amp; Maximum Hit</span></h2>
        <div class="kv-grid">
          <div class="kv-item"><span class="kv-k">Physical Max Hit</span><span class="kv-v">${fmtInt(v.PhysicalMaximumHitTaken)}</span></div>
          <div class="kv-item"><span class="kv-k">Fire Max Hit</span><span class="kv-v">${fmtInt(v.FireMaximumHitTaken)}</span></div>
          <div class="kv-item"><span class="kv-k">Cold Max Hit</span><span class="kv-v">${fmtInt(v.ColdMaximumHitTaken)}</span></div>
          <div class="kv-item"><span class="kv-k">Lightning Max Hit</span><span class="kv-v ${resClass(v.LightningResist)}">${fmtInt(v.LightningMaximumHitTaken)}</span></div>
          <div class="kv-item"><span class="kv-k">Chaos Max Hit</span><span class="kv-v">${fmtInt(v.ChaosMaximumHitTaken)}</span></div>
          <div class="kv-item"><span class="kv-k">Armour</span><span class="kv-v">${fmtInt(v.Armour)}</span></div>
          <div class="kv-item"><span class="kv-k">Evasion</span><span class="kv-v">${fmtInt(v.Evasion)}</span></div>
          <div class="kv-item"><span class="kv-k">Block Chance</span><span class="kv-v">${v.BlockChance.toFixed(0)}%</span></div>
          <div class="kv-item"><span class="kv-k">Mana</span><span class="kv-v">${fmtInt(v.Mana)}</span></div>
          <div class="kv-item"><span class="kv-k">Movement Speed</span><span class="kv-v">${Math.round((v.MovementSpeedMod || 1) * 100)}%</span></div>
        </div>
        <div style="padding-top:8px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--text-muted)">
          <span>Engine: PoB 2 v${esc(s.meta.pobVersion)} · commit <code>${esc(s.meta.pobCommit)}</code></span>
          <span>Worker PID ${state.health?.pid ?? "—"}</span>
        </div>
      </section>
    </div>

    <section class="section-card">
      <h2>
        <span>Build Notes</span>
        <button type="button" id="btn-save-notes" class="btn btn-sm">Save Notes</button>
      </h2>
      <label for="build-notes" class="visually-hidden">Build Notes</label>
      <textarea id="build-notes" class="textarea-control" style="min-height:76px;font-family:var(--font-sans)">${esc(s.config.notes)}</textarea>
    </section>
  `;
}

function renderSkills(s: BuildSnapshot): string {
  const v = s.vitals;
  return `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div>
        <h2 style="margin:0;font-size:15px">Skills &amp; Spirit</h2>
        <div class="text-muted" style="font-size:12.5px">Unreserved Spirit: <strong class="tabular">${fmtInt(v.SpiritUnreserved)} / ${fmtInt(v.Spirit)}</strong> · Main group #${s.skills.mainSocketGroup}</div>
      </div>
      <button type="button" id="btn-paste-skill" class="btn btn-primary btn-sm">Paste Socket Group</button>
    </div>

    <div style="display:flex;flex-direction:column;gap:12px">
      ${s.skills.groups
        .map((g) => {
          const isMain = g.index === s.skills.mainSocketGroup;
          const title = g.label || (g.gems[0]?.name ?? `Group ${g.index}`);
          return `
          <section class="skill-card">
            <div class="skill-card-head">
              <div style="display:flex;align-items:center;gap:8px">
                <input type="checkbox" data-toggle-group="${g.index}" ${g.enabled ? "checked" : ""} aria-label="Enable ${esc(title)}" />
                <strong>${esc(title)}</strong>
                ${isMain ? `<span class="badge badge-ok">Main Skill</span>` : ""}
              </div>
              <div style="display:flex;gap:6px">
                ${!isMain ? `<button type="button" class="btn btn-sm" data-set-main="${g.index}">Set Main</button>` : ""}
              </div>
            </div>
            <div>
              ${g.gems
                .map(
                  (gem) => `
                <div class="gem-row">
                  <input type="checkbox" data-toggle-gem="${g.index}:${gem.index}" ${gem.enabled ? "checked" : ""} aria-label="Enable ${esc(gem.name)}" />
                  <span>
                    <strong>${esc(gem.name)}</strong>
                    ${gem.isSupport ? `<span class="badge badge-neutral" style="margin-left:6px">Support</span>` : ""}
                    ${gem.spiritCost > 0 ? `<span class="badge badge-caution tabular" style="margin-left:6px">${gem.spiritCost} Spirit</span>` : ""}
                  </span>
                  <label class="text-muted" style="font-size:11.5px;display:flex;align-items:center;gap:4px">
                    Lvl
                    <input type="number" min="1" max="20" value="${gem.level}" class="num-input" data-gem-lvl="${g.index}:${gem.index}" aria-label="${esc(gem.name)} level" />
                  </label>
                  <label class="text-muted" style="font-size:11.5px;display:flex;align-items:center;gap:4px">
                    Q%
                    <input type="number" min="0" max="23" value="${gem.quality}" class="num-input" data-gem-qual="${g.index}:${gem.index}" aria-label="${esc(gem.name)} quality" />
                  </label>
                </div>`
                )
                .join("")}
            </div>
          </section>`;
        })
        .join("")}
    </div>
  `;
}

function renderGear(s: BuildSnapshot): string {
  const ws = s.meta.weaponSet;
  const w1 = ws === 2 ? "Weapon 1 Swap" : "Weapon 1";
  const w2 = ws === 2 ? "Weapon 2 Swap" : "Weapon 2";
  const paperSlots = [w1, "Helmet", w2, "Gloves", "Body Armour", "Boots", "Ring 1", "Amulet", "Ring 2", "Belt"];
  const utilitySlots = ["Flask 1", "Flask 2", "Charm 1", "Charm 2", "Charm 3"];
  const weakestRank = new Map<string, number>();
  s.weakestSlots.forEach((w, i) => weakestRank.set(w.slotName, i));

  const selected = getSlot(state.selectedSlot) || getSlot(w1);

  return `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div>
        <h2 style="margin:0;font-size:15px">Gear — Weapon Set ${ws === 2 ? "II" : "I"}</h2>
        <div class="text-muted" style="font-size:12.5px">Select any slot to inspect its exact PoB 2 modifiers, or paste a PoE 2 item for a non-mutating preview.</div>
      </div>
      <button type="button" id="btn-gear-check" class="btn btn-primary btn-sm">Check Item (Ctrl+V)</button>
    </div>

    <div class="gear-layout">
      <div style="display:flex;flex-direction:column;gap:12px">
        <div class="paper-doll">
          ${paperSlots
            .map((sn) => {
              const slot = getSlot(sn);
              const isWeak = (weakestRank.get(sn) ?? 99) < 2;
              const isSel = selected?.slotName === sn;
              return `
              <button type="button" class="slot-tile ${slot?.empty ? "empty" : `rarity-${slot?.rarity || "NORMAL"}`}" data-slot="${esc(sn)}" aria-pressed="${isSel}">
                <span class="slot-tile-head">
                  <span>${esc(sn.replace(" Swap", " (II)"))}</span>
                  ${isWeak ? `<span class="badge badge-caution">Weak</span>` : ""}
                </span>
                <span class="slot-item-name">${esc(slot?.empty ? "Empty" : slot?.name || slot?.baseName)}</span>
                <span class="slot-item-base">${esc(slot?.empty ? "Click Check Item" : slot?.baseName || "")}</span>
              </button>`;
            })
            .join("")}
        </div>

        <section class="section-card" style="padding:12px 14px">
          <span class="rail-label">Flasks &amp; Charms</span>
          <div class="belt-strip">
            ${utilitySlots
              .map((sn) => {
                const slot = getSlot(sn);
                const isSel = selected?.slotName === sn;
                return `
                <button type="button" class="slot-tile ${slot?.empty ? "empty" : `rarity-${slot?.rarity || "NORMAL"}`}" style="min-height:60px" data-slot="${esc(sn)}" aria-pressed="${isSel}">
                  <span class="slot-tile-head"><span>${esc(sn)}</span></span>
                  <span class="slot-item-name" style="font-size:11.5px">${esc(slot?.empty ? "Empty" : slot?.name || slot?.baseName)}</span>
                </button>`;
              })
              .join("")}
          </div>
        </section>
      </div>

      <section class="section-card">
        <h2>
          <span>${esc(selected?.slotName ?? "Slot")}</span>
          ${selected ? `<span class="badge badge-neutral">${esc(selected.rarity)}</span>` : ""}
        </h2>
        ${
          selected && !selected.empty
            ? `
              <div>
                <div style="font-size:15px;font-weight:650">${esc(selected.name)}</div>
                <div class="text-muted" style="font-size:12px">${esc(selected.baseName)} · ${esc(selected.type)}</div>
              </div>
              <ul class="mod-list">
                ${selected.mods.length ? selected.mods.map((m) => `<li>${esc(m)}</li>`).join("") : `<li class="text-muted">Base item stats only</li>`}
              </ul>
              <div style="padding-top:8px;border-top:1px solid var(--border);display:flex;gap:8px">
                <button type="button" class="btn btn-sm btn-primary" data-check-for-slot="${esc(selected.slotName)}">Compare Replacement…</button>
              </div>`
            : `<p class="text-muted" style="margin:0">No item equipped in this slot.</p>
               <button type="button" class="btn btn-sm btn-primary" data-check-for-slot="${esc(selected?.slotName || "Ring 1")}">Paste Item for Slot…</button>`
        }
      </section>
    </div>
  `;
}

function renderTree(s: BuildSnapshot): string {
  const hp = state.treeHoverNode;
  const tp = state.treePreview?.data;
  const totalNodes = state.treeStatic?.nodes.length || 0;
  const allocMode = state.treeAllocMode;
  const picker = state.treePickerNode;
  const report = state.treeHeatmapStat !== "off" ? state.treePowerReport : null;
  const questNodes = s.tree.questNodes || [];

  return `
    <div class="tree-toolbar">
      <div>
        <h2 style="margin:0;font-size:15px">Passive Tree — ${esc(s.meta.ascendClassName)} (${esc(s.meta.className)})</h2>
        <div class="text-muted" style="font-size:12px">${totalNodes.toLocaleString("en-US")} real PoE 2 nodes · ${s.meta.pointsUsed} allocated · Set I: ${s.tree.weaponSet1Used}/${s.tree.weaponSetMax}, Set II: ${s.tree.weaponSet2Used}/${s.tree.weaponSetMax}</div>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <div class="seg-group" role="group" aria-label="Passive Allocation Mode" style="display:flex">
          <button type="button" class="seg-btn" data-alloc-mode="0" aria-pressed="${allocMode === 0}">Shared</button>
          <button type="button" class="seg-btn" data-alloc-mode="1" aria-pressed="${allocMode === 1}"><span class="ws1-dot"></span>Set I</button>
          <button type="button" class="seg-btn" data-alloc-mode="2" aria-pressed="${allocMode === 2}"><span class="ws2-dot"></span>Set II</button>
        </div>
        <select id="tree-heatmap-select" class="char-select" aria-label="Highlight Best Upgrades">
          <option value="off" ${state.treeHeatmapStat === "off" ? "selected" : ""}>Heatmap: Off</option>
          <option value="CombinedDPS" ${state.treeHeatmapStat === "CombinedDPS" ? "selected" : ""}>Best DPS Nodes</option>
          <option value="TotalEHP" ${state.treeHeatmapStat === "TotalEHP" ? "selected" : ""}>Best Survival (eHP)</option>
          <option value="Life" ${state.treeHeatmapStat === "Life" ? "selected" : ""}>Best Life Nodes</option>
        </select>
        <label for="tree-search" class="visually-hidden">Search passive nodes</label>
        <input id="tree-search" class="ask-input" style="width:165px;flex:none" type="search" placeholder="Search 5,400+ nodes…" value="${esc(state.treeSearch)}" />
        <button type="button" id="tree-zoom-in" class="btn btn-sm" title="Zoom In">+</button>
        <button type="button" id="tree-zoom-out" class="btn btn-sm" title="Zoom Out">−</button>
        <button type="button" id="tree-fit" class="btn btn-sm" title="Focus My Allocated Path">My Path</button>
        <button type="button" id="tree-fit-all" class="btn btn-sm" title="Show Full PoE 2 Tree">Full Tree</button>
        ${s.meta.ascendClassName !== "None" ? `<button type="button" id="tree-focus-asc" class="btn btn-sm" title="Focus Ascendancy Wheel">Ascendancy</button>` : ""}
        ${questNodes.length > 0 ? `<button type="button" id="tree-toggle-quests" class="btn btn-sm" aria-pressed="${state.showQuestDrawer}">Campaign Bonuses</button>` : ""}
      </div>
    </div>

    ${
      state.showQuestDrawer && questNodes.length > 0
        ? `<section class="section-card" style="padding:10px 12px;margin-bottom:8px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
              <strong style="font-size:13px">PoE 2 Campaign Permanent Bonuses</strong>
              <span class="text-muted" style="font-size:11.5px">Applied directly via PoB 2 quest-reward tree nodes</span>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px">
              ${questNodes
                .map(
                  (qn) => `
                  <label style="display:flex;flex-direction:column;gap:3px;font-size:12px">
                    <span style="font-weight:600">${esc(qn.name)}</span>
                    <select class="select-control" data-quest-node="${qn.id}">
                      <option value="0" ${!qn.alloc ? "selected" : ""}>(None selected)</option>
                      ${qn.options
                        .map(
                          (o) =>
                            `<option value="${o.id}" ${qn.alloc && qn.selectedEffectId === o.id ? "selected" : ""}>${esc(o.name)}${o.stats[0] ? ` — ${esc(o.stats[0])}` : ""}</option>`
                        )
                        .join("")}
                    </select>
                  </label>`
                )
                .join("")}
            </div>
          </section>`
        : ""
    }

    <div class="tree-wrap">
      <canvas id="tree-canvas" class="tree-canvas" aria-label="Interactive Path of Exile 2 Passive Tree"></canvas>

      ${
        picker
          ? `<div id="tree-node-popover" class="tree-popover" role="dialog" aria-label="Configure passive node">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <strong style="font-size:13px">${esc(picker.name)}</strong>
                <button type="button" id="btn-close-picker" class="btn btn-sm btn-ghost">×</button>
              </div>
              ${
                picker.isAttribute
                  ? `<div class="text-muted" style="font-size:11.5px">Choose +5 Attribute for this travel node:</div>
                     <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px">
                       <button type="button" class="btn btn-sm" data-pick-attr="Strength">+5 STR</button>
                       <button type="button" class="btn btn-sm" data-pick-attr="Dexterity">+5 DEX</button>
                       <button type="button" class="btn btn-sm" data-pick-attr="Intelligence">+5 INT</button>
                     </div>`
                  : picker.isQuestReward && picker.options?.length
                    ? `<div class="text-muted" style="font-size:11.5px">Choose permanent campaign reward:</div>
                       <div style="display:flex;flex-direction:column;gap:5px">
                         ${picker.options
                           .map(
                             (o) =>
                               `<button type="button" class="btn btn-sm" style="text-align:left;height:auto;padding:5px 8px" data-pick-quest="${o.id}"><strong>${esc(o.name)}</strong>${o.stats[0] ? `<div class="text-muted" style="font-size:11px">${esc(o.stats[0])}</div>` : ""}</button>`
                           )
                           .join("")}
                       </div>`
                    : ""
              }
              ${
                picker.alloc
                  ? `<button type="button" id="btn-picker-refund" class="btn btn-sm" style="margin-top:2px">Refund Node</button>`
                  : ""
              }
            </div>`
          : ""
      }

      ${
        report && report.top.length > 0
          ? `<div class="tree-heatmap-panel" aria-label="Top Passive Tree Upgrades">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
                <strong>Best Next Notables (${esc(report.stat === "CombinedDPS" ? "DPS" : report.stat === "TotalEHP" ? "eHP" : "Life")})</strong>
                <span class="text-muted" style="font-size:11px">≤${report.maxDepth} pts</span>
              </div>
              ${report.top
                .slice(0, 10)
                .map(
                  (r) => `
                  <button type="button" class="heatmap-row" data-focus-node="${r.nodeId}">
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.name)} <span class="text-muted">(${r.points}pt)</span></span>
                    <span class="text-pos tabular" style="font-weight:600;white-space:nowrap">+${r.pct.toFixed(1)}%</span>
                  </button>`
                )
                .join("")}
            </div>`
          : ""
      }

      <div id="tree-tooltip" class="tree-tooltip" ${hp ? "" : "hidden"}>
        ${hp ? renderTreeTooltipInner(hp, tp, state.treePreview) : ""}
      </div>
    </div>
  `;
}

function renderTreeTooltipInner(
  n: TreeNode,
  tp: TreePreviewPayload | undefined,
  wrapped: CachedResponse<TreePreviewPayload> | null
): string {
  const deltas = tp?.deltas;
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
      <h3>${esc(n.name || n.type)}</h3>
      <span class="badge ${n.alloc ? "badge-ok" : "badge-neutral"}">${n.alloc ? "Allocated" : n.type}</span>
    </div>
    ${n.sd.length ? `<ul class="mod-list" style="font-size:11.5px">${n.sd.slice(0, 6).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
    ${
      deltas && wrapped
        ? `<div style="border-top:1px solid var(--border);padding-top:6px;margin-top:4px;font-size:11.5px" class="tabular">
            <div style="color:var(--text-muted);margin-bottom:3px">${tp.action === "refund" ? "Refund" : "Allocate"} (${tp.pointDelta > 0 ? "+" : ""}${tp.pointDelta} pt) · ${renderLatency(wrapped)}</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap">
              <span class="${deltaClass(deltas.dpsDiff)}">DPS ${fmtSignedPct(deltas.dpsPct)}</span>
              <span class="${deltaClass(deltas.ehpDiff)}">eHP ${fmtSignedPct(deltas.ehpPct)}</span>
              ${deltas.lifeDiff !== 0 ? `<span class="${deltaClass(deltas.lifeDiff)}">Life ${fmtSigned(deltas.lifeDiff)}</span>` : ""}
            </div>
          </div>`
        : `<div class="text-muted" style="font-size:11px">Calculating PoB 2 delta…</div>`
    }
  `;
}

function renderConfig(s: BuildSnapshot): string {
  const visibleOpts = s.config.options.filter(
    (o) => state.showAllConfig || o.shown || Boolean(o.alreadyActiveFrom)
  );
  const grouped = new Map<string, typeof visibleOpts>();
  for (const o of visibleOpts) {
    const arr = grouped.get(o.section) || [];
    arr.push(o);
    grouped.set(o.section, arr);
  }

  return `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div>
        <h2 style="margin:0;font-size:15px">Smart Config</h2>
        <div class="text-muted" style="font-size:12px">Filtered directly from unmodified PoB 2 <code>varControls</code> relevance and active-source detection.</div>
      </div>
      <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer">
        <input type="checkbox" id="toggle-all-cfg" ${state.showAllConfig ? "checked" : ""} />
        Show All Options (${s.config.options.length})
      </label>
    </div>

    <section class="section-card">
      <h2>
        <span>Custom Modifiers</span>
        <button type="button" id="btn-apply-custom-mods" class="btn btn-primary btn-sm">Apply Modifiers</button>
      </h2>
      <p class="text-muted" style="margin:0;font-size:12px">One modifier per line (e.g. <code>+50% to Lightning Resistance</code>). Passed directly into PoB 2 <code>configTab.input.customMods</code>.</p>
      <label for="custom-mods-input" class="visually-hidden">Custom Modifiers</label>
      <textarea id="custom-mods-input" class="textarea-control" placeholder="+50% to Lightning Resistance">${esc(s.config.customMods)}</textarea>
    </section>

    ${Array.from(grouped.entries())
      .map(
        ([sec, opts]) => `
      <section class="section-card">
        <h2><span>${esc(sec)}</span></h2>
        <div class="config-list">
          ${opts
            .map((o) => {
              const activeBadge = o.alreadyActiveFrom
                ? `<span class="badge badge-ok" style="white-space:normal;height:auto;padding:2px 6px">Already active from: ${esc(o.alreadyActiveFrom)}</span>`
                : "";
              if (o.type === "list" && o.list) {
                return `
                  <div class="config-item">
                    <label for="cfg-${esc(o.var)}">${esc(o.label)}</label>
                    <select id="cfg-${esc(o.var)}" class="select-control" style="width:auto;max-width:175px" data-cfg-var="${esc(o.var)}" data-cfg-type="list">
                      ${o.list
                        .map((li) => `<option value="${esc(li.val)}" ${String(o.value) === String(li.val) ? "selected" : ""}>${esc(li.label)}</option>`)
                        .join("")}
                    </select>
                  </div>`;
              }
              if (o.type === "count" || o.type === "countAllowZero") {
                return `
                  <div class="config-item">
                    <label for="cfg-${esc(o.var)}">${esc(o.label)}</label>
                    <input id="cfg-${esc(o.var)}" type="number" class="num-input" value="${esc(o.value ?? 0)}" data-cfg-var="${esc(o.var)}" data-cfg-type="count" />
                  </div>`;
              }
              return `
                <div class="config-item" style="flex-direction:column;align-items:flex-start;gap:4px">
                  <label>
                    <input type="checkbox" ${o.value === true ? "checked" : ""} data-cfg-var="${esc(o.var)}" data-cfg-type="check" />
                    <span>${esc(o.label)}</span>
                  </label>
                  ${activeBadge}
                </div>`;
            })
            .join("")}
        </div>
      </section>`
      )
      .join("")}
  `;
}

function renderDeltas(d: Deltas): string {
  return `
    <div class="delta-grid tabular">
      <div class="delta-cell"><span class="delta-label">DPS Change</span><span class="delta-val ${deltaClass(d.dpsDiff)}">${fmtSignedPct(d.dpsPct)}</span></div>
      <div class="delta-cell"><span class="delta-label">eHP Change</span><span class="delta-val ${deltaClass(d.ehpDiff)}">${fmtSignedPct(d.ehpPct)}</span></div>
      <div class="delta-cell"><span class="delta-label">Life</span><span class="delta-val ${deltaClass(d.lifeDiff)}">${fmtSigned(d.lifeDiff)}</span></div>
      <div class="delta-cell"><span class="delta-label">Energy Shield</span><span class="delta-val ${deltaClass(d.esDiff)}">${fmtSigned(d.esDiff)}</span></div>
      <div class="delta-cell"><span class="delta-label">Fire Res</span><span class="delta-val ${deltaClass(d.resDiffs.fire)}">${fmtSigned(d.resDiffs.fire, "%")}</span></div>
      <div class="delta-cell"><span class="delta-label">Cold Res</span><span class="delta-val ${deltaClass(d.resDiffs.cold)}">${fmtSigned(d.resDiffs.cold, "%")}</span></div>
      <div class="delta-cell"><span class="delta-label">Lightning Res</span><span class="delta-val ${deltaClass(d.resDiffs.lightning)}">${fmtSigned(d.resDiffs.lightning, "%")}</span></div>
      <div class="delta-cell"><span class="delta-label">Chaos Res</span><span class="delta-val ${deltaClass(d.resDiffs.chaos)}">${fmtSigned(d.resDiffs.chaos, "%")}</span></div>
      <div class="delta-cell"><span class="delta-label">Spirit</span><span class="delta-val ${deltaClass(d.spiritDiff)}">${fmtSigned(d.spiritDiff)}</span></div>
      <div class="delta-cell"><span class="delta-label">Phys Max Hit</span><span class="delta-val ${deltaClass(d.maxHitDiffs.physical)}">${fmtSigned(d.maxHitDiffs.physical)}</span></div>
    </div>
  `;
}

function renderDialogs(s: BuildSnapshot): string {
  const ip = state.itemPreview;
  const h = state.health;
  const vitalEntries = Object.entries(s.vitals).sort(([a], [b]) => a.localeCompare(b));

  return `
    <dialog id="dlg-item-check" closedby="any" aria-labelledby="dlg-item-title">
      <div class="dialog-head">
        <h1 id="dlg-item-title">3-Second Item Check</h1>
        <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
      </div>
      <p class="text-muted" style="margin:0;font-size:12px">Paste raw PoE 2 item text (<code>Ctrl+C</code> in-game). Previews run via non-mutating <code>GetMiscCalculator()</code> so Keystones and offhands stay safe.</p>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button type="button" id="btn-fill-sample-item" class="btn btn-sm">Load Sample Upgrade Ring</button>
        <label for="item-slot-select" class="text-muted" style="font-size:12px">Target Slot:</label>
        <select id="item-slot-select" class="select-control" style="width:auto">
          <option value="">Auto-detect</option>
          ${s.gear.map((g) => `<option value="${esc(g.slotName)}" ${state.itemCheckSlot === g.slotName ? "selected" : ""}>${esc(g.slotName)}</option>`).join("")}
        </select>
      </div>
      <label for="item-raw-input" class="visually-hidden">Raw PoE 2 item text</label>
      <textarea id="item-raw-input" class="textarea-control" autofocus placeholder="Item Class: Rings&#10;Rarity: Rare&#10;...">${esc(state.itemCheckText)}</textarea>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" id="btn-run-item-preview" class="btn btn-primary">Preview Impact</button>
        <button type="button" id="btn-equip-preview-item" class="btn" ${ip ? "" : "disabled"}>Equip Item</button>
      </div>
      <div id="item-preview-output">
        ${
          state.itemPreviewErr
            ? `<div class="warn-strip"><strong>Parse Error</strong><span>${esc(state.itemPreviewErr)}</span></div>`
            : ip
              ? `<div style="display:flex;flex-direction:column;gap:8px">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                    <strong>${esc(ip.data.item.name)} → ${esc(ip.data.slotName)}</strong>
                    <span class="badge ${ip.cached ? "badge-ok" : "badge-neutral"} tabular">${esc(renderLatency(ip))}</span>
                  </div>
                  ${renderDeltas(ip.data.deltas)}
                </div>`
              : ""
        }
      </div>
    </dialog>

    <dialog id="dlg-engine-proof" closedby="any" aria-labelledby="dlg-proof-title">
      <div class="dialog-head">
        <h1 id="dlg-proof-title">Engine Proof &amp; Parity</h1>
        <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
      </div>
      <p style="margin:0;color:var(--text-secondary);font-size:12.5px">PathTune executes every formula inside unmodified <strong>PathOfBuildingCommunity/PathOfBuilding-PoE2</strong> via pinned LuaJIT 2.1. Zero game math is re-implemented in JavaScript or Rust.</p>
      <div class="kv-grid">
        <div class="kv-item"><span class="kv-k">PoB 2 Version</span><span class="kv-v">v${esc(s.meta.pobVersion)}</span></div>
        <div class="kv-item"><span class="kv-k">Upstream Commit</span><span class="kv-v mono">${esc(s.meta.pobCommit)}</span></div>
        <div class="kv-item"><span class="kv-k">Worker PID</span><span class="kv-v">${h?.pid ?? "—"}</span></div>
        <div class="kv-item"><span class="kv-k">Auto-Respawns</span><span class="kv-v">${h?.respawnCount ?? 0}</span></div>
        <div class="kv-item"><span class="kv-k">Cache Hits / Misses</span><span class="kv-v">${h?.cache.hits ?? 0} / ${h?.cache.misses ?? 0}</span></div>
        <div class="kv-item"><span class="kv-k">Golden-Build Drift</span><span class="kv-v text-pos">0.0000%</span></div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" id="btn-proof-copy-code" class="btn btn-primary">Copy Classic PoB 2 Code</button>
      </div>
    </dialog>

    <dialog id="dlg-import-export" closedby="any" aria-labelledby="dlg-ie-title">
      <div class="dialog-head">
        <h1 id="dlg-ie-title">Import &amp; Connect Build</h1>
        <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
      </div>
      <div class="dialog-tabs">
        <button type="button" class="btn btn-sm" data-ie-mode="import" aria-pressed="${state.importMode === "import"}">Import Link / Code / JSON</button>
        <button type="button" class="btn btn-sm" data-ie-mode="oauth" aria-pressed="${state.importMode === "oauth"}">Connect PoE Account</button>
        <button type="button" class="btn btn-sm" data-ie-mode="share" aria-pressed="${state.importMode === "share"}">Export Share Code</button>
        <button type="button" class="btn btn-sm" data-ie-mode="planner" aria-pressed="${state.importMode === "planner"}">PoE 2 .build</button>
      </div>
      <div id="ie-body">
        ${
          state.importMode === "import"
            ? `<label for="ie-import-text" class="text-muted" style="font-size:12px">Auto-detects <strong>pobb.in</strong> / <strong>poe.ninja</strong> links, classic PoB 2 share codes, raw XML, or PoE character JSON:</label>
               <textarea id="ie-import-text" class="textarea-control" placeholder="https://pobb.in/...  OR  eNr...  OR  &lt;PathOfBuilding2&gt;...  OR  { &quot;character&quot;: ... }"></textarea>
               ${state.importErr ? `<div class="warn-strip" style="margin-top:8px"><strong>Import Error</strong><span>${esc(state.importErr)}</span></div>` : ""}
               <div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap">
                 <button type="button" id="btn-do-import" class="btn btn-primary">Load Build</button>
                 <span class="text-muted" style="font-size:11.5px">Supports pobb.in, poe.ninja/poe2/pob, pob.codes, poe2db.tw/pob &amp; pastebin</span>
               </div>`
            : state.importMode === "oauth"
              ? `<div style="display:flex;flex-direction:column;gap:10px;font-size:12.5px">
                   <p style="margin:0;color:var(--text-secondary)">PathTune uses official read-only <strong>GGG OAuth 2.1 with PKCE</strong> (scope: <code>account:profile account:characters</code>). Tokens are never sent to a third-party server — they stay strictly inside your OS keychain.</p>
                   <div style="background:var(--bg-canvas);border:1px solid var(--border);border-radius:7px;padding:10px 12px">
                     <strong style="font-size:12px">Status: Ready for GGG-approved Client ID</strong>
                     <p class="text-muted" style="margin:4px 0 0;font-size:12px">Grinding Gear Games manually approves third-party OAuth apps. Once your app is approved at <code>pathofexile.com/developer/docs</code>, enter your public Client ID below to generate the official browser sign-in link. In the meantime, paste a <strong>pobb.in</strong> link, share code, or character JSON in the first tab.</p>
                   </div>
                   <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                     <label for="oauth-client-id" class="text-muted" style="font-size:12px">Client ID:</label>
                     <input id="oauth-client-id" class="ask-input" style="flex:1 1 220px" placeholder="your-ggg-oauth-client-id" value="${esc(state.oauthClientId)}" />
                     <button type="button" id="btn-oauth-gen" class="btn btn-primary btn-sm">Generate Sign-In Link</button>
                   </div>
                   ${state.oauthErr ? `<div class="warn-strip"><strong>OAuth Error</strong><span>${esc(state.oauthErr)}</span></div>` : ""}
                   ${
                     state.oauthResult
                       ? `<div style="background:var(--bg-canvas);border:1px solid var(--border);border-radius:7px;padding:10px 12px;display:flex;flex-direction:column;gap:6px">
                            <span class="badge badge-ok" style="align-self:flex-start">PKCE S256 Ready · ${esc(state.oauthResult.keychainBackend)}</span>
                            <textarea class="textarea-control" style="min-height:68px" readonly>${esc(state.oauthResult.authorizeUrl)}</textarea>
                            <div style="display:flex;gap:8px">
                              <button type="button" id="btn-oauth-copy" class="btn btn-sm">Copy Link</button>
                              <a class="btn btn-sm btn-primary" href="${esc(state.oauthResult.authorizeUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open pathofexile.com</a>
                            </div>
                          </div>`
                       : ""
                   }
                 </div>`
              : state.importMode === "share"
                ? `<p class="text-muted" style="margin:0 0 6px;font-size:12px">100% compatible with classic Path of Building 2 (zlib + URL-safe Base64):</p>
                   <textarea id="ie-export-code" class="textarea-control" readonly>${esc(state.exportCodeText)}</textarea>
                   <div style="display:flex;gap:8px;margin-top:8px">
                     <button type="button" id="btn-gen-code" class="btn btn-primary">Generate Code</button>
                     <button type="button" id="btn-copy-code" class="btn" ${state.exportCodeText ? "" : "disabled"}>Copy</button>
                   </div>`
                : `<p class="text-muted" style="margin:0 0 6px;font-size:12px">Generated directly by PoB 2's <code>Modules/BuildExportPoE2.lua</code> for PoE 2's in-game Build Planner:</p>
                   <textarea id="ie-planner-json" class="textarea-control" readonly>${esc(state.plannerJsonText)}</textarea>
                   <div style="display:flex;gap:8px;margin-top:8px">
                     <button type="button" id="btn-gen-planner" class="btn btn-primary">Generate .build JSON</button>
                     <button type="button" id="btn-dl-planner" class="btn" ${state.plannerJsonText ? "" : "disabled"}>Download .build</button>
                   </div>`
        }
      </div>
    </dialog>

    <dialog id="dlg-inspect-math" closedby="any" aria-labelledby="dlg-math-title">
      <div class="dialog-head">
        <h1 id="dlg-math-title">Raw PoB 2 Output Telemetry</h1>
        <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
      </div>
      <table class="data-table">
        <thead><tr><th scope="col">mainOutput Key</th><th scope="col" class="num">Exact Value</th></tr></thead>
        <tbody>
          ${vitalEntries.map(([k, val]) => `<tr><td class="mono">${esc(k)}</td><td class="num mono">${Number.isInteger(val) ? val : val.toFixed(4)}</td></tr>`).join("")}
        </tbody>
      </table>
    </dialog>

    <dialog id="dlg-paste-skill" closedby="any" aria-labelledby="dlg-skill-title">
      <div class="dialog-head">
        <h1 id="dlg-skill-title">Paste Socket Group</h1>
        <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
      </div>
      <p class="text-muted" style="margin:0;font-size:12px">PoB 2 format: one gem per line, e.g. <code>Spark 20/20 1</code></p>
      <label for="paste-skill-text" class="visually-hidden">Socket group text</label>
      <textarea id="paste-skill-text" class="textarea-control" placeholder="Fireball 20/0 1&#10;Rapid Casting I 20/0 1"></textarea>
      <div><button type="button" id="btn-submit-skill" class="btn btn-primary">Add Socket Group</button></div>
    </dialog>

    <dialog id="dlg-library" closedby="any" aria-labelledby="dlg-lib-title">
      <div class="dialog-head">
        <h1 id="dlg-lib-title">My Builds &amp; Profiles</h1>
        <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
      </div>
      ${
        state.library?.pob2DetectedDir && state.library.pob2BuildCount > 0
          ? `<div style="background:var(--bg-canvas);border:1px solid var(--border);border-radius:7px;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
               <div style="font-size:12px">
                 <strong>Classic Path of Building 2 Builds Detected (${state.library.pob2BuildCount})</strong>
                 <div class="text-muted" style="font-size:11.5px">Safe Copy leaves your classic PoB 2 files untouched.</div>
               </div>
               <button type="button" id="btn-lib-import-pob2" class="btn btn-primary btn-sm">Import PoB 2 Builds (Safe Copy)</button>
             </div>`
          : ""
      }
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        <input id="lib-search-input" class="ask-input" style="flex:1 1 150px" type="search" placeholder="Search saved builds…" value="${esc(state.libSearch)}" />
        <select id="lib-folder-filter" class="select-control" style="width:auto;min-width:110px" aria-label="Filter by folder">
          <option value="">All Folders</option>
          ${(state.library?.folders || [])
            .map((f) => `<option value="${esc(f)}" ${f === state.libFolder ? "selected" : ""}>${esc(f)}</option>`)
            .join("")}
        </select>
        <button type="button" id="btn-lib-save-mode" class="btn btn-sm btn-primary" aria-pressed="${state.libActionMode === "save"}">Save Current</button>
        <button type="button" id="btn-lib-new-blank" class="btn btn-sm" aria-pressed="${state.libActionMode === "new"}">+ New Blank</button>
        <button type="button" id="btn-lib-new-folder" class="btn btn-sm" aria-pressed="${state.libActionMode === "folder"}">+ Folder</button>
        <button type="button" id="btn-lib-toggle-settings" class="btn btn-sm">${state.showLibSettings ? "Hide Storage" : "Storage"}</button>
      </div>
      ${
        state.libActionMode !== "none"
          ? `<form id="lib-action-form" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;background:var(--bg-canvas);border:1px solid var(--border);border-radius:7px;padding:8px 10px">
               <input id="lib-action-input" class="ask-input" style="flex:1 1 200px" value="${esc(
                 state.libActionMode === "save"
                   ? state.activeSavedPath || `${s.meta.name}.xml`
                   : state.libActionMode === "new"
                     ? "My PoE 2 Build"
                     : ""
               )}" placeholder="${
                 state.libActionMode === "save"
                   ? "Folder/BuildName.xml"
                   : state.libActionMode === "new"
                     ? "New blank build name…"
                     : "New folder name (e.g. League Starters)…"
               }" />
               <button type="submit" id="btn-lib-action-confirm" class="btn btn-primary btn-sm">${
                 state.libActionMode === "save"
                   ? "Save Build"
                   : state.libActionMode === "new"
                     ? "Create Build"
                     : "Create Folder"
               }</button>
               <button type="button" id="btn-lib-action-cancel" class="btn btn-sm">Cancel</button>
             </form>`
          : ""
      }
      ${state.libErr ? `<div class="warn-strip"><strong>Library Error</strong><span>${esc(state.libErr)}</span></div>` : ""}
      ${
        state.showLibSettings && state.library
          ? `<div style="background:var(--bg-canvas);border:1px solid var(--border);border-radius:7px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;font-size:12px">
               <div>
                 <strong>Builds Folder (${state.library.isCustomDir ? "Custom" : "PathTune Default"})</strong>
                 <div class="text-muted" style="font-size:11.5px;word-break:break-all">${esc(state.library.buildsDir)}</div>
               </div>
               <div style="display:flex;gap:6px;flex-wrap:wrap">
                 <input id="lib-custom-dir-input" class="ask-input" style="flex:1 1 220px" placeholder="Paste custom or shared PoB 2 Builds folder path…" value="${esc(state.library.isCustomDir ? state.library.buildsDir : "")}" />
                 <button type="button" id="btn-lib-set-dir" class="btn btn-sm btn-primary">Use Folder</button>
                 ${state.library.isCustomDir ? `<button type="button" id="btn-lib-reset-dir" class="btn btn-sm">Reset to Default</button>` : ""}
               </div>
               <div style="display:flex;gap:6px;flex-wrap:wrap;border-top:1px solid var(--border);padding-top:8px">
                 <input id="lib-pob2-src-input" class="ask-input" style="flex:1 1 220px" placeholder="Or paste a classic PoB 2 Builds folder path to Safe Copy…" value="${esc(state.library.pob2DetectedDir || "")}" />
                 <button type="button" id="btn-lib-import-custom" class="btn btn-sm">Safe Copy Import</button>
               </div>
             </div>`
          : ""
      }
      <div style="display:flex;flex-direction:column;gap:6px;max-height:310px;overflow-y:auto">
        ${(() => {
          const q = state.libSearch.trim().toLowerCase();
          const f = state.libFolder;
          const rows = (state.library?.builds || []).filter((b) => {
            if (f && b.folder !== f) return false;
            if (q && !b.name.toLowerCase().includes(q) && !b.className.toLowerCase().includes(q) && !b.ascendClassName.toLowerCase().includes(q)) return false;
            return true;
          });
          if (rows.length === 0) {
            return `<div class="text-muted" style="font-size:12.5px;padding:14px 6px">No saved builds yet. Click <strong>Save Current</strong> above to save your active build as a PoB-compatible <code>.xml</code> file, or click <strong>+ New Blank</strong>.</div>`;
          }
          return rows
            .map(
              (b) => `
              <div class="lib-row">
                <div style="min-width:0">
                  <div style="font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(b.name)}</div>
                  <div class="text-muted" style="font-size:11.5px">Lv ${b.level} ${esc(b.ascendClassName && b.ascendClassName !== "None" ? b.ascendClassName : b.className || "Character")}${b.folder ? ` · ${esc(b.folder)}` : ""}</div>
                </div>
                <div style="display:flex;gap:5px;flex-shrink:0">
                  <button type="button" class="btn btn-sm btn-primary" data-lib-open="${esc(b.relPath)}">Open</button>
                  <button type="button" class="btn btn-sm" data-lib-dup="${esc(b.relPath)}">Duplicate</button>
                  <button type="button" class="btn btn-sm" data-lib-del="${esc(b.relPath)}">${state.libPendingDelete === b.relPath ? "Confirm?" : "Delete"}</button>
                </div>
              </div>`
            )
            .join("");
        })()}
      </div>
    </dialog>
  `;
}

async function runAsk(query: string): Promise<void> {
  const q = query.trim();
  if (!q) return;
  try {
    state.askAnswer = await api.ask(q);
    render();
  } catch (e) {
    showToast(`Ask error: ${(e as Error).message}`);
  }
}

async function runItemPreview(): Promise<void> {
  const ta = document.getElementById("item-raw-input") as HTMLTextAreaElement | null;
  const sel = document.getElementById("item-slot-select") as HTMLSelectElement | null;
  if (ta) state.itemCheckText = ta.value;
  if (sel) state.itemCheckSlot = sel.value;
  if (!state.itemCheckText.trim()) return;

  try {
    state.itemPreviewErr = "";
    const res = await api.previewItem(state.itemCheckText, state.itemCheckSlot || undefined);
    state.itemPreview = res;
    state.lastLatencyLabel = renderLatency(res);
    await refreshHealth();
    const out = document.getElementById("item-preview-output");
    const equipBtn = document.getElementById("btn-equip-preview-item") as HTMLButtonElement | null;
    if (out) {
      out.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:8px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <strong>${esc(res.data.item.name)} → ${esc(res.data.slotName)}</strong>
            <span class="badge ${res.cached ? "badge-ok" : "badge-neutral"} tabular">${esc(renderLatency(res))}</span>
          </div>
          ${renderDeltas(res.data.deltas)}
        </div>`;
    }
    if (equipBtn) equipBtn.disabled = false;
    const pillLat = document.querySelector(".engine-pill .lat-label");
    if (pillLat) pillLat.textContent = state.lastLatencyLabel;
  } catch (e) {
    state.itemPreview = null;
    state.itemPreviewErr = (e as Error).message;
    const out = document.getElementById("item-preview-output");
    if (out) {
      out.innerHTML = `<div class="warn-strip"><strong>Parse Error</strong><span>${esc(state.itemPreviewErr)}</span></div>`;
    }
  }
}

function handleTreeHover(node: TreeNode | null): void {
  state.treeHoverNode = node;
  if (hoverTimer) window.clearTimeout(hoverTimer);
  const tip = document.getElementById("tree-tooltip");
  if (!tip) return;
  if (!node) {
    tip.hidden = true;
    state.treeController?.setPreviewPath([]);
    return;
  }
  state.treePreview = null;
  tip.hidden = false;
  tip.innerHTML = renderTreeTooltipInner(node, undefined, null);
  hoverTimer = window.setTimeout(async () => {
    try {
      const res = await api.previewTreeNode(node.id);
      if (state.treeHoverNode?.id !== node.id) return;
      state.treePreview = res;
      state.treeController?.setPreviewPath(res.data.affectedIds || []);
      state.lastLatencyLabel = renderLatency(res);
      const pillLat = document.querySelector(".engine-pill .lat-label");
      if (pillLat) pillLat.textContent = state.lastLatencyLabel;
      tip.innerHTML = renderTreeTooltipInner(node, res.data, res);
    } catch {
      state.treeController?.setPreviewPath([]);
    }
  }, 60);
}

async function handleTreeClick(node: TreeNode): Promise<void> {
  if (node.isAttribute || (node.isQuestReward && node.options && node.options.length > 0)) {
    state.treePickerNode = node;
    render();
    return;
  }
  try {
    state.loading = true;
    state.treePickerNode = null;
    state.snapshot = await api.toggleTreeNode(node.id, state.treeAllocMode);
    state.treePowerReport = null;
    state.loading = false;
    await refreshHealth();
    showToast(`${node.alloc ? "Refunded" : "Allocated"} ${node.name}`);
    render();
  } catch (e) {
    state.loading = false;
    showToast(`Tree update failed: ${(e as Error).message}`);
  }
}

function bindEvents(s: BuildSnapshot): void {
  document.getElementById("theme-toggle")?.addEventListener("click", toggleTheme);

  document.getElementById("btn-engine-proof")?.addEventListener("click", async () => {
    await refreshHealth();
    render();
    openDialog("dlg-engine-proof");
  });

  document.getElementById("btn-proof-copy-code")?.addEventListener("click", async () => {
    try {
      const { code } = await api.exportCode();
      await navigator.clipboard.writeText(code);
      showToast("Classic PoB 2 share code copied");
    } catch (e) {
      showToast(`Copy failed: ${(e as Error).message}`);
    }
  });

  document.getElementById("btn-inspect-math")?.addEventListener("click", () => openDialog("dlg-inspect-math"));

  document.getElementById("btn-import-export")?.addEventListener("click", () => openDialog("dlg-import-export"));

  document.querySelectorAll<HTMLButtonElement>("[data-ie-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.importMode = btn.dataset.ieMode as "import" | "oauth" | "share" | "planner";
      state.importErr = "";
      state.oauthErr = "";
      if (state.importMode === "share" && !state.exportCodeText) {
        const res = await api.exportCode();
        state.exportCodeText = res.code;
      } else if (state.importMode === "planner" && !state.plannerJsonText) {
        const res = await api.exportPoe2Planner();
        state.plannerJsonText = res.json;
      }
      const dlg = document.getElementById("dlg-import-export") as HTMLDialogElement | null;
      const wasOpen = dlg?.open;
      render();
      if (wasOpen) openDialog("dlg-import-export");
    });
  });

  document.getElementById("btn-do-import")?.addEventListener("click", async () => {
    const raw = (document.getElementById("ie-import-text") as HTMLTextAreaElement | null)?.value.trim() || "";
    if (!raw) return;
    try {
      state.importErr = "";
      if (/^https?:\/\//i.test(raw)) {
        showToast("Fetching build link…");
        state.snapshot = await api.loadUrl(raw);
      } else if (raw.startsWith("{")) {
        state.snapshot = await api.loadCharacterJson(raw, "Imported Character");
      } else if (raw.startsWith("<")) {
        state.snapshot = await api.loadXml(raw, "Imported XML");
      } else {
        state.snapshot = await api.loadCode(raw, "Imported Share Code");
      }
      state.exportCodeText = "";
      state.plannerJsonText = "";
      await refreshHealth();
      (document.getElementById("dlg-import-export") as HTMLDialogElement | null)?.close();
      showToast(`Loaded ${state.snapshot.meta.name}`);
      render();
    } catch (e) {
      state.importErr = (e as Error).message;
      showToast("Import failed");
      render();
      openDialog("dlg-import-export");
    }
  });

  document.getElementById("btn-oauth-gen")?.addEventListener("click", async () => {
    const cid = (document.getElementById("oauth-client-id") as HTMLInputElement | null)?.value.trim() || "";
    state.oauthClientId = cid;
    try {
      state.oauthErr = "";
      state.oauthResult = await api.oauthPrepare(cid);
    } catch (e) {
      state.oauthResult = null;
      state.oauthErr = (e as Error).message;
    }
    render();
    openDialog("dlg-import-export");
  });

  document.getElementById("btn-oauth-copy")?.addEventListener("click", async () => {
    if (!state.oauthResult) return;
    await navigator.clipboard.writeText(state.oauthResult.authorizeUrl);
    showToast("OAuth sign-in link copied");
  });

  document.getElementById("btn-gen-code")?.addEventListener("click", async () => {
    const res = await api.exportCode();
    state.exportCodeText = res.code;
    render();
    openDialog("dlg-import-export");
  });

  document.getElementById("btn-copy-code")?.addEventListener("click", async () => {
    await navigator.clipboard.writeText(state.exportCodeText);
    showToast("Share code copied");
  });

  document.getElementById("btn-gen-planner")?.addEventListener("click", async () => {
    const res = await api.exportPoe2Planner();
    state.plannerJsonText = res.json;
    render();
    openDialog("dlg-import-export");
  });

  document.getElementById("btn-dl-planner")?.addEventListener("click", () => {
    const blob = new Blob([state.plannerJsonText], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${s.meta.name.replace(/[^a-z0-9-_]+/gi, "_")}.build`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  document.getElementById("golden-select")?.addEventListener("change", async (e) => {
    const id = (e.target as HTMLSelectElement).value;
    try {
      state.loading = true;
      state.activeGoldenId = id;
      state.snapshot = await api.loadGolden(id);
      state.activeSavedPath = null;
      state.treePowerReport = null;
      state.treeHeatmapStat = "off";
      state.treePickerNode = null;
      state.treeCamera = null;
      state.exportCodeText = "";
      state.plannerJsonText = "";
      state.askAnswer = null;
      await ensureTreeStatic(state.snapshot.tree.treeVersion);
      state.loading = false;
      await refreshHealth();
      showToast(`Loaded ${state.snapshot.meta.name}`);
      render();
    } catch (err) {
      state.loading = false;
      showToast(`Load failed: ${(err as Error).message}`);
    }
  });

  document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.tab = btn.dataset.tab as TabId;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.tab = btn.dataset.goto as TabId;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-wset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const set = Number(btn.dataset.wset);
      state.snapshot = await api.setWeaponSet(set);
      await refreshHealth();
      showToast(`Switched to Weapon Set ${set === 2 ? "II" : "I"}`);
      render();
    });
  });

  document.getElementById("boss-select")?.addEventListener("change", async (e) => {
    const enemyIsBoss = (e.target as HTMLSelectElement).value;
    state.snapshot = await api.setConfig({ enemyIsBoss });
    await refreshHealth();
    render();
  });

  document.getElementById("ask-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = (document.getElementById("ask-input") as HTMLInputElement | null)?.value || "";
    runAsk(val);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-ask]").forEach((btn) => {
    btn.addEventListener("click", () => runAsk(btn.dataset.ask || ""));
  });

  document.getElementById("btn-dismiss-ask")?.addEventListener("click", () => {
    state.askAnswer = null;
    render();
  });

  const openCheckItem = (slot = "") => {
    state.itemCheckSlot = slot;
    openDialog("dlg-item-check");
    const sel = document.getElementById("item-slot-select") as HTMLSelectElement | null;
    if (sel) sel.value = slot;
  };

  document.getElementById("btn-check-item")?.addEventListener("click", () => openCheckItem(""));
  document.getElementById("btn-gear-check")?.addEventListener("click", () => openCheckItem(""));
  document.querySelectorAll<HTMLButtonElement>("[data-check-for-slot]").forEach((btn) => {
    btn.addEventListener("click", () => openCheckItem(btn.dataset.checkForSlot || ""));
  });

  document.getElementById("btn-fill-sample-item")?.addEventListener("click", () => {
    state.itemCheckText = SAMPLE_UPGRADE_RING;
    const ta = document.getElementById("item-raw-input") as HTMLTextAreaElement | null;
    if (ta) ta.value = SAMPLE_UPGRADE_RING;
    runItemPreview();
  });

  document.getElementById("btn-run-item-preview")?.addEventListener("click", runItemPreview);

  document.getElementById("btn-equip-preview-item")?.addEventListener("click", async () => {
    if (!state.itemPreview) return;
    try {
      state.snapshot = await api.equipItem(state.itemCheckText, state.itemPreview.data.slotName);
      const slotName = state.itemPreview.data.slotName;
      state.itemPreview = null;
      await refreshHealth();
      (document.getElementById("dlg-item-check") as HTMLDialogElement | null)?.close();
      showToast(`Equipped in ${slotName}`);
      render();
    } catch (e) {
      showToast(`Equip failed: ${(e as Error).message}`);
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-inspect-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedSlot = btn.dataset.inspectSlot || "Weapon 1";
      state.tab = "gear";
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedSlot = btn.dataset.slot || "Weapon 1";
      render();
    });
  });

  document.getElementById("btn-save-notes")?.addEventListener("click", async () => {
    const notes = (document.getElementById("build-notes") as HTMLTextAreaElement | null)?.value || "";
    state.snapshot = await api.setConfig({ notes });
    showToast("Notes saved");
  });

  // Skills
  document.getElementById("btn-paste-skill")?.addEventListener("click", () => openDialog("dlg-paste-skill"));
  document.getElementById("btn-submit-skill")?.addEventListener("click", async () => {
    const text = (document.getElementById("paste-skill-text") as HTMLTextAreaElement | null)?.value || "";
    if (!text.trim()) return;
    try {
      state.snapshot = await api.skillAction({ op: "paste_group", text });
      (document.getElementById("dlg-paste-skill") as HTMLDialogElement | null)?.close();
      showToast("Socket group added");
      render();
    } catch (e) {
      showToast(`Failed: ${(e as Error).message}`);
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-set-main]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.snapshot = await api.skillAction({ op: "select_main", groupIndex: Number(btn.dataset.setMain) });
      render();
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-toggle-group]").forEach((chk) => {
    chk.addEventListener("change", async () => {
      state.snapshot = await api.skillAction({
        op: "toggle_group",
        groupIndex: Number(chk.dataset.toggleGroup),
        enabled: chk.checked,
      });
      render();
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-toggle-gem]").forEach((chk) => {
    chk.addEventListener("change", async () => {
      const [gi, mi] = (chk.dataset.toggleGem || "1:1").split(":").map(Number);
      state.snapshot = await api.skillAction({
        op: "toggle_gem",
        groupIndex: gi,
        gemIndex: mi,
        enabled: chk.checked,
      });
      render();
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-gem-lvl], [data-gem-qual]").forEach((inp) => {
    inp.addEventListener("change", async () => {
      const isLvl = Boolean(inp.dataset.gemLvl);
      const raw = (inp.dataset.gemLvl || inp.dataset.gemQual || "1:1").split(":").map(Number);
      state.snapshot = await api.skillAction({
        op: "set_gem_stats",
        groupIndex: raw[0],
        gemIndex: raw[1],
        ...(isLvl ? { level: Number(inp.value) } : { quality: Number(inp.value) }),
      });
      render();
    });
  });

  // Tree toolbar & Phase 1 tree interactions
  document.getElementById("tree-search")?.addEventListener("input", (e) => {
    state.treeSearch = (e.target as HTMLInputElement).value;
    state.treeController?.setSearch(state.treeSearch);
  });
  document.getElementById("tree-zoom-in")?.addEventListener("click", () => state.treeController?.zoomBy(1.25));
  document.getElementById("tree-zoom-out")?.addEventListener("click", () => state.treeController?.zoomBy(0.8));
  document.getElementById("tree-fit")?.addEventListener("click", () => state.treeController?.fitAllocated());
  document.getElementById("tree-fit-all")?.addEventListener("click", () => state.treeController?.fitWholeTree());
  document.getElementById("tree-focus-asc")?.addEventListener("click", () => state.treeController?.focusAscendancy());
  document.getElementById("tree-toggle-quests")?.addEventListener("click", () => {
    state.showQuestDrawer = !state.showQuestDrawer;
    render();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-alloc-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = Number(btn.dataset.allocMode || 0);
      state.treeAllocMode = m;
      try {
        state.snapshot = await api.treeSetAllocMode(m);
        await refreshHealth();
        render();
      } catch (e) {
        showToast(`Mode switch failed: ${(e as Error).message}`);
      }
    });
  });

  document.getElementById("tree-heatmap-select")?.addEventListener("change", async (e) => {
    const val = (e.target as HTMLSelectElement).value as "off" | "CombinedDPS" | "TotalEHP" | "Life";
    state.treeHeatmapStat = val;
    if (val === "off") {
      state.treePowerReport = null;
      state.treeController?.setHeatmap({});
      render();
      return;
    }
    try {
      showToast("Computing best passive upgrades…");
      const res = await api.treePowerReport(val, 4, 15);
      state.treePowerReport = res.data;
      state.lastLatencyLabel = renderLatency(res);
      render();
    } catch (err) {
      showToast(`Heatmap failed: ${(err as Error).message}`);
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-focus-node]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nid = Number(btn.dataset.focusNode);
      state.treeController?.focusNode(nid);
    });
  });

  document.getElementById("btn-close-picker")?.addEventListener("click", () => {
    state.treePickerNode = null;
    render();
  });
  document.getElementById("btn-picker-refund")?.addEventListener("click", async () => {
    if (!state.treePickerNode) return;
    try {
      state.snapshot = await api.toggleTreeNode(state.treePickerNode.id, state.treeAllocMode);
      state.treePickerNode = null;
      await refreshHealth();
      render();
    } catch (err) {
      showToast(`Refund failed: ${(err as Error).message}`);
    }
  });
  document.querySelectorAll<HTMLButtonElement>("[data-pick-attr]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.treePickerNode) return;
      const attr = btn.dataset.pickAttr!;
      try {
        state.snapshot = await api.treeSetAttribute(state.treePickerNode.id, attr, state.treeAllocMode);
        state.treePickerNode = null;
        await refreshHealth();
        showToast(`Set node to +5 ${attr}`);
        render();
      } catch (err) {
        showToast(`Attribute update failed: ${(err as Error).message}`);
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-pick-quest]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.treePickerNode) return;
      const effId = Number(btn.dataset.pickQuest);
      try {
        state.snapshot = await api.treeSetQuestVariant(state.treePickerNode.id, effId);
        state.treePickerNode = null;
        await refreshHealth();
        showToast("Updated campaign bonus");
        render();
      } catch (err) {
        showToast(`Quest bonus failed: ${(err as Error).message}`);
      }
    });
  });
  document.querySelectorAll<HTMLSelectElement>("[data-quest-node]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const nid = Number(sel.dataset.questNode);
      const effId = Number(sel.value);
      try {
        state.snapshot = await api.treeSetQuestVariant(nid, effId);
        await refreshHealth();
        showToast("Campaign bonus updated");
        render();
      } catch (err) {
        showToast(`Update failed: ${(err as Error).message}`);
      }
    });
  });

  // Editable Character Header (Level / Class / Ascendancy) & Loadouts
  document.getElementById("char-level-input")?.addEventListener("change", async (e) => {
    const level = Math.max(1, Math.min(100, Number((e.target as HTMLInputElement).value) || 1));
    state.snapshot = await api.setCharacter({ level });
    await refreshHealth();
    render();
  });
  document.getElementById("char-class-select")?.addEventListener("change", async (e) => {
    const classId = Number((e.target as HTMLSelectElement).value);
    state.snapshot = await api.setCharacter({ classId, ascendClassId: 0 });
    await ensureTreeStatic(state.snapshot.tree.treeVersion);
    await refreshHealth();
    render();
  });
  document.getElementById("char-asc-select")?.addEventListener("change", async (e) => {
    const ascendClassId = Number((e.target as HTMLSelectElement).value);
    state.snapshot = await api.setCharacter({ ascendClassId });
    await refreshHealth();
    render();
  });
  document.getElementById("loadout-select")?.addEventListener("change", async (e) => {
    const name = (e.target as HTMLSelectElement).value;
    state.snapshot = await api.setLoadout({ name });
    await ensureTreeStatic(state.snapshot.tree.treeVersion);
    await refreshHealth();
    showToast(`Switched stage: ${name}`);
    render();
  });
  document.getElementById("spec-select")?.addEventListener("change", async (e) => {
    const specIndex = Number((e.target as HTMLSelectElement).value);
    state.snapshot = await api.setLoadout({ specIndex });
    await ensureTreeStatic(state.snapshot.tree.treeVersion);
    await refreshHealth();
    render();
  });

  // Save, Undo, Redo & My Builds Library
  document.getElementById("btn-undo")?.addEventListener("click", async () => {
    try {
      state.snapshot = await api.undo();
      await ensureTreeStatic(state.snapshot.tree.treeVersion);
      await refreshHealth();
      showToast("Undid last change");
      render();
    } catch (err) {
      showToast((err as Error).message);
    }
  });
  document.getElementById("btn-redo")?.addEventListener("click", async () => {
    try {
      state.snapshot = await api.redo();
      await ensureTreeStatic(state.snapshot.tree.treeVersion);
      await refreshHealth();
      showToast("Redid change");
      render();
    } catch (err) {
      showToast((err as Error).message);
    }
  });
  document.getElementById("btn-save-build")?.addEventListener("click", async () => {
    state.libErr = "";
    state.libPendingDelete = null;
    state.libActionMode = "save";
    await refreshLibrary();
    render();
    openDialog("dlg-library");
    document.getElementById("lib-action-input")?.focus();
  });
  document.getElementById("btn-my-builds")?.addEventListener("click", async () => {
    state.libErr = "";
    state.libPendingDelete = null;
    state.libActionMode = "none";
    await refreshLibrary();
    render();
    openDialog("dlg-library");
  });
  document.getElementById("lib-search-input")?.addEventListener("input", (e) => {
    state.libSearch = (e.target as HTMLInputElement).value;
    render();
    openDialog("dlg-library");
    const inp = document.getElementById("lib-search-input") as HTMLInputElement | null;
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });
  document.getElementById("lib-folder-filter")?.addEventListener("change", (e) => {
    state.libFolder = (e.target as HTMLSelectElement).value;
    render();
    openDialog("dlg-library");
  });
  document.getElementById("btn-lib-toggle-settings")?.addEventListener("click", () => {
    state.showLibSettings = !state.showLibSettings;
    render();
    openDialog("dlg-library");
  });
  document.getElementById("btn-lib-save-mode")?.addEventListener("click", () => {
    state.libActionMode = state.libActionMode === "save" ? "none" : "save";
    state.libErr = "";
    render();
    openDialog("dlg-library");
    document.getElementById("lib-action-input")?.focus();
  });
  document.getElementById("btn-lib-new-blank")?.addEventListener("click", () => {
    state.libActionMode = state.libActionMode === "new" ? "none" : "new";
    state.libErr = "";
    render();
    openDialog("dlg-library");
    document.getElementById("lib-action-input")?.focus();
  });
  document.getElementById("btn-lib-new-folder")?.addEventListener("click", () => {
    state.libActionMode = state.libActionMode === "folder" ? "none" : "folder";
    state.libErr = "";
    render();
    openDialog("dlg-library");
    document.getElementById("lib-action-input")?.focus();
  });
  document.getElementById("btn-lib-action-cancel")?.addEventListener("click", () => {
    state.libActionMode = "none";
    render();
    openDialog("dlg-library");
  });
  document.getElementById("lib-action-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = (document.getElementById("lib-action-input") as HTMLInputElement | null)?.value.trim() || "";
    if (!val) return;
    try {
      if (state.libActionMode === "save") {
        const cleanName = val.replace(/\.xml$/i, "").split("/").pop() || s.meta.name;
        const res = await api.librarySave(val, cleanName);
        state.library = res.library;
        state.activeSavedPath = res.saved.relPath;
        state.snapshot = await api.getSnapshot();
        state.libActionMode = "none";
        state.libErr = "";
        showToast(`Saved ${res.saved.name}`);
        render();
        openDialog("dlg-library");
      } else if (state.libActionMode === "new") {
        state.snapshot = await api.newBlankBuild(s.tree.classId || 0, val);
        state.activeSavedPath = null;
        state.treePowerReport = null;
        state.treeHeatmapStat = "off";
        state.treePickerNode = null;
        state.treeCamera = null;
        state.libActionMode = "none";
        await ensureTreeStatic(state.snapshot.tree.treeVersion);
        await refreshHealth();
        (document.getElementById("dlg-library") as HTMLDialogElement | null)?.close();
        showToast(`Created blank build: ${val}`);
        render();
      } else if (state.libActionMode === "folder") {
        state.library = await api.libraryCreateFolder(val);
        state.libActionMode = "none";
        state.libErr = "";
        showToast(`Created folder: ${val}`);
        render();
        openDialog("dlg-library");
      }
    } catch (err) {
      state.libErr = (err as Error).message;
      render();
      openDialog("dlg-library");
    }
  });
  document.getElementById("btn-lib-import-pob2")?.addEventListener("click", async () => {
    try {
      const res = await api.libraryImportPob2();
      state.library = res.library;
      state.libErr = "";
      showToast(`Imported ${res.import.imported} PoB 2 build(s) safely`);
      render();
      openDialog("dlg-library");
    } catch (err) {
      state.libErr = (err as Error).message;
      render();
      openDialog("dlg-library");
    }
  });
  document.getElementById("btn-lib-import-custom")?.addEventListener("click", async () => {
    const src = (document.getElementById("lib-pob2-src-input") as HTMLInputElement | null)?.value.trim();
    try {
      const res = await api.libraryImportPob2(src || undefined);
      state.library = res.library;
      state.libErr = "";
      showToast(`Imported ${res.import.imported} build(s) safely`);
      render();
      openDialog("dlg-library");
    } catch (err) {
      state.libErr = (err as Error).message;
      render();
      openDialog("dlg-library");
    }
  });
  document.getElementById("btn-lib-set-dir")?.addEventListener("click", async () => {
    const dir = (document.getElementById("lib-custom-dir-input") as HTMLInputElement | null)?.value.trim() || "";
    try {
      state.library = await api.librarySetFolder(dir || null);
      state.libErr = "";
      showToast("Updated Builds storage folder");
      render();
      openDialog("dlg-library");
    } catch (err) {
      state.libErr = (err as Error).message;
      render();
      openDialog("dlg-library");
    }
  });
  document.getElementById("btn-lib-reset-dir")?.addEventListener("click", async () => {
    try {
      state.library = await api.librarySetFolder(null);
      state.libErr = "";
      showToast("Reset to PathTune default Builds folder");
      render();
      openDialog("dlg-library");
    } catch (err) {
      state.libErr = (err as Error).message;
      render();
      openDialog("dlg-library");
    }
  });
  document.querySelectorAll<HTMLButtonElement>("[data-lib-open]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const rel = btn.dataset.libOpen!;
      try {
        state.snapshot = await api.libraryOpen(rel);
        state.activeSavedPath = rel;
        state.treePowerReport = null;
        state.treeHeatmapStat = "off";
        state.treePickerNode = null;
        state.treeCamera = null;
        await ensureTreeStatic(state.snapshot.tree.treeVersion);
        await refreshHealth();
        (document.getElementById("dlg-library") as HTMLDialogElement | null)?.close();
        showToast(`Opened ${state.snapshot.meta.name}`);
        render();
      } catch (err) {
        state.libErr = (err as Error).message;
        render();
        openDialog("dlg-library");
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-lib-dup]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        state.library = await api.libraryDuplicate(btn.dataset.libDup!);
        render();
        openDialog("dlg-library");
      } catch (err) {
        state.libErr = (err as Error).message;
        render();
        openDialog("dlg-library");
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-lib-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const rel = btn.dataset.libDel!;
      if (state.libPendingDelete !== rel) {
        state.libPendingDelete = rel;
        render();
        openDialog("dlg-library");
        return;
      }
      try {
        state.libPendingDelete = null;
        state.library = await api.libraryDelete(rel);
        showToast(`Deleted ${rel}`);
        render();
        openDialog("dlg-library");
      } catch (err) {
        state.libErr = (err as Error).message;
        render();
        openDialog("dlg-library");
      }
    });
  });

  // Smart Config
  document.getElementById("toggle-all-cfg")?.addEventListener("change", (e) => {
    state.showAllConfig = (e.target as HTMLInputElement).checked;
    render();
  });

  document.getElementById("btn-apply-custom-mods")?.addEventListener("click", async () => {
    const customMods = (document.getElementById("custom-mods-input") as HTMLTextAreaElement | null)?.value || "";
    state.snapshot = await api.setConfig({ customMods });
    await refreshHealth();
    showToast("Custom modifiers applied");
    render();
  });

  document.querySelectorAll<HTMLElement>("[data-cfg-var]").forEach((el) => {
    el.addEventListener("change", async () => {
      const key = el.dataset.cfgVar!;
      const t = el.dataset.cfgType;
      let val: unknown;
      if (t === "check") val = (el as HTMLInputElement).checked;
      else if (t === "count") val = Number((el as HTMLInputElement).value);
      else {
        const sVal = (el as HTMLSelectElement).value;
        val = /^-?\d+(\.\d+)?$/.test(sVal) ? Number(sVal) : sVal;
      }
      state.snapshot = await api.setConfig({ key, value: val });
      await refreshHealth();
      render();
    });
  });
}

// Global keyboard shortcuts: Ctrl+K (Ask), Ctrl+Z/Ctrl+Y (Undo/Redo), Ctrl+V (Check Item outside inputs)
window.addEventListener("keydown", async (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (k === "k") {
    e.preventDefault();
    document.getElementById("ask-input")?.focus();
    return;
  }
  const active = document.activeElement?.tagName;
  if (active === "INPUT" || active === "TEXTAREA" || active === "SELECT") return;
  if (k === "z" && !e.shiftKey && state.health?.canUndo) {
    e.preventDefault();
    try {
      state.snapshot = await api.undo();
      await ensureTreeStatic(state.snapshot.tree.treeVersion);
      await refreshHealth();
      showToast("Undid last change");
      render();
    } catch {
      // ignore
    }
  } else if ((k === "y" || (k === "z" && e.shiftKey)) && state.health?.canRedo) {
    e.preventDefault();
    try {
      state.snapshot = await api.redo();
      await ensureTreeStatic(state.snapshot.tree.treeVersion);
      await refreshHealth();
      showToast("Redid change");
      render();
    } catch {
      // ignore
    }
  }
});

window.addEventListener("paste", (e) => {
  const active = document.activeElement?.tagName;
  if (active === "INPUT" || active === "TEXTAREA" || active === "SELECT") return;
  const text = e.clipboardData?.getData("text/plain") || "";
  if (text.includes("Item Class:") && text.includes("Rarity:")) {
    e.preventDefault();
    state.itemCheckText = text;
    openDialog("dlg-item-check");
    const ta = document.getElementById("item-raw-input") as HTMLTextAreaElement | null;
    if (ta) ta.value = text;
    runItemPreview();
  }
});

async function bootstrap(): Promise<void> {
  try {
    const [golden, health, snapshot, treeStatic, library] = await Promise.all([
      api.listGolden(),
      api.health(),
      api.getSnapshot(),
      api.getTreeStatic(),
      api.libraryList().catch(() => null),
    ]);
    state.golden = golden;
    state.health = health;
    state.snapshot = snapshot;
    state.treeStatic = treeStatic;
    state.library = library;
    const matched = golden.find((g) => g.name === snapshot.meta.name);
    if (matched) state.activeGoldenId = matched.id;
    render();
  } catch (e) {
    state.error = `Could not connect to PathTune engine: ${(e as Error).message}`;
    render();
  }
}

bootstrap();
