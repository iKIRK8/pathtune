import { api } from "./api";
import { playVerdict } from "./sound";
import { renderWhyAhead } from "./damageSources";
import type { BuildSnapshot, CompareReport, DamageSources, GoldenBuildMeta, LibraryState } from "./types";

export interface CompareViewCtx {
  snapshot: BuildSnapshot;
  golden: GoldenBuildMeta[];
  library: LibraryState | null;
  report: CompareReport | null;
  esc: (v: unknown) => string;
  fmtInt: (n: number | undefined) => string;
  fmtSignedPct: (n: number) => string;
  deltaClass: (n: number) => string;
  onReport: (r: CompareReport | null) => void;
  onShowTreeDiff: (onlyInMine: number[], onlyInRef: number[]) => void;
  onTestTheirItem: (slotName: string, rawText: string) => void;
  onOpenGuides: () => void;
  showToast: (msg: string) => void;
  rerender: () => void;
}

const cmpState = {
  source: "library" as "library" | "loadout" | "code" | "url",
  mode: "normalized" as "normalized" | "as_saved",
  loading: false,
  error: "",
  textInput: "",
  selectedLib: "",
  selectedLoadout: "",
};

/** Belongs to one report, so a new comparison asks again */
const why = { of: null as CompareReport | null, res: null as { mine: DamageSources; reference: DamageSources } | null, error: "" };

async function loadWhy(ctx: CompareViewCtx): Promise<void> {
  const r = ctx.report;
  if (!r || why.of === r || cmpState.loading) return;
  Object.assign(why, { of: r, res: null, error: "" });
  try {
    const res = await api.compareSources();
    if (why.of === r) why.res = res;
  } catch (e) {
    if (why.of === r) why.error = (e as Error).message;
  }
  if (why.of === r) ctx.rerender();
}

function renderWhy(ctx: CompareViewCtx, report: CompareReport): string {
  const { esc, fmtSignedPct, deltaClass } = ctx;
  const mine = why.of === report;
  return `<article class="card" id="cmp-why" style="margin-bottom:14px;">
      <h3>Why Is One Build Ahead?</h3>
      ${mine && why.error ? `<p class="warn-strip">${esc(why.error)}</p>` : mine && why.res ? renderWhyAhead(why.res, report.skillsComparable !== false && why.res.mine.skill === why.res.reference.skill, esc, fmtSignedPct, deltaClass) : `<p class="text-muted" role="status">Taking both builds apart…</p>`}
    </article>`;
}

function fmtVal(v: number, fmt: "num" | "pct" | "dec"): string {
  if (!Number.isFinite(v)) return "0";
  if (fmt === "pct") return `${v.toFixed(1)}%`;
  if (fmt === "dec") return v.toFixed(2);
  return Math.round(v).toLocaleString("en-US");
}

/** Both builds' assumptions side by side; what only one build assumes is highlighted (F04). */
function renderAssumptionStrips(report: CompareReport, esc: CompareViewCtx["esc"]): string {
  const mine = report.mineAssumptions || [];
  const ref = report.refAssumptions || [];
  const same = mine.length === ref.length && mine.every((a) => ref.includes(a));
  const strip = (title: string, own: string[], other: string[]) => `
    <div class="assumptions-strip"><span class="assumptions-kicker">${title}</span>
      ${own.map((a) => `<span class="assumption-chip ${other.includes(a) ? "" : "assumption-chip-hint"}">${esc(a)}</span>`).join("") || `<span class="muted">Default</span>`}
    </div>`;
  return `
    <article class="card cmp-assumptions" style="margin-bottom:14px;">
      <div class="cmp-assumptions-grid">${strip("Yours assumes:", mine, ref)}${strip("Reference assumes:", ref, mine)}</div>
      <p class="small-label muted" style="margin:6px 0 0;">${same ? "Both builds use the same assumptions." : "Highlighted assumptions are not the same in both builds, so part of the difference can come from them."}</p>
    </article>`;
}

