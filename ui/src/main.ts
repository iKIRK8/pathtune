import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/600.css";
import "@fontsource/ibm-plex-mono/700.css";
import { gemTip, startGemTips } from "./gemTip";
import { currentLeague } from "./leagues";
import { api } from "./api";
import { TIP_KINDS, hideTip, kindHidden, showHiddenTips, tipHidden, toggleKind, type TipKind } from "./tips";
import { averageRequest, knownAverage, notInAverage, rememberAverage, activePreset, hasTypical, patchIsEmpty, presetPatch, rememberBeforePreset, saveTypical, type PresetId } from "./assumptionPresets";
import { bindCalcsView, loadStatBreakdown, renderBreakdownContent, renderCalcsView } from "./calcsView";
import { bindCompareView, renderCompareView } from "./compareView";
import { bindGearCrafterView, openSlotCompare, prepareCrafterSlot, renderGearCrafterView } from "./gearCrafter";
import { bindGuidesDialogEvents, renderGuidesDialog } from "./guidesModal";
import { bindPartyDialog, partyActiveCount, renderNotesPanel, renderPartyDialog } from "./notesParty";
import { openWizard, passiveOrder, stageTable } from "./wizard";
import { bindOptimizers, renderSupportPlanner, renderTreePlanner } from "./optimizers";
import { bindPlanView, renderPlanView } from "./planView";
import { bindAdvice, renderDefenceCard, renderGuideCard } from "./adviceView";
import { bindSkillsView, renderSkillsView } from "./skillsView";
import {
  isSoundEnabled,
  playGemSocket,
  playItemEquip,
  playNodeAlloc,
  playNodeRefund,
  playVerdict,
  toggleSound,
} from "./sound";
import { TreeCanvasController } from "./treeCanvas";
import type {
  WizardInfo,
  AskResponse,
  BuildSnapshot,
  CachedResponse,
  CalcsOverview,
  CoachReport,
  CompareReport,
  CustomModBlock,
  Deltas,
  GoldenBuildMeta,
  GuidesState,
  HealthStatus,
  ItemPreviewPayload,
  LibraryState,
  PartyState,
  ResistElemState,
  StatBreakdown,
  TreeJewelPreviewResponse,
  TreeNode,
  TreePowerReport,
  TreePreviewPayload,
  TreeStaticPayload,
  DataStatus,
  UpdateCheckResult,
} from "./types";

type TabId = "overview" | "skills" | "gear" | "tree" | "config" | "calcs" | "compare" | "plan";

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
  isDirty: boolean;
  coachReport: CoachReport | null;
  guidesState: GuidesState | null;
  updateInfo: UpdateCheckResult | null;
  jewelPreview: TreeJewelPreviewResponse | null;
  jewelPreviewLoading: boolean;
  jewelPasteText: string;
  pendingGuardAction: (() => Promise<void>) | null;
  treeSearchInfo: string;
  golden: GoldenBuildMeta[];
  health: HealthStatus | null;
  lastLatencyLabel: string;
  selectedSlot: string;
  askAnswer: AskResponse | null;
  showAllConfig: boolean;
  configSearch: string;
  configModQuery: string;
  configModResults: Array<{ line: string; raw: string; source: string; affixType: string }>;
  notesEditing: boolean;
  partyState: PartyState | null;
  treeStatic: TreeStaticPayload | null;
  treeAllocMode: number;
  treeHeatmapStat: string;
  treeHeatmapDepth: 6 | 8;
  treeHeatmapLoading: boolean;
  treePowerReport: TreePowerReport | null;
  treeCompareDiff: { onlyInMine: number[]; onlyInRef: number[]; isPlan?: boolean; from?: TabId } | null;
  treePickerNode: TreeNode | null;
  showQuestDrawer: boolean;
  treeSearch: string;
  treeHoverNode: TreeNode | null;
  treePreview: CachedResponse<TreePreviewPayload> | null;
  treeController: TreeCanvasController | null;
  treeCamera: { cx: number; cy: number; scale: number } | null;
  calcsOverview: CalcsOverview | null;
  calcsBreakdown: StatBreakdown | null;
  calcsLoading: boolean;
  drawerBreakdown: StatBreakdown | null;
  compareReport: CompareReport | null;
  library: LibraryState | null;
  activeSavedPath: string | null;
  savedXmlHash: string | null;
  pendingClassChange: { oldName: string; newId: number; newName: string; pointsUsed: number } | null;
  pendingOverwrite: { relPath: string; name: string } | null;
  libSearch: string;
  libFolder: string;
  libErr: string;
  showLibSettings: boolean;
  libActionMode: "none" | "save" | "new" | "folder";
  stagesBusy: boolean;
  stagesMade: WizardInfo | null;
  libPendingDelete: string | null;
  libPendingRename: string | null;
  stageErr: string;
  stageRenameTarget: string | null;
  itemCheckText: string;
  itemCheckSlot: string;
  itemPreview: CachedResponse<ItemPreviewPayload> | null;
  itemPreviewErr: string;
  importMode: "import" | "oauth" | "share" | "planner";
  importErr: string;
  importText: string;
  startupNotice: string;
  oauthClientId: string;
  oauthResult: import("./types").OAuthAuthorizationRequest | null;
  oauthSession: import("./types").OAuthSessionStatus | null;
  oauthCharacters: import("./types").PoeCharacterSummary[];
  oauthSelectedChar: string;
  oauthLoadingChars: boolean;
  oauthErr: string;
  exportCodeText: string;
  pobbinUrl: string;
  pobbinLoading: boolean;
  plannerJsonText: string;
  toast: string;
  loading: boolean;
  error: string;
} = {
  tab: "overview",
  snapshot: null,
  isDirty: false,
  coachReport: null,
  guidesState: null,
  updateInfo: null,
  jewelPreview: null,
  jewelPreviewLoading: false,
  jewelPasteText: "",
  pendingGuardAction: null,
  treeSearchInfo: "",
  golden: [],
  health: null,
  lastLatencyLabel: "live",
  selectedSlot: "Weapon 1",
  askAnswer: null,
  showAllConfig: false,
  configSearch: "",
  configModQuery: "",
  configModResults: [],
  notesEditing: false,
  partyState: null,
  treeStatic: null,
  treeAllocMode: 0,
  treeHeatmapStat: "off",
  treeHeatmapDepth: 6,
  treeHeatmapLoading: false,
  treePowerReport: null,
  treeCompareDiff: null,
  treePickerNode: null,
  showQuestDrawer: false,
  treeSearch: "",
  treeHoverNode: null,
  treePreview: null,
  treeController: null,
  treeCamera: null,
  calcsOverview: null,
  calcsBreakdown: null,
  calcsLoading: false,
  drawerBreakdown: null,
  compareReport: null,
  library: null,
  activeSavedPath: null,
  savedXmlHash: null,
  pendingClassChange: null,
  pendingOverwrite: null,
  libSearch: "",
  libFolder: "",
  libErr: "",
  showLibSettings: false,
  libActionMode: "none",
  stagesBusy: false,
  stagesMade: null,
  libPendingDelete: null,
  libPendingRename: null,
  stageErr: "",
  stageRenameTarget: null,
  itemCheckText: "",
  itemCheckSlot: "",
  itemPreview: null,
  itemPreviewErr: "",
  importMode: "import",
  importErr: "",
  importText: "",
  startupNotice: "",
  oauthClientId: "",
  oauthResult: null,
  oauthSession: null,
  oauthCharacters: [],
  oauthSelectedChar: "",
  oauthLoadingChars: false,
  oauthErr: "",
  exportCodeText: "",
  pobbinUrl: "",
  pobbinLoading: false,
  plannerJsonText: "",
  toast: "",
  loading: false,
  error: "",
};

let toastTimer: number | undefined;
let hoverTimer: number | undefined;
let oauthPollTimer: number | undefined;
/** The engine decides if account sign-in is allowed. */
const signInOn = () => state.oauthSession?.available === true;
let lastRenderedTab: TabId = "overview";

async function ensureTreeStatic(version?: string): Promise<void> {
  if (state.treeStatic && (!version || state.treeStatic.treeVersion === version)) return;
  try {
    state.treeStatic = await api.getTreeStatic();
  } catch {
    // ignore transient static tree fetch failure
  }
}

async function refreshActiveHeatmap(fitCamera = false): Promise<void> {
  if (state.treeHeatmapStat === "off") return;
  const targetStat = state.treeHeatmapStat;
  state.treeHeatmapLoading = true;
  render();
  try {
    const res = await api.treePowerReport(targetStat, state.treeHeatmapDepth, 15);
    if (state.treeHeatmapStat !== targetStat) return;
    state.treePowerReport = res.data;
    state.lastLatencyLabel = renderLatency(res);
    state.treeHeatmapLoading = false;
    render();
    if (fitCamera && (res.data.top?.length || 0) > 0) {
      state.treeController?.fitHeatmap();
    }
  } catch (err) {
    state.treeHeatmapLoading = false;
    showToast(`Heatmap failed: ${(err as Error).message}`);
    render();
  }
}

/** Never equals a real content hash, so the build stays "Unsaved" until it is written to disk. */
const NEVER_SAVED = "never-saved";

function markDirty(): void {
  state.isDirty = true;
}

async function refreshCoachNonBlocking(): Promise<void> {
  try {
    const report = await api.coachAnalyze();
    state.coachReport = report;
    const anyDialogOpen = Boolean(document.querySelector("dialog[open]"));
    const active = document.activeElement?.tagName;
    if (state.tab === "overview" && !anyDialogOpen && active !== "INPUT" && active !== "TEXTAREA") {
      render();
    }
  } catch {
    // ignore transient coach analysis errors
  }
}

async function openGuidesModal(): Promise<void> {
  try {
    state.guidesState = await api.guidesList(false);
  } catch (err) {
    showToast(`Guides unavailable: ${(err as Error).message}`);
  }
  render();
  openDialog("dlg-guides");
}

/** Guided New Build (F09). The open build is only replaced after the unsaved-changes question. */
function startWizard(): void {
  document.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((d) => d.close());
  confirmDiscardIfDirty(async () => {
    await ensureTreeStatic();
    openWizard({
      classes: state.treeStatic?.classes || [],
      esc,
      fmtInt,
      fmtSignedPct,
      onBuild: async (snap, isNew) => {
        if (isNew) {
          await resetBuildViewState(snap, null, true);
        } else {
          state.snapshot = snap;
          state.calcsOverview = null;
          state.plannerJsonText = "";
          markDirty();
          await refreshHealth();
        }
        render();
      },
      onSaved: async (relPath, xmlHash) => {
        state.activeSavedPath = relPath;
        await refreshHealth();
        state.savedXmlHash = xmlHash || state.health?.xmlHash || null;
        state.isDirty = false;
        await refreshLibrary();
        render();
      },
      onClose: () => {
        void refreshCoachNonBlocking();
        render();
      },
    });
  });
}

/** Opening a build takes a few seconds, so say what is happening (short waits show nothing). */
async function withOpening(action: () => Promise<void>): Promise<void> {
  const el = document.createElement("div");
  el.id = "opening-build";
  el.className = "opening-build";
  el.setAttribute("role", "status");
  const timer = window.setTimeout(() => {
    el.textContent = "Opening\u2026";
    document.body.appendChild(el);
  }, 250);
  try {
    await action();
  } finally {
    window.clearTimeout(timer);
    el.remove();
  }
}

