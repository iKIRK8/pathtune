import { api } from "./api";
import { renderDamageSources } from "./damageSources";
import type { BuildSnapshot, CalcsOverview, CalcsRow, DamageSources, StatBreakdown } from "./types";

export interface CalcsViewCtx {
  snapshot: BuildSnapshot;
  rerender: () => void;
  overview: CalcsOverview | null;
  breakdown: StatBreakdown | null;
  loading: boolean;
  esc: (v: unknown) => string;
  fmtInt: (n: number | undefined) => string;
  onSelectStat: (stat: string) => void;
  onRefresh: () => void;
}

/** The answer belongs to one snapshot, so any change to the build asks again */
const damage = { of: null as BuildSnapshot | null, res: null as DamageSources | null, error: "" };
let tablesOpen = false;

function renderDamage(ctx: CalcsViewCtx): string {
  const mine = damage.of === ctx.snapshot;
  return `<section class="section-card" id="damage-sources">
      <h2><span>Where Does My Damage Come From?</span></h2>
      ${mine && damage.error ? `<p class="warn-strip">${ctx.esc(damage.error)}</p>` : mine && damage.res ? renderDamageSources(damage.res, ctx.esc, ctx.fmtInt) : `<p class="text-muted" role="status">Taking each part away to see what it does…</p>`}
    </section>`;
}

async function loadDamage(ctx: CalcsViewCtx): Promise<void> {
  const s = ctx.snapshot;
  if (damage.of === s) return;
  Object.assign(damage, { of: s, res: null, error: "" });
  try {
    const res = await api.damageSources();
    if (damage.of === s) damage.res = res;
  } catch (e) {
    if (damage.of === s) damage.error = (e as Error).message;
  }
  if (damage.of === s) ctx.rerender();
}

function fmtStatVal(v: number, fmt: "num" | "pct" | "dec2"): string {
  if (!Number.isFinite(v)) return "0";
  if (fmt === "pct") return `${v.toFixed(1)}%`;
  if (fmt === "dec2") return v.toFixed(2);
  return Math.round(v).toLocaleString("en-US");
}

function buildCurveSvg(
  title: string,
  subtitle: string,
  xLabel: string,
  markerX: number,
  xMin: number,
  xMax: number,
  yCap: number,
  fn: (x: number) => number,
  strokeColor: string,
  esc: (v: unknown) => string
): string {
  const W = 320;
  const H = 148;
  const padL = 38;
  const padR = 12;
  const padT = 14;
  const padB = 28;
  const pw = W - padL - padR;
  const ph = H - padT - padB;
  const steps = 28;
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const x = xMin + ((xMax - xMin) * i) / steps;
    const y = Math.max(0, Math.min(yCap, fn(x)));
    const sx = padL + ((x - xMin) / Math.max(1, xMax - xMin)) * pw;
    const sy = padT + ph - (y / Math.max(0.01, yCap)) * ph;
    pts.push(`${sx.toFixed(1)},${sy.toFixed(1)}`);
  }
  const mFrac = Math.max(0, Math.min(1, (markerX - xMin) / Math.max(1, xMax - xMin)));
  const mx = padL + mFrac * pw;
  const myVal = Math.max(0, Math.min(yCap, fn(markerX)));
  const my = padT + ph - (myVal / Math.max(0.01, yCap)) * ph;

  return `
    <figure class="card curve-card">
      <div class="curve-head">
        <strong>${esc(title)}</strong>
        <span class="muted small-label">${esc(subtitle)}</span>
      </div>
      <svg viewBox="0 0 ${W} ${H}" class="mitigation-svg" role="img" aria-label="${esc(title)}">
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + ph}" stroke="currentColor" stroke-opacity="0.22" />
        <line x1="${padL}" y1="${padT + ph}" x2="${padL + pw}" y2="${padT + ph}" stroke="currentColor" stroke-opacity="0.22" />
        <text x="${padL - 4}" y="${padT + 8}" text-anchor="end" font-size="9" fill="currentColor" opacity="0.65">${Math.round(yCap * 100)}%</text>
        <text x="${padL - 4}" y="${padT + ph}" text-anchor="end" font-size="9" fill="currentColor" opacity="0.65">0%</text>
        <text x="${padL + pw / 2}" y="${H - 6}" text-anchor="middle" font-size="9" fill="currentColor" opacity="0.68">${esc(xLabel)}</text>
        <polyline fill="none" stroke="${strokeColor}" stroke-width="2.2" points="${pts.join(" ")}" />
        <line x1="${mx.toFixed(1)}" y1="${padT}" x2="${mx.toFixed(1)}" y2="${padT + ph}" stroke="${strokeColor}" stroke-dasharray="3,3" stroke-opacity="0.65" />
        <circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="4" fill="${strokeColor}" />
        <text x="${Math.min(padL + pw - 2, mx + 5).toFixed(1)}" y="${Math.max(padT + 10, my - 4).toFixed(1)}" font-size="9.5" font-weight="600" fill="currentColor">${Math.round(myVal * 100)}%</text>
      </svg>
    </figure>
  `;
}