export function renderCompareView(ctx: CompareViewCtx): string {
  const { report, library, snapshot, esc, fmtSignedPct, deltaClass } = ctx;
  const libBuilds = library?.builds || [];
  const loadouts = snapshot.sets.loadouts || [];
  const activeMode = cmpState.mode || report?.mode || "normalized";

  return `
    <section class="panel-header-row">
      <div>
        <h2>Side-by-Side Build Compare</h2>
        <p class="muted">Compare your current build against a saved profile, another stage/loadout, a guide link, or a PoB 2 share code.</p>
      </div>
      <div class="btn-row">
        <button type="button" id="btn-cmp-guides" class="btn btn-sm btn-primary">Browse Guides</button>
        ${report ? `<button type="button" id="btn-cmp-clear" class="btn btn-sm">Clear Comparison</button>` : ""}
      </div>
    </section>

    <article class="card" style="margin-bottom:14px;">
      <div class="trade-controls-row">
        <select id="cmp-source" class="field-select field-xs" aria-label="Comparison Reference Source">
          <option value="library" ${cmpState.source === "library" ? "selected" : ""}>My Builds Library</option>
          <option value="url" ${cmpState.source === "url" ? "selected" : ""}>Build URL (pobb.in / maxroll)</option>
          <option value="code" ${cmpState.source === "code" ? "selected" : ""}>PoB 2 Share Code</option>
          <option value="loadout" ${cmpState.source === "loadout" ? "selected" : ""}>Another Stage / Loadout</option>
        </select>

        ${
          cmpState.source === "library"
            ? `<select id="cmp-lib" class="field-select field-xs">
                ${libBuilds.length === 0 ? `<option value="">(No saved builds — switch to Build URL or Share Code)</option>` : libBuilds.map((b) => `<option value="${esc(b.relPath)}" ${cmpState.selectedLib === b.relPath ? "selected" : ""}>${esc(b.name)}</option>`).join("")}
               </select>`
            : cmpState.source === "loadout"
              ? `<select id="cmp-loadout" class="field-select field-xs">
                  ${loadouts.length === 0 ? `<option value="Default">Default</option>` : loadouts.map((l) => `<option value="${esc(l.name)}" ${cmpState.selectedLoadout === l.name ? "selected" : ""}>${esc(l.name)}</option>`).join("")}
                 </select>`
              : `<input id="cmp-text" type="text" class="field-input field-xs" value="${esc(cmpState.textInput)}" placeholder="${cmpState.source === "url" ? "https://pobb.in/..." : "Paste PoB 2 share code..."}" style="flex:1;min-width:220px;" />`
        }

        <div class="btn-row" role="group" aria-label="Comparison conditions mode">
          <button type="button" class="btn btn-xs ${activeMode === "normalized" ? "btn-primary" : ""}" data-cmp-mode="normalized" title="Sync boss, weapon set, config options, and matching main skill onto a temporary copy of the reference">Same test conditions</button>
          <button type="button" class="btn btn-xs ${activeMode === "as_saved" ? "btn-primary" : ""}" data-cmp-mode="as_saved" title="Compare each build using its own saved skill and config toggles">As saved</button>
        </div>

        <button type="button" id="btn-cmp-load" class="btn btn-sm btn-primary" ${cmpState.loading ? "disabled" : ""}>${cmpState.loading ? "Comparing…" : "Compare"}</button>
      </div>
      ${cmpState.error ? `<p class="warn-strip" style="margin-top:8px;">${esc(cmpState.error)}</p>` : ""}
    </article>

    <div class="cmp-results-wrap ${cmpState.loading ? "is-loading" : ""}" style="position:relative;">
    ${
      cmpState.loading
        ? `<div class="cmp-loading-overlay" aria-live="polite"><span>Comparing builds…</span></div>`
        : ""
    }
    ${
      !report
        ? `<article class="card"><p class="muted">Pick a saved build, stage, or guide link above and click <strong>Compare</strong> to see plain-English differences, vitals deltas, gear swaps, and a green/red passive tree overlay.</p></article>`
        : `
        ${renderAssumptionStrips(report, esc)}
        <article class="card" style="margin-bottom:14px;">
          <div class="panel-header-row" style="margin-bottom:8px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <h3>Plain-English Summary</h3>
              <span class="badge badge-neutral">${report.mode === "as_saved" ? "As saved" : "Same test conditions"}</span>
            </div>
            <button type="button" id="btn-cmp-tree-diff" class="btn btn-sm btn-primary">View Green/Red Diff on Passive Tree</button>
          </div>
          ${
            report.skillsComparable === false && report.skillMismatchNote
              ? `<div class="warn-strip" style="margin-bottom:8px;"><span>${esc(report.skillMismatchNote)}</span></div>`
              : ""
          }
          <ul class="summary-bullets" id="cmp-summary-list">
            ${report.summary.map((b) => `<li>${esc(b)}</li>`).join("")}
          </ul>
          <p class="small-label muted" style="margin-top:8px;">
            Comparing <strong>${esc(report.mineMeta.name)}</strong> (Lv${report.mineMeta.level} ${esc(report.mineMeta.ascendClassName || report.mineMeta.className)})
            vs <strong>${esc(report.refMeta.name)}</strong> (Lv${report.refMeta.level} ${esc(report.refMeta.ascendClassName || report.refMeta.className)})
            &middot; Tree: ${report.treeDiff.sharedCount} shared,
            <span class="text-pos">+${report.treeDiff.onlyInMine.length} yours</span>,
            <span class="text-neg">+${report.treeDiff.onlyInRef.length} theirs</span>
          </p>
        </article>

        ${renderWhy(ctx, report)}

        <div class="compare-grid">
          <article class="card">
            <h3>Vitals Comparison</h3>
            <div class="table-wrap" style="max-height:420px;overflow:auto;">
              <table class="data-table">
                <thead><tr><th>Stat</th><th class="num">Mine</th><th class="num">Reference</th><th class="num">&Delta; %</th></tr></thead>
                <tbody>
                  ${report.vitalsDiff
                    .filter((row) => row.key !== "FullDPS" || row.mine > 0 || row.reference > 0)
                    .map(
                      (row) => `
                    <tr>
                      <td>${esc(row.label)}</td>
                      <td class="num tabular">${row.mineText || fmtVal(row.mine, row.fmt)}</td>
                      <td class="num tabular muted">${row.referenceText || fmtVal(row.reference, row.fmt)}</td>
                      <td class="num tabular ${row.mineText || row.referenceText ? "" : deltaClass(row.diff)}">${row.mineText || row.referenceText ? "" : fmtSignedPct(row.pct)}</td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </article>

          <article class="card">
            <h3>Gear Differences</h3>
            <div class="table-wrap" style="max-height:420px;overflow:auto;">
              <table class="data-table">
                <thead><tr><th>Slot</th><th>Mine</th><th>Reference</th><th>Change</th><th>Test</th></tr></thead>
                <tbody>
                  ${
                    report.gearDiff.filter((g) => !g.same).length === 0
                      ? `<tr><td colspan="5" class="muted" style="text-align:center;padding:12px;">All equipped gear slots match.</td></tr>`
                      : report.gearDiff
                          .filter((g) => !g.same)
                          .map(
                            (g, idx) => `
                    <tr>
                      <td><strong>${esc(g.slotName)}</strong></td>
                      <td class="rarity-${esc(g.mineRarity.toLowerCase())}">${esc(g.mineName)}</td>
                      <td class="rarity-${esc(g.refRarity.toLowerCase())}">${esc(g.refName)}</td>
                      <td class="small-label muted">${esc(g.changeNote || "Different")}</td>
                      <td>
                        ${
                          g.refRaw
                            ? `<button type="button" class="btn btn-xs btn-primary btn-cmp-test-item" data-idx="${idx}">Test Their Item</button>`
                            : `<span class="muted">—</span>`
                        }
                      </td>
                    </tr>
                  `
                          )
                          .join("")
                  }
                </tbody>
              </table>
            </div>
          </article>
        </div>

        <details class="card" style="margin-top:14px;">
          <summary style="cursor:pointer;font-weight:600;">Skills &amp; Config Differences (${report.skillsDiff.onlyInMine.length + report.skillsDiff.onlyInRef.length} gems, ${report.configDiff.length} config toggles)</summary>
          <div class="compare-grid" style="margin-top:10px;">
            <div>
              <h4>Gems Only in Yours</h4>
              <p class="small-label">${report.skillsDiff.onlyInMine.length ? report.skillsDiff.onlyInMine.map(esc).join(", ") : `<span class="muted">None</span>`}</p>
              <h4 style="margin-top:8px;">Gems Only in Reference</h4>
              <p class="small-label">${report.skillsDiff.onlyInRef.length ? report.skillsDiff.onlyInRef.map(esc).join(", ") : `<span class="muted">None</span>`}</p>
            </div>
            <div>
              <h4>Config Differences</h4>
              ${
                report.configDiff.length === 0
                  ? `<p class="small-label muted">No config differences detected.</p>`
                  : `<ul class="mod-list">${report.configDiff.slice(0, 20).map((c) => `<li><code>${esc(c.key)}</code>: <strong>${esc(c.mine)}</strong> vs ${esc(c.reference)}</li>`).join("")}</ul>`
              }
            </div>
          </div>
        </details>
      `
    }
    </div>
  `;
}