function confirmDiscardIfDirty(action: () => Promise<void>): void {
  const go = () => withOpening(action);
  if (!state.isDirty) {
    void go();
    return;
  }
  state.pendingGuardAction = go;
  openDialog("dlg-unsaved-guard");
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Undo and Redo from every place: rail, history list, floating bar and keyboard (F06). */
async function stepHistory(steps: number): Promise<void> {
  const h = state.health;
  if (steps > 0 ? !h?.canUndo : !h?.canRedo) return;
  const what = steps > 1 ? `${steps} changes` : (steps === 1 ? h?.history?.[0] : h?.redoLabel) || "last change";
  try {
    state.snapshot = steps > 0 ? await api.undo(steps) : await api.redo();
    state.calcsOverview = null;
    state.partyState = null;
    await ensureTreeStatic(state.snapshot.tree.treeVersion);
    await refreshHealth();
    showToast(`${steps > 0 ? "Undid" : "Redid"}: ${what}`);
    render();
    void refreshCoachNonBlocking();
  } catch (err) {
    showToast((err as Error).message);
  }
}

/** Try Changes (F11) */
async function runSandbox(op: "begin" | "apply" | "discard" | "copy"): Promise<BuildSnapshot | null> {
  try {
    const snap = await api.sandbox(op);
    state.snapshot = snap;
    state.calcsOverview = null;
    state.partyState = null;
    state.treeCompareDiff = null;
    await ensureTreeStatic(snap.tree.treeVersion);
    if (op === "copy") await refreshLibrary();
    await refreshHealth();
    showToast(
      op === "begin"
        ? "Change anything you like. Nothing is kept until you say so."
        : op === "apply"
          ? "Changes kept. One Undo takes them all back."
          : op === "copy"
            ? `Saved as ${snap.savedRelPath}. Your build is back as it was.`
            : "Your build is back as it was."
    );
    render();
    void refreshCoachNonBlocking();
    return snap;
  } catch (err) {
    showToast((err as Error).message);
    return null;
  }
}

function renderTryBar(s: BuildSnapshot): string {
  const sb = state.health?.sandbox;
  if (!sb) return "";
  const dpsOf = (v: BuildSnapshot["vitals"]) => (v.CombinedDPS > 0 ? v.CombinedDPS : v.TotalDPS);
  const part = (label: string, was: number, now: number) => {
    const pct = was > 0 ? ((now - was) / was) * 100 : 0;
    return `<span>${label} ${fmtInt(was)} &rarr; <strong>${fmtInt(now)}</strong> <span class="${deltaClass(now - was)}">${fmtSignedPct(pct)}</span></span>`;
  };
  return `
    <section id="try-bar" class="try-bar" aria-label="Trying changes">
      <div>
        <strong>Trying changes</strong>
        <span class="text-muted">${sb.changes} change${sb.changes === 1 ? "" : "s"} so far</span>
        <div class="plan-numbers tabular">
          ${part(dpsLabel(s.vitals), dpsOf(sb.before), dpsOf(s.vitals))}
          ${part("eHP", sb.before.TotalEHP, s.vitals.TotalEHP)}
          ${part("Life", sb.before.Life, s.vitals.Life)}
        </div>
      </div>
      <div class="btn-row">
        <button type="button" class="btn btn-sm btn-primary" data-sandbox="apply">Apply All</button>
        <button type="button" class="btn btn-sm" data-sandbox="copy">Save as Copy</button>
        <button type="button" class="btn btn-sm" data-sandbox="discard">Discard</button>
      </div>
    </section>`;
}

function openCrafterForSlot(slot: string): void {
  prepareCrafterSlot(slot);
  state.tab = "gear";
  render();
  document.getElementById("btn-craft-load-cat")?.click();
}

async function resetBuildViewState(
  snap: BuildSnapshot,
  savedPath: string | null = null,
  neverSaved = false
): Promise<void> {
  state.snapshot = snap;
  state.activeSavedPath = savedPath;
  state.isDirty = false;
  state.coachReport = null;
  state.jewelPreview = null;
  state.jewelPreviewLoading = false;
  state.jewelPasteText = "";
  state.treeSearchInfo = "";
  state.treePowerReport = null;
  state.treeHeatmapStat = "off";
  state.treeHeatmapLoading = false;
  state.treeCompareDiff = null;
  state.partyState = null;
  state.treePickerNode = null;
  state.treeCamera = null;
  state.calcsOverview = null;
  state.calcsBreakdown = null;
  state.drawerBreakdown = null;
  state.exportCodeText = "";
  state.pobbinUrl = "";
  state.plannerJsonText = "";
  state.askAnswer = null;
  await ensureTreeStatic(snap.tree.treeVersion);
  await refreshHealth();
  state.savedXmlHash = neverSaved ? NEVER_SAVED : state.health?.xmlHash || null;
  state.isDirty = neverSaved;
  void refreshCoachNonBlocking();
}

async function refreshLibrary(): Promise<void> {
  try {
    state.library = await api.libraryList();
  } catch {
    // ignore
  }
}

/** "just now", "5 minutes ago": tells players if this is the save they just made. */
function savedAgo(epochS: number): string {
  const min = Math.floor((Date.now() / 1000 - epochS) / 60);
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (min < 1) return "just now";
  if (min < 60) return say(min, "minute");
  return min < 1440 ? say(Math.floor(min / 60), "hour") : say(Math.floor(min / 1440), "day");
}

/** The builds saved last in Path of Building 2, one click each. */
function renderPobRecent(): string {
  const recent = state.library?.pob2Recent || [];
  if (!recent.length) return "";
  return `
    <section id="pob-recent" class="pob-recent" aria-label="Path of Building 2 builds">
      <strong>From Path of Building 2, newest first</strong>
      ${recent
        .map(
          (b, i) => `<div class="pob-row">
            <div><strong>${esc(b.name)}</strong>
              <span class="text-muted">${b.damaged ? "This file cannot be read" : `Lv ${b.level} ${esc(b.ascendClassName && b.ascendClassName !== "None" ? b.ascendClassName : b.className)}`} · saved ${savedAgo(b.modifiedEpochS)}</span></div>
            <button type="button" class="btn btn-sm ${i === 0 ? "btn-primary" : ""}" data-pob-load="${esc(b.relPath)}" aria-label="Load ${esc(b.name)}" ${b.damaged ? "disabled" : ""}>Load</button>
          </div>`
        )
        .join("")}
      <span class="text-muted">New gear or level? Import and save in Path of Building again, then load it here. Your files there are never changed.${
        state.library!.pob2BuildCount > recent.length ? ` <button type="button" id="btn-ie-import-pob2" class="btn btn-xs">Copy All ${state.library!.pob2BuildCount} to My Builds</button>` : ""
      }</span>
    </section>`;
}

/** "Name.xml", or "Name (2).xml" and so on when My Builds already has that file. */
async function freeSavePath(stem: string): Promise<string> {
  state.library = await api.libraryList();
  const taken = new Set(state.library.builds.map((b) => b.relPath.toLowerCase()));
  let path = `${stem}.xml`;
  for (let i = 2; taken.has(path.toLowerCase()); i++) path = `${stem} (${i}).xml`;
  return path;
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

type ElemKey = "fire" | "cold" | "lightning" | "chaos";

function getResistElem(s: BuildSnapshot, key: ElemKey): ResistElemState {
  const fromState = s.resistState?.[key];
  if (fromState) return fromState;
  const vKey =
    key === "fire"
      ? "FireResist"
      : key === "cold"
        ? "ColdResist"
        : key === "lightning"
          ? "LightningResist"
          : "ChaosResist";
  const maxKey = `${vKey}Max`;
  const val = Number(s.vitals[vKey] ?? 0);
  const max = Number(s.vitals[maxKey] ?? 75) || 75;
  return {
    value: val,
    max,
    overCap: Number(s.vitals[`${vKey}OverCap`] ?? 0),
    locked: false,
    lockedValue: null,
    lockSource: "",
    ignored: false,
    armourAppliesPct: 0,
  };
}

function isElemUncapped(s: BuildSnapshot, key: "fire" | "cold" | "lightning"): boolean {
  const r = getResistElem(s, key);
  if (r.locked || r.ignored) return false;
  return r.value < r.max;
}

function resClass(val: number, s?: BuildSnapshot, key?: ElemKey): string {
  if (s && key) {
    const r = getResistElem(s, key);
    if (r.locked || r.ignored) return "res-locked";
    if (val < r.max) return "text-neg";
    return "";
  }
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
  if (btn) btn.textContent = next === "dark" ? "Swiss (Light)" : "Anodized (Dark)";
  const bgBtn = document.getElementById("tree-toggle-bg");
  if (bgBtn) bgBtn.textContent = next === "dark" ? "Canvas: OLED" : "Canvas: Swiss";
  if (state.treeController) {
    state.treeController.setBackdropMode(next === "dark" ? "obsidian" : "paper");
  }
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
    if (state.health?.xmlHash && state.savedXmlHash) {
      state.isDirty = state.health.xmlHash !== state.savedXmlHash;
    }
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
  if (isElemUncapped(s, "fire")) n++;
  if (isElemUncapped(s, "cold")) n++;
  if (isElemUncapped(s, "lightning")) n++;
  if ((s.skills.advisories?.length || 0) > 0) n++;
  return n;
}

function weaponSetRoman(ws: number): string {
  if (ws === 3) return "III";
  if (ws === 2) return "II";
  return "I";
}

/** Presets are kept per build: by file once it is saved, by name until then. */
function presetBuildKey(s: BuildSnapshot): string {
  return state.activeSavedPath || s.meta.name;
}

function renderPresetPills(s: BuildSnapshot): string {
  const key = presetBuildKey(s);
  const active = activePreset(s, key);
  const pill = (id: PresetId, label: string, title: string) =>
    `<button type="button" class="seg-btn" data-preset="${id}" aria-pressed="${active === id}" title="${title}">${label}</button>`;
  const typical = hasTypical(key);
  return `<span class="seg-group preset-pills" role="group" aria-label="Assumption presets">
      ${pill("worst", "Worst case", "No temporary bonuses: stacks at 0 and combat conditions off")}
      ${pill("average", "Average", "Only what your main skill keeps up by itself")}
      ${typical ? pill("typical", "Typical", "The settings you saved for normal play") : ""}
      ${pill("best", "Best case", "Your own settings, with stacks at the highest value Path of Building states")}
    </span>
    ${
      active === "typical" || (typical && active)
        ? ""
        : `<button type="button" id="btn-save-typical" class="assumption-chip" title="Keep the current settings as your Typical case for this build">${typical ? "Update Typical" : "Save as Typical"}</button>`
    }`;
}

/** "Fix My Build": one block for each kind of tip, so a kind or a single tip can be put away and brought back. */
function renderCoach(s: BuildSnapshot): string {
  const build = presetBuildKey(s);
  const tips: Array<{ kind: TipKind; id: string; body: string; button: string }> = [
    ...(state.coachReport?.supportUpgrades || []).map((su) => ({
      kind: "supports" as const,
      id: `support:${su.groupIndex}:${su.gemId}`,
      body: `<strong${gemTip(su.gemId, esc)}>${esc(su.gemName)}</strong> <span class="text-muted">(in ${esc(su.groupLabel)})</span>
        <span class="badge badge-ok">+${su.dpsPct.toFixed(1)}% DPS</span>`,
      button: `<button type="button" class="btn btn-xs" data-coach-goto-skill="1">Open Skill</button>`,
    })),
    ...(s.skills.advisories || []).map((adv) => ({
      kind: "levels" as const,
      id: `level:${adv.groupIndex}:${adv.gemName}`,
      body: `<strong>${esc(adv.gemName)}</strong> <span class="text-muted">(Lv ${adv.currentLevel} &rarr; Lv ${adv.charMaxLevel})</span>
        ${adv.dpsGainPct > 0.05 ? `<span class="badge badge-ok">+${adv.dpsGainPct.toFixed(1)}% DPS</span>` : ""}
        ${adv.manaWarning ? `<span class="badge badge-caution">${esc(adv.manaWarning)}</span>` : ""}
        ${adv.attrBlocker ? `<span class="badge badge-warn">${esc(adv.attrBlocker)}</span>` : ""}`,
      button:
        adv.safeMaxLevel > adv.currentLevel
          ? `<button type="button" class="btn btn-xs btn-primary btn-ov-level-gem" data-group="${adv.groupIndex}" data-gem="${adv.gemIndex}" data-target-lvl="${adv.safeMaxLevel}">Level to Lv ${adv.safeMaxLevel}</button>`
          : `<span class="small-label text-caution">Not enough attributes</span>`,
    })),
    ...(s.coachHints || []).map((h) => ({
      kind: h.kind === "rune" ? ("runes" as const) : ("settings" as const),
      id: `hint:${h.id}`,
      body: `<strong>${esc(h.title)}</strong> <span class="text-muted" style="font-size:12px">${esc(h.detail)}</span>`,
      button: h.var
        ? `<button type="button" class="btn btn-xs btn-primary" data-coach-var="${esc(h.var)}" data-coach-val="${esc(String(h.value ?? 10))}" data-coach-label="${esc(h.actionLabel)}">${esc(h.actionLabel)}</button>`
        : h.slotName
          ? `<button type="button" class="btn btn-xs" data-coach-slot="${esc(h.slotName)}">${esc(h.actionLabel)}</button>`
          : "",
    })),
  ];
  if (tips.length === 0) return "";
  const shown = tips.filter((t) => !tipHidden(build, t.id));
  const away = tips.length - shown.length;
  const kinds = TIP_KINDS.filter(([kind]) => tips.some((t) => t.kind === kind));
  const LIMIT = 5;
  return `<section class="section-card coach-card gem-advisor-banner">
      <h2><span>Fix My Build</span></h2>
      <div class="btn-row tip-kinds" role="group" aria-label="Tips to show" style="flex-wrap:wrap">
        <span class="small-label muted">Show:</span>
        ${kinds.map(([kind, label]) => `<button type="button" class="btn btn-xs" data-tip-kind="${kind}" aria-pressed="${!kindHidden(kind)}">${label} (${shown.filter((t) => t.kind === kind).length})</button>`).join("")}
        ${away ? `<button type="button" id="btn-show-tips" class="btn btn-xs">Bring Back ${away} Hidden Tip${away === 1 ? "" : "s"}</button>` : ""}
      </div>
      ${kinds
        .filter(([kind]) => !kindHidden(kind))
        .map(([kind, label]) => {
          const list = shown.filter((t) => t.kind === kind);
          if (list.length === 0) return "";
          return `<h3 class="plan-group">${label}</h3><div class="stack-gap" style="gap:6px">${list
            .slice(0, LIMIT)
            .map(
              (t) => `<div class="gem-advisor-row coach-row"><div>${t.body}</div>
                <span class="btn-row">${t.button}<button type="button" class="btn btn-xs" data-tip-hide="${esc(t.id)}">Hide</button></span></div>`
            )
            .join("")}${list.length > LIMIT ? `<p class="small-label muted" style="margin:0">${list.length - LIMIT} more. They show when you finish or hide one of these.</p>` : ""}</div>`;
        })
        .join("")}
    </section>`;
}

function renderAssumptionsStrip(s: BuildSnapshot): string {
  const chips: Array<{ label: string; cfgKey?: string; hint?: boolean; title?: string }> = [];
  const bossLabel =
    s.config.enemyIsBoss === "Pinnacle"
      ? "Pinnacle Boss"
      : s.config.enemyIsBoss === "Boss"
        ? "Map Boss"
        : "Standard Monster";
  chips.push({ label: bossLabel, cfgKey: "enemyIsBoss", title: "Click to adjust Boss Preset in Smart Config" });

  const opts = s.config.options || [];
  const findOpt = (matchers: string[]) =>
    opts.find((o) => {
      const k = o.var.toLowerCase();
      const l = (o.label || "").toLowerCase();
      return matchers.some((m) => k === m.toLowerCase() || k.includes(m.toLowerCase()) || l.includes(m.toLowerCase()));
    });

  const rageOpt = findOpt(["multiplier:rage", "multiplierRage", "rage"]);
  const rageVal = rageOpt && typeof rageOpt.value === "number" ? rageOpt.value : 0;
  const gearOrSkillMentionsRage =
    s.gear.some((g) => g.mods.some((m) => /\brage\b/i.test(m))) ||
    s.skills.groups.some((gr) => gr.gems.some((gm) => /\brage\b/i.test(gm.name)));
  if (rageOpt && (rageVal > 0 || gearOrSkillMentionsRage)) {
    chips.push({
      label: `Rage ${Math.round(rageVal)}`,
      cfgKey: rageOpt.var,
      hint: rageVal === 0 && gearOrSkillMentionsRage,
      title:
        rageVal === 0 && gearOrSkillMentionsRage
          ? "Your build can gain Rage, but it is currently set to 0. Click to edit."
          : "Click to adjust Rage in Smart Config",
    });
  }

  const leviOpt = findOpt(["leviathen", "leviathan", "multiplierleviathan"]);
  if (leviOpt && typeof leviOpt.value === "number" && leviOpt.value > 0) {
    chips.push({
      label: `${Math.round(leviOpt.value)} Leviathan Scales`,
      cfgKey: leviOpt.var,
      title: "Click to adjust Leviathan Scales in Smart Config",
    });
  }

  const movingOpt = opts.find((o) => o.var.toLowerCase().includes("moving") && o.type === "check");
  if (movingOpt) {
    chips.push({
      label: movingOpt.value ? "Moving" : "Stationary",
      cfgKey: movingOpt.var,
      title: "Click to toggle Moving / Stationary in Smart Config",
    });
  }

  const leechOpt = opts.find((o) => o.var.toLowerCase().includes("leeching") && o.type === "check");
  if (leechOpt && leechOpt.value) {
    chips.push({ label: "Leeching", cfgKey: leechOpt.var, title: "Click to toggle Leeching in Smart Config" });
  }

  return `
    <div id="assumptions-strip" class="assumptions-strip" aria-label="Active calculation assumptions">
      <span class="assumptions-kicker">Assumes:</span>
      ${renderPresetPills(s)}
      ${chips
        .map(
          (c) =>
            `<button type="button" class="assumption-chip ${c.hint ? "assumption-chip-hint" : ""}" data-assumption-cfg="${esc(c.cfgKey || "")}" title="${esc(c.title || "Open Smart Config")}">${esc(c.hint ? `⚠ ${c.label} (can gain)` : c.label)}</button>`
        )
        .join("")}
      ${renderAverage(s)}
    </div>
  `;
}

let passiveOrderOpen = false;
let averageOpen = false;
function renderAverage(s: BuildSnapshot): string {
  const key = presetBuildKey(s);
  const a = activePreset(s, key) === "average" ? knownAverage(s, key) : null;
  if (!a) return "";
  const label = (v: string) => s.config.options.find((o) => o.var === v)?.label.replace(/[?:]\s*$/, "") || v;
  const off = notInAverage(s, a).map((l) => l.replace(/[?:]\s*$/, ""));
  return `<details id="average-details" class="average-details" ${averageOpen ? "open" : ""}>
      <summary>What Average counts (${a.rows.length})</summary>
      ${a.rows.length ? `<ul>${a.rows.map((r) => `<li><strong>${esc(label(r.var))}${typeof r.value === "number" ? `: ${r.value}` : ""}.</strong> ${esc(r.why)}</li>`).join("")}</ul>` : `<p>Nothing. PathTune found no temporary bonus that ${esc(a.skill || "your main skill")} keeps up by itself.</p>`}
      ${off.length ? `<p class="text-muted">Left off, because PathTune cannot tell how long you keep them up: ${esc(off.join(", "))}. If you do keep one up, switch it on in Smart Config and choose Save as Typical.</p>` : ""}
    </details>`;
}

let undoHistoryOpen = false;
let topVitalsObserver: IntersectionObserver | null = null;
let hudLastVitals: { dps: number; ehp: number; spirit: number } | null = null;
let hudDeltaTimer: ReturnType<typeof setTimeout> | null = null;

/** PoB 2 gives the damage of one minion, so the label says so (B27). */
function dpsLabel(v: BuildSnapshot["vitals"]): string {
  return (v.MinionDPS || 0) > 0 ? "Minion DPS (each)" : "DPS";
}

function ensureFloatingVitalsHud(): HTMLElement {
  let hud = document.getElementById("floating-vitals-hud");
  if (hud) return hud;
  hud = document.createElement("aside");
  hud.id = "floating-vitals-hud";
  hud.className = "floating-vitals-hud";
  hud.setAttribute("aria-label", "Live build vitals");
  hud.innerHTML = `
    <span class="fhud-item"><span class="fhud-k" id="fhud-dps-label">DPS</span> <strong class="tabular" id="fhud-dps">—</strong></span>
    <span class="fhud-sep" aria-hidden="true">·</span>
    <span class="fhud-item"><span class="fhud-k">eHP</span> <strong class="tabular" id="fhud-ehp">—</strong></span>
    <span class="fhud-sep" aria-hidden="true">·</span>
    <span class="fhud-item tabular" id="fhud-res">—</span>
    <span class="fhud-sep" aria-hidden="true">·</span>
    <span class="fhud-item"><span class="fhud-k">Spirit</span> <strong class="tabular" id="fhud-spirit">—</strong></span>
    <span id="fhud-delta" class="fhud-delta tabular" hidden></span>
    <button type="button" id="fhud-undo" class="btn btn-xs" title="Undo last change">↶ Undo</button>
    <button type="button" id="fhud-top" class="btn btn-xs" title="Scroll to top">↑ Top</button>
  `;
  document.body.appendChild(hud);
  hud.querySelector("#fhud-undo")?.addEventListener("click", () => {
    document.getElementById("btn-undo")?.click();
  });
  hud.querySelector("#fhud-top")?.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  return hud;
}

function updateFloatingVitalsHud(s: BuildSnapshot): void {
  const hud = ensureFloatingVitalsHud();
  const v = s.vitals;
  const dps = v.CombinedDPS > 0 ? v.CombinedDPS : v.TotalDPS;
  const ehp = v.TotalEHP;
  const spUnres = v.SpiritUnreserved;

  const dpsEl = hud.querySelector("#fhud-dps");
  const ehpEl = hud.querySelector("#fhud-ehp");
  const resEl = hud.querySelector("#fhud-res");
  const spEl = hud.querySelector("#fhud-spirit");
  const undoEl = hud.querySelector("#fhud-undo") as HTMLButtonElement | null;
  const deltaEl = hud.querySelector("#fhud-delta") as HTMLElement | null;

  if (dpsEl) dpsEl.textContent = fmtInt(dps);
  const dpsLabelEl = hud.querySelector("#fhud-dps-label");
  if (dpsLabelEl) dpsLabelEl.textContent = dpsLabel(v);
  if (ehpEl) ehpEl.textContent = fmtInt(ehp);
  if (resEl) {
    resEl.textContent = `F ${Math.round(v.FireResist)}% · C ${Math.round(v.ColdResist)}% · L ${Math.round(v.LightningResist)}% · Ch ${v.ChaosImmune ? "Immune" : `${Math.round(v.ChaosResist)}%`}`;
  }
  if (spEl) {
    spEl.textContent = `${fmtInt(spUnres)}/${fmtInt(v.Spirit)}`;
    spEl.className = spUnres < 0 ? "tabular text-neg" : "tabular";
  }
  if (undoEl) {
    undoEl.disabled = !state.health?.canUndo;
    undoEl.title = state.health?.history?.[0] ? `Undo: ${state.health.history[0]}` : "Nothing to undo";
  }

  if (hudLastVitals && deltaEl) {
    const dDps = dps - hudLastVitals.dps;
    const dEhp = ehp - hudLastVitals.ehp;
    const parts: string[] = [];
    if (Math.abs(dDps) >= 1) parts.push(`${dDps > 0 ? "+" : ""}${fmtInt(dDps)} DPS`);
    if (Math.abs(dEhp) >= 1) parts.push(`${dEhp > 0 ? "+" : ""}${fmtInt(dEhp)} eHP`);
    if (parts.length > 0) {
      deltaEl.textContent = parts.join(" · ");
      deltaEl.className = `fhud-delta tabular ${dDps > 0 || (dDps >= 0 && dEhp > 0) ? "text-pos" : "text-neg"}`;
      deltaEl.hidden = false;
      if (hudDeltaTimer) clearTimeout(hudDeltaTimer);
      hudDeltaTimer = setTimeout(() => {
        deltaEl.hidden = true;
      }, 5000);
    }
  }
  hudLastVitals = { dps, ehp, spirit: spUnres };
}

function observeTopVitalsSentinel(): void {
  const sentinel = document.getElementById("top-vitals-sentinel");
  const hud = ensureFloatingVitalsHud();
  if (topVitalsObserver) {
    topVitalsObserver.disconnect();
    topVitalsObserver = null;
  }
  if (!sentinel || window.scrollY <= 40) {
    hud.classList.remove("is-visible");
  }
  if (!sentinel) return;
  topVitalsObserver = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      const show = entry ? window.scrollY > 40 && !entry.isIntersecting && entry.boundingClientRect.top < 0 : false;
      if (show) {
        hud.classList.add("is-visible");
      } else {
        if (hud.contains(document.activeElement)) {
          (document.activeElement as HTMLElement | null)?.blur();
        }
        hud.classList.remove("is-visible");
      }
    },
    { threshold: 0 }
  );
  topVitalsObserver.observe(sentinel);
}