export function renderBreakdownContent(bd: StatBreakdown, esc: (v: unknown) => string, row?: CalcsRow): string {
  const { base, inc, more } = bd.sources;
  const renderBucket = (title: string, rows: typeof base, fmt: (v: number) => string) => `
    <div class="bd-bucket">
      <h4>${esc(title)} <span class="muted">(${rows.length})</span></h4>
      ${
        rows.length === 0
          ? `<p class="muted small-label">None</p>`
          : `<table class="data-table">
              <thead><tr><th>Source</th><th class="num">Value</th></tr></thead>
              <tbody>
                ${rows
                  .slice(0, 30)
                  .map(
                    (r) => `<tr><td>${esc(r.source || r.name)}</td><td class="num tabular">${fmt(r.value)}</td></tr>`
                  )
                  .join("")}
              </tbody>
            </table>`
      }
    </div>
  `;

  return `
    <div class="bd-header">
      <div>
        <h3>${esc(row?.label || bd.stat)} Breakdown</h3>
        <div class="bd-final tabular">${row?.text ? esc(row.text) : fmtStatVal(bd.value, row?.fmt || "num")}</div>
      </div>
    </div>
    ${
      bd.formulaLines.length > 0
        ? `<div class="bd-formula-box">
            <div class="small-label muted" style="margin-bottom:4px;">PoB 2 Calculation Steps</div>
            ${bd.formulaLines.map((l) => `<div class="mono-line">${esc(l)}</div>`).join("")}
          </div>`
        : ""
    }
    <div class="bd-buckets-grid">
      ${renderBucket("Base Sources", base, (v) => `${v >= 0 ? "+" : ""}${Math.round(v * 100) / 100}`)}
      ${renderBucket("% Increased / Reduced", inc, (v) => `${v >= 0 ? "+" : ""}${Math.round(v)}%`)}
      ${renderBucket("% More / Less", more, (v) => `${v >= 0 ? "+" : ""}${Math.round(v)}%`)}
    </div>
  `;
}

export function renderCalcsView(ctx: CalcsViewCtx): string {
  return `${renderDamage(ctx)}
    <details id="calcs-tables" ${tablesOpen ? "open" : ""}>
      <summary class="btn btn-sm">Show All Numbers</summary>
      ${renderTables(ctx)}
    </details>`;
}