export function bindCompareView(ctx: CompareViewCtx): void {
  void loadWhy(ctx);
  document.getElementById("cmp-source")?.addEventListener("change", (e) => {
    cmpState.source = (e.target as HTMLSelectElement).value as any;
    ctx.rerender();
  });
  document.getElementById("cmp-lib")?.addEventListener("change", (e) => {
    cmpState.selectedLib = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("cmp-loadout")?.addEventListener("change", (e) => {
    cmpState.selectedLoadout = (e.target as HTMLSelectElement).value;
  });
  document.getElementById("cmp-text")?.addEventListener("input", (e) => {
    cmpState.textInput = (e.target as HTMLInputElement).value;
  });

  document.querySelectorAll<HTMLButtonElement>("[data-cmp-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = (btn.dataset.cmpMode as "normalized" | "as_saved") || "normalized";
      if (cmpState.mode === mode && ctx.report?.mode === mode) return;
      cmpState.mode = mode;
      if (ctx.report) {
        cmpState.loading = true;
        cmpState.error = "";
        ctx.rerender();
        try {
          const rep = await api.compareCurrent(mode);
          ctx.onReport(rep);
        } catch (e) {
          cmpState.error = (e as Error).message;
        } finally {
          cmpState.loading = false;
        }
      }
      ctx.rerender();
    });
  });

  document.getElementById("btn-cmp-load")?.addEventListener("click", async () => {
    let val = "";
    if (cmpState.source === "library") val = (document.getElementById("cmp-lib") as HTMLSelectElement)?.value || cmpState.selectedLib;
    else if (cmpState.source === "loadout") val = (document.getElementById("cmp-loadout") as HTMLSelectElement)?.value || cmpState.selectedLoadout || "Default";
    else val = (document.getElementById("cmp-text") as HTMLInputElement)?.value.trim() || cmpState.textInput;
    if (!val) {
      cmpState.error = "Choose or paste a reference build first.";
      ctx.rerender();
      return;
    }
    cmpState.loading = true;
    cmpState.error = "";
    ctx.rerender();
    try {
      const rep = await api.compareLoad(cmpState.source, val, undefined, cmpState.mode);
      const dpsRow = rep.vitalsDiff.find((r) => r.label.toLowerCase().includes("dps"));
      const ehpRow = rep.vitalsDiff.find((r) => r.label.toLowerCase().includes("ehp"));
      const mineAhead = (rep.skillsComparable === false ? true : dpsRow ? dpsRow.diff >= 0 : true) && (ehpRow ? ehpRow.diff >= 0 : true);
      playVerdict(mineAhead);
      ctx.onReport(rep);
      ctx.showToast(`Loaded comparison: ${rep.refMeta.name}`);
    } catch (e) {
      cmpState.error = (e as Error).message;
    } finally {
      cmpState.loading = false;
      ctx.rerender();
    }
  });

  document.getElementById("btn-cmp-guides")?.addEventListener("click", () => {
    ctx.onOpenGuides();
  });

  document.getElementById("btn-cmp-clear")?.addEventListener("click", async () => {
    await api.compareClear().catch(() => {});
    ctx.onReport(null);
    ctx.rerender();
  });

  document.getElementById("btn-cmp-tree-diff")?.addEventListener("click", () => {
    if (!ctx.report) return;
    ctx.onShowTreeDiff(ctx.report.treeDiff.onlyInMine, ctx.report.treeDiff.onlyInRef);
  });

  document.querySelectorAll<HTMLButtonElement>(".btn-cmp-test-item").forEach((el) => {
    el.addEventListener("click", () => {
      const diffs = ctx.report?.gearDiff.filter((g) => !g.same) || [];
      const row = diffs[Number(el.dataset.idx)];
      if (row && row.refRaw) {
        ctx.onTestTheirItem(row.slotName, row.refRaw);
      }
    });
  });
}