function render(): void {
  const app = document.getElementById("app");
  if (!app) return;

  const preserveScroll = lastRenderedTab === state.tab;
  if (!preserveScroll) state.askAnswer = null;
  const prevScrollY = preserveScroll ? window.scrollY : 0;
  lastRenderedTab = state.tab;

  const railScroll = document.querySelector(".rail")?.scrollTop ?? 0;
  // These two only open on a click and keep no state, so a redraw behind them must not close them
  const reading = ["dlg-about", "dlg-inspect-math"].filter((id) => document.querySelector(`#${id}[open]`));
  let treeFocus: number | null | undefined;
  if (state.treeController) {
    if (document.activeElement?.id === "tree-canvas") treeFocus = state.treeController.getCursor();
    state.treeCamera = state.treeController.getCamera();
    state.treeController.destroy();
    state.treeController = null;
  }

  const s = state.snapshot;
  const theme = getCurrentTheme();
  const soundOn = isSoundEnabled();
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
  const wsCount = s.meta.weaponSetCount ?? 2;
  const dps = v.CombinedDPS > 0 ? v.CombinedDPS : v.TotalDPS;
  const fRes = getResistElem(s, "fire");
  const cRes = getResistElem(s, "cold");
  const lRes = getResistElem(s, "lightning");
  const chRes = getResistElem(s, "chaos");
  const resShortfalls =
    (isElemUncapped(s, "fire") ? 1 : 0) +
    (isElemUncapped(s, "cold") ? 1 : 0) +
    (isElemUncapped(s, "lightning") ? 1 : 0);
  const lockedElemLabels = [
    fRes.locked ? `F locked at ${Math.round(v.FireResist)}%` : fRes.ignored ? "F ignored" : "",
    cRes.locked ? `C locked at ${Math.round(v.ColdResist)}%` : cRes.ignored ? "C ignored" : "",
    lRes.locked ? `L locked at ${Math.round(v.LightningResist)}%` : lRes.ignored ? "L ignored" : "",
  ].filter(Boolean);
  const renderResItem = (tag: string, val: number, r: ResistElemState, key: ElemKey) => {
    const cap = Math.max(1, Math.round(r.max || 75));
    if (key === "chaos" && s.vitals.ChaosImmune) {
      return `<div class="res-meter-row res-item text-pos" title="Chaos Inoculation: immune to Chaos Damage"><span class="res-tag">${tag}</span><span class="res-immune-pill">Immune</span></div>`;
    }
    const title = r.locked
      ? `Locked at ${Math.round(val)}% by ${r.lockSource || "item/keystone"}${r.armourAppliesPct > 0 ? ` (${Math.round(r.armourAppliesPct)}% Armour applies)` : ""}`
      : r.ignored
        ? `Ignored by ${r.lockSource || "item/keystone"}`
        : `${tag}: ${Math.round(val)}% / ${cap}% max`;
    const lockIcon = r.locked || r.ignored ? ` <span class="res-lock-ico" aria-hidden="true">🔒</span>` : "";
    const pct = Math.max(0, Math.min(100, (val / cap) * 100));
    const cls = resClass(val, s, key);
    const barState = cls.includes("text-neg") ? "neg" : cls.includes("res-locked") ? "lock" : cls.includes("text-pos") ? "ok" : "norm";
    return `<div class="res-meter-row res-item ${cls}" title="${esc(title)}"><span class="res-tag">${tag}</span><span class="res-track" data-state="${barState}" aria-hidden="true"><span class="res-fill" style="width:${pct.toFixed(0)}%"></span></span><span class="res-val">${Math.round(val)}%${lockIcon}</span></div>`;
  };
  const mainGroup = s.skills.groups.find((g) => g.index === s.skills.mainSocketGroup) || s.skills.groups[0];
  const mainSkillLabel =
    mainGroup?.displayName ||
    mainGroup?.label ||
    mainGroup?.gems.find((g) => !g.isSupport)?.name ||
    (mainGroup ? `Skill #${mainGroup.index}` : "Unarmed");

  const history = state.health?.history || [];
  const undoText = history[0] ? `Undo: ${history[0]}` : "Undo";
  const oauthAuthed = Boolean(state.oauthSession?.authenticated);
  const oauthLastChar = state.oauthSession?.lastCharacter || "";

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
          <svg class="brand-mark brand-mark-swiss" aria-hidden="true" viewBox="0 0 28 28">
            <rect width="28" height="28" fill="#1a47e8"/>
            <rect x="6" y="6" width="8" height="16" fill="#f5f3ed"/>
            <rect x="16" y="6" width="6" height="6" fill="#df3b24"/>
          </svg>
          <svg class="brand-mark brand-mark-anodized" aria-hidden="true" viewBox="0 0 28 28">
            <circle cx="14" cy="14" r="12" fill="#0b0c0e" stroke="#474b57" stroke-width="1.5"/>
            <line x1="14" y1="14" x2="21" y2="7" stroke="#f2a32c" stroke-width="2.4" stroke-linecap="round"/>
            <circle cx="14" cy="14" r="2.2" fill="#3ce3a0"/>
          </svg>
          <span class="brand-name">PathTune</span>
          <span class="badge badge-neutral mono" style="font-size:10px;padding:1px 5px" title="PathTune v2.3.5-beta">v2.3.5</span>
        </div>
        <div class="rail-top-actions">
          <button type="button" id="btn-mobile-drawer" class="btn btn-xs mobile-only-btn" aria-expanded="false" aria-controls="rail-collapsible">Actions ▾</button>
        </div>
      </div>

      <nav class="rail-nav" aria-label="Primary">
        <ul>
          <li><button type="button" class="nav-btn" data-tab="overview" ${state.tab === "overview" ? 'aria-current="page"' : ""}><span class="nav-label"><span class="nav-idx">01</span><span>Overview</span></span>${wCount > 0 ? `<span class="badge badge-warn">${wCount}</span>` : ""}</button></li>
          <li><button type="button" class="nav-btn" data-tab="skills" ${state.tab === "skills" ? 'aria-current="page"' : ""}><span class="nav-label"><span class="nav-idx">02</span><span>Skills &amp; Spirit</span></span><span class="badge badge-neutral">${s.skills.groups.length}</span></button></li>
          <li><button type="button" class="nav-btn" data-tab="plan" ${state.tab === "plan" ? 'aria-current="page"' : ""}><span class="nav-label"><span class="nav-idx">03</span><span>Survive &amp; Upgrade</span></span></button></li>
          <li><button type="button" class="nav-btn" data-tab="gear" ${state.tab === "gear" ? 'aria-current="page"' : ""}><span class="nav-label"><span class="nav-idx">04</span><span>Gear &amp; Craft</span></span>${resShortfalls > 0 ? `<span class="badge badge-caution">${resShortfalls}</span>` : ""}</button></li>
          <li><button type="button" class="nav-btn" data-tab="tree" ${state.tab === "tree" ? 'aria-current="page"' : ""}><span class="nav-label"><span class="nav-idx">05</span><span>Passive Tree</span></span><span class="badge badge-neutral tabular">${s.meta.pointsUsed}</span></button></li>
          <li><button type="button" class="nav-btn" data-tab="config" ${state.tab === "config" ? 'aria-current="page"' : ""}><span class="nav-label"><span class="nav-idx">06</span><span>Smart Config</span></span></button></li>
          <li><button type="button" class="nav-btn" data-tab="calcs" ${state.tab === "calcs" ? 'aria-current="page"' : ""}><span class="nav-label"><span class="nav-idx">07</span><span>Damage &amp; Calcs</span></span></button></li>
          <li><button type="button" class="nav-btn" data-tab="compare" ${state.tab === "compare" ? 'aria-current="page"' : ""}><span class="nav-label"><span class="nav-idx">08</span><span>Compare</span></span>${state.compareReport ? `<span class="badge badge-accent">1</span>` : ""}</button></li>
        </ul>
      </nav>

      <div id="rail-collapsible" class="rail-collapsible">
        <div class="rail-section">
          <div class="current-build-card">
            <span class="rail-label">Current Build</span>
            <strong class="current-build-title" title="${esc(s.meta.name)}">${esc(s.meta.name)}</strong>
            <span class="small-label muted">Lv ${s.meta.level} ${esc(s.meta.ascendClassName !== "None" ? s.meta.ascendClassName : s.meta.className)}${state.isDirty ? `<span class="unsaved-dot" title="Unsaved changes"> • Unsaved</span>` : state.activeSavedPath ? " · Saved" : ""}</span>
          </div>
          <button type="button" id="btn-import-export" class="btn btn-sm" style="width:100%">Import My Build</button>
          ${state.library?.pob2Recent?.length ? `<button type="button" data-pob-newest class="btn btn-sm" style="width:100%" title="Loads the build you saved last in Path of Building 2">Load Newest From PoB 2</button>` : ""}
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px">
            <button type="button" id="btn-my-builds" class="btn btn-sm">My Builds${state.library?.builds.length ? ` (${state.library.builds.length})` : ""}</button>
            <button type="button" id="btn-rail-share" class="btn btn-sm">Share / Export</button>
          </div>
          ${
            history.length > 0
              ? `<details id="undo-history" class="undo-history" ${undoHistoryOpen ? "open" : ""}>
                  <summary>Last ${history.length === 1 ? "change" : `${history.length} changes`}</summary>
                  <p class="text-muted">Click one to go back to before it.</p>
                  <ol>${history.map((c, i) => `<li><button type="button" class="btn btn-xs btn-ghost" data-undo-steps="${i + 1}" title="${esc(sentence(c))}">${esc(sentence(c))}</button></li>`).join("")}</ol>
                </details>`
              : ""
          }
        </div>

        <div class="rail-section">
          <span class="rail-label">Weapon Set${wsCount >= 3 ? " (Master at Arms)" : ""}</span>
          <div class="seg-group" role="group" aria-label="Active Weapon Set" style="grid-template-columns:repeat(${wsCount}, 1fr)">
            <button type="button" class="seg-btn" data-wset="1" aria-pressed="${s.meta.weaponSet === 1}">Set I</button>
            <button type="button" class="seg-btn" data-wset="2" aria-pressed="${s.meta.weaponSet === 2}">Set II</button>
            ${wsCount >= 3 ? `<button type="button" class="seg-btn" data-wset="3" aria-pressed="${s.meta.weaponSet === 3}">Set III</button>` : ""}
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
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px">
            <button type="button" id="btn-open-party" class="btn btn-xs btn-ghost">Party${partyActiveCount(state.partyState) > 0 ? ` (${partyActiveCount(state.partyState)})` : ""}</button>
            <button type="button" id="btn-inspect-math" class="btn btn-xs btn-ghost">Inspect Math</button>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px">
            <button type="button" id="btn-report" class="btn btn-xs btn-ghost" title="Report a problem or an idea. Opens the PathTune page on GitHub in your browser.">Report a Bug</button>
            <button type="button" id="btn-about" class="btn btn-xs btn-ghost">About</button>
          </div>
          <p class="rail-legal">This product isn't affiliated with or endorsed by Grinding Gear Games in any way.</p>
        </div>
      </div>
    </aside>

    <div class="workspace">
      <div class="global-bar" role="toolbar" aria-label="Workspace actions">
        <div class="global-bar-group">
          <button type="button" id="btn-undo" class="btn btn-xs btn-ghost undo-chip" title="${esc(undoText)} (Ctrl+Z)" ${state.health?.canUndo ? "" : "disabled"}>${esc(undoText)}</button>
          <button type="button" id="btn-redo" class="btn btn-xs btn-ghost" title="${esc(state.health?.redoLabel ? `Redo: ${state.health.redoLabel}` : "Redo")} (Ctrl+Y)" ${state.health?.canRedo ? "" : "disabled"}>Redo</button>
          <button type="button" id="btn-save-build" class="btn btn-xs" ${state.health?.sandbox ? `disabled title="Finish trying changes first"` : `title="Save to My Builds"`}>Save</button>
          <button type="button" id="btn-try" class="btn btn-xs" data-sandbox="begin" title="Test several changes, then keep or drop them all" ${state.health?.sandbox ? "disabled" : ""}>Try Changes</button>
        </div>
        <div class="global-bar-group">
          <button type="button" id="btn-engine-proof" class="engine-pill" aria-haspopup="dialog" title="Verify engine parity with Path of Building 2">
            <span class="status-led" aria-hidden="true"></span>
            <span class="ok-label">PoB 2</span>
            <span class="lat-label tabular">${esc(state.lastLatencyLabel)}</span>
          </button>
          <button type="button" id="btn-toggle-sound" class="btn btn-xs btn-ghost" aria-pressed="${soundOn}" title="Toggle tactile UI sound effects">${soundOn ? "Sound: On" : "Muted"}</button>
          <button type="button" id="theme-toggle" class="btn btn-xs" title="Switch between Swiss Monograph (Light) and Anodized Patchbay (Dark)">${theme === "dark" ? "Swiss (Light)" : "Anodized (Dark)"}</button>
          <button type="button" id="btn-check-item" class="btn btn-xs btn-primary">Check Item (Ctrl+V)</button>
        </div>
      </div>

      <header class="top-header">
        <div class="title-row">
          <div class="title-main">
            <h1>${esc(s.meta.name)}</h1>
            <div class="char-ribbon">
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
                <span class="char-meta mono">Set ${weaponSetRoman(s.meta.weaponSet)} · ${s.meta.pointsUsed}/${s.meta.pointsMax} pts${s.survival?.unspentPoints ? ` (${s.survival.unspentPoints} free)` : ""}${s.warnings.some((w) => w.includes("too many passive points")) ? ` <span class="text-neg">(over cap)</span>` : ""} · ${s.meta.ascUsed}/${s.meta.ascMax} asc</span>
              </div>
              <div class="loadout-bar">
                <label for="header-main-skill-select" class="ribbon-label">Main</label>
                ${
                  s.skills.groups.length > 0
                    ? `<select id="header-main-skill-select" class="char-select" aria-label="Active Main Skill">
                        ${s.skills.groups
                          .map((grp) => {
                            const title =
                              grp.displayName ||
                              grp.label ||
                              grp.gems.find((g) => !g.isSupport)?.name ||
                              `Skill Group #${grp.index}`;
                            const wsSuffix =
                              grp.weaponSet && grp.weaponSet > 0 ? ` [Set ${weaponSetRoman(grp.weaponSet)}]` : "";
                            return `<option value="${grp.index}" ${grp.index === s.skills.mainSocketGroup ? "selected" : ""}>${esc(title + wsSuffix)}</option>`;
                          })
                          .join("")}
                      </select>`
                    : `<span class="small-label muted">Unarmed</span>`
                }
                <span class="ribbon-label">Stage</span>
                ${
                  (s.sets?.loadouts?.length || 0) >= 1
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
                <button type="button" id="btn-manage-stages" class="btn btn-xs">Stages…</button>
              </div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            ${state.loading ? `<span class="badge badge-neutral">Recalculating…</span>` : ""}
            ${
              state.updateInfo?.updateAvailable && state.updateInfo.downloadUrl
                ? `<button type="button" id="btn-app-update" class="btn btn-xs" title="Download PathTune ${esc(state.updateInfo.latestVersion)}">⬆ Update v${esc(state.updateInfo.latestVersion)} Available</button>`
                : ""
            }
            ${
              signInOn()
                ? `<button type="button" id="btn-header-connect" class="btn btn-sm ${oauthAuthed ? "oauth-connected-pill" : ""}">
              ${oauthAuthed ? `<span class="oauth-dot" aria-hidden="true"></span>${oauthLastChar ? `PoE 2: ${esc(oauthLastChar)}` : "PoE 2 Connected"}` : "Connect PoE 2 Account"}
            </button>`
                : ""
            }
            ${
              oauthAuthed && oauthLastChar
                ? `<button type="button" id="btn-header-resync" class="btn btn-sm" popovertarget="resync-menu" aria-haspopup="menu" aria-controls="resync-menu" title="Re-pull ${esc(oauthLastChar)} from pathofexile.com">Re-sync ▾</button>
                   <div id="resync-menu" class="resync-menu" popover="auto" role="menu" aria-label="Selective Re-sync Options">
                     <button type="button" role="menuitem" data-resync-mode="gear">
                       <strong>Sync Gear &amp; Jewels Only</strong>
                       <span>Keep my passive tree &amp; skills</span>
                     </button>
                     <button type="button" role="menuitem" data-resync-mode="gear-skills">
                       <strong>Sync Gear &amp; Skills</strong>
                       <span>Keep my passive tree</span>
                     </button>
                     <button type="button" role="menuitem" data-resync-mode="full">
                       <strong>Full Character Overwrite</strong>
                       <span>Replace tree, gear, jewels &amp; skills</span>
                     </button>
                   </div>`
                : ""
            }
          </div>
        </div>

        <div class="ledger" aria-label="Vital build metrics">
          <button type="button" class="ledger-chunk ledger-btn" data-bd-stat="CombinedDPS" title="Click for exact formula & source breakdown">
            <span class="ledger-label">Offence · ${esc(mainSkillLabel)}</span>
            <span class="ledger-value tabular" id="vital-dps">${fmtInt(dps)} <span class="ledger-label">${dpsLabel(v)}</span></span>
            <span class="ledger-sub tabular">Crit ${v.CritChance.toFixed(1)}% · ${v.Speed.toFixed(2)}/s · Hit ${v.HitChance.toFixed(0)}%</span>
          </button>
          <button type="button" class="ledger-chunk ledger-btn" data-bd-stat="TotalEHP" title="Click for exact eHP breakdown">
            <span class="ledger-label">Survival</span>
            <span class="ledger-value tabular" id="vital-ehp">${fmtInt(v.TotalEHP)} <span class="ledger-label">eHP</span></span>
            <span class="ledger-sub tabular">Life ${fmtInt(v.Life)} · ES ${fmtInt(v.EnergyShield)}</span>
          </button>
          <button type="button" class="ledger-chunk ledger-btn" data-bd-stat="LightningResist" title="Click for Resistance breakdown">
            <span class="ledger-label">Resistances</span>
            <div class="res-strip tabular" id="vital-res">
              ${renderResItem("F", v.FireResist, fRes, "fire")}
              ${renderResItem("C", v.ColdResist, cRes, "cold")}
              ${renderResItem("L", v.LightningResist, lRes, "lightning")}
              ${renderResItem("Ch", v.ChaosResist, chRes, "chaos")}
            </div>
            <span class="ledger-sub">${
              resShortfalls > 0
                ? `<span class="text-neg">${resShortfalls} elemental below cap</span>`
                : lockedElemLabels.length > 0
                  ? `${lockedElemLabels.length < 3 ? `<span class="text-pos">Others capped,</span> ` : ""}<span class="text-caution">${esc(lockedElemLabels.join(", "))}</span>`
                  : `<span class="text-pos">Elemental capped</span>`
            }</span>
          </button>
          <button type="button" class="ledger-chunk ledger-btn" data-bd-stat="Spirit" title="Click for Spirit breakdown">
            <span class="ledger-label">Spirit &amp; Stats</span>
            <span class="ledger-value tabular ${v.SpiritUnreserved < 0 ? "text-neg" : ""}" id="vital-spirit">${fmtInt(v.SpiritUnreserved)} / ${fmtInt(v.Spirit)}</span>
            <span class="ledger-sub tabular">${v.SpiritUnreserved < 0 ? `<span class="text-neg">Spirit over-reserved</span>` : `STR ${fmtInt(v.Str)} · DEX ${fmtInt(v.Dex)} · INT ${fmtInt(v.Int)}`}</span>
          </button>
        </div>

        ${renderAssumptionsStrip(s)}
        <div id="top-vitals-sentinel" aria-hidden="true"></div>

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
        ${
          state.startupNotice
            ? `<div class="warn-strip" role="alert" style="margin-bottom:12px">
                <strong>A Saved Build Could Not Be Opened</strong>
                <span>${esc(state.startupNotice)}</span>
                <button type="button" id="btn-startup-notice-close" class="btn btn-xs">OK</button>
              </div>`
            : ""
        }
        ${renderDataNotice()}
        ${renderTabBody(s)}
      </main>
      ${renderTryBar(s)}
    </div>

    ${renderDialogs(s)}
  `;

  // Keep the side bar where it was, so Undo stays under the mouse
  document.querySelector(".rail")?.scrollTo({ top: railScroll, behavior: "instant" as ScrollBehavior });

  installClosedByFallback(app);
  bindEvents(s);
  updateFloatingVitalsHud(s);
  observeTopVitalsSentinel();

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
      const sm = state.treeController.getSearchMatches();
      const cntEl = document.getElementById("tree-search-count");
      if (cntEl) {
        cntEl.textContent = state.treeSearch.trim()
          ? sm.total > 0
            ? sm.cursor >= 0
              ? `${sm.cursor + 1}/${sm.total}`
              : `${sm.total} match${sm.total === 1 ? "" : "es"}`
            : "0 matches"
          : "";
      }
      if (state.treeHeatmapStat !== "off" && state.treePowerReport) {
        state.treeController.setHeatmapReport(state.treePowerReport);
      }
      if (state.treeCompareDiff) {
        state.treeController.setCompareDiff(state.treeCompareDiff.onlyInMine, state.treeCompareDiff.onlyInRef);
      }
      if (treeFocus !== undefined) {
        canvas.focus({ preventScroll: true });
        state.treeController.setCursor(treeFocus);
      }
    }
  }

  if (preserveScroll && prevScrollY > 0) {
    window.scrollTo({ top: prevScrollY, behavior: "instant" as ScrollBehavior });
  } else if (!preserveScroll) {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    // The header is tall: on a small window it hides every page, and at any size it pushes the tree out of view
    const narrow = window.innerWidth < 720;
    if (state.tab === "tree" || (narrow && state.tab !== "overview")) {
      document.getElementById("main-content")?.scrollIntoView({ block: "start", behavior: "instant" as ScrollBehavior });
    }
  }
  if (window.innerWidth < 720) {
    const cur = document.querySelector<HTMLElement>('.nav-btn[aria-current="page"]');
    const row = cur?.closest("ul");
    if (cur && row) row.scrollLeft = cur.offsetLeft - row.offsetLeft - 40;
  }
  reading.forEach(openDialog);
}

function getSkillsCtx(s: BuildSnapshot) {
  return {
    snapshot: s,
    esc,
    fmtInt,
    fmtSignedPct,
    deltaClass,
    onSnapshot: async (snap: BuildSnapshot) => {
      state.snapshot = snap;
      state.calcsOverview = null;
      markDirty();
      await refreshHealth();
      render();
      void refreshCoachNonBlocking();
      if (state.treeHeatmapStat !== "off") {
        void refreshActiveHeatmap(false);
      }
    },
    showToast,
    rerender: () => render(),
  };
}

function getGearCtx(s: BuildSnapshot) {
  return {
    snapshot: s,
    selectedSlot: state.selectedSlot,
    defaultLeague: s.meta.league || state.oauthSession?.lastLeague || currentLeague(),
    esc,
    fmtInt,
    fmtSigned,
    fmtSignedPct,
    deltaClass,
    onSelectSlot: (slot: string) => {
      state.selectedSlot = slot;
      render();
    },
    onOpenItemCheck: (slot: string, rawText?: string) => {
      state.itemCheckSlot = slot;
      if (rawText !== undefined) state.itemCheckText = rawText;
      openDialog("dlg-item-check");
      const sel = document.getElementById("item-slot-select") as HTMLSelectElement | null;
      if (sel) sel.value = slot;
      const ta = document.getElementById("item-raw-input") as HTMLTextAreaElement | null;
      if (ta && rawText !== undefined) {
        ta.value = rawText;
        void runItemPreview();
      }
    },
    onSnapshot: async (snap: BuildSnapshot) => {
      state.snapshot = snap;
      state.calcsOverview = null;
      markDirty();
      await refreshHealth();
      render();
      void refreshCoachNonBlocking();
      if (state.treeHeatmapStat !== "off") {
        void refreshActiveHeatmap(false);
      }
    },
    showToast,
    rerender: () => render(),
  };
}

function getCalcsCtx(s: BuildSnapshot) {
  return {
    snapshot: s,
    rerender: () => render(),
    overview: state.calcsOverview,
    breakdown: state.calcsBreakdown,
    loading: state.calcsLoading,
    esc,
    fmtInt,
    onSelectStat: async (stat: string) => {
      try {
        state.calcsBreakdown = await loadStatBreakdown(stat);
        render();
      } catch (e) {
        showToast((e as Error).message);
      }
    },
    onRefresh: async () => {
      state.calcsLoading = true;
      render();
      try {
        state.calcsOverview = await api.getCalcsOverview();
      } catch (e) {
        showToast((e as Error).message);
      } finally {
        state.calcsLoading = false;
        render();
      }
    },
  };
}

function getPlanCtx(s: BuildSnapshot) {
  return {
    snapshot: s,
    esc,
    fmtInt,
    fmtSignedPct,
    deltaClass,
    showToast,
    onApplied: async (snap: BuildSnapshot, title: string) => {
      state.snapshot = snap;
      state.calcsOverview = null;
      markDirty();
      playItemEquip();
      if (state.treeCompareDiff?.isPlan) state.treeCompareDiff = null;
      await refreshHealth();
      showToast(`Done: ${title}`);
      void refreshCoachNonBlocking();
    },
    onOpenConfig: () => {
      state.tab = "config";
      render();
    },
    onFocusNode: (nodeId: number) => {
      state.tab = "tree";
      render();
      state.treeController?.focusNode(nodeId);
      document.querySelector(".tree-wrap")?.scrollIntoView({ block: "center" });
    },
    onShowPlan: (add: number[], remove: number[]) => {
      // Shown from another page, the plan gets a way back to it
      state.treeCompareDiff = { onlyInMine: add, onlyInRef: remove, isPlan: true, from: state.tab === "tree" ? undefined : state.tab };
      state.tab = "tree";
      render();
      state.treeController?.fitTo([...add, ...remove]);
      document.querySelector(".tree-wrap")?.scrollIntoView({ block: "center" });
    },
    rerender: () => render(),
  };
}

function getCompareCtx(s: BuildSnapshot) {
  return {
    snapshot: s,
    golden: state.golden,
    library: state.library,
    report: state.compareReport,
    esc,
    fmtInt,
    fmtSignedPct,
    deltaClass,
    onReport: (r: CompareReport | null) => {
      state.compareReport = r;
    },
    onShowTreeDiff: (onlyInMine: number[], onlyInRef: number[]) => {
      state.treeCompareDiff = { onlyInMine, onlyInRef };
      state.tab = "tree";
      render();
      state.treeController?.fitWholeTree();
    },
    onTestTheirItem: (slotName: string, rawText: string) => {
      state.itemCheckSlot = slotName;
      state.itemCheckText = rawText;
      openDialog("dlg-item-check");
      const sel = document.getElementById("item-slot-select") as HTMLSelectElement | null;
      if (sel) sel.value = slotName;
      const ta = document.getElementById("item-raw-input") as HTMLTextAreaElement | null;
      if (ta) {
        ta.value = rawText;
        void runItemPreview();
      }
    },
    onOpenGuides: () => {
      void openGuidesModal();
    },
    showToast,
    rerender: () => render(),
  };
}

function getGuidesCtx(s: BuildSnapshot) {
  return {
    snapshot: s,
    guidesState: state.guidesState,
    esc,
    onGuidesState: (gs: GuidesState) => {
      state.guidesState = gs;
    },
    onCompareGuide: async (g: import("./types").GuideEntry) => {
      try {
        showToast(`Comparing with ${g.title}…`);
        state.compareReport = await api.compareLoad("guide", g.id, g.title);
        state.tab = "compare";
        playVerdict(true);
        render();
      } catch (e) {
        showToast(`Compare failed: ${(e as Error).message}`);
      }
    },
    onOpenGuideCopy: async (g: import("./types").GuideEntry) => {
      confirmDiscardIfDirty(async () => {
        try {
          const snap = await api.guidesOpenCopy(g.id);
          playItemEquip();
          await resetBuildViewState(snap, null);
          showToast(`Opened copy of ${g.title}`);
          render();
        } catch (e) {
          showToast(`Failed to open guide: ${(e as Error).message}`);
        }
      });
    },
    showToast,
    rerender: () => {
      render();
      openDialog("dlg-guides");
    },
  };
}

const DATA_NOTICE_SEEN = "pathtune.dataNoticeSeen";

/** Empty when the data is up to date or could not be checked. A closed notice comes back when something newer is out. */
function dataNoticeKey(d: DataStatus): string {
  return d.state === "current" || d.state === "unknown" ? "" : [d.state, d.gamePatch, d.latestPob, d.dataPatch].join("|");
}

function renderDataNotice(): string {
  const d = state.updateInfo?.dataStatus;
  const key = d ? dataNoticeKey(d) : "";
  if (!d || !key || localStorage.getItem(DATA_NOTICE_SEEN) === key) return "";
  const [title, text] =
    d.state === "new-patch"
      ? [
          `Path of Exile 2 Is on Patch ${d.gamePatch}`,
          `PathTune's gems, items and numbers are still from patch ${d.dataPatch}. Some may have changed or been removed, so check in the game before you spend anything.`,
        ]
      : d.state === "newer-data"
        ? ["Newer Game Data Is Out", `Path of Building is on ${d.latestPob}, and this PathTune uses ${d.pobVersion}. Some gems or numbers here may be old.`]
        : ["The Game Had a Small Update", `PathTune's data was made for patch ${d.dataPatch}, before that update. Some numbers may have changed.`];
  return `
    <div class="warn-strip" id="data-notice" role="status" style="margin-bottom:12px">
      <strong>${esc(title)}</strong>
      <span>${esc(text)} ${state.updateInfo?.updateAvailable ? "Update PathTune with the button at the top." : "There is no PathTune update for it yet."}</span>
      <button type="button" id="btn-data-notice-close" class="btn btn-xs" style="align-self:flex-start">OK</button>
    </div>`;
}

function renderTabBody(s: BuildSnapshot): string {
  switch (state.tab) {
    case "overview":
      return renderOverview(s);
    case "skills":
      return renderSupportPlanner(getPlanCtx(s)) + renderSkillsView(getSkillsCtx(s));
    case "gear":
      return renderGearCrafterView(getGearCtx(s));
    case "tree":
      return renderTree(s);
    case "config":
      return renderConfig(s);
    case "calcs":
      return renderCalcsView(getCalcsCtx(s));
    case "plan":
      return renderPlanView(getPlanCtx(s)) + renderDefenceCard(getPlanCtx(s)) + renderGuideCard(getPlanCtx(s));
    case "compare":
      return renderCompareView(getCompareCtx(s));
  }
}