function renderTables(ctx: CalcsViewCtx): string {
  const { overview, breakdown, loading, esc, fmtInt } = ctx;
  if (loading && !overview) {
    return `<section class="card"><p class="muted">Running full PoB 2 CALCS breakdown…</p></section>`;
  }
  if (!overview) {
    return `<section class="card"><p class="muted">Calcs data unavailable.</p><button type="button" id="btn-calcs-reload" class="btn btn-primary btn-sm">Load Calcs</button></section>`;
  }
  const { armour, evasion, deflection } = overview.mitigationCurves;

  return `
    <section class="panel-header-row">
      <div>
        <h2>Calculations &amp; Mitigation Curves</h2>
        <p class="muted">Click any stat below to inspect the exact PoB 2 formula &amp; <strong>Base &times; % Increased &times; % More</strong> sources.</p>
      </div>
      <button type="button" id="btn-calcs-reload" class="btn btn-sm">Recalculate</button>
    </section>

    <div class="calcs-curves-grid">
      ${buildCurveSvg(
        "Armour Physical Mitigation",
        `Armour: ${fmtInt(armour.armour)}`,
        `Enemy Hit Size (${Math.round(armour.refHit * 0.25)} – ${Math.round(armour.refHit * 4)})`,
        armour.refHit,
        Math.max(100, armour.refHit * 0.25),
        Math.max(2000, armour.refHit * 4),
        Math.max(0.1, armour.maxDR / 100),
        (hit) => Math.max(Math.min(armour.baseDR / 100 + armour.armour / (armour.armour + 10 * hit), armour.maxDR / 100) - armour.overwhelm / 100, 0),
        "#8b6318",
        esc
      )}
      ${buildCurveSvg(
        "Evasion Chance",
        `Evasion: ${fmtInt(evasion.evasion)}`,
        `Enemy Accuracy (${Math.round(evasion.configAccuracy * 0.2)} – ${Math.round(evasion.configAccuracy * 3)})`,
        evasion.configAccuracy,
        Math.max(50, evasion.configAccuracy * 0.2),
        Math.max(1000, evasion.configAccuracy * 3),
        Math.max(0.1, evasion.cap / 100),
        (acc) => 1 - Math.min(evasion.cap / 100, Math.max(0.05, 1 - (0.95 * evasion.evasion) / (evasion.evasion + 4 * acc))),
        "#1d6b47",
        esc
      )}
      ${buildCurveSvg(
        "Deflection Chance",
        `Deflection: ${fmtInt(deflection.deflection)}`,
        `Enemy Accuracy (${Math.round(deflection.configAccuracy * 0.2)} – ${Math.round(deflection.configAccuracy * 3)})`,
        deflection.configAccuracy,
        Math.max(50, deflection.configAccuracy * 0.2),
        Math.max(1000, deflection.configAccuracy * 3),
        Math.max(0.1, deflection.cap / 100),
        (acc) => Math.min(deflection.cap / 100, (1 - acc / (acc + deflection.deflection * 0.12)) * 1.5),
        "#1d7a8a",
        esc
      )}
    </div>

    <div class="calcs-layout">
      <div class="calcs-sections-grid">
        ${overview.sections
          .map(
            (sec) => `
          <article class="card">
            <h3>${esc(sec.title)}</h3>
            <table class="data-table">
              <tbody>
                ${sec.rows
                  .filter((row) => !row.hide)
                  .map(
                    (row) => `
                  <tr class="calcs-stat-row ${breakdown?.stat === row.stat ? "is-selected" : ""}" data-stat="${esc(row.stat)}" tabindex="0" role="button">
                    <td>${esc(row.label)}</td>
                    <td class="num tabular"><strong>${row.text ? esc(row.text) : fmtStatVal(row.value, row.fmt)}</strong></td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          </article>
        `
          )
          .join("")}
      </div>

      <aside class="card calcs-breakdown-card" id="calcs-inline-breakdown">
        ${
          breakdown
            ? renderBreakdownContent(breakdown, esc, overview.sections.flatMap((x) => x.rows).find((x) => x.stat === breakdown.stat))
            : `<p class="muted">Select any stat row to see its exact Base, % Increased, and % More breakdown from PoB 2.</p>`
        }
      </aside>
    </div>
  `;
}

export function bindCalcsView(ctx: CalcsViewCtx): void {
  void loadDamage(ctx);
  document.getElementById("calcs-tables")?.addEventListener("toggle", (e) => (tablesOpen = (e.currentTarget as HTMLDetailsElement).open));
  document.getElementById("btn-calcs-reload")?.addEventListener("click", () => ctx.onRefresh());
  document.querySelectorAll<HTMLElement>(".calcs-stat-row").forEach((el) => {
    const activate = () => {
      const stat = el.dataset.stat;
      if (stat) ctx.onSelectStat(stat);
    };
    el.addEventListener("click", activate);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activate();
      }
    });
  });
}

export async function loadStatBreakdown(stat: string): Promise<StatBreakdown> {
  return api.getStatBreakdown(stat);
}