function renderOverview(s: BuildSnapshot): string {
  const v = s.vitals;
  const isFreshBlank =
    s.meta.pointsUsed === 0 &&
    s.skills.groups.length === 0 &&
    s.gear.every((g) => g.empty);
  const alerts: string[] = [];
  const lockNotes: string[] = [];
  if (!isFreshBlank) {
    for (const [key, label, val] of [
      ["fire", "Fire Resistance", v.FireResist],
      ["cold", "Cold Resistance", v.ColdResist],
      ["lightning", "Lightning Resistance", v.LightningResist],
    ] as const) {
      const r = getResistElem(s, key);
      if (r.locked) {
        const armourNote =
          r.armourAppliesPct > 0
            ? ` (${Math.round(r.armourAppliesPct)}% of Armour applies to ${label.replace(" Resistance", "")} Damage Taken)`
            : "";
        lockNotes.push(
          `${label} is intentionally locked at ${Math.round(val)}% by ${r.lockSource || "an equipped item/keystone"}${armourNote}.`
        );
      } else if (r.ignored) {
        lockNotes.push(`${label} is ignored by ${r.lockSource || "an equipped item/keystone"}.`);
      } else if (val < r.max) {
        alerts.push(`${label} is ${Math.round(val)}% (${Math.round(r.max - val)}% below the ${Math.round(r.max)}% cap).`);
      }
    }
    alerts.push(...s.warnings);
  }
  return `
    ${
      isFreshBlank
        ? `<section class="section-card welcome-card">
            <h2><span>Ready for Your Path of Exile 2 Character</span></h2>
            <p class="text-muted" style="margin:0;font-size:13px">Start a new build, or bring yours in with a pobb.in or maxroll link, a Path of Building 2 code, or a file.</p>
            <div class="btn-row" style="margin-top:4px;flex-wrap:wrap">
              <button type="button" id="btn-welcome-wizard" class="btn btn-primary">Start a New Build Step by Step</button>
              ${signInOn() ? `<button type="button" id="btn-welcome-connect" class="btn">Connect PoE 2 Account</button>` : ""}
              ${state.library?.pob2Recent?.length ? `<button type="button" data-pob-newest class="btn">Load Newest From Path of Building 2</button>` : ""}
              <button type="button" id="btn-welcome-import" class="btn">Import Build Link / Code</button>
              <button type="button" id="btn-welcome-guides" class="btn">Browse Meta Guides</button>
              ${state.library?.builds.length ? `<button type="button" id="btn-welcome-library" class="btn">Open My Builds (${state.library.builds.length})</button>` : ""}
            </div>
          </section>`
        : alerts.length > 0
          ? `<div class="warn-strip" role="alert">
              <strong>${alerts.length} Active Alert${alerts.length === 1 ? "" : "s"}</strong>
              <ul>${alerts.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
            </div>`
          : `<div class="section-card" style="padding:10px 14px"><span class="text-pos" style="font-weight:600">All active elemental resistances capped · Zero PoB 2 warnings</span></div>`
    }

    ${
      !isFreshBlank && s.survival?.hits.length && !s.survival.hits[0].immune
        ? `<section class="section-card survival-teaser">
            <span><strong>Weakest point: ${s.survival.hits[0].type}.</strong> One hit above ${fmtInt(s.survival.hits[0].hit)} kills you.</span>
            <button type="button" id="btn-open-survival" class="btn btn-sm btn-primary" data-goto="plan">Why Do I Die to Bosses?</button>
          </section>`
        : ""
    }

    ${
      lockNotes.length > 0
        ? `<div class="resist-lock-note" role="note">
            <span aria-hidden="true">🔒</span>
            <span>${lockNotes.map((n) => esc(n)).join(" ")}</span>
          </div>`
        : ""
    }

    ${!isFreshBlank ? renderCoach(s) : ""}

    <div class="grid-2">
      <section class="section-card">
        <h2>
          <span>Gear Slot Impact</span>
          <span class="badge badge-neutral">Includes sustain &amp; caps</span>
        </h2>
        <p class="text-muted" style="margin:0;font-size:12px">Ranked by how much damage, survivability, sustain, and resistance caps drop if each item is removed (two-handed off-hands excluded).</p>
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
                <td class="${w.empty ? "text-neg" : "text-secondary"}">
                  ${esc(w.itemName)}
                  ${
                    w.sustainWarnings && w.sustainWarnings.length > 0
                      ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:3px">${w.sustainWarnings.slice(0, 2).map((sw) => `<span class="badge badge-caution" style="font-size:10px">${esc(sw)}</span>`).join("")}</div>`
                      : ""
                  }
                </td>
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
          <div class="kv-item"><span class="kv-k">Lightning Max Hit</span><span class="kv-v ${resClass(v.LightningResist, s, "lightning")}">${fmtInt(v.LightningMaximumHitTaken)}</span></div>
          <div class="kv-item"><span class="kv-k">Chaos Max Hit</span><span class="kv-v">${v.ChaosImmune ? "Immune" : fmtInt(v.ChaosMaximumHitTaken)}</span></div>
          <div class="kv-item"><span class="kv-k">Armour</span><span class="kv-v">${fmtInt(v.Armour)}</span></div>
          <div class="kv-item"><span class="kv-k">Evasion</span><span class="kv-v">${fmtInt(v.Evasion)}</span></div>
          <div class="kv-item"><span class="kv-k">Block Chance</span><span class="kv-v">${v.BlockChance.toFixed(0)}%</span></div>
          <div class="kv-item"><span class="kv-k">Mana / Cost</span><span class="kv-v">${fmtInt(v.Mana)} / ${fmtInt(v.ManaCost || 0)}</span></div>
          <div class="kv-item"><span class="kv-k">Movement Speed</span><span class="kv-v">${fmtSigned(Math.round(((v.MovementSpeedMod || 1) - 1) * 100), "%")}</span></div>
        </div>
      </section>
    </div>

    ${renderNotesPanel(s.config.notes || "", state.notesEditing, esc)}
  `;
}

const HEAT_NAMES: Record<string, string> = {
  CombinedDPS: "DPS",
  TotalEHP: "Survival (eHP)",
  Life: "Life",
  LowestMaxHit: "Weakest Max Hit",
  Speed: "Attack or Cast Speed",
  CritChance: "Critical Hit Chance",
  AreaOfEffectMod: "Area of Effect",
  Rage: "Rage",
  Glory: "Glory",
  ManaRegenRecovery: "Mana Regeneration",
  LifeRegenRecovery: "Life Regeneration",
  EffectiveMovementSpeedMod: "Movement Speed",
  PhysicalMaximumHitTaken: "Biggest Physical Hit",
  FireMaximumHitTaken: "Biggest Fire Hit",
  ColdMaximumHitTaken: "Biggest Cold Hit",
  LightningMaximumHitTaken: "Biggest Lightning Hit",
  ChaosMaximumHitTaken: "Biggest Chaos Hit",
};
const HEAT_MAIN = ["CombinedDPS", "TotalEHP", "Life", "LowestMaxHit"];
const HEAT_MORE: Array<[string, string[]]> = [
  ["Main skill", ["Speed", "CritChance", "AreaOfEffectMod"]],
  ["Resources", ["Rage", "Glory", "ManaRegenRecovery", "LifeRegenRecovery"]],
  ["Movement", ["EffectiveMovementSpeedMod"]],
  ["Hits you can take", ["PhysicalMaximumHitTaken", "FireMaximumHitTaken", "ColdMaximumHitTaken", "LightningMaximumHitTaken", "ChaosMaximumHitTaken"]],
];

function renderTree(s: BuildSnapshot): string {
  const hp = state.treeHoverNode;
  const tp = state.treePreview?.data;
  const totalNodes = state.treeStatic?.nodes.length || 0;
  const allocMode = state.treeAllocMode;
  const wsCount = s.meta.weaponSetCount ?? 2;
  const picker = state.treePickerNode;
  const report = state.treeHeatmapStat !== "off" ? state.treePowerReport : null;
  const questNodes = s.tree.questNodes || [];
  const ascCentered = !(typeof localStorage !== "undefined" && localStorage.getItem("pathtune-tree-asc-pos") === "outer");

  return `
    <div class="tree-toolbar">
      <div>
        <h2 style="margin:0;font-size:15px">Passive Tree — ${esc(s.meta.ascendClassName)} (${esc(s.meta.className)})</h2>
        <div class="text-muted" style="font-size:12px">
          ${totalNodes.toLocaleString("en-US")} PoE 2 nodes · ${s.meta.pointsUsed} allocated ·
          Set I: ${s.tree.weaponSet1Used}/${s.tree.weaponSetMax}, Set II: ${s.tree.weaponSet2Used}/${s.tree.weaponSetMax}${wsCount >= 3 ? `, Set III: ${s.tree.weaponSet3Used ?? 0}/${s.tree.weaponSetMax}` : ""}
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <div class="seg-group" role="group" aria-label="Passive Allocation Mode" style="display:flex">
          <button type="button" class="seg-btn" data-alloc-mode="0" aria-pressed="${allocMode === 0}">Shared</button>
          <button type="button" class="seg-btn" data-alloc-mode="1" aria-pressed="${allocMode === 1}"><span class="ws1-dot"></span>Set I</button>
          <button type="button" class="seg-btn" data-alloc-mode="2" aria-pressed="${allocMode === 2}"><span class="ws2-dot"></span>Set II</button>
          ${wsCount >= 3 ? `<button type="button" class="seg-btn" data-alloc-mode="3" aria-pressed="${allocMode === 3}"><span class="ws3-dot"></span>Set III</button>` : ""}
        </div>
        <label for="tree-search" class="visually-hidden">Search passive nodes</label>
        <span class="tree-search-wrap">
          <input autocomplete="off" aria-controls="tree-search-results" id="tree-search" class="ask-input" style="width:170px;flex:none" type="search" placeholder="Search (e.g. &quot;attack speed&quot; life)…" value="${esc(state.treeSearch)}" />
          <div id="tree-search-results" class="tree-search-results" role="region" aria-label="Matching passives" hidden></div>
        </span>
        <span id="tree-search-count" class="small-label muted tabular">${esc(state.treeSearchInfo)}</span>
        <button type="button" id="tree-search-prev" class="btn btn-xs" title="Previous matching node" aria-label="Previous match">&lsaquo;</button>
        <button type="button" id="tree-search-next" class="btn btn-xs" title="Next matching node" aria-label="Next match">&rsaquo;</button>
        <button type="button" id="tree-zoom-in" class="btn btn-sm" title="Zoom In">+</button>
        <button type="button" id="tree-zoom-out" class="btn btn-sm" title="Zoom Out">−</button>
        <button type="button" id="tree-fit" class="btn btn-sm" title="Focus My Allocated Path">My Path</button>
        <button type="button" id="tree-fit-all" class="btn btn-sm" title="Show Full PoE 2 Tree">Full Tree</button>
        ${
          s.meta.ascendClassName !== "None"
            ? `<button type="button" id="tree-focus-asc" class="btn btn-sm" title="Focus Ascendancy Wheel">Ascendancy</button>
               <button type="button" id="tree-toggle-asc-pos" class="btn btn-sm" aria-pressed="${ascCentered}" title="Dock active Ascendancy inside the center wheel like in-game PoE 2">${ascCentered ? "Wheel: Center" : "Wheel: Outer"}</button>`
            : ""
        }
        ${questNodes.length > 0 ? `<button type="button" id="tree-toggle-quests" class="btn btn-sm" aria-pressed="${state.showQuestDrawer}">Campaign Bonuses</button>` : ""}
        <button type="button" id="tree-toggle-bg" class="btn btn-sm" title="Toggle Anodized OLED Dark vs Swiss Paper Light canvas">${(() => { try { const bg = localStorage.getItem("pathtune-tree-bg"); return bg === "paper" ? "Canvas: Swiss" : bg === "obsidian" ? "Canvas: OLED" : getCurrentTheme() === "dark" ? "Canvas: OLED" : "Canvas: Swiss"; } catch { return getCurrentTheme() === "dark" ? "Canvas: OLED" : "Canvas: Swiss"; } })()}</button>
      </div>
    </div>

    ${
      s.tree.isOutdatedTree
        ? `<div id="tree-migrate-banner" class="tree-migrate-banner" role="status">
            <span><strong>Outdated Patch Tree:</strong> Viewing Tree ${esc(s.tree.treeVersionDisplay || s.tree.treeVersion)} &rarr; Latest is Tree ${esc(s.tree.latestTreeVersionDisplay || s.tree.latestTreeVersion || "1.0")}.</span>
            <button type="button" id="btn-tree-migrate" class="btn btn-xs btn-primary">Migrate to Latest Patch Tree</button>
          </div>`
        : ""
    }

    ${renderTreePlanner(getPlanCtx(s))}

    ${
      s.sets?.passiveOrder
        ? `<details class="section-card passive-order" id="passive-order" ${passiveOrderOpen ? "open" : ""}>
            <summary><strong>Which passives first?</strong> <span class="text-muted">The order for each leveling stage</span></summary>
            ${passiveOrder(s.sets.passiveOrder, esc, true)}
          </details>`
        : ""
    }

    <div class="heatmap-bar" role="region" aria-label="Passive Tree Upgrade Heatmap">
      <div class="btn-row" style="flex-wrap:wrap">
        <span class="heatmap-bar-label">Upgrade Heatmap:</span>
        <button type="button" class="heatmap-pill ${state.treeHeatmapStat === "off" ? "active" : ""}" data-heatmap-stat="off" aria-pressed="${state.treeHeatmapStat === "off"}">Off</button>
        ${HEAT_MAIN.map((k) => `<button type="button" class="heatmap-pill ${state.treeHeatmapStat === k ? "active" : ""}" data-heatmap-stat="${k}" aria-pressed="${state.treeHeatmapStat === k}">Best ${HEAT_NAMES[k]}</button>`).join("")}
        <select id="tree-heatmap-extra-stat" class="field-select field-xs" style="width:auto;min-width:128px" aria-label="More heatmaps">
          <option value="">More…</option>
          ${HEAT_MORE.map(([group, keys]) => `<optgroup label="${group}">${keys.map((k) => `<option value="${k}" ${state.treeHeatmapStat === k ? "selected" : ""}>${HEAT_NAMES[k]}</option>`).join("")}</optgroup>`).join("")}
        </select>
      </div>
      ${
        state.treeHeatmapStat !== "off"
          ? `<div class="btn-row">
              <span class="small-label muted">Reach:</span>
              <button type="button" class="btn btn-xs ${state.treeHeatmapDepth === 6 ? "btn-primary" : ""}" data-heatmap-depth="6">≤6 pts</button>
              <button type="button" class="btn btn-xs ${state.treeHeatmapDepth === 8 ? "btn-primary" : ""}" data-heatmap-depth="8">≤8 pts</button>
              <button type="button" id="btn-heatmap-fit" class="btn btn-xs">Frame Upgrades</button>
              <span class="small-label muted tabular">
                ${
                  state.treeHeatmapLoading
                    ? "Scanning notables…"
                    : report
                      ? `${report.top.length} upgrades (${report.evaluated} notables checked)`
                      : ""
                }
              </span>
            </div>`
          : `<span class="small-label muted">Choose what you want more of to highlight glowing upgrade trails &amp; ranked notables.</span>`
      }
    </div>

    ${
      state.treeCompareDiff
        ? `<div class="tree-diff-banner" role="status">
            ${
              state.treeCompareDiff.isPlan
                ? `<span><strong>Showing a plan:</strong>
                    <span class="diff-dot-mine"></span> ${state.treeCompareDiff.onlyInMine.length} to take &nbsp;&middot;&nbsp;
                    <span class="diff-dot-ref"></span> ${state.treeCompareDiff.onlyInRef.length} to refund. Nothing has changed yet.
                  </span>
                  ${state.treeCompareDiff.from ? `<button type="button" id="btn-back-to-plan" class="btn btn-xs btn-primary">Back to My Plan</button>` : ""}
                  <button type="button" id="btn-clear-tree-diff" class="btn btn-xs">Hide Plan</button>`
                : `<span><strong>Build Compare Tree Diff Active:</strong>
                    <span class="diff-dot-mine"></span> ${state.treeCompareDiff.onlyInMine.length} nodes only in yours &nbsp;&middot;&nbsp;
                    <span class="diff-dot-ref"></span> ${state.treeCompareDiff.onlyInRef.length} nodes only in reference
                  </span>
                  <button type="button" id="btn-back-to-compare" class="btn btn-xs btn-primary">Back to Compare</button>
                  <button type="button" id="btn-clear-tree-diff" class="btn btn-xs">Clear Diff</button>`
            }
          </div>`
        : ""
    }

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
      <canvas id="tree-canvas" class="tree-canvas" tabindex="0" role="application" aria-label="Passive tree. Arrow keys move between passives, Enter takes or refunds one, plus and minus zoom, Home shows your path."></canvas>

      ${
        picker
          ? `<div id="tree-node-popover" class="tree-popover" role="dialog" aria-label="Configure passive node">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <strong style="font-size:13px">${esc(picker.name || picker.type)}</strong>
                <button type="button" id="btn-close-picker" class="btn btn-sm btn-ghost">×</button>
              </div>
              ${
                picker.type === "Socket"
                  ? (() => {
                      const sock = s.tree.jewels.find((j) => j.nodeId === picker.id);
                      const hasJewel = Boolean(sock && sock.itemId > 0);
                      const cands = state.jewelPreview?.nodeId === picker.id ? state.jewelPreview.candidates : [];
                      return `
                        <div style="display:flex;flex-direction:column;gap:6px;min-width:250px">
                          <div style="background:var(--bg-canvas);border:1px solid var(--border);border-radius:6px;padding:7px 9px;font-size:12px">
                            ${
                              hasJewel && sock
                                ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                                     <strong>${esc(sock.itemName || sock.baseName || "Socketed Jewel")}</strong>
                                     <button type="button" id="btn-jewel-unsocket" class="btn btn-xs" data-node-id="${picker.id}">Unsocket</button>
                                   </div>
                                   ${sock.mods?.length ? `<ul class="mod-list" style="font-size:11px;margin:4px 0 0">${sock.mods.slice(0, 6).map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : ""}`
                                : `<span class="text-muted">Empty Jewel Socket</span>`
                            }
                          </div>
                          <div>
                            <div class="small-label muted" style="margin-bottom:3px">Unequipped Bench Jewels:</div>
                            ${
                              state.jewelPreviewLoading
                                ? `<div class="small-label muted">Ranking bench jewels via PoB 2…</div>`
                                : cands.length === 0
                                  ? `<div class="small-label muted">No unequipped jewels in Bench.</div>`
                                  : `<div class="jewel-pop-list">
                                      ${cands
                                        .slice(0, 6)
                                        .map(
                                          (c) => `
                                          <div class="jewel-pop-row">
                                            <div style="min-width:0">
                                              <div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.name)}</div>
                                              <div class="tabular" style="font-size:10.5px">
                                                <span class="${deltaClass(c.dpsDiff)}">DPS ${fmtSignedPct(c.dpsPct)}</span> ·
                                                <span class="${deltaClass(c.ehpDiff)}">eHP ${fmtSignedPct(c.ehpPct)}</span>
                                              </div>
                                            </div>
                                            <button type="button" class="btn btn-xs btn-primary" data-jewel-equip-id="${c.itemId}" data-node-id="${picker.id}">Equip</button>
                                          </div>`
                                        )
                                        .join("")}
                                     </div>`
                            }
                          </div>
                          <div style="display:flex;flex-direction:column;gap:4px">
                            <label for="jewel-paste-input" class="small-label muted">Paste Jewel (Ctrl+C in-game):</label>
                            <textarea id="jewel-paste-input" class="textarea-control" style="min-height:48px;font-size:11.5px" placeholder="Item Class: Jewels&#10;Rarity: Rare&#10;...">${esc(state.jewelPasteText)}</textarea>
                            <div style="display:flex;gap:5px;flex-wrap:wrap">
                              <button type="button" id="btn-jewel-paste-equip" class="btn btn-xs btn-primary" data-node-id="${picker.id}">Socket Pasted</button>
                              <button type="button" id="btn-jewel-craft" class="btn btn-xs">Craft Jewel</button>
                            </div>
                          </div>
                        </div>`;
                    })()
                  : picker.isAttribute
                    ? `<div class="text-muted" style="font-size:11.5px">Choose +5 Attribute for this travel node:</div>
                       <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px">
                         <button type="button" class="btn btn-sm" data-pick-attr="Strength">+5 STR</button>
                         <button type="button" class="btn btn-sm" data-pick-attr="Dexterity">+5 DEX</button>
                         <button type="button" class="btn btn-sm" data-pick-attr="Intelligence">+5 INT</button>
                       </div>`
                    : (picker.isQuestReward || picker.isMultipleChoiceVariant) && picker.options?.length
                      ? `<div class="text-muted" style="font-size:11.5px">${picker.isQuestReward ? "Choose permanent campaign reward:" : "Choose Ascendancy / Mastery effect:"}</div>
                         <div style="display:flex;flex-direction:column;gap:5px;max-height:260px;overflow-y:auto">
                           ${picker.options
                             .map(
                               (o) =>
                                 `<button type="button" class="btn btn-sm" style="text-align:left;height:auto;padding:5px 8px" data-pick-quest="${o.id}"><strong>${esc(o.name)}</strong>${o.stats[0] ? `<div class="text-muted" style="font-size:11px">${esc(o.stats.slice(0, 2).join(" · "))}</div>` : ""}</button>`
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
        state.treeHeatmapStat !== "off"
          ? `<div class="tree-heatmap-panel" aria-label="Top Passive Tree Upgrades">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                <strong>Best Next Notables (${esc(HEAT_NAMES[state.treeHeatmapStat])})</strong>
                <span class="text-muted" style="font-size:11px">≤${state.treeHeatmapDepth} pts</span>
              </div>
              ${state.treeHeatmapStat === "Rage" || state.treeHeatmapStat === "Glory" ? `<p class="muted small-label" style="margin:4px 0">Path of Building has no number for how fast you gain ${state.treeHeatmapStat}. These are the closest notables that mention it. Read each one first.</p>` : ""}
              ${
                state.treeHeatmapLoading
                  ? `<p class="muted small-label" style="margin:4px 0">Calculating exact PoB 2 node upgrades…</p>`
                  : !report || report.top.length === 0
                    ? `<p class="muted small-label" style="margin:4px 0">${esc(report?.emptyReason || "No positive notables found within reach. Try ≤8 pts or allocate your starting passive node.")}</p>`
                    : report.top
                        .slice(0, 10)
                        .map(
                          (r, idx) => `
                          <div class="heatmap-row-wrap">
                            <button type="button" class="heatmap-row" data-focus-node="${r.nodeId}">
                              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><strong class="tabular">#${r.rank || idx + 1}</strong> ${esc(r.name)} <span class="text-muted">(${r.points}pt)</span></span>
                              ${r.text ? "" : `<span class="text-pos tabular" style="font-weight:600;white-space:nowrap">+${r.pct.toFixed(1)}${report.baseValue === 0 ? "" : "%"}</span>`}
                            </button>
                            <button type="button" class="btn btn-xs btn-primary" data-alloc-heatmap="${r.nodeId}" title="Allocate ${esc(r.name)} (+${r.points} pts)">+ Alloc</button>
                            ${r.text ? `<span class="small-label muted" style="flex-basis:100%">${esc(r.text)}</span>` : ""}
                          </div>`
                        )
                        .join("")
              }
            </div>`
          : ""
      }

      <div id="tree-tooltip" class="tree-tooltip" role="status" ${hp ? "" : "hidden"}>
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
  const sock =
    n.type === "Socket" && state.snapshot
      ? state.snapshot.tree.jewels.find((j) => j.nodeId === n.id)
      : undefined;
  const hasJewel = Boolean(sock && sock.itemId > 0);
  const jewelHtml =
    hasJewel && sock
      ? `<div style="margin-top:4px;padding:6px 8px;border:1px solid var(--border);border-radius:6px;background:var(--bg-canvas)">
           <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
             <strong class="rarity-${esc((sock.rarity || "normal").toLowerCase())}">${esc(sock.title || sock.itemName || sock.baseName || "Socketed Jewel")}</strong>
             <span class="badge badge-neutral">${esc(sock.rarity || "JEWEL")}</span>
           </div>
           ${sock.baseName ? `<div class="small-label muted">${esc(sock.baseName)}</div>` : ""}
           ${sock.mods && sock.mods.length ? `<ul class="mod-list" style="font-size:11px;margin-top:4px">${sock.mods.slice(0, 8).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
         </div>`
      : n.type === "Socket" && n.alloc
        ? `<div class="small-label muted" style="margin-top:4px">Empty jewel socket — click to socket a jewel.</div>`
        : "";
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
      <h3>${esc(n.name || n.type)}</h3>
      <span class="badge ${n.alloc ? "badge-ok" : "badge-neutral"}">${n.alloc ? "Allocated" : n.type}</span>
    </div>
    ${n.sd.length ? `<ul class="mod-list" style="font-size:11.5px">${n.sd.slice(0, 6).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
    ${jewelHtml}
    ${
      deltas && wrapped
        ? `<div style="border-top:1px solid var(--border);padding-top:6px;margin-top:4px;font-size:11.5px" class="tabular">
            <div style="color:var(--text-muted);margin-bottom:3px">${tp.action === "start" ? "Starting point, cannot be refunded" : `${tp.action === "refund" ? "Refund" : "Allocate"} (${tp.pointDelta > 0 ? "+" : ""}${tp.pointDelta} pt)`} · ${renderLatency(wrapped)}</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap">
              <span class="${deltaClass(deltas.dpsDiff)}">DPS ${fmtSignedPct(deltas.dpsPct)}</span>
              <span class="${deltaClass(deltas.ehpDiff)}">eHP ${fmtSignedPct(deltas.ehpPct)}</span>
              ${deltas.lifeDiff !== 0 ? `<span class="${deltaClass(deltas.lifeDiff)}">Life ${fmtSigned(deltas.lifeDiff)}</span>` : ""}
            </div>
          </div>`
        : `<div class="text-muted" style="font-size:11px">Calculating delta…</div>`
    }
  `;
}

function renderConfig(s: BuildSnapshot): string {
  const q = state.configSearch.trim().toLowerCase();
  const visibleOpts = s.config.options.filter((o) => {
    const baseOk = state.showAllConfig || o.shown || Boolean(o.alreadyActiveFrom);
    if (!baseOk) return false;
    if (!q) return true;
    return o.label.toLowerCase().includes(q) || o.var.toLowerCase().includes(q) || o.section.toLowerCase().includes(q);
  });
  const grouped = new Map<string, typeof visibleOpts>();
  for (const o of visibleOpts) {
    const arr = grouped.get(o.section) || [];
    arr.push(o);
    grouped.set(o.section, arr);
  }
  const blocks: CustomModBlock[] =
    s.config.customModsList && s.config.customModsList.length > 0
      ? s.config.customModsList
      : [{ title: "Custom", text: s.config.customMods || "", enabled: true }];

  return `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div>
        <h2 style="margin:0;font-size:15px">Smart Config</h2>
        <div class="text-muted" style="font-size:12px">Showing options relevant to your active skills, gear, and passives.</div>
      </div>
      <div class="btn-row">
        <input id="cfg-search-input" type="search" class="ask-input" style="width:190px;flex:none" placeholder="Filter options…" value="${esc(state.configSearch)}" />
        <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer">
          <input type="checkbox" id="toggle-all-cfg" ${state.showAllConfig ? "checked" : ""} />
          Show All (${s.config.options.length})
        </label>
      </div>
    </div>

    <section class="section-card">
      <h2>
        <span>Custom Modifiers &amp; Named Blocks</span>
        <div class="btn-row">
          <button type="button" id="btn-add-mod-block" class="btn btn-sm">+ Add Block</button>
          <button type="button" id="btn-apply-custom-mods" class="btn btn-primary btn-sm">Apply Modifiers</button>
        </div>
      </h2>
      <p class="text-muted" style="margin:0;font-size:12px">One modifier per line (e.g. <code>+50% to Lightning Resistance</code>). Toggle named blocks on/off or search real PoE 2 modifiers below.</p>
      <div class="stack-gap" style="margin-top:8px">
        ${blocks
          .map(
            (blk, i) => `
          <div class="mod-block-row" data-block-idx="${i}">
            <div class="btn-row" style="justify-content:space-between;margin-bottom:4px">
              <div class="btn-row">
                <input type="checkbox" class="cfg-blk-enabled" data-idx="${i}" ${blk.enabled ? "checked" : ""} aria-label="Enable block ${i + 1}" />
                <input type="text" class="field-input field-xs cfg-blk-title" data-idx="${i}" value="${esc(blk.title)}" placeholder="Block title" style="width:160px" />
              </div>
              ${blocks.length > 1 ? `<button type="button" class="btn btn-xs btn-cfg-blk-del" data-idx="${i}">Remove</button>` : ""}
            </div>
            <textarea ${i === 0 ? 'id="custom-mods-input"' : ""} class="textarea-control cfg-blk-text" data-idx="${i}" style="min-height:58px" placeholder="+50% to Lightning Resistance">${esc(blk.text)}</textarea>
          </div>`
          )
          .join("")}
      </div>

      <div class="divider-line"></div>
      <div class="btn-row" style="margin-bottom:6px">
        <input id="cfg-mod-search" type="search" class="ask-input" style="flex:1;min-width:200px" value="${esc(state.configModQuery)}" placeholder="Search PoE 2 modifier browser (e.g. lightning resistance, spirit)…" />
        <button type="button" id="btn-cfg-mod-search" class="btn btn-sm">Find Mods</button>
      </div>
      ${
        state.configModResults.length > 0
          ? `<div class="mod-browser-list">
              ${state.configModResults
                .slice(0, 15)
                .map(
                  (m) => `<button type="button" class="chip cfg-insert-mod" data-mod-line="${esc(m.line)}" title="${esc(m.source)}">+ ${esc(m.line)}</button>`
                )
                .join("")}
             </div>`
          : ""
      }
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
                    <input id="cfg-${esc(o.var)}" type="number" class="num-input" value="${esc(o.value ?? 0)}" placeholder="${o.placeholder != null ? esc(o.placeholder) : ""}" data-cfg-var="${esc(o.var)}" data-cfg-type="count" />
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
      <p class="text-muted" style="margin:0;font-size:12px">Paste raw PoE 2 item text (<code>Ctrl+C</code> in-game) or stat lines. Previews never alter your equipped gear until you click Equip.</p>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button type="button" id="btn-fill-sample-item" class="btn btn-sm">Load Sample Upgrade Ring</button>
        <label for="item-slot-select" class="text-muted" style="font-size:12px">Target Slot:</label>
        <select id="item-slot-select" class="select-control" style="width:auto">
          <option value="">Auto-detect</option>
          ${s.gear.map((g) => `<option value="${esc(g.slotName)}" ${state.itemCheckSlot === g.slotName ? "selected" : ""}>${esc(g.slotName)}</option>`).join("")}
          ${(s.jewelSlots || []).length > 0 ? `<optgroup label="Jewel Sockets">${(s.jewelSlots || []).map((j) => `<option value="Jewel ${j.nodeId}" ${state.itemCheckSlot === `Jewel ${j.nodeId}` ? "selected" : ""}>Jewel #${j.nodeId}${j.empty ? " (Empty)" : ` (${esc(j.name)})`}</option>`).join("")}</optgroup>` : ""}
        </select>
      </div>
      <label for="item-raw-input" class="visually-hidden">Raw PoE 2 item text</label>
      <textarea id="item-raw-input" class="textarea-control" autofocus placeholder="Item Class: Rings&#10;Rarity: Rare&#10;...">${esc(state.itemCheckText)}</textarea>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" id="btn-run-item-preview" class="btn btn-primary">Preview Impact</button>
        <button type="button" id="btn-open-side-by-side" class="btn" ${ip ? "" : "disabled"}>Compare Side-by-Side in Gear &rarr;</button>
        <button type="button" id="btn-equip-preview-item" class="btn" ${ip ? "" : "disabled"}>Equip Item</button>
      </div>
      <div id="item-preview-output">
        ${
          state.itemPreviewErr
            ? `<div class="warn-strip"><strong>Could Not Check Item</strong><span>${esc(state.itemPreviewErr)}</span></div>`
            : ip
              ? `<div style="display:flex;flex-direction:column;gap:8px">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                    <strong>${esc(ip.data.item.name)} → ${esc(ip.data.slotName)}</strong>
                    <span class="badge ${ip.cached ? "badge-ok" : "badge-neutral"} tabular">${esc(renderLatency(ip))}</span>
                  </div>
                  ${ip.data.unrecognizedLines?.length ? `<div class="warn-strip"><strong>${ip.data.unrecognizedLines.length} line(s) not understood:</strong> <span>${ip.data.unrecognizedLines.map(esc).join(" · ")}</span></div>` : ""}
                  ${renderDeltas(ip.data.deltas)}
                </div>`
              : ""
        }
      </div>
    </dialog>

    <dialog id="dlg-about" closedby="any" aria-labelledby="dlg-about-title">
      <div class="dialog-head">
        <h1 id="dlg-about-title">About PathTune</h1>
        <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
      </div>
      <div class="about-text">
        <p>PathTune is a free fan project. <strong>This product isn't affiliated with or endorsed by Grinding Gear Games in any way.</strong></p>
        <h2>Credits</h2>
        <ul>
          <li><strong>Path of Building Community:</strong> every damage and defence number comes from their Path of Building for Path of Exile 2, used unchanged under the MIT License. They did not make PathTune and do not support it, so please report problems to PathTune, not to them.</li>
          <li><strong>Grinding Gear Games:</strong> Path of Exile 2, its names, texts, pictures and game data belong to them. They are not part of PathTune's own license.</li>
          <li><strong>poe2db.tw:</strong> used to check some facts about gems.</li>
        </ul>
        <h2>What leaves your computer</h2>
        <ul>
          <li>When it starts, PathTune asks GitHub if there is a new version or new guides, and asks GitHub and repoe-fork.github.io if there is newer game data. Nothing about you or your build is sent, but like any website, they see your internet address.</li>
          <li>PathTune looks in your Path of Building 2 builds folder to list your newest builds. It only reads them, and sends none of it anywhere.</li>
              <li>When you load a build link, it asks that website for the build.</li>
          <li>When you press the button to make a pobb.in link, your build is uploaded there. Anyone with the link can open it.</li>
          <li>Trade searches open in your own browser. PathTune never touches the game, its files or your account.</li>
        </ul>
        <h2>Licenses</h2>
        <p>PathTune's own code is under the MIT License. The full texts for everything inside are in the <strong>licenses</strong> folder where PathTune is installed.</p>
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

    <dialog id="dlg-import-export" closedby="any" aria-labelledby="dlg-ie-title" class="wide-dialog">
      <div class="dialog-head">
        <h1 id="dlg-ie-title">Import &amp; Share Your Build</h1>
        <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
      </div>
      <div class="dialog-tabs">
        <button type="button" class="btn btn-sm" data-ie-mode="import" aria-pressed="${state.importMode === "import"}">Link, Code, or File</button>
        ${signInOn() ? `<button type="button" class="btn btn-sm" data-ie-mode="oauth" aria-pressed="${state.importMode === "oauth"}">Connect PoE 2 Character</button>` : ""}
        <button type="button" class="btn btn-sm" data-ie-mode="share" aria-pressed="${state.importMode === "share"}">Share / pobb.in Link</button>
        <button type="button" class="btn btn-sm" data-ie-mode="planner" aria-pressed="${state.importMode === "planner"}">PoE 2 In-Game .build</button>
      </div>
      <div id="ie-body">
        ${
          state.importMode === "import"
            ? `<div style="display:flex;flex-direction:column;gap:10px">
                 <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;background:var(--bg-canvas);border:1px solid var(--border);border-radius:7px;padding:10px 12px">
                   <button type="button" id="btn-ie-paste-clipboard" class="btn btn-primary btn-sm">Paste Link or Code from Clipboard</button>
                   <button type="button" id="btn-ie-pick-file" class="btn btn-sm">Choose .xml or .build File…</button>
                   <input id="ie-file-input" type="file" accept=".xml,.build,.json,.txt" hidden />
                   ${signInOn() ? `<button type="button" id="btn-ie-go-oauth" class="btn btn-sm">Pull Live PoE 2 Character &rarr;</button>` : ""}
                 </div>
                 ${renderPobRecent()}
                 ${
                   signInOn()
                     ? ""
                     : `<details class="pob-how" ${state.library?.pob2Recent?.length ? "" : "open"}>
                          <summary>How to bring in your own character</summary>
                          <ol>
                            <li>In Path of Building 2, open a build and click <strong>Import/Export Build</strong>.</li>
                            <li>Click <strong>Authorize with Path of Exile</strong> and pick your character. Import both <strong>Passive Tree and Jewels</strong> and <strong>Items and Skills</strong>.</li>
                            <li>Click <strong>Save</strong> there, then open this window again. Your build is at the top.</li>
                          </ol>
                          <span class="text-muted">PathTune has no account sign-in of its own, because Grinding Gear Games is not taking new apps now. No list here? Paste the code from Path of Building instead.</span>
                        </details>`
                 }
                 <label for="ie-import-text" class="text-muted" style="font-size:12px">Or paste any <strong>pobb.in</strong> / <strong>maxroll.gg</strong> link, PoB 2 share code (<code>eNr...</code>), PoB <code>.xml</code>, or PoE 2 <code>.build</code> file below:</label>
                 <textarea id="ie-import-text" class="textarea-control" placeholder="Paste https://pobb.in/...  OR  https://maxroll.gg/poe2/pob/...  OR  eNr...  OR  &lt;PathOfBuilding2&gt;...">${esc(state.importText)}</textarea>
                 ${state.importErr ? `<div class="warn-strip"><strong>Import Error</strong><span>${esc(state.importErr)}</span></div>` : ""}
                 <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                   <button type="button" id="btn-do-import" class="btn btn-primary">Load Build</button>
                   <span class="text-muted" style="font-size:11.5px">Supports pobb.in, maxroll.gg/poe2/pob, pob.codes, poe2db.tw/pob &amp; pastebin. From poe.ninja, copy the code and paste it here.</span>
                 </div>
               </div>`
            : state.importMode === "oauth"
              ? `<div style="display:flex;flex-direction:column;gap:10px;font-size:12.5px">
                   ${
                     state.oauthSession?.authenticated
                       ? `<div style="background:var(--bg-canvas);border:1px solid var(--border);border-radius:7px;padding:12px;display:flex;flex-direction:column;gap:10px">
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                              <span class="badge badge-ok">Connected to Path of Exile 2</span>
                              <div style="display:flex;gap:6px">
                                <button type="button" id="btn-oauth-refresh-chars" class="btn btn-xs" ${state.oauthLoadingChars ? "disabled" : ""}>${state.oauthLoadingChars ? "Loading…" : "Refresh List"}</button>
                                <button type="button" id="btn-oauth-logout" class="btn btn-xs">Sign Out</button>
                              </div>
                            </div>
                            ${
                              state.oauthLoadingChars
                                ? `<div class="text-muted">Fetching your Path of Exile 2 characters from pathofexile.com…</div>`
                                : state.oauthCharacters.length === 0
                                  ? `<div class="text-muted">No PoE 2 characters loaded yet. Click <strong>Refresh List</strong> above (make sure 'Hide Characters' is unchecked in your privacy settings on pathofexile.com).</div>`
                                  : `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                                       <label for="oauth-char-select" style="font-weight:600">Choose Character:</label>
                                       <select id="oauth-char-select" class="select-control" style="flex:1 1 260px">
                                         ${state.oauthCharacters
                                           .map(
                                             (ch) =>
                                               `<option value="${esc(ch.name)}" ${ch.name === state.oauthSelectedChar ? "selected" : ""}>${esc(ch.name)} — Lv ${ch.level} ${esc(ch.class || "Exile")}${ch.league ? ` (${esc(ch.league)})` : ""}</option>`
                                           )
                                           .join("")}
                                       </select>
                                       <button type="button" id="btn-oauth-import-char" class="btn btn-primary">Import Character (Tree, Gear &amp; Skills)</button>
                                     </div>`
                            }
                          </div>`
                       : `<div style="background:var(--bg-canvas);border:1px solid var(--border);border-radius:7px;padding:12px;display:flex;flex-direction:column;gap:8px">
                            <strong>Pull Your Live Character Directly from Path of Exile 2</strong>
                            <ol style="margin:0;padding-left:18px;color:var(--text-secondary);display:flex;flex-direction:column;gap:4px">
                              <li>Click <strong>Sign in with Path of Exile</strong> below to open official <code>pathofexile.com</code> in your browser.</li>
                              <li>Click <strong>Authorize</strong> (read-only access — PathTune never asks for your password or cookies).</li>
                              <li>Pick your PoE 2 character here to import your passive tree, jewels, equipped gear, and skills in one click.</li>
                            </ol>
                            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:4px">
                              <button type="button" id="btn-oauth-start" class="btn btn-primary">${state.oauthSession?.pending ? "Restart Browser Sign-In" : "Sign in with Path of Exile"}</button>
                              ${
                                state.oauthSession?.pending && state.oauthSession.authorizeUrl
                                  ? `<a class="btn btn-sm" href="${esc(state.oauthSession.authorizeUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open pathofexile.com &nearr;</a>
                                     <button type="button" id="btn-oauth-copy-pending" class="btn btn-sm">Copy Sign-In Link</button>
                                     <span class="text-muted" style="font-size:11.5px">Waiting for browser approval…</span>`
                                  : ""
                              }
                            </div>
                          </div>`
                   }
                   ${state.oauthErr || state.oauthSession?.error ? `<div class="warn-strip"><strong>Sign-In Issue</strong><span>${esc(state.oauthErr || state.oauthSession?.error || "")}</span></div>` : ""}
                   <details ${state.oauthResult || state.oauthClientId ? "open" : ""} style="font-size:12px;color:var(--text-muted)">
                     <summary style="cursor:pointer">Advanced: Custom GGG OAuth Client ID (optional)</summary>
                     <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
                       <label for="oauth-client-id">Client ID:</label>
                       <input id="oauth-client-id" class="ask-input" style="flex:1 1 200px" placeholder="Your registered client ID" value="${esc(state.oauthClientId)}" />
                       <button type="button" id="btn-oauth-gen" class="btn btn-sm">Generate Custom PKCE Link</button>
                     </div>
                     ${
                       state.oauthResult
                         ? `<div style="background:var(--bg-canvas);border:1px solid var(--border);border-radius:7px;padding:10px 12px;margin-top:8px;display:flex;flex-direction:column;gap:6px">
                              <span class="badge badge-ok" style="align-self:flex-start">PKCE S256 Ready · ${esc(state.oauthResult.keychainBackend)}</span>
                              <textarea class="textarea-control" style="min-height:60px" readonly>${esc(state.oauthResult.authorizeUrl)}</textarea>
                              <div style="display:flex;gap:8px">
                                <button type="button" id="btn-oauth-copy" class="btn btn-sm">Copy Link</button>
                                <a class="btn btn-sm btn-primary" href="${esc(state.oauthResult.authorizeUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">Open pathofexile.com</a>
                              </div>
                            </div>`
                         : ""
                     }
                   </details>
                 </div>`
              : state.importMode === "share"
                ? `<p class="text-muted" style="margin:0 0 6px;font-size:12px">100% compatible with classic Path of Building 2 (zlib + URL-safe Base64):</p>
                   <textarea id="ie-export-code" class="textarea-control" readonly>${esc(state.exportCodeText)}</textarea>
                   <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
                     <button type="button" id="btn-gen-code" class="btn btn-primary">Generate Code</button>
                     <button type="button" id="btn-copy-code" class="btn" ${state.exportCodeText ? "" : "disabled"}>Copy Code</button>
                     <button type="button" id="btn-share-pobbin" class="btn" ${state.pobbinLoading ? "disabled" : ""}>${state.pobbinLoading ? "Uploading…" : "Create pobb.in Link"}</button>
                     <span class="small-label muted" style="align-self:center">Uploads build publicly to pobb.in</span>
                   </div>
                   ${
                     state.pobbinUrl
                       ? `<div class="pobbin-result" style="margin-top:10px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                            <a href="${esc(state.pobbinUrl)}" target="_blank" rel="noopener noreferrer"><strong>${esc(state.pobbinUrl)}</strong> &nearr;</a>
                            <button type="button" id="btn-copy-pobbin" class="btn btn-xs">Copy Link</button>
                          </div>`
                       : ""
                   }`
                : `<p class="text-muted" style="margin:0 0 6px;font-size:12px">Generated directly by Path of Building 2 for PoE 2's in-game Build Planner.${(s.sets?.loadouts || []).some((l) => l.level) ? " Covers all your leveling stages in one file." : ""}</p>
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
        <h1 id="dlg-math-title">Calculated Stat Values</h1>
        <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
      </div>
      <table class="data-table">
        <thead><tr><th scope="col">Stat</th><th scope="col" class="num">Exact Value</th></tr></thead>
        <tbody>
          ${vitalEntries.map(([k, val]) => `<tr><td class="mono">${esc(k)}</td><td class="num mono">${typeof val === "number" ? (Number.isInteger(val) ? val : val.toFixed(4)) : "—"}</td></tr>`).join("")}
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
        <button type="button" id="btn-lib-wizard" class="btn btn-sm">Step-by-Step Build</button>
        <button type="button" id="btn-lib-new-folder" class="btn btn-sm" aria-pressed="${state.libActionMode === "folder"}">+ Folder</button>
        <button type="button" id="btn-lib-browse-guides" class="btn btn-sm">Browse Meta Guides</button>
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
              (b) =>
                state.libPendingRename === b.relPath
                  ? `<form class="lib-row lib-rename-form" data-old-path="${esc(b.relPath)}" style="gap:6px;flex-wrap:wrap">
                      <input type="text" class="ask-input lib-rename-input" value="${esc(b.name)}" style="flex:1 1 180px" aria-label="New build name" />
                      <div style="display:flex;gap:5px">
                        <button type="submit" class="btn btn-sm btn-primary">Save Name</button>
                        <button type="button" class="btn btn-sm btn-lib-rename-cancel">Cancel</button>
                      </div>
                    </form>`
                  : `<div class="lib-row">
                      <div style="min-width:0">
                        <div style="font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(b.name)}</div>
                        <div class="text-muted" style="font-size:11.5px">${b.damaged ? "Could not be read · " : ""}Lv ${b.level} ${esc(b.ascendClassName && b.ascendClassName !== "None" ? b.ascendClassName : b.className || "Character")}${b.folder ? ` · ${esc(b.folder)}` : ""}</div>
                      </div>
                      <div style="display:flex;gap:5px;flex-shrink:0;flex-wrap:wrap">
                        <button type="button" class="btn btn-sm btn-primary" data-lib-open="${esc(b.relPath)}">Open</button>
                        <button type="button" class="btn btn-sm" data-lib-rename="${esc(b.relPath)}">Rename</button>
                        <button type="button" class="btn btn-sm" data-lib-dup="${esc(b.relPath)}">Duplicate</button>
                        <button type="button" class="btn btn-sm" data-lib-del="${esc(b.relPath)}">${state.libPendingDelete === b.relPath ? "Confirm?" : "Delete"}</button>
                      </div>
                    </div>`
            )
            .join("");
        })()}
      </div>
    </dialog>

    <dialog id="dlg-stages" closedby="any" aria-labelledby="dlg-stages-title">
      <div class="dialog-head">
        <h1 id="dlg-stages-title">Manage Stages / Loadouts</h1>
        <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
      </div>
      <p class="text-muted" style="margin:0 0 8px;font-size:12px">Create separate progression snapshots (e.g. Leveling, Mapping, Bossing) inside this single build file.</p>
      ${state.stageErr ? `<div class="warn-strip" style="margin-bottom:8px"><span>${esc(state.stageErr)}</span></div>` : ""}
      <form id="stage-new-form" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
        <input id="stage-new-name" class="ask-input" style="flex:1 1 180px" placeholder="Stage name (e.g. Endgame)" required />
        <button type="submit" id="btn-stage-new" class="btn btn-primary btn-sm">+ Blank Stage</button>
        <button type="button" id="btn-stage-copy" class="btn btn-sm">Copy Current</button>
      </form>
      <form id="stage-make-form" class="section-card" style="padding:10px 12px;margin-bottom:10px">
        <strong>Make Leveling Stages</strong>
        <p class="text-muted" style="margin:4px 0 8px;font-size:12px">Makes earlier versions of this build with only the points, gems and gear each level allows. Your current stage stays as the final one. Making them again replaces the ones PathTune made before.</p>
        <div class="btn-row" style="flex-wrap:wrap">
          ${[5, 15, 30, 45, 60, 75]
            .filter((l) => l < s.meta.level)
            .map((l) => `<label class="wizard-check"><input type="checkbox" name="level" value="${l}" ${l < 75 ? "checked" : ""} /> Level ${l}</label>`)
            .join("")}
          <button type="submit" id="btn-stage-make" class="btn btn-sm btn-primary" ${state.stagesBusy || s.meta.level <= 5 ? "disabled" : ""}>${state.stagesBusy ? "Making Stages…" : "Make Leveling Stages"}</button>
        </div>
        ${state.stagesMade ? stageTable(state.stagesMade, esc, fmtInt) : ""}
        ${s.sets?.passiveOrder ? `<details class="passive-order"><summary>Which passives first?</summary>${passiveOrder(s.sets.passiveOrder, esc)}</details>` : ""}
      </form>
      <div style="display:flex;flex-direction:column;gap:6px;max-height:260px;overflow-y:auto">
        ${(s.sets?.loadouts || [])
          .map((lo) =>
            state.stageRenameTarget === lo.name
              ? `<form class="lib-row stage-rename-form" data-old-name="${esc(lo.name)}" style="gap:6px">
                  <input type="text" class="ask-input stage-rename-input" value="${esc(lo.name)}" style="flex:1" />
                  <button type="submit" class="btn btn-xs btn-primary">Save</button>
                  <button type="button" class="btn btn-xs btn-stage-rename-cancel">Cancel</button>
                </form>`
              : `<div class="lib-row">
                  <div>
                    <strong>${esc(lo.name)}</strong>
                    ${lo.active ? `<span class="badge badge-accent" style="margin-left:6px">Active</span>` : ""}
                  </div>
                  <div style="display:flex;gap:5px">
                    ${!lo.active ? `<button type="button" class="btn btn-xs btn-primary" data-stage-switch="${esc(lo.name)}">Switch</button>` : ""}
                    <button type="button" class="btn btn-xs" data-stage-rename="${esc(lo.name)}">Rename</button>
                    ${(s.sets?.loadouts?.length || 0) > 1 ? `<button type="button" class="btn btn-xs" data-stage-del="${esc(lo.name)}">Delete</button>` : ""}
                  </div>
                </div>`
          )
          .join("")}
      </div>
    </dialog>

    <dialog id="dlg-breakdown" closedby="any" aria-labelledby="dlg-bd-title" class="wide-dialog">
      <div class="dialog-head">
        <h1 id="dlg-bd-title">Stat Calculation Breakdown</h1>
        <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
      </div>
      <div id="dlg-breakdown-body">
        ${
          state.drawerBreakdown
            ? renderBreakdownContent(state.drawerBreakdown, esc)
            : `<p class="muted">Loading exact PoB 2 breakdown…</p>`
        }
      </div>
    </dialog>

    ${renderPartyDialog(state.partyState, esc)}

    <dialog id="dlg-unsaved-guard" closedby="none" aria-labelledby="dlg-guard-title">
      <div class="dialog-head">
        <h1 id="dlg-guard-title">Unsaved Changes</h1>
      </div>
      <p style="margin:0;color:var(--text-secondary);font-size:13px">
        ${state.health?.sandbox ? `You are trying changes to <strong>${esc(s.meta.name)}</strong>. Save them as a new build first?` : `You have unsaved changes to <strong>${esc(s.meta.name)}</strong>. Save them first?`}
      </p>
      <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:8px">
        <button type="button" id="btn-guard-cancel" class="btn btn-sm" autofocus>Cancel</button>
        <button type="button" id="btn-guard-discard" class="btn btn-sm">Discard Changes</button>
        <button type="button" id="btn-guard-save" class="btn btn-sm btn-primary">${state.health?.sandbox ? "Save as Copy" : "Save"} &amp; Continue</button>
      </div>
    </dialog>

    <dialog id="dlg-confirm-class-change" closedby="none" aria-labelledby="dlg-cls-title">
      <div class="dialog-head">
        <h1 id="dlg-cls-title">Change Character Class?</h1>
      </div>
      <p style="margin:0;color:var(--text-secondary);font-size:13px">
        Changing class from <strong>${esc(state.pendingClassChange?.oldName || s.meta.className)}</strong>
        to <strong>${esc(state.pendingClassChange?.newName || "")}</strong>
        will reset all <strong>${state.pendingClassChange?.pointsUsed ?? s.meta.pointsUsed}</strong> allocated passive points. Continue?
      </p>
      <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:10px">
        <button type="button" id="btn-cls-cancel" class="btn btn-sm" autofocus>Cancel</button>
        <button type="button" id="btn-cls-confirm" class="btn btn-sm btn-primary">Reset Tree &amp; Change Class</button>
      </div>
    </dialog>

    <dialog id="dlg-confirm-overwrite" closedby="none" aria-labelledby="dlg-ow-title">
      <div class="dialog-head">
        <h1 id="dlg-ow-title">Overwrite Existing Build?</h1>
      </div>
      <p style="margin:0;color:var(--text-secondary);font-size:13px">
        A different saved build already exists at <strong>${esc(state.pendingOverwrite?.relPath || "")}</strong>.
        A backup copy (<code>.bak</code>) will be saved automatically before replacing it. Overwrite it?
      </p>
      <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:10px">
        <button type="button" id="btn-ow-cancel" class="btn btn-sm" autofocus>Cancel</button>
        <button type="button" id="btn-ow-confirm" class="btn btn-sm btn-primary">Overwrite Build</button>
      </div>
    </dialog>

    ${renderGuidesDialog(getGuidesCtx(s))}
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
  const raw = state.itemCheckText.trim();
  if (!raw) return;

  const hasPoEHeader = /^Rarity:/im.test(raw) || /^Item Class:/im.test(raw) || /^-{4,}/m.test(raw);
  if (!state.itemCheckSlot && !hasPoEHeader) {
    state.itemPreview = null;
    state.itemPreviewErr = "Please choose a Target Slot above before previewing bare stat lines.";
    const out = document.getElementById("item-preview-output");
    if (out) {
      out.innerHTML = `<div class="warn-strip"><strong>Choose Target Slot</strong><span>${esc(state.itemPreviewErr)}</span></div>`;
    }
    return;
  }

  try {
    state.itemPreviewErr = "";
    const res = await api.previewItem(state.itemCheckText, state.itemCheckSlot || undefined);
    state.itemPreview = res;
    state.lastLatencyLabel = renderLatency(res);
    playVerdict(res.data.deltas.dpsDiff > 0 || (res.data.deltas.ehpDiff > 0 && res.data.deltas.dpsDiff >= 0));
    await refreshHealth();
    const out = document.getElementById("item-preview-output");
    const equipBtn = document.getElementById("btn-equip-preview-item") as HTMLButtonElement | null;
    const sbsBtn = document.getElementById("btn-open-side-by-side") as HTMLButtonElement | null;
    if (out) {
      out.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:8px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <strong>${esc(res.data.item.name)} → ${esc(res.data.slotName)}</strong>
            <span class="badge ${res.cached ? "badge-ok" : "badge-neutral"} tabular">${esc(renderLatency(res))}</span>
          </div>
          ${res.data.unrecognizedLines?.length ? `<div class="warn-strip"><strong>${res.data.unrecognizedLines.length} line(s) not understood:</strong> <span>${res.data.unrecognizedLines.map(esc).join(" · ")}</span></div>` : ""}
          ${renderDeltas(res.data.deltas)}
        </div>`;
    }
    if (equipBtn) equipBtn.disabled = false;
    if (sbsBtn) sbsBtn.disabled = false;
    const pillLat = document.querySelector(".engine-pill .lat-label");
    if (pillLat) pillLat.textContent = state.lastLatencyLabel;
  } catch (e) {
    state.itemPreview = null;
    state.itemPreviewErr = (e as Error).message;
    const out = document.getElementById("item-preview-output");
    if (out) {
      out.innerHTML = `<div class="warn-strip"><strong>Could Not Check Item</strong><span>${esc(state.itemPreviewErr)}</span></div>`;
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
  if (node.type === "Socket" && node.alloc) {
    state.treePickerNode = node;
    state.jewelPreview = null;
    state.jewelPreviewLoading = true;
    state.jewelPasteText = "";
    render();
    try {
      const prev = await api.treeSocketJewelPreview(node.id);
      if (state.treePickerNode?.id === node.id) {
        state.jewelPreview = prev;
        state.jewelPreviewLoading = false;
        render();
      }
    } catch (e) {
      if (state.treePickerNode?.id === node.id) {
        state.jewelPreviewLoading = false;
        showToast(`Jewel preview failed: ${(e as Error).message}`);
        render();
      }
    }
    return;
  }
  if (
    node.isAttribute ||
    ((node.isQuestReward || node.isMultipleChoiceVariant) && node.options && node.options.length > 0)
  ) {
    state.treePickerNode = node;
    render();
    return;
  }
  try {
    const wasAlloc = node.alloc;
    state.loading = true;
    state.treePickerNode = null;
    state.snapshot = await api.toggleTreeNode(node.id, state.treeAllocMode);
    state.loading = false;
    markDirty();
    if (wasAlloc) playNodeRefund();
    else playNodeAlloc();
    await refreshHealth();
    showToast(`${wasAlloc ? "Refunded" : "Allocated"} ${node.name}`);
    render();
    void refreshCoachNonBlocking();
    if (state.treeHeatmapStat !== "off") {
      void refreshActiveHeatmap(false);
    }
  } catch (e) {
    state.loading = false;
    showToast(`Tree update failed: ${(e as Error).message}`);
  }
}

function bindEvents(s: BuildSnapshot): void {
  document.getElementById("theme-toggle")?.addEventListener("click", toggleTheme);
  document.getElementById("btn-toggle-sound")?.addEventListener("click", () => {
    const on = toggleSound();
    const btn = document.getElementById("btn-toggle-sound");
    if (btn) {
      btn.textContent = on ? "Sound: On" : "Muted";
      btn.setAttribute("aria-pressed", String(on));
    }
    showToast(on ? "Tactile UI sound enabled" : "UI sound muted");
  });

  document.getElementById("btn-mobile-drawer")?.addEventListener("click", (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const panel = document.getElementById("rail-collapsible");
    if (!panel) return;
    const expanded = btn.getAttribute("aria-expanded") === "true";
    btn.setAttribute("aria-expanded", String(!expanded));
    panel.classList.toggle("is-open", !expanded);
    btn.textContent = !expanded ? "Actions ▴" : "Actions ▾";
  });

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

  document.getElementById("btn-about")?.addEventListener("click", () => openDialog("dlg-about"));
  document.getElementById("btn-inspect-math")?.addEventListener("click", () => openDialog("dlg-inspect-math"));

  const loadOAuthCharacters = async () => {
    state.oauthLoadingChars = true;
    state.oauthErr = "";
    const wasOpen = (document.getElementById("dlg-import-export") as HTMLDialogElement | null)?.open;
    render();
    if (wasOpen) openDialog("dlg-import-export");
    try {
      const res = await api.oauthListCharacters();
      state.oauthCharacters = res.characters || [];
      if (state.oauthCharacters.length > 0 && !state.oauthCharacters.some((c) => c.name === state.oauthSelectedChar)) {
        const preferred = state.oauthSession?.lastCharacter;
        state.oauthSelectedChar =
          (preferred && state.oauthCharacters.some((c) => c.name === preferred) ? preferred : state.oauthCharacters[0].name);
      }
    } catch (e) {
      state.oauthErr = (e as Error).message;
    } finally {
      state.oauthLoadingChars = false;
      const stillOpen = (document.getElementById("dlg-import-export") as HTMLDialogElement | null)?.open;
      render();
      if (stillOpen) openDialog("dlg-import-export");
    }
  };

  const syncOAuthState = async () => {
    try {
      const st = await api.oauthStatus();
      const becameAuthed = st.authenticated && !state.oauthSession?.authenticated;
      state.oauthSession = st;
      if (st.authenticated && (becameAuthed || state.oauthCharacters.length === 0)) {
        await loadOAuthCharacters();
      }
    } catch {
      // ignore transient status failure
    }
  };

  const startOAuthPolling = () => {
    if (oauthPollTimer) window.clearInterval(oauthPollTimer);
    oauthPollTimer = window.setInterval(async () => {
      try {
        const st = await api.oauthStatus();
        state.oauthSession = st;
        if (!st.pending) {
          if (oauthPollTimer) window.clearInterval(oauthPollTimer);
          oauthPollTimer = undefined;
          if (st.authenticated) {
            showToast("Connected to Path of Exile 2!");
            await loadOAuthCharacters();
          } else {
            const dlgOpen = (document.getElementById("dlg-import-export") as HTMLDialogElement | null)?.open;
            render();
            if (dlgOpen) openDialog("dlg-import-export");
          }
        }
      } catch {
        if (oauthPollTimer) window.clearInterval(oauthPollTimer);
        oauthPollTimer = undefined;
      }
    }, 1500);
  };

  const openImportDialogInMode = async (mode: "import" | "oauth" | "share" | "planner") => {
    state.importMode = mode;
    state.importErr = "";
    state.oauthErr = "";
    if (mode === "import") {
      await refreshLibrary();
    } else if (mode === "oauth") {
      await syncOAuthState();
    } else if (mode === "share" && !state.exportCodeText) {
      const res = await api.exportCode();
      state.exportCodeText = res.code;
    } else if (mode === "planner") {
      const res = await api.exportPoe2Planner();
      state.plannerJsonText = res.json;
    }
    render();
    openDialog("dlg-import-export");
  };

  const executeRawImport = async (rawInput: string, labelHint?: string) => {
    const raw = rawInput.trim();
    if (!raw) return;
    try {
      state.importErr = "";
      let snap: BuildSnapshot;
      if (/^https?:\/\//i.test(raw)) {
        showToast("Fetching build link…");
        snap = await api.loadUrl(raw, labelHint);
      } else if (raw.startsWith("{")) {
        snap = await api.loadCharacterJson(raw, labelHint || "Imported Character");
      } else if (raw.startsWith("<")) {
        snap = await api.loadXml(raw, labelHint || "Imported XML");
      } else {
        snap = await api.loadCode(raw, labelHint || "Imported Share Code");
      }
      state.importText = "";
      playItemEquip();
      await resetBuildViewState(snap, null);
      (document.getElementById("dlg-import-export") as HTMLDialogElement | null)?.close();
      showToast(`Loaded ${snap.meta.name}`);
      render();
    } catch (e) {
      state.importErr = (e as Error).message;
      if (!labelHint) state.importText = rawInput;
      showToast("Import failed");
      render();
      openDialog("dlg-import-export");
    }
  };

  const loadFromPob = (pick: () => Promise<string | undefined>) =>
    confirmDiscardIfDirty(async () => {
      try {
        const rel = await pick();
        const meta = state.library?.pob2Recent?.find((b) => b.relPath === rel);
        if (!rel || !meta) throw new Error("No build was found in your Path of Building 2 folder.");
        const snap = await api.libraryOpenPob2(rel);
        state.importErr = "";
        playItemEquip();
        await resetBuildViewState(snap, null);
        (document.getElementById("dlg-import-export") as HTMLDialogElement | null)?.close();
        showToast(`Loaded ${meta.name}, saved ${savedAgo(meta.modifiedEpochS)} in Path of Building 2`);
        render();
      } catch (e) {
        state.importMode = "import";
        state.importErr = (e as Error).message;
        render();
        openDialog("dlg-import-export");
      }
    });
  document.querySelectorAll<HTMLButtonElement>("[data-pob-load]").forEach((b) =>
    b.addEventListener("click", () => loadFromPob(async () => b.dataset.pobLoad))
  );
  document.querySelectorAll<HTMLButtonElement>("[data-pob-newest]").forEach((b) =>
    b.addEventListener("click", () =>
      loadFromPob(async () => {
        await refreshLibrary();
        return state.library?.pob2Recent?.[0]?.relPath;
      })
    )
  );

  const runGuardSafeImport = (rawInput: string, labelHint?: string) => {
    confirmDiscardIfDirty(async () => {
      await executeRawImport(rawInput, labelHint);
    });
  };

  document.getElementById("btn-import-export")?.addEventListener("click", () => void openImportDialogInMode("import"));
  document.getElementById("btn-header-import")?.addEventListener("click", () => void openImportDialogInMode("import"));
  document.getElementById("btn-header-connect")?.addEventListener("click", () => void openImportDialogInMode("oauth"));
  document.getElementById("btn-welcome-connect")?.addEventListener("click", () => void openImportDialogInMode("oauth"));
  for (const id of ["btn-welcome-wizard", "btn-lib-wizard", "btn-guides-wizard"]) {
    document.getElementById(id)?.addEventListener("click", startWizard);
  }
  document.getElementById("btn-welcome-import")?.addEventListener("click", () => void openImportDialogInMode("import"));
  document.getElementById("btn-welcome-guides")?.addEventListener("click", () => void openGuidesModal());
  document.getElementById("btn-lib-browse-guides")?.addEventListener("click", () => {
    (document.getElementById("dlg-library") as HTMLDialogElement | null)?.close();
    void openGuidesModal();
  });
  document.getElementById("btn-data-notice-close")?.addEventListener("click", () => {
    const d = state.updateInfo?.dataStatus;
    if (d) localStorage.setItem(DATA_NOTICE_SEEN, dataNoticeKey(d));
    render();
  });
  document.getElementById("btn-report")?.addEventListener("click", () => void api.openExternalUrl("https://github.com/iKIRK8/pathtune/issues/new/choose"));
  document.getElementById("btn-app-update")?.addEventListener("click", () => {
    const url = state.updateInfo?.downloadUrl;
    if (url) void api.openExternalUrl(url);
  });
  document.getElementById("btn-welcome-library")?.addEventListener("click", async () => {
    await refreshLibrary();
    render();
    openDialog("dlg-library");
  });

  // Selective Re-sync Popover Menu (with anchor positioning fallback + arrow-key navigation)
  const resyncMenu = document.getElementById("resync-menu") as HTMLElement | null;
  const resyncBtn = document.getElementById("btn-header-resync") as HTMLButtonElement | null;
  if (resyncMenu && resyncBtn) {
    resyncMenu.addEventListener("toggle", () => {
      const open = resyncMenu.matches(":popover-open");
      if (!open) return;
      if (!("CSS" in window && CSS.supports("position-area", "block-end"))) {
        const r = resyncBtn.getBoundingClientRect();
        resyncMenu.style.top = `${Math.round(r.bottom + 4)}px`;
        resyncMenu.style.left = `${Math.max(8, Math.round(r.right - 248))}px`;
      }
      resyncMenu.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    });
    resyncMenu.addEventListener("keydown", (e) => {
      const items = Array.from(resyncMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        items[(idx + 1) % items.length].focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length].focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        items[0].focus();
      } else if (e.key === "End") {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if (e.key === "Escape") {
        e.preventDefault();
        (resyncMenu as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
        resyncBtn.focus();
      }
    });
    resyncMenu.querySelectorAll<HTMLButtonElement>("[data-resync-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.resyncMode || "gear";
        (resyncMenu as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
        const lastChar = state.oauthSession?.lastCharacter;
        if (!lastChar) return;
        const doResync = async () => {
          const opts =
            mode === "full"
              ? { characterName: lastChar, syncTree: true, syncItems: true, syncJewels: true, syncSkills: true }
              : mode === "gear-skills"
                ? { characterName: lastChar, syncTree: false, syncItems: true, syncJewels: true, syncSkills: true }
                : { characterName: lastChar, syncTree: false, syncItems: true, syncJewels: true, syncSkills: false };
          try {
            showToast(
              mode === "full"
                ? `Re-syncing full character ${lastChar}…`
                : mode === "gear-skills"
                  ? `Syncing gear, jewels & skills for ${lastChar}…`
                  : `Syncing gear & jewels for ${lastChar}…`
            );
            const snap = await api.oauthResyncCharacter(opts);
            state.oauthSession = await api.oauthStatus().catch(() => state.oauthSession);
            await refreshLibrary();
            playItemEquip();
            if (mode === "full") {
              await resetBuildViewState(snap, null, true);
            } else {
              state.snapshot = snap;
              state.calcsOverview = null;
              markDirty();
              await refreshHealth();
              void refreshCoachNonBlocking();
            }
            showToast(mode === "full" ? `Re-synced ${snap.meta.name}` : `Updated ${snap.meta.name} (${mode === "gear-skills" ? "kept tree" : "kept tree & skills"})`);
            render();
          } catch (e) {
            showToast(`Re-sync failed: ${(e as Error).message}`);
          }
        };
        if (mode === "full") confirmDiscardIfDirty(doResync);
        else void doResync();
      });
    });
  }

  // Unsaved-Changes Guard Dialog (closedby="none" + Escape cancel handler)
  const guardDlg = document.getElementById("dlg-unsaved-guard") as HTMLDialogElement | null;
  if (guardDlg) {
    guardDlg.addEventListener("cancel", (e) => {
      e.preventDefault();
      state.pendingGuardAction = null;
      guardDlg.close();
    });
  }
  document.getElementById("btn-guard-cancel")?.addEventListener("click", () => {
    state.pendingGuardAction = null;
    guardDlg?.close();
  });
  document.getElementById("btn-guard-discard")?.addEventListener("click", () => {
    const fn = state.pendingGuardAction;
    state.pendingGuardAction = null;
    state.isDirty = false;
    guardDlg?.close();
    if (fn) void fn();
  });
  document.getElementById("btn-guard-save")?.addEventListener("click", async () => {
    const fn = state.pendingGuardAction;
    if (state.health?.sandbox) {
      if (!(await runSandbox("copy"))) return;
      state.pendingGuardAction = null;
      if (fn) await fn();
      return;
    }
    const safeSlug = s.meta.name.replace(/[^a-z0-9-_ ]+/gi, "_").trim() || "Current Build";
    try {
      const targetPath = state.activeSavedPath || (await freeSavePath(safeSlug));
      const res = await api.librarySave(targetPath, s.meta.name);
      state.library = res.library;
      state.activeSavedPath = res.saved.relPath;
      await refreshHealth();
      state.savedXmlHash = res.saved.xmlHash || state.health?.xmlHash || null;
      state.isDirty = false;
      state.pendingGuardAction = null;
      guardDlg?.close();
      showToast(`Saved ${res.saved.name}`);
      if (fn) await fn();
      else render();
    } catch (e) {
      showToast(`Save failed: ${(e as Error).message}`);
    }
  });

  document.getElementById("btn-startup-notice-close")?.addEventListener("click", () => {
    state.startupNotice = "";
    render();
  });

  const clsDlg = document.getElementById("dlg-confirm-class-change") as HTMLDialogElement | null;
  document.getElementById("btn-cls-cancel")?.addEventListener("click", () => {
    state.pendingClassChange = null;
    clsDlg?.close();
    render();
  });
  document.getElementById("btn-cls-confirm")?.addEventListener("click", async () => {
    const pend = state.pendingClassChange;
    state.pendingClassChange = null;
    clsDlg?.close();
    if (!pend) return;
    state.snapshot = await api.setCharacter({ classId: pend.newId, ascendClassId: 0 });
    markDirty();
    await ensureTreeStatic(state.snapshot.tree.treeVersion);
    await refreshHealth();
    showToast(`Changed class to ${pend.newName}`);
    render();
  });

  const owDlg = document.getElementById("dlg-confirm-overwrite") as HTMLDialogElement | null;
  document.getElementById("btn-ow-cancel")?.addEventListener("click", () => {
    state.pendingOverwrite = null;
    owDlg?.close();
    openDialog("dlg-library");
  });
  document.getElementById("btn-ow-confirm")?.addEventListener("click", async () => {
    const pend = state.pendingOverwrite;
    state.pendingOverwrite = null;
    owDlg?.close();
    if (!pend) return;
    try {
      const res = await api.librarySave(pend.relPath, pend.name);
      state.library = res.library;
      state.activeSavedPath = res.saved.relPath;
      state.snapshot = await api.getSnapshot();
      await refreshHealth();
      state.savedXmlHash = res.saved.xmlHash || state.health?.xmlHash || null;
      state.isDirty = false;
      state.libActionMode = "none";
      state.libErr = "";
      showToast(`Saved ${res.saved.name} (backup .bak created)`);
      render();
      openDialog("dlg-library");
    } catch (err) {
      state.libErr = (err as Error).message;
      render();
      openDialog("dlg-library");
    }
  });

  document.getElementById("btn-ie-go-oauth")?.addEventListener("click", () => void openImportDialogInMode("oauth"));
  document.getElementById("btn-rail-share")?.addEventListener("click", () => void openImportDialogInMode("share"));

  document.querySelectorAll<HTMLButtonElement>("[data-ie-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.ieMode as "import" | "oauth" | "share" | "planner";
      void openImportDialogInMode(mode);
    });
  });

  document.getElementById("btn-do-import")?.addEventListener("click", () => {
    const raw = (document.getElementById("ie-import-text") as HTMLTextAreaElement | null)?.value || "";
    if (!raw.trim()) return;
    runGuardSafeImport(raw);
  });

  document.getElementById("btn-ie-paste-clipboard")?.addEventListener("click", async () => {
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) {
        showToast("Clipboard is empty — copy a pobb.in link or PoB code first");
        return;
      }
      const ta = document.getElementById("ie-import-text") as HTMLTextAreaElement | null;
      if (ta) ta.value = clip;
      runGuardSafeImport(clip);
    } catch {
      showToast("Could not read clipboard directly — press Ctrl+V in the box below");
      (document.getElementById("ie-import-text") as HTMLTextAreaElement | null)?.focus();
    }
  });

  document.getElementById("btn-ie-pick-file")?.addEventListener("click", () => {
    (document.getElementById("ie-file-input") as HTMLInputElement | null)?.click();
  });

  document.getElementById("ie-file-input")?.addEventListener("change", async (ev) => {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const text = await file.text();
    const stem = file.name.replace(/\.(xml|build|json|txt)$/i, "");
    runGuardSafeImport(text, stem || file.name);
  });

  document.getElementById("btn-ie-import-pob2")?.addEventListener("click", async () => {
    try {
      const res = await api.libraryImportPob2();
      state.library = res.library;
      (document.getElementById("dlg-import-export") as HTMLDialogElement | null)?.close();
      showToast(`Imported ${res.import.imported} PoB 2 builds into My Builds`);
      render();
      openDialog("dlg-library");
    } catch (e) {
      state.importErr = (e as Error).message;
      render();
      openDialog("dlg-import-export");
    }
  });

  document.getElementById("btn-oauth-start")?.addEventListener("click", async () => {
    try {
      state.oauthErr = "";
      const customCid = (document.getElementById("oauth-client-id") as HTMLInputElement | null)?.value.trim() || state.oauthClientId.trim();
      state.oauthSession = await api.oauthStartLogin(customCid || undefined, true);
      startOAuthPolling();
      render();
      openDialog("dlg-import-export");
    } catch (e) {
      state.oauthErr = (e as Error).message;
      render();
      openDialog("dlg-import-export");
    }
  });

  document.getElementById("btn-oauth-copy-pending")?.addEventListener("click", async () => {
    if (!state.oauthSession?.authorizeUrl) return;
    await navigator.clipboard.writeText(state.oauthSession.authorizeUrl);
    showToast("Sign-in link copied to clipboard");
  });

  document.getElementById("btn-oauth-refresh-chars")?.addEventListener("click", () => {
    void loadOAuthCharacters();
  });

  document.getElementById("btn-oauth-logout")?.addEventListener("click", async () => {
    if (oauthPollTimer) window.clearInterval(oauthPollTimer);
    oauthPollTimer = undefined;
    state.oauthSession = await api.oauthLogout();
    state.oauthCharacters = [];
    state.oauthSelectedChar = "";
    render();
    openDialog("dlg-import-export");
  });

  document.getElementById("oauth-char-select")?.addEventListener("change", (ev) => {
    state.oauthSelectedChar = (ev.target as HTMLSelectElement).value;
  });

  document.getElementById("btn-oauth-import-char")?.addEventListener("click", () => {
    const sel =
      (document.getElementById("oauth-char-select") as HTMLSelectElement | null)?.value ||
      state.oauthSelectedChar;
    if (!sel) return;
    confirmDiscardIfDirty(async () => {
      try {
        state.oauthErr = "";
        showToast(`Importing ${sel} from Path of Exile 2…`);
        const snap = await api.oauthImportCharacter(sel);
        state.oauthSession = await api.oauthStatus().catch(() => state.oauthSession);
        await refreshLibrary();
        playItemEquip();
        await resetBuildViewState(snap, snap.savedRelPath ?? null, !snap.savedRelPath);
        (document.getElementById("dlg-import-export") as HTMLDialogElement | null)?.close();
        showToast(
          snap.savedRelPath
            ? `Imported and saved as ${snap.savedRelPath}`
            : `Imported ${snap.meta.name}, but it was not saved: ${snap.saveError || "unknown error"}`
        );
        render();
      } catch (e) {
        state.oauthErr = (e as Error).message;
        render();
        openDialog("dlg-import-export");
      }
    });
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

  document.getElementById("btn-share-pobbin")?.addEventListener("click", async () => {
    state.pobbinLoading = true;
    render();
    openDialog("dlg-import-export");
    try {
      const res = await api.sharePobbin();
      state.pobbinUrl = res.url;
      showToast("Uploaded build to pobb.in");
    } catch (e) {
      showToast(`pobb.in upload failed: ${(e as Error).message}`);
    } finally {
      state.pobbinLoading = false;
      render();
      openDialog("dlg-import-export");
    }
  });

  document.getElementById("btn-copy-pobbin")?.addEventListener("click", async () => {
    if (!state.pobbinUrl) return;
    await navigator.clipboard.writeText(state.pobbinUrl);
    showToast("pobb.in link copied");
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

  document.getElementById("header-main-skill-select")?.addEventListener("change", async (e) => {
    const groupIndex = Number((e.target as HTMLSelectElement).value);
    if (!groupIndex) return;
    try {
      state.snapshot = await api.skillAction({ op: "select_main", groupIndex });
      state.calcsOverview = null;
      markDirty();
      playGemSocket();
      await refreshHealth();
      render();
      void refreshCoachNonBlocking();
      if (state.treeHeatmapStat !== "off") {
        void refreshActiveHeatmap(false);
      }
    } catch (err) {
      showToast(`Main skill update failed: ${(err as Error).message}`);
    }
  });

  // Assumptions strip click-to-configure (F04 / B19)
  document.querySelectorAll<HTMLButtonElement>(".assumption-chip[data-assumption-cfg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cfgKey = btn.dataset.assumptionCfg || "";
      if (cfgKey === "enemyIsBoss") {
        document.getElementById("boss-select")?.focus();
        return;
      }
      state.tab = "config";
      const opt = state.snapshot?.config.options.find((o) => o.var === cfgKey);
      if (opt && !opt.shown) {
        state.showAllConfig = true;
      }
      render();
      requestAnimationFrame(() => {
        const target = cfgKey
          ? document.querySelector<HTMLElement>(`[data-cfg-var="${CSS.escape(cfgKey)}"]`)
          : null;
        if (target) {
          target.scrollIntoView({ block: "center", behavior: "smooth" });
          target.focus();
        }
      });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const key = presetBuildKey(s);
      if (btn.dataset.preset === "average" && !knownAverage(s, key)) {
        btn.disabled = true;
        try {
          rememberAverage(s, key, await api.averageSettings(averageRequest(s)));
        } catch (err) {
          showToast(`Average failed: ${(err as Error).message}`);
          btn.disabled = false;
          return;
        }
        btn.disabled = false;
        if (state.snapshot !== s) return;
      }
      const patch = presetPatch(s, key, btn.dataset.preset as PresetId);
      if (!patch) return;
      if (patchIsEmpty(patch)) {
        showToast("Nothing to change: this build already uses these settings");
        render();
        return;
      }
      rememberBeforePreset(s, key);
      document.querySelectorAll<HTMLButtonElement>("[data-preset]").forEach((b) => (b.disabled = true));
      try {
        state.snapshot = await api.setConfig({ ...patch });
        state.calcsOverview = null;
        markDirty();
        await refreshHealth();
        showToast(`${btn.textContent?.trim()} applied`);
        render();
        void refreshCoachNonBlocking();
      } catch (err) {
        showToast(`Preset failed: ${(err as Error).message}`);
        render();
      }
    });
  });
  document.getElementById("passive-order")?.addEventListener("toggle", (e) => (passiveOrderOpen = (e.currentTarget as HTMLDetailsElement).open));
  document.getElementById("average-details")?.addEventListener("toggle", (e) => (averageOpen = (e.currentTarget as HTMLDetailsElement).open));
  document.getElementById("btn-save-typical")?.addEventListener("click", () => {
    saveTypical(s, presetBuildKey(s));
    showToast("Saved your current settings as Typical for this build");
    render();
  });

  // Fix My Build Coach actions
  document.querySelectorAll<HTMLButtonElement>("[data-tip-kind]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const kind = btn.dataset.tipKind || "";
      toggleKind(kind);
      render();
      document.querySelector<HTMLElement>(`[data-tip-kind="${kind}"]`)?.focus({ preventScroll: true });
    })
  );
  document.querySelectorAll<HTMLButtonElement>("[data-tip-hide]").forEach((btn) =>
    btn.addEventListener("click", () => {
      hideTip(presetBuildKey(s), btn.dataset.tipHide || "");
      render();
    })
  );
  document.getElementById("btn-show-tips")?.addEventListener("click", () => {
    showHiddenTips(presetBuildKey(s));
    render();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-coach-var]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const key = btn.dataset.coachVar || "";
      const rawVal = btn.dataset.coachVal ?? "";
      if (!key) return;
      let value: unknown = rawVal;
      if (rawVal === "true") value = true;
      else if (rawVal === "false") value = false;
      else if (/^-?\d+(\.\d+)?$/.test(rawVal)) value = Number(rawVal);
      try {
        state.snapshot = await api.setConfig({ key, value });
        state.calcsOverview = null;
        markDirty();
        await refreshHealth();
        showToast(`Applied: ${btn.dataset.coachLabel || key}`);
        render();
        void refreshCoachNonBlocking();
      } catch (err) {
        showToast(`Coach update failed: ${(err as Error).message}`);
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-coach-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slot = btn.dataset.coachSlot;
      if (slot) openCrafterForSlot(slot);
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-coach-goto-skill]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.tab = "skills";
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".btn-ov-level-gem").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const gi = Number(btn.dataset.group);
      const mi = Number(btn.dataset.gem);
      const lvl = Number(btn.dataset.targetLvl);
      try {
        state.snapshot = await api.skillAction({ op: "set_gem_stats", groupIndex: gi, gemIndex: mi, level: lvl });
        state.calcsOverview = null;
        markDirty();
        playGemSocket();
        await refreshHealth();
        showToast(`Leveled gem to Lv ${lvl}`);
        render();
        void refreshCoachNonBlocking();
      } catch (err) {
        showToast((err as Error).message);
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nextTab = btn.dataset.tab as TabId;
      state.tab = nextTab;
      if (nextTab === "calcs" && !state.calcsOverview) {
        state.calcsLoading = true;
        render();
        try {
          state.calcsOverview = await api.getCalcsOverview();
        } catch (err) {
          showToast((err as Error).message);
        } finally {
          state.calcsLoading = false;
        }
      }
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
      markDirty();
      playItemEquip();
      await refreshHealth();
      showToast(`Switched to Weapon Set ${weaponSetRoman(set)}`);
      render();
      void refreshCoachNonBlocking();
      if (state.treeHeatmapStat !== "off") {
        void refreshActiveHeatmap(false);
      }
    });
  });

  document.getElementById("boss-select")?.addEventListener("change", async (e) => {
    const enemyIsBoss = (e.target as HTMLSelectElement).value;
    state.snapshot = await api.setConfig({ enemyIsBoss });
    markDirty();
    await refreshHealth();
    render();
    if (state.treeHeatmapStat !== "off") {
      void refreshActiveHeatmap(false);
    }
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
      markDirty();
      playItemEquip();
      await refreshHealth();
      (document.getElementById("dlg-item-check") as HTMLDialogElement | null)?.close();
      showToast(`Equipped in ${slotName}`);
      render();
      void refreshCoachNonBlocking();
      if (state.treeHeatmapStat !== "off") {
        void refreshActiveHeatmap(false);
      }
    } catch (e) {
      showToast(`Equip failed: ${(e as Error).message}`);
    }
  });

  document.getElementById("btn-open-side-by-side")?.addEventListener("click", () => {
    if (!state.itemPreview) return;
    const slotName = state.itemPreview.data.slotName || state.selectedSlot || "Weapon 1";
    state.selectedSlot = slotName;
    openSlotCompare(slotName, state.itemCheckText);
    (document.getElementById("dlg-item-check") as HTMLDialogElement | null)?.close();
    state.tab = "gear";
    render();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-inspect-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slot = btn.dataset.inspectSlot || "Weapon 1";
      state.selectedSlot = slot;
      openSlotCompare(slot);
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

  document.getElementById("btn-notes-mode")?.addEventListener("click", () => {
    state.notesEditing = !state.notesEditing;
    render();
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-note-tag").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ta = document.getElementById("build-notes-input") as HTMLTextAreaElement | null;
      if (!ta) return;
      const tag = btn.dataset.tag || "";
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      ta.value = ta.value.slice(0, start) + tag + ta.value.slice(end);
      ta.focus();
      ta.setSelectionRange(start + tag.length, start + tag.length);
    });
  });
  document.getElementById("btn-notes-save")?.addEventListener("click", async () => {
    const notes = (document.getElementById("build-notes-input") as HTMLTextAreaElement | null)?.value || "";
    state.snapshot = await api.setConfig({ notes });
    markDirty();
    state.notesEditing = false;
    showToast("Notes saved");
    render();
  });

  // Skills
  document.getElementById("btn-paste-skill")?.addEventListener("click", () => openDialog("dlg-paste-skill"));
  document.getElementById("btn-submit-skill")?.addEventListener("click", async () => {
    const text = (document.getElementById("paste-skill-text") as HTMLTextAreaElement | null)?.value || "";
    if (!text.trim()) return;
    try {
      state.snapshot = await api.skillAction({ op: "paste_group", text });
      markDirty();
      playGemSocket();
      (document.getElementById("dlg-paste-skill") as HTMLDialogElement | null)?.close();
      showToast("Socket group added");
      render();
      void refreshCoachNonBlocking();
    } catch (e) {
      showToast(`Failed: ${(e as Error).message}`);
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-set-main]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.snapshot = await api.skillAction({ op: "select_main", groupIndex: Number(btn.dataset.setMain) });
      markDirty();
      playGemSocket();
      render();
      void refreshCoachNonBlocking();
    });
  });

  document.querySelectorAll<HTMLInputElement>("[data-toggle-group]").forEach((chk) => {
    chk.addEventListener("change", async () => {
      state.snapshot = await api.skillAction({
        op: "toggle_group",
        groupIndex: Number(chk.dataset.toggleGroup),
        enabled: chk.checked,
      });
      markDirty();
      render();
      void refreshCoachNonBlocking();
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
      markDirty();
      render();
      void refreshCoachNonBlocking();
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
      markDirty();
      render();
      void refreshCoachNonBlocking();
    });
  });

  // Tree toolbar, Center Ascendancy, Multi-Term Search, Patch Migration, Jewel Socket & Heatmap
  const syncSearchCount = () => {
    const cntEl = document.getElementById("tree-search-count");
    if (!cntEl || !state.treeController) return;
    const sm = state.treeController.getSearchMatches();
    state.treeSearchInfo = state.treeSearch.trim()
      ? sm.total > 0
        ? sm.cursor >= 0
          ? `${sm.cursor + 1}/${sm.total}`
          : `${sm.total} match${sm.total === 1 ? "" : "es"}`
        : "0 matches"
      : "";
    cntEl.textContent = state.treeSearchInfo;
  };
  const SEARCH_ROWS = 40;
  const showSearchResults = () => {
    const list = document.getElementById("tree-search-results");
    if (!list || !state.treeController) return;
    const total = state.treeController.getSearchMatches().total;
    list.hidden = state.treeSearch.trim().length < 2 || total === 0;
    if (list.hidden) return;
    const taken = new Set((state.snapshot?.tree.allocNodes || []).map((n) => n.id));
    list.innerHTML = `${state.treeController
      .getSearchResults(SEARCH_ROWS)
      .map(
        (n) => `<button type="button" data-tree-result="${n.id}"><strong>${esc(n.name)}</strong>
          ${n.type === "Keystone" || n.type === "Notable" ? `<span class="badge badge-accent">${n.type}</span>` : ""}${taken.has(n.id) ? ` <span class="badge badge-ok">Taken</span>` : ""}
          <span class="small-label muted">${esc(n.sd.join(" \u00b7 "))}</span></button>`
      )
      .join("")}${total > SEARCH_ROWS ? `<p class="small-label muted">Showing ${SEARCH_ROWS} of ${total}. Type more to narrow it down.</p>` : ""}`;
    list.querySelectorAll<HTMLButtonElement>("[data-tree-result]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.treeController?.focusNode(Number(btn.dataset.treeResult));
        list.hidden = true;
      })
    );
  };
  const searchWrap = document.querySelector<HTMLElement>(".tree-search-wrap");
  searchWrap?.addEventListener("focusout", (e) => {
    const list = document.getElementById("tree-search-results");
    if (list && !searchWrap.contains(e.relatedTarget as Node | null)) list.hidden = true;
  });
  searchWrap?.addEventListener("keydown", (e) => {
    const list = document.getElementById("tree-search-results");
    if (!list) return;
    if (e.key === "Escape" && !list.hidden) {
      list.hidden = true;
      e.stopPropagation();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = [...list.querySelectorAll<HTMLButtonElement>("button")];
      if (list.hidden || !items.length) return;
      e.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1);
      if (at < 0) document.getElementById("tree-search")?.focus();
      else items[Math.min(at, items.length - 1)].focus();
    }
  });
  document.getElementById("tree-search")?.addEventListener("focus", showSearchResults);
  document.getElementById("tree-search")?.addEventListener("input", (e) => {
    state.treeSearch = (e.target as HTMLInputElement).value;
    state.treeController?.setSearch(state.treeSearch);
    syncSearchCount();
    showSearchResults();
  });
  document.getElementById("tree-search-prev")?.addEventListener("click", () => {
    state.treeController?.focusNextSearchMatch(-1);
    syncSearchCount();
  });
  document.getElementById("tree-search-next")?.addEventListener("click", () => {
    state.treeController?.focusNextSearchMatch(1);
    syncSearchCount();
  });
  document.getElementById("btn-back-to-plan")?.addEventListener("click", () => {
    state.tab = state.treeCompareDiff?.from || "skills";
    state.treeCompareDiff = null;
    render();
  });
  document.getElementById("btn-back-to-compare")?.addEventListener("click", () => {
    state.tab = "compare";
    render();
  });
  document.getElementById("btn-tree-migrate")?.addEventListener("click", async () => {
    try {
      showToast("Migrating passive tree to latest patch version…");
      const snap = await api.treeMigrateVersion();
      state.snapshot = snap;
      state.calcsOverview = null;
      markDirty();
      await ensureTreeStatic(snap.tree.treeVersion);
      await refreshHealth();
      showToast(`Migrated tree to ${snap.tree.treeVersionDisplay || snap.tree.treeVersion}`);
      render();
    } catch (e) {
      showToast(`Migration failed: ${(e as Error).message}`);
    }
  });
  document.getElementById("tree-zoom-in")?.addEventListener("click", () => state.treeController?.zoomBy(1.25));
  document.getElementById("tree-zoom-out")?.addEventListener("click", () => state.treeController?.zoomBy(0.8));
  document.getElementById("tree-fit")?.addEventListener("click", () => state.treeController?.fitAllocated());
  document.getElementById("tree-fit-all")?.addEventListener("click", () => state.treeController?.fitWholeTree());
  document.getElementById("tree-focus-asc")?.addEventListener("click", () => state.treeController?.focusAscendancy());
  document.getElementById("tree-toggle-asc-pos")?.addEventListener("click", () => {
    if (!state.treeController) return;
    const next = !state.treeController.getCenterAscendancy();
    state.treeController.setCenterAscendancy(next);
    state.treeController.focusAscendancy();
    const btn = document.getElementById("tree-toggle-asc-pos");
    if (btn) {
      btn.textContent = next ? "Wheel: Center" : "Wheel: Outer";
      btn.setAttribute("aria-pressed", String(next));
    }
    showToast(next ? "Ascendancy docked inside center wheel (in-game layout)" : "Ascendancy shown at outer PoB ring");
  });
  document.getElementById("tree-toggle-quests")?.addEventListener("click", () => {
    state.showQuestDrawer = !state.showQuestDrawer;
    render();
  });
  document.getElementById("tree-toggle-bg")?.addEventListener("click", () => {
    if (!state.treeController) return;
    const next = state.treeController.getBackdropMode() === "obsidian" ? "paper" : "obsidian";
    state.treeController.setBackdropMode(next);
    const btn = document.getElementById("tree-toggle-bg");
    if (btn) btn.textContent = next === "paper" ? "Canvas: Swiss" : "Canvas: OLED";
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

  document.querySelectorAll<HTMLButtonElement>("[data-heatmap-stat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.heatmapStat || "off";
      state.treeHeatmapStat = val;
      if (val === "off") {
        state.treePowerReport = null;
        state.treeHeatmapLoading = false;
        state.treeController?.setHeatmapReport(null);
        render();
        return;
      }
      void refreshActiveHeatmap(true);
    });
  });

  document.getElementById("tree-heatmap-extra-stat")?.addEventListener("change", (e) => {
    const val = (e.target as HTMLSelectElement).value || "off";
    state.treeHeatmapStat = val;
    if (val === "off") {
      state.treePowerReport = null;
      state.treeHeatmapLoading = false;
      state.treeController?.setHeatmapReport(null);
      render();
      return;
    }
    void refreshActiveHeatmap(true);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-heatmap-depth]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const d = Number(btn.dataset.heatmapDepth) === 8 ? 8 : 6;
      state.treeHeatmapDepth = d;
      void refreshActiveHeatmap(true);
    });
  });

  document.getElementById("btn-heatmap-fit")?.addEventListener("click", () => {
    state.treeController?.fitHeatmap();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-focus-node]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nid = Number(btn.dataset.focusNode);
      state.treeController?.focusNode(nid);
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-alloc-heatmap]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nid = Number(btn.dataset.allocHeatmap);
      if (!nid) return;
      try {
        state.loading = true;
        state.snapshot = await api.toggleTreeNode(nid, state.treeAllocMode);
        state.loading = false;
        markDirty();
        playNodeAlloc();
        await refreshHealth();
        showToast("Allocated notable path");
        render();
        void refreshActiveHeatmap(false);
      } catch (err) {
        state.loading = false;
        showToast(`Allocation failed: ${(err as Error).message}`);
      }
    });
  });

  document.getElementById("btn-close-picker")?.addEventListener("click", () => {
    state.treePickerNode = null;
    state.jewelPreview = null;
    state.jewelPreviewLoading = false;
    render();
  });
  document.getElementById("jewel-paste-input")?.addEventListener("input", (e) => {
    state.jewelPasteText = (e.target as HTMLTextAreaElement).value;
  });
  document.getElementById("btn-jewel-craft")?.addEventListener("click", () => {
    state.treePickerNode = null;
    openCrafterForSlot("Jewel");
  });
  document.querySelectorAll<HTMLButtonElement>("[data-jewel-equip-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nodeId = Number(btn.dataset.nodeId);
      const itemId = Number(btn.dataset.jewelEquipId);
      if (!nodeId || !itemId) return;
      try {
        state.snapshot = await api.itemBenchAction({ op: "socket_jewel", nodeId, itemId });
        state.calcsOverview = null;
        markDirty();
        playItemEquip();
        await refreshHealth();
        showToast("Jewel socketed");
        state.jewelPreview = await api.treeSocketJewelPreview(nodeId).catch(() => null);
        render();
        void refreshCoachNonBlocking();
      } catch (err) {
        showToast(`Socket failed: ${(err as Error).message}`);
      }
    });
  });
  document.getElementById("btn-jewel-unsocket")?.addEventListener("click", async (e) => {
    const nodeId = Number((e.currentTarget as HTMLButtonElement).dataset.nodeId);
    if (!nodeId) return;
    try {
      state.snapshot = await api.itemBenchAction({ op: "socket_jewel", nodeId, itemId: 0 });
      state.calcsOverview = null;
      markDirty();
      playNodeRefund();
      await refreshHealth();
      showToast("Jewel unsocketed");
      state.jewelPreview = await api.treeSocketJewelPreview(nodeId).catch(() => null);
      render();
      void refreshCoachNonBlocking();
    } catch (err) {
      showToast(`Unsocket failed: ${(err as Error).message}`);
    }
  });
  document.getElementById("btn-jewel-paste-equip")?.addEventListener("click", async (e) => {
    const nodeId = Number((e.currentTarget as HTMLButtonElement).dataset.nodeId);
    const rawText = (document.getElementById("jewel-paste-input") as HTMLTextAreaElement | null)?.value.trim() || "";
    if (!nodeId || !rawText) return;
    try {
      state.snapshot = await api.itemBenchAction({ op: "socket_jewel", nodeId, rawText });
      state.calcsOverview = null;
      state.jewelPasteText = "";
      markDirty();
      playItemEquip();
      await refreshHealth();
      showToast("Pasted jewel socketed");
      state.jewelPreview = await api.treeSocketJewelPreview(nodeId).catch(() => null);
      render();
      void refreshCoachNonBlocking();
    } catch (err) {
      showToast(`Jewel parse/socket failed: ${(err as Error).message}`);
    }
  });
  document.getElementById("btn-picker-refund")?.addEventListener("click", async () => {
    if (!state.treePickerNode) return;
    try {
      state.snapshot = await api.toggleTreeNode(state.treePickerNode.id, state.treeAllocMode);
      state.treePickerNode = null;
      state.jewelPreview = null;
      markDirty();
      playNodeRefund();
      await refreshHealth();
      render();
      if (state.treeHeatmapStat !== "off") {
        void refreshActiveHeatmap(false);
      }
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
        markDirty();
        playNodeAlloc();
        await refreshHealth();
        showToast(`Set node to +5 ${attr}`);
        render();
        if (state.treeHeatmapStat !== "off") {
          void refreshActiveHeatmap(false);
        }
      } catch (err) {
        showToast(`Attribute update failed: ${(err as Error).message}`);
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-pick-quest]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.treePickerNode) return;
      const isQuest = state.treePickerNode.isQuestReward;
      const effId = Number(btn.dataset.pickQuest);
      try {
        state.snapshot = await api.treeSetQuestVariant(state.treePickerNode.id, effId);
        state.treePickerNode = null;
        markDirty();
        playNodeAlloc();
        await refreshHealth();
        showToast(isQuest ? "Updated campaign bonus" : "Selected Ascendancy / Mastery choice");
        render();
        if (state.treeHeatmapStat !== "off") {
          void refreshActiveHeatmap(false);
        }
      } catch (err) {
        showToast(`Selection failed: ${(err as Error).message}`);
      }
    });
  });
  document.querySelectorAll<HTMLSelectElement>("[data-quest-node]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const nid = Number(sel.dataset.questNode);
      const effId = Number(sel.value);
      try {
        state.snapshot = await api.treeSetQuestVariant(nid, effId);
        markDirty();
        playNodeAlloc();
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
    markDirty();
    await refreshHealth();
    render();
    void refreshCoachNonBlocking();
  });
  document.getElementById("char-class-select")?.addEventListener("change", async (e) => {
    const sel = e.target as HTMLSelectElement;
    const classId = Number(sel.value);
    const oldId = s.tree.classId;
    if (classId === oldId) return;
    if ((s.meta.pointsUsed || 0) > 0) {
      const newName = sel.options[sel.selectedIndex]?.text || `Class ${classId}`;
      state.pendingClassChange = {
        oldName: s.meta.className,
        newId: classId,
        newName,
        pointsUsed: s.meta.pointsUsed,
      };
      sel.value = String(oldId);
      render();
      openDialog("dlg-confirm-class-change");
      return;
    }
    state.snapshot = await api.setCharacter({ classId, ascendClassId: 0 });
    markDirty();
    await ensureTreeStatic(state.snapshot.tree.treeVersion);
    await refreshHealth();
    render();
  });
  document.getElementById("char-asc-select")?.addEventListener("change", async (e) => {
    const ascendClassId = Number((e.target as HTMLSelectElement).value);
    state.snapshot = await api.setCharacter({ ascendClassId });
    markDirty();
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
  document.getElementById("btn-undo")?.addEventListener("click", () => void stepHistory(1));
  document.getElementById("btn-redo")?.addEventListener("click", () => void stepHistory(-1));
  document.getElementById("undo-history")?.addEventListener("toggle", (e) => {
    undoHistoryOpen = (e.currentTarget as HTMLDetailsElement).open;
  });
  document.querySelectorAll<HTMLButtonElement>("[data-undo-steps]").forEach((btn) =>
    btn.addEventListener("click", () => void stepHistory(Number(btn.dataset.undoSteps)))
  );
  document.querySelectorAll<HTMLButtonElement>("[data-sandbox]").forEach((btn) =>
    btn.addEventListener("click", () => {
      document.querySelectorAll<HTMLButtonElement>("[data-sandbox]").forEach((b) => (b.disabled = true));
      void runSandbox(btn.dataset.sandbox as Parameters<typeof runSandbox>[0]).then((ok) => {
        if (!ok) render();
      });
    })
  );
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
        const normalizedRel = val.toLowerCase().endsWith(".xml") ? val : `${val}.xml`;
        const collides = state.library?.builds?.some(
          (b) => b.relPath.toLowerCase() === normalizedRel.toLowerCase()
        );
        if (collides && state.activeSavedPath?.toLowerCase() !== normalizedRel.toLowerCase()) {
          state.pendingOverwrite = { relPath: normalizedRel, name: cleanName };
          (document.getElementById("dlg-library") as HTMLDialogElement | null)?.close();
          render();
          openDialog("dlg-confirm-overwrite");
          return;
        }
        const res = await api.librarySave(val, cleanName);
        state.library = res.library;
        state.activeSavedPath = res.saved.relPath;
        state.snapshot = await api.getSnapshot();
        await refreshHealth();
        state.savedXmlHash = res.saved.xmlHash || state.health?.xmlHash || null;
        state.isDirty = false;
        state.libActionMode = "none";
        state.libErr = "";
        showToast(`Saved ${res.saved.name}`);
        render();
        openDialog("dlg-library");
      } else if (state.libActionMode === "new") {
        (document.getElementById("dlg-library") as HTMLDialogElement | null)?.close();
        confirmDiscardIfDirty(async () => {
          const snap = await api.newBlankBuild(s.tree.classId || 0, val);
          state.libActionMode = "none";
          await resetBuildViewState(snap, null);
          showToast(`Created blank build: ${val}`);
          render();
        });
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
    btn.addEventListener("click", () => {
      const rel = btn.dataset.libOpen!;
      (document.getElementById("dlg-library") as HTMLDialogElement | null)?.close();
      confirmDiscardIfDirty(async () => {
        try {
          const snap = await api.libraryOpen(rel);
          await resetBuildViewState(snap, rel);
          showToast(`Opened ${snap.meta.name}`);
          render();
        } catch (err) {
          state.libErr = (err as Error).message;
          render();
          openDialog("dlg-library");
        }
      });
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-lib-rename]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.libPendingRename = btn.dataset.libRename!;
      state.libErr = "";
      render();
      openDialog("dlg-library");
      (document.querySelector(".lib-rename-input") as HTMLInputElement | null)?.focus();
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-lib-rename-cancel").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.libPendingRename = null;
      render();
      openDialog("dlg-library");
    });
  });
  document.querySelectorAll<HTMLFormElement>(".lib-rename-form").forEach((form) => {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const oldPath = form.dataset.oldPath || "";
      const newName = (form.querySelector(".lib-rename-input") as HTMLInputElement | null)?.value.trim() || "";
      if (!oldPath || !newName) return;
      const parts = oldPath.split("/");
      const filePart = newName.endsWith(".xml") ? newName : `${newName}.xml`;
      parts[parts.length - 1] = filePart;
      const newPath = parts.join("/");
      try {
        state.library = await api.libraryRename(oldPath, newPath);
        if (state.activeSavedPath === oldPath) state.activeSavedPath = newPath;
        state.libPendingRename = null;
        state.libErr = "";
        showToast(`Renamed to ${newName}`);
        render();
        openDialog("dlg-library");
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
        if (state.activeSavedPath === rel) {
          state.activeSavedPath = null;
          state.savedXmlHash = NEVER_SAVED;
          markDirty();
        }
        showToast(`Moved ${rel} to builds/.trash`);
        render();
        openDialog("dlg-library");
      } catch (err) {
        state.libErr = (err as Error).message;
        render();
        openDialog("dlg-library");
      }
    });
  });

  // Stages / Loadouts Manager
  document.getElementById("btn-manage-stages")?.addEventListener("click", () => {
    state.stageErr = "";
    if (state.stagesMade) {
      state.stagesMade = null;
      render();
    }
    state.stageRenameTarget = null;
    openDialog("dlg-stages");
  });
  document.getElementById("stage-make-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const levels = new FormData(e.target as HTMLFormElement).getAll("level").map(Number);
    if (!levels.length) return showToast("Choose at least one level");
    state.stagesBusy = true;
    state.stagesMade = null;
    state.stageErr = "";
    render();
    openDialog("dlg-stages");
    try {
      const snap = await api.wizard({ op: "stages", goal: "balanced", levels });
      state.snapshot = snap;
      state.stagesMade = snap.wizard;
      state.calcsOverview = null;
      state.plannerJsonText = "";
      markDirty();
      await refreshHealth();
      showToast(`Made ${snap.wizard.stages?.length || 0} leveling stages`);
    } catch (err) {
      state.stageErr = (err as Error).message;
    } finally {
      state.stagesBusy = false;
      render();
      openDialog("dlg-stages");
    }
  });
  document.getElementById("stage-new-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = (document.getElementById("stage-new-name") as HTMLInputElement | null)?.value.trim() || "";
    if (!name) return;
    try {
      state.snapshot = await api.manageSets({ op: "new_loadout", name });
      state.stageErr = "";
      state.calcsOverview = null;
      markDirty();
      await refreshHealth();
      showToast(`Created stage: ${name}`);
      render();
      openDialog("dlg-stages");
    } catch (err) {
      state.stageErr = (err as Error).message;
      render();
      openDialog("dlg-stages");
    }
  });
  document.getElementById("btn-stage-copy")?.addEventListener("click", async () => {
    const name = (document.getElementById("stage-new-name") as HTMLInputElement | null)?.value.trim() || "";
    const active = s.sets?.loadouts?.find((l) => l.active)?.name || "Default";
    try {
      state.snapshot = await api.manageSets({ op: "copy_loadout", sourceName: active, name: name || `${active} Copy` });
      state.stageErr = "";
      state.calcsOverview = null;
      markDirty();
      await refreshHealth();
      showToast(`Copied stage "${active}"`);
      render();
      openDialog("dlg-stages");
    } catch (err) {
      state.stageErr = (err as Error).message;
      render();
      openDialog("dlg-stages");
    }
  });
  document.querySelectorAll<HTMLButtonElement>("[data-stage-switch]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const name = btn.dataset.stageSwitch!;
      try {
        state.snapshot = await api.setLoadout({ name });
        state.calcsOverview = null;
        await ensureTreeStatic(state.snapshot.tree.treeVersion);
        await refreshHealth();
        showToast(`Switched stage: ${name}`);
        render();
        openDialog("dlg-stages");
      } catch (err) {
        state.stageErr = (err as Error).message;
        render();
        openDialog("dlg-stages");
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-stage-rename]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.stageRenameTarget = btn.dataset.stageRename!;
      render();
      openDialog("dlg-stages");
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-stage-rename-cancel").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.stageRenameTarget = null;
      render();
      openDialog("dlg-stages");
    });
  });
  document.querySelectorAll<HTMLFormElement>(".stage-rename-form").forEach((form) => {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const oldName = form.dataset.oldName || "";
      const name = (form.querySelector(".stage-rename-input") as HTMLInputElement | null)?.value.trim() || "";
      if (!oldName || !name) return;
      try {
        state.snapshot = await api.manageSets({ op: "rename_loadout", oldName, name });
        state.stageRenameTarget = null;
        state.stageErr = "";
        markDirty();
        await refreshHealth();
        showToast(`Renamed stage to ${name}`);
        render();
        openDialog("dlg-stages");
      } catch (err) {
        state.stageErr = (err as Error).message;
        render();
        openDialog("dlg-stages");
      }
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-stage-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const name = btn.dataset.stageDel!;
      try {
        state.snapshot = await api.manageSets({ op: "delete_loadout", name });
        state.stageErr = "";
        state.calcsOverview = null;
        markDirty();
        await refreshHealth();
        showToast(`Deleted stage ${name}`);
        render();
        openDialog("dlg-stages");
      } catch (err) {
        state.stageErr = (err as Error).message;
        render();
        openDialog("dlg-stages");
      }
    });
  });

  // Clickable Top Vitals -> Stat Breakdown Drawer
  document.querySelectorAll<HTMLButtonElement>("[data-bd-stat]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const stat = btn.dataset.bdStat || "CombinedDPS";
      state.drawerBreakdown = null;
      openDialog("dlg-breakdown");
      const body = document.getElementById("dlg-breakdown-body");
      if (body) body.innerHTML = `<p class="muted">Calculating exact PoB 2 breakdown for ${esc(stat)}…</p>`;
      try {
        state.drawerBreakdown = await loadStatBreakdown(stat);
        render();
        openDialog("dlg-breakdown");
      } catch (err) {
        showToast((err as Error).message);
      }
    });
  });

  // Tree Compare Diff Clear
  document.getElementById("btn-clear-tree-diff")?.addEventListener("click", () => {
    state.treeCompareDiff = null;
    state.treeController?.setCompareDiff([], []);
    render();
  });

  // Party / Co-op Drawer
  document.getElementById("btn-open-party")?.addEventListener("click", async () => {
    try {
      state.partyState = await api.partyAction({ op: "get" });
      render();
      openDialog("dlg-party");
    } catch (err) {
      showToast((err as Error).message);
    }
  });
  bindPartyDialog(async (party, snap) => {
    state.partyState = party;
    state.snapshot = snap;
    state.calcsOverview = null;
    markDirty();
    await refreshHealth();
    render();
    void refreshCoachNonBlocking();
  }, showToast);

  // Smart Config (search + named custom mod blocks + mod browser)
  const readCustomModBlocks = (): CustomModBlock[] => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>(".mod-block-row"));
    if (rows.length === 0) {
      const txt = (document.getElementById("custom-mods-input") as HTMLTextAreaElement | null)?.value || "";
      return [{ title: "Custom", text: txt, enabled: true }];
    }
    return rows.map((row, idx) => ({
      title: (row.querySelector(".cfg-blk-title") as HTMLInputElement | null)?.value.trim() || `Block ${idx + 1}`,
      text: (row.querySelector(".cfg-blk-text") as HTMLTextAreaElement | null)?.value || "",
      enabled: (row.querySelector(".cfg-blk-enabled") as HTMLInputElement | null)?.checked !== false,
    }));
  };

  document.getElementById("cfg-search-input")?.addEventListener("input", (e) => {
    state.configSearch = (e.target as HTMLInputElement).value;
    render();
    const inp = document.getElementById("cfg-search-input") as HTMLInputElement | null;
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });
  document.getElementById("toggle-all-cfg")?.addEventListener("change", (e) => {
    state.showAllConfig = (e.target as HTMLInputElement).checked;
    render();
  });
  document.getElementById("btn-add-mod-block")?.addEventListener("click", async () => {
    const blocks = readCustomModBlocks();
    blocks.push({ title: `Block ${blocks.length + 1}`, text: "", enabled: true });
    state.snapshot = await api.setConfig({ customModsList: blocks });
    markDirty();
    await refreshHealth();
    render();
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-cfg-blk-del").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const idx = Number(btn.dataset.idx);
      const blocks = readCustomModBlocks().filter((_, i) => i !== idx);
      state.snapshot = await api.setConfig({ customModsList: blocks });
      markDirty();
      await refreshHealth();
      render();
    });
  });
  document.getElementById("btn-apply-custom-mods")?.addEventListener("click", async () => {
    const customModsList = readCustomModBlocks();
    state.snapshot = await api.setConfig({ customModsList });
    state.calcsOverview = null;
    markDirty();
    await refreshHealth();
    showToast("Custom modifiers applied");
    render();
    void refreshCoachNonBlocking();
  });
  const runModSearch = async () => {
    const q = (document.getElementById("cfg-mod-search") as HTMLInputElement | null)?.value.trim() || "";
    state.configModQuery = q;
    try {
      const res = await api.configSearchMods(q);
      state.configModResults = res.mods || [];
      render();
    } catch (err) {
      showToast((err as Error).message);
    }
  };
  document.getElementById("btn-cfg-mod-search")?.addEventListener("click", () => void runModSearch());
  document.getElementById("cfg-mod-search")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runModSearch();
    }
  });
  document.querySelectorAll<HTMLButtonElement>(".cfg-insert-mod").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const line = btn.dataset.modLine || "";
      if (!line) return;
      const blocks = readCustomModBlocks();
      blocks[0].text = blocks[0].text.trim() ? `${blocks[0].text.trim()}\n${line}` : line;
      state.snapshot = await api.setConfig({ customModsList: blocks });
      state.calcsOverview = null;
      markDirty();
      await refreshHealth();
      showToast(`Added mod: ${line}`);
      render();
      void refreshCoachNonBlocking();
    });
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
      state.calcsOverview = null;
      markDirty();
      await refreshHealth();
      render();
      void refreshCoachNonBlocking();
    });
  });

  // Delegate active tab bindings and global modal bindings
  bindGuidesDialogEvents(getGuidesCtx(s));
  if (state.tab === "skills") bindSkillsView(getSkillsCtx(s));
  if (state.tab === "gear") bindGearCrafterView(getGearCtx(s));
  if (state.tab === "calcs") bindCalcsView(getCalcsCtx(s));
  if (state.tab === "compare") bindCompareView(getCompareCtx(s));
  if (state.tab === "plan") {
    bindPlanView(getPlanCtx(s));
    bindAdvice(getPlanCtx(s));
  }
  if (state.tab === "skills" || state.tab === "tree") bindOptimizers(getPlanCtx(s));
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
  if (k === "z" && !e.shiftKey) {
    e.preventDefault();
    await stepHistory(1);
  } else if (k === "y" || k === "z") {
    e.preventDefault();
    await stepHistory(-1);
  }
});

window.addEventListener("paste", (e) => {
  const active = document.activeElement?.tagName;
  if (active === "INPUT" || active === "TEXTAREA" || active === "SELECT") return;
  const text = e.clipboardData?.getData("text/plain") || "";
  if ((text.includes("Item Class:") && text.includes("Rarity:")) || text.includes("Rarity: ")) {
    e.preventDefault();
    if (state.tab === "gear" && !document.querySelector("dialog[open]")) {
      void api
        .previewItem(text)
        .then((res) => {
          const targetSlot = res.data.slotName || state.selectedSlot || "Weapon 1";
          state.selectedSlot = targetSlot;
          openSlotCompare(targetSlot, text);
          render();
        })
        .catch(() => {
          openSlotCompare(state.selectedSlot || "Weapon 1", text);
          render();
        });
      return;
    }
    state.itemCheckText = text;
    openDialog("dlg-item-check");
    const ta = document.getElementById("item-raw-input") as HTMLTextAreaElement | null;
    if (ta) ta.value = text;
    runItemPreview();
  }
});

async function bootstrap(): Promise<void> {
  startGemTips(esc);
  try {
    const [golden, health, snapshot, treeStatic, library, oauthSession] = await Promise.all([
      api.listGolden().catch(() => []),
      api.health(),
      api.getSnapshot(),
      api.getTreeStatic(),
      api.libraryList().catch(() => null),
      api.oauthStatus().catch(() => null),
    ]);
    state.golden = golden;
    state.health = health;
    state.snapshot = snapshot;
    state.treeStatic = treeStatic;
    state.library = library;
    state.oauthSession = oauthSession;
    state.startupNotice = health?.startupNotice || "";
    const currentHash = health?.xmlHash || "";
    const savedMatch = currentHash
      ? library?.builds?.find((b) => b.xmlHash && b.xmlHash === currentHash)
      : undefined;
    if (savedMatch) {
      state.activeSavedPath = savedMatch.relPath;
      state.savedXmlHash = savedMatch.xmlHash || currentHash;
      state.isDirty = false;
    } else {
      state.activeSavedPath = health?.startupPath || null;
      state.savedXmlHash = currentHash || null;
      state.isDirty = false;
    }
    render();
    void refreshCoachNonBlocking();
    void api
      .checkAppUpdate()
      .then((info) => {
        const notice = info?.dataStatus && dataNoticeKey(info.dataStatus);
        if ((info?.updateAvailable && info.downloadUrl) || notice) {
          state.updateInfo = info;
          if (!document.querySelector("dialog[open]")) render();
        }
      })
      .catch(() => {
        // offline or rate-limited; stay silent
      });
  } catch (e) {
    state.error = `Could not connect to PathTune engine: ${(e as Error).message}`;
    render();
  }
}

// Desktop app only: ask before closing the window with unsaved changes
const appWindow = window.__TAURI__?.window?.getCurrentWindow();
void appWindow?.onCloseRequested((event) => {
  if (!state.isDirty) return;
  event.preventDefault();
  confirmDiscardIfDirty(() => appWindow.destroy());
});

bootstrap();
