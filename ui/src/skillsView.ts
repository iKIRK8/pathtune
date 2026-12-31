import { api } from "./api";
import { gemTip } from "./gemTip";
import { playGemSocket } from "./sound";
import { kindHidden, toggleKind } from "./tips";
import type { BuildSnapshot, RankedGemsResponse, SkillGroup } from "./types";

export interface SkillsViewCtx {
  snapshot: BuildSnapshot;
  esc: (v: unknown) => string;
  fmtInt: (n: number | undefined) => string;
  fmtSignedPct: (n: number) => string;
  deltaClass: (n: number) => string;
  onSnapshot: (snap: BuildSnapshot) => Promise<void>;
  showToast: (msg: string) => void;
  rerender: () => void;
}

const uiState: {
  showNewGroup: boolean;
  showPaste: boolean;
  pendingDeleteGroup: number | null;
  renamingGroup: number | null;
  picker: {
    groupIndex: number;
    mode: "support" | "active";
    replaceGemIndex: number | null;
    search: string;
    showAll: boolean;
    loading: boolean;
    result: RankedGemsResponse | null;
    error: string;
  } | null;
  minionOptions: Record<string, { loading: boolean; list: Array<{ id: string; name: string }> }>;
} = {
  showNewGroup: false,
  showPaste: false,
  pendingDeleteGroup: null,
  renamingGroup: null,
  picker: null,
  minionOptions: {},
};

function getGearSlots(wsCount: number): string[] {
  const slots = [
    "",
    "Weapon 1",
    "Weapon 2",
    "Weapon 1 Swap",
    "Weapon 2 Swap",
  ];
  if (wsCount >= 3) {
    slots.push("Weapon 1 Set 3", "Weapon 2 Set 3");
  }
  slots.push("Helmet", "Body Armour", "Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Belt");
  return slots;
}

function renderInlineGemPicker(ctx: SkillsViewCtx): string {
  const { esc, fmtSignedPct, deltaClass } = ctx;
  const p = uiState.picker;
  if (!p) return "";
  const isAutoSwap = Boolean(!p.replaceGemIndex && p.result?.actionMode === "swap" && p.result?.replaceGemName);
  const checkedTxt = p.result
    ? p.mode === "support"
      ? `Checked ${p.result.checkedCount ?? p.result.totalCompatible} of ${p.result.totalCompatible} compatible supports`
      : `${p.result.totalCompatible} skill gem${p.result.totalCompatible === 1 ? "" : "s"}${!p.showAll && p.result.hiddenCount ? ` (${p.result.hiddenCount} hidden non-player)` : ""}`
    : "";
  return `
    <div class="card picker-drawer inline-gem-picker" id="gem-picker-panel">
      <div class="panel-header-row" style="margin-bottom:8px;">
        <div>
          <strong>${p.replaceGemIndex ? `Replace Gem #${p.replaceGemIndex}` : isAutoSwap ? `Swap Weakest Support (${esc(p.result?.replaceGemName)})` : p.mode === "support" ? "Add DPS-Ranked Support Gem" : "Add Active Skill Gem"}</strong>
          <span class="muted"> &middot; Group #${p.groupIndex}${checkedTxt ? ` &middot; ${esc(checkedTxt)}` : ""}</span>
        </div>
        <button type="button" id="btn-picker-close" class="btn btn-xs">Close</button>
      </div>
      ${
        isAutoSwap && p.result?.replaceGemName
          ? `<div class="small-label muted" style="margin-bottom:6px;">Group has all 5 support sockets filled. Each score below shows the real net change from replacing <strong>${esc(p.result.replaceGemName)}</strong>.</div>`
          : ""
      }
      <div class="btn-row" style="margin-bottom:8px;flex-wrap:wrap;">
        <input id="gem-picker-search" type="search" value="${esc(p.search)}" placeholder="Type to filter, for example cr" aria-label="Filter gems by name" class="field-input field-xs" style="flex:1;min-width:180px;" />
        <button type="button" id="btn-picker-mode" class="btn btn-xs">${p.mode === "support" ? "Switch to Active" : "Switch to Supports"}</button>
        ${
          p.mode === "active"
            ? `<label class="checkbox-inline" style="font-size:11.5px;"><input type="checkbox" id="chk-picker-show-all" ${p.showAll ? "checked" : ""} /> Show all skills (incl. item/triggered)</label>`
            : ""
        }
      </div>
      ${
        p.loading
          ? `<p class="muted small-label" style="margin:4px 0;">Scoring every compatible gem…</p>`
          : p.error
            ? `<p class="warn-strip">${esc(p.error)}</p>`
            : !p.result || p.result.gems.length === 0
              ? `<p class="muted small-label" style="margin:4px 0;">No matching gems found.</p>`
              : `
              <div class="table-wrap" style="max-height:260px;overflow:auto;">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Gem</th>
                      <th class="num">DPS &Delta;</th>
                      <th class="num">eHP &Delta;</th>
                      <th class="num">Spirit &Delta;</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody id="gem-picker-rows">
                    ${p.result.gems
                      .map(
                        (g) => `
                      <tr data-gem-row="${esc(g.name.toLowerCase())}">
                        <td class="tabular muted">${g.rank}</td>
                        <td>
                          <strong${gemTip(g.gemId, esc)}>${esc(g.name)}</strong>
                          ${g.alreadyIn === "same_group" ? `<span class="badge badge-warn">In group</span>` : g.alreadyIn === "other_group" ? `<span class="badge badge-warn">Already in build</span>` : ""}
                          ${g.needs?.length ? `<div class="plan-detail text-caution">${g.needs.map((n) => esc(n.text)).join(" ")}</div>` : ""}
                        </td>
                        <td class="num tabular ${deltaClass(g.dpsPct)}">${p.mode === "support" ? `${fmtSignedPct(g.dpsPct)}` : "—"}</td>
                        <td class="num tabular ${deltaClass(g.ehpDiff)}">${p.mode === "support" ? `${Math.round(g.ehpDiff)}` : "—"}</td>
                        <td class="num tabular ${g.spiritDelta < 0 ? "text-neg" : ""}">${g.spiritDelta !== 0 ? Math.round(g.spiritDelta) : "0"}</td>
                        <td>
                          <button type="button" class="btn btn-xs btn-primary btn-pick-gem" data-gem-name="${esc(g.name)}" data-gem-id="${esc(g.gemId)}" data-replace-idx="${g.replaceGemIndex ?? p.replaceGemIndex ?? ""}">
                            ${p.replaceGemIndex ? "Replace" : g.actionMode === "swap" && g.replaceGemName ? `Swap (${esc(g.replaceGemName)})` : "Add"}
                          </button>
                        </td>
                      </tr>
                    `
                      )
                      .join("")}
                  </tbody>
                </table>
              </div>
              <p id="gem-picker-none" class="muted small-label" role="status" style="margin:4px 0;" hidden>No gem that fits here has that in its name.</p>
            `
      }
    </div>
  `;
}

const manaBack = (regen: number, leech: number) =>
  leech > 0.05 ? `${(regen + leech).toFixed(1)}/s back: ${regen.toFixed(1)} regen + ${leech.toFixed(1)} leech while hitting` : `${regen.toFixed(1)}/s regen`;

export function renderSkillsView(ctx: SkillsViewCtx): string {
  const { snapshot: s, esc, fmtInt } = ctx;
  const fullDps = s.skills.fullDPS ?? 0;
  const fullCount = s.skills.fullDPSGroupCount ?? 0;
  const advisories = kindHidden("levels") ? [] : s.skills.advisories || [];

  return `
    <section class="panel-header-row">
      <div>
        <h2>Skills &amp; Spirit Manager</h2>
        <p class="muted">
          Spirit Free: <strong class="tabular">${fmtInt(s.vitals.SpiritUnreserved)}</strong> / ${fmtInt(s.vitals.Spirit)}
          &middot; Mana Cost: <strong class="tabular">${fmtInt(s.vitals.ManaCost || 0)}</strong> (${(s.vitals.ManaPerSecondCost || 0).toFixed(1)}/s spent, ${manaBack(s.vitals.ManaRegenRecovery || 0, s.vitals.ManaLeechGainRate || 0)})
          ${fullCount > 0 ? ` &middot; Combo Full DPS (${fullCount} skills): <strong class="tabular text-pos">${fmtInt(fullDps)}</strong>` : ""}
        </p>
      </div>
      <div class="btn-row">
        <button type="button" id="btn-sk-new-group" class="btn btn-sm">+ New Skill Group</button>
        <button type="button" id="btn-sk-bulk-2020" class="btn btn-sm" title="Set all gems to Lv20 / Q20">All Lv20/Q20</button>
        <button type="button" id="btn-sk-toggle-paste" class="btn btn-sm">+ Paste Group</button>
      </div>
    </section>

    ${
      advisories.length > 0
        ? `
      <div class="card gem-advisor-banner" style="margin-bottom:12px;">
        <div class="panel-header-row" style="margin-bottom:4px;">
          <strong>Gem Level-Up &amp; Mana Safety Advisor (${advisories.length} under-leveled gem${advisories.length === 1 ? "" : "s"} for Lv ${s.meta.level})</strong>
          <button type="button" id="btn-hide-levels" class="btn btn-xs" title="You can bring these back on the Overview page">Hide Level Tips</button>
        </div>
        <div class="stack-gap" style="gap:6px;">
          ${advisories
            .slice(0, 4)
            .map(
              (adv) => `
            <div class="gem-advisor-row">
              <div>
                <strong>${esc(adv.gemName)}</strong> <span class="muted">(Lv ${adv.currentLevel} &rarr; Lv ${adv.charMaxLevel})</span>
                ${adv.dpsGainPct > 0.05 ? `<span class="badge badge-ok">+${adv.dpsGainPct.toFixed(1)}% DPS</span>` : ""}
                ${adv.manaWarning ? `<span class="badge badge-caution">${esc(adv.manaWarning)}</span>` : ""}
                ${adv.attrBlocker ? `<span class="badge badge-warn">${esc(adv.attrBlocker)}</span>` : ""}
              </div>
              ${
                adv.safeMaxLevel > adv.currentLevel
                  ? `<button type="button" class="btn btn-xs btn-primary btn-sk-level-safe" data-group="${adv.groupIndex}" data-gem="${adv.gemIndex}" data-target-lvl="${adv.safeMaxLevel}">Level to Lv ${adv.safeMaxLevel}</button>`
                  : `<span class="small-label text-caution">Blocked by attributes</span>`
              }
            </div>`
            )
            .join("")}
        </div>
      </div>
    `
        : ""
    }

    ${
      uiState.showNewGroup
        ? `
      <form id="sk-new-group-form" class="card inline-form-bar" style="margin-bottom:12px;">
        <input id="sk-new-label" type="text" placeholder="Group label (e.g. Bossing Setup)" class="field-input" required />
        <label class="checkbox-inline"><input id="sk-new-fulldps" type="checkbox" /> Include in Full DPS</label>
        <button type="submit" class="btn btn-primary btn-sm">Create</button>
        <button type="button" id="btn-sk-new-cancel" class="btn btn-sm">Cancel</button>
      </form>
    `
        : ""
    }

    ${
      uiState.showPaste
        ? `
      <div class="card" style="margin-bottom:12px;">
        <label class="field-label" for="sk-paste-text">Paste PoB 2 Skill Group text</label>
        <textarea id="sk-paste-text" rows="4" class="field-textarea" placeholder="Paste socket group copied from PoB 2..."></textarea>
        <div class="btn-row" style="margin-top:8px;">
          <button type="button" id="btn-sk-paste-apply" class="btn btn-primary btn-sm">Import Group</button>
          <button type="button" id="btn-sk-paste-cancel" class="btn btn-sm">Cancel</button>
        </div>
      </div>
    `
        : ""
    }

    <div class="stack-gap">
      ${
        s.skills.groups.length === 0
          ? `<div class="card"><p class="muted" style="margin:0">No skill groups yet. Click <strong>+ New Skill Group</strong> above or import a build to manage active and support gems.</p></div>`
          : s.skills.groups.map((grp) => renderGroupCard(grp, s.skills.mainSocketGroup, s.skills.groups.length, ctx)).join("")
      }
    </div>
  `;
}

function renderGroupCard(grp: SkillGroup, mainIdx: number, totalGroups: number, ctx: SkillsViewCtx): string {
  const { snapshot: s, esc } = ctx;
  const isMain = grp.index === mainIdx;
  const activeContexts = grp.activeContext || [];
  const primaryCtx = activeContexts[0];
  const isRenaming = uiState.renamingGroup === grp.index;
  const isConfirmDel = uiState.pendingDeleteGroup === grp.index;
  const wsCount = s.meta.weaponSetCount ?? 2;
  const gearSlots = getGearSlots(wsCount);
  const p = uiState.picker;
  const showAddPickerHere = Boolean(p && p.groupIndex === grp.index && !p.replaceGemIndex);

  return `
    <article class="card skill-group-card ${isMain ? "is-main" : ""}" data-group-index="${grp.index}">
      <div class="skill-group-head">
        <div class="skill-group-title-row">
          <label class="checkbox-inline" title="Enable/Disable skill group">
            <input type="checkbox" class="sk-toggle-group" data-group="${grp.index}" ${grp.enabled ? "checked" : ""} />
          </label>
          ${
            isRenaming
              ? `
            <form class="sk-rename-form inline-form-bar" data-group="${grp.index}">
              <input type="text" class="field-input field-xs sk-rename-input" value="${esc(grp.label || grp.gems[0]?.name || "")}" />
              <button type="submit" class="btn btn-xs btn-primary">Save</button>
              <button type="button" class="btn btn-xs btn-sk-rename-cancel">Cancel</button>
            </form>
          `
              : `
            <span class="chain-ch-tag">CH ${String(grp.index).padStart(2, "0")}</span>
            <strong>${esc(grp.displayName || grp.label || grp.gems.find((g) => !g.isSupport)?.name || `Skill Group #${grp.index}`)}</strong>
          `
          }
          ${isMain ? `<span class="badge badge-accent">Main</span>` : `<button type="button" class="btn btn-xs btn-sk-set-main" data-group="${grp.index}">Set Main</button>`}
          <label class="checkbox-inline" title="Include this skill group in Combo Full DPS">
            <input type="checkbox" class="sk-toggle-fulldps" data-group="${grp.index}" ${grp.includeInFullDPS ? "checked" : ""} />
            <span class="small-label">Full DPS</span>
          </label>
          <label class="inline-mini" title="Number of active instances (totems/minions/combo count)">
            <span class="small-label muted">Count</span>
            <input type="number" min="1" max="50" value="${grp.groupCount || 1}" class="field-num sk-group-count" data-group="${grp.index}" />
          </label>
          <select class="field-select field-xs sk-group-wset" data-group="${grp.index}" aria-label="Skill Weapon Set">
            <option value="0" ${(grp.weaponSet ?? 0) === 0 ? "selected" : ""}>All Weapon Sets</option>
            <option value="1" ${grp.weaponSet === 1 ? "selected" : ""}>Weapon Set I</option>
            <option value="2" ${grp.weaponSet === 2 ? "selected" : ""}>Weapon Set II</option>
            ${wsCount >= 3 ? `<option value="3" ${grp.weaponSet === 3 ? "selected" : ""}>Weapon Set III</option>` : ""}
          </select>
          <select class="field-select field-xs sk-group-slot" data-group="${grp.index}" aria-label="Bound gear slot">
            ${gearSlots.map((sl) => `<option value="${esc(sl)}" ${grp.slot === sl ? "selected" : ""}>${sl || "Unbound"}</option>`).join("")}
          </select>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-xs btn-sk-add-active" data-group="${grp.index}">+ Active</button>
          <button type="button" class="btn btn-xs btn-sk-add-support" data-group="${grp.index}">+ Support</button>
          <button type="button" class="btn btn-xs btn-sk-rename" data-group="${grp.index}">Rename</button>
          <button type="button" class="btn btn-xs btn-sk-move" data-from="${grp.index}" data-to="${grp.index - 1}" ${grp.index <= 1 ? "disabled" : ""} aria-label="Move up">&uarr;</button>
          <button type="button" class="btn btn-xs btn-sk-move" data-from="${grp.index}" data-to="${grp.index + 1}" ${grp.index >= totalGroups ? "disabled" : ""} aria-label="Move down">&darr;</button>
          ${
            isConfirmDel
              ? `<button type="button" class="btn btn-xs btn-danger btn-sk-del-confirm" data-group="${grp.index}">Confirm?</button>
                 <button type="button" class="btn btn-xs btn-sk-del-cancel">No</button>`
              : `<button type="button" class="btn btn-xs btn-ghost btn-sk-del" data-group="${grp.index}">Delete</button>`
          }
        </div>
      </div>

      ${
        primaryCtx && (primaryCtx.parts.length > 0 || primaryCtx.statSets.length > 1 || primaryCtx.hasMinions)
          ? `
        <div class="skill-context-bar">
          ${
            primaryCtx.statSets.length > 1
              ? `<label class="inline-mini"><span class="muted">Stat Set</span>
                  <select class="field-select field-xs sk-ctx-statset" data-group="${grp.index}" data-gem="${primaryCtx.gemIndex}">
                    ${primaryCtx.statSets.map((st) => `<option value="${st.index}" ${st.index === primaryCtx.selectedStatSet ? "selected" : ""}>${esc(st.label)}</option>`).join("")}
                  </select>
                </label>`
              : ""
          }
          ${
            primaryCtx.parts.length > 0
              ? `<label class="inline-mini"><span class="muted">Part</span>
                  <select class="field-select field-xs sk-ctx-part" data-group="${grp.index}" data-gem="${primaryCtx.gemIndex}">
                    ${primaryCtx.parts.map((pt) => `<option value="${pt.index}" ${pt.index === primaryCtx.selectedPart ? "selected" : ""}>${esc(pt.name)}</option>`).join("")}
                  </select>
                </label>`
              : ""
          }
          ${
            primaryCtx.hasMinions
              ? (() => {
                  const key = `${grp.index}:${primaryCtx.gemIndex}`;
                  const cache = uiState.minionOptions[key];
                  return `<label class="inline-mini"><span class="muted">Minion / Spectre</span>
                    ${
                      cache && cache.list.length > 0
                        ? `<select class="field-select field-xs sk-ctx-minion" data-group="${grp.index}" data-gem="${primaryCtx.gemIndex}">
                            ${cache.list.map((m) => `<option value="${esc(m.id)}" ${m.id === primaryCtx.minionName ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
                           </select>`
                        : `<button type="button" class="btn btn-xs btn-sk-load-minions" data-group="${grp.index}" data-gem="${primaryCtx.gemIndex}">${primaryCtx.minionName ? esc(primaryCtx.minionName) + " (Change)" : "Pick Minion…"}</button>`
                    }
                  </label>`;
                })()
              : ""
          }
        </div>
      `
          : ""
      }

      ${
        grp.gems.length > 0
          ? `<div class="signal-chain" aria-label="Signal chain for ${esc(grp.displayName || grp.label || `Group ${grp.index}`)}">
              ${grp.gems
                .map(
                  (gm, i) => `${
                    i > 0 ? `<span class="chain-wire${gm.enabled && grp.enabled ? " is-live" : ""}" aria-hidden="true"></span>` : ""
                  }<span class="chain-node ${gm.isSupport ? "is-support" : "is-active"}${gm.enabled && grp.enabled ? "" : " is-off"}"${gemTip(gm.gemId, esc)}>
                    <span class="chain-pip" aria-hidden="true"></span>
                    <span class="chain-name">${esc(gm.name)}</span>
                    <span class="chain-slot">${gm.isSupport ? `S${i}` : "IN"}</span>
                  </span>`
                )
                .join("")}
            </div>`
          : ""
      }

      ${showAddPickerHere ? `<div style="margin-bottom:10px;">${renderInlineGemPicker(ctx)}</div>` : ""}

      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th style="width:32px;">On</th>
              <th>Gem</th>
              <th>Type</th>
              <th class="num">Level</th>
              <th class="num">Quality</th>
              <th class="num">Spirit</th>
              <th style="width:130px;">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${
              grp.gems.length === 0
                ? `<tr><td colspan="7" class="muted">No gems yet — click "+ Active" or "+ Support" above.</td></tr>`
                : grp.gems
                    .map((gm) => {
                      const adv = gm.advisory;
                      const showReplaceHere = Boolean(p && p.groupIndex === grp.index && p.replaceGemIndex === gm.index);
                      return `
                  <tr>
                    <td><input type="checkbox" class="sk-toggle-gem" data-group="${grp.index}" data-gem="${gm.index}" ${gm.enabled ? "checked" : ""} /></td>
                    <td>
                      <strong${gemTip(gm.gemId, esc)}>${esc(gm.name)}</strong>
                      ${
                        adv
                          ? `<div class="gem-inline-advisory">
                              <span class="small-label ${adv.attrBlocker ? "text-neg" : adv.manaWarning ? "text-caution" : "text-pos"}">
                                Up to Lv ${adv.charMaxLevel}${adv.dpsGainPct > 0.05 ? ` (+${adv.dpsGainPct.toFixed(1)}% DPS)` : ""}${adv.manaWarning ? ` · ${esc(adv.manaWarning)}` : ""}${adv.attrBlocker ? ` · ${esc(adv.attrBlocker)}` : ""}
                              </span>
                              ${
                                adv.safeMaxLevel > adv.currentLevel
                                  ? `<button type="button" class="btn btn-xs btn-sk-level-safe" data-group="${grp.index}" data-gem="${gm.index}" data-target-lvl="${adv.safeMaxLevel}">Lv ${adv.safeMaxLevel}</button>`
                                  : ""
                              }
                            </div>`
                          : ""
                      }
                    </td>
                    <td><span class="badge ${gm.isSupport ? "badge-muted" : "badge-accent"}">${gm.isSupport ? "Support" : "Active"}</span>${gm.retired ? ` <span class="badge badge-warn">No Longer in the Game</span>` : ""}</td>
                    <td class="num"><input type="number" min="1" max="30" value="${gm.level}" class="field-num sk-gem-lvl" data-group="${grp.index}" data-gem="${gm.index}" /></td>
                    <td class="num"><input type="number" min="0" max="23" value="${gm.quality}" class="field-num sk-gem-qual" data-group="${grp.index}" data-gem="${gm.index}" /></td>
                    <td class="num tabular">${gm.spiritCost > 0 ? gm.spiritCost : "—"}</td>
                    <td>
                      <button type="button" class="btn btn-xs ${showReplaceHere ? "btn-primary" : ""} btn-sk-replace-gem" data-group="${grp.index}" data-gem="${gm.index}" data-mode="${gm.isSupport ? "support" : "active"}">${showReplaceHere ? "Replacing…" : "Replace"}</button>
                      <button type="button" class="btn btn-xs btn-sk-rm-gem" data-group="${grp.index}" data-gem="${gm.index}" aria-label="Remove gem">&times;</button>
                    </td>
                  </tr>
                  ${showReplaceHere ? `<tr class="inline-picker-row"><td colspan="7" style="padding:8px 0;">${renderInlineGemPicker(ctx)}</td></tr>` : ""}
                `;
                    })
                    .join("")
            }
          </tbody>
        </table>
      </div>
    </article>
  `;
}

async function runGemPicker(ctx: SkillsViewCtx): Promise<void> {
  if (!uiState.picker) return;
  uiState.picker.loading = true;
  uiState.picker.error = "";
  ctx.rerender();
  try {
    const res = await api.listGemsRanked({
      groupIndex: uiState.picker.groupIndex,
      mode: uiState.picker.mode,
      showAll: uiState.picker.showAll,
      replaceGemIndex: uiState.picker.replaceGemIndex ?? undefined,
      limit: 1000,
    });
    if (uiState.picker) {
      uiState.picker.result = res;
    }
  } catch (e) {
    if (uiState.picker) uiState.picker.error = (e as Error).message;
  } finally {
    if (uiState.picker) uiState.picker.loading = false;
    ctx.rerender();
    document.getElementById("gem-picker-search")?.focus({ preventScroll: true });
  }
}

/** Names that start with the text come first, then words that start with it, then the rest. Each part keeps its rank order. */
export function gemMatch(name: string, text: string): number {
  const q = text.trim().toLowerCase();
  const n = name.toLowerCase();
  if (!q || n.startsWith(q)) return 0;
  if (n.includes(` ${q}`)) return 1;
  return n.includes(q) ? 2 : -1;
}

function filterGemRows(text: string): void {
  const list = document.getElementById("gem-picker-rows");
  if (!list) return;
  const rows = [...list.querySelectorAll<HTMLTableRowElement>("tr")].map((row) => ({ row, m: gemMatch(row.dataset.gemRow || "", text), rank: Number(row.cells[0].textContent) }));
  rows.sort((a, b) => a.m - b.m || a.rank - b.rank);
  for (const { row, m } of rows) {
    row.hidden = m < 0;
    list.append(row);
  }
  const none = document.getElementById("gem-picker-none");
  if (none) none.hidden = rows.some((r) => r.m >= 0);
}

export function bindSkillsView(ctx: SkillsViewCtx): void {
  const safeAction = async (params: Record<string, unknown>, msg?: string) => {
    try {
      const snap = await api.skillAction(params);
      await ctx.onSnapshot(snap);
      if (msg) ctx.showToast(msg);
    } catch (e) {
      ctx.showToast((e as Error).message);
    }
  };

  document.getElementById("btn-hide-levels")?.addEventListener("click", () => {
    toggleKind("levels");
    ctx.showToast("Gem level tips are hidden. Bring them back on the Overview page.");
    ctx.rerender();
  });
  document.getElementById("btn-sk-new-group")?.addEventListener("click", () => {
    uiState.showNewGroup = !uiState.showNewGroup;
    ctx.rerender();
  });
  document.getElementById("btn-sk-new-cancel")?.addEventListener("click", () => {
    uiState.showNewGroup = false;
    ctx.rerender();
  });
  document.getElementById("sk-new-group-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const label = (document.getElementById("sk-new-label") as HTMLInputElement)?.value.trim() || "New Skill Group";
    const includeInFullDPS = (document.getElementById("sk-new-fulldps") as HTMLInputElement)?.checked || false;
    uiState.showNewGroup = false;
    await safeAction({ op: "create_group", label, includeInFullDPS }, `Created "${label}"`);
  });

  document.getElementById("btn-sk-bulk-2020")?.addEventListener("click", () => {
    safeAction({ op: "bulk_gem_level_quality", level: 20, quality: 20 }, "Updated all gems to Lv20 / Q20");
  });
  document.getElementById("btn-sk-toggle-paste")?.addEventListener("click", () => {
    uiState.showPaste = !uiState.showPaste;
    ctx.rerender();
  });
  document.getElementById("btn-sk-paste-cancel")?.addEventListener("click", () => {
    uiState.showPaste = false;
    ctx.rerender();
  });
  document.getElementById("btn-sk-paste-apply")?.addEventListener("click", async () => {
    const text = (document.getElementById("sk-paste-text") as HTMLTextAreaElement)?.value.trim() || "";
    if (!text) return;
    uiState.showPaste = false;
    await safeAction({ op: "paste_group", text }, "Imported skill group");
  });

  // Group actions
  document.querySelectorAll<HTMLInputElement>(".sk-toggle-group").forEach((el) => {
    el.addEventListener("change", () =>
      safeAction({ op: "toggle_group", groupIndex: Number(el.dataset.group), enabled: el.checked })
    );
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-set-main").forEach((el) => {
    el.addEventListener("click", () =>
      safeAction({ op: "select_main", groupIndex: Number(el.dataset.group) }, "Updated main skill")
    );
  });
  document.querySelectorAll<HTMLInputElement>(".sk-toggle-fulldps").forEach((el) => {
    el.addEventListener("change", () =>
      safeAction({ op: "set_include_full_dps", groupIndex: Number(el.dataset.group), includeInFullDPS: el.checked })
    );
  });
  document.querySelectorAll<HTMLInputElement>(".sk-group-count").forEach((el) => {
    el.addEventListener("change", () =>
      safeAction({ op: "set_group_count", groupIndex: Number(el.dataset.group), groupCount: Number(el.value) || 1 })
    );
  });
  document.querySelectorAll<HTMLSelectElement>(".sk-group-wset").forEach((el) => {
    el.addEventListener("change", () =>
      safeAction(
        { op: "set_group_weapon_set", groupIndex: Number(el.dataset.group), weaponSet: Number(el.value) },
        "Updated skill weapon set"
      )
    );
  });
  document.querySelectorAll<HTMLSelectElement>(".sk-group-slot").forEach((el) => {
    el.addEventListener("change", () =>
      safeAction({ op: "set_group_slot", groupIndex: Number(el.dataset.group), slot: el.value })
    );
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-move").forEach((el) => {
    el.addEventListener("click", () =>
      safeAction({ op: "reorder_group", fromIndex: Number(el.dataset.from), toIndex: Number(el.dataset.to) })
    );
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-rename").forEach((el) => {
    el.addEventListener("click", () => {
      uiState.renamingGroup = Number(el.dataset.group);
      ctx.rerender();
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-rename-cancel").forEach((el) => {
    el.addEventListener("click", () => {
      uiState.renamingGroup = null;
      ctx.rerender();
    });
  });
  document.querySelectorAll<HTMLFormElement>(".sk-rename-form").forEach((form) => {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const label = (form.querySelector(".sk-rename-input") as HTMLInputElement)?.value.trim() || "";
      uiState.renamingGroup = null;
      await safeAction({ op: "rename_group", groupIndex: Number(form.dataset.group), label });
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-del").forEach((el) => {
    el.addEventListener("click", () => {
      uiState.pendingDeleteGroup = Number(el.dataset.group);
      ctx.rerender();
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-del-cancel").forEach((el) => {
    el.addEventListener("click", () => {
      uiState.pendingDeleteGroup = null;
      ctx.rerender();
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-del-confirm").forEach((el) => {
    el.addEventListener("click", async () => {
      uiState.pendingDeleteGroup = null;
      await safeAction({ op: "delete_group", groupIndex: Number(el.dataset.group) }, "Deleted skill group");
    });
  });

  // Gem CRUD & context
  document.querySelectorAll<HTMLInputElement>(".sk-toggle-gem").forEach((el) => {
    el.addEventListener("change", () =>
      safeAction({ op: "toggle_gem", groupIndex: Number(el.dataset.group), gemIndex: Number(el.dataset.gem), enabled: el.checked })
    );
  });
  document.querySelectorAll<HTMLInputElement>(".sk-gem-lvl").forEach((el) => {
    el.addEventListener("change", () => {
      playGemSocket();
      void safeAction({ op: "set_gem_stats", groupIndex: Number(el.dataset.group), gemIndex: Number(el.dataset.gem), level: Number(el.value) || 1 });
    });
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-level-safe").forEach((el) => {
    el.addEventListener("click", () => {
      const targetLvl = Number(el.dataset.targetLvl) || 1;
      playGemSocket();
      void safeAction(
        { op: "set_gem_stats", groupIndex: Number(el.dataset.group), gemIndex: Number(el.dataset.gem), level: targetLvl },
        `Leveled gem to Lv ${targetLvl}`
      );
    });
  });
  document.querySelectorAll<HTMLInputElement>(".sk-gem-qual").forEach((el) => {
    el.addEventListener("change", () =>
      safeAction({ op: "set_gem_stats", groupIndex: Number(el.dataset.group), gemIndex: Number(el.dataset.gem), quality: Number(el.value) || 0 })
    );
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-rm-gem").forEach((el) => {
    el.addEventListener("click", () =>
      safeAction({ op: "remove_gem", groupIndex: Number(el.dataset.group), gemIndex: Number(el.dataset.gem) }, "Removed gem")
    );
  });
  document.querySelectorAll<HTMLSelectElement>(".sk-ctx-statset").forEach((el) => {
    el.addEventListener("change", () =>
      safeAction({ op: "set_main_skill_context", groupIndex: Number(el.dataset.group), gemIndex: Number(el.dataset.gem), statSetIndex: Number(el.value) })
    );
  });
  document.querySelectorAll<HTMLSelectElement>(".sk-ctx-part").forEach((el) => {
    el.addEventListener("change", () =>
      safeAction({ op: "set_main_skill_context", groupIndex: Number(el.dataset.group), gemIndex: Number(el.dataset.gem), skillPart: Number(el.value) })
    );
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-load-minions").forEach((el) => {
    el.addEventListener("click", async () => {
      const gi = Number(el.dataset.group);
      const mi = Number(el.dataset.gem);
      const key = `${gi}:${mi}`;
      try {
        const res = await api.skillAction({ op: "list_minions", groupIndex: gi, gemIndex: mi }) as any;
        uiState.minionOptions[key] = { loading: false, list: res?.minions || [] };
        ctx.rerender();
      } catch (e) {
        ctx.showToast((e as Error).message);
      }
    });
  });
  document.querySelectorAll<HTMLSelectElement>(".sk-ctx-minion").forEach((el) => {
    el.addEventListener("change", () =>
      safeAction({ op: "set_minion", groupIndex: Number(el.dataset.group), gemIndex: Number(el.dataset.gem), minionId: el.value })
    );
  });

  // Gem picker open/filter/pick
  const openPicker = (groupIndex: number, mode: "support" | "active", replaceGemIndex: number | null = null) => {
    if (
      uiState.picker &&
      uiState.picker.groupIndex === groupIndex &&
      uiState.picker.replaceGemIndex === replaceGemIndex &&
      uiState.picker.mode === mode
    ) {
      uiState.picker = null;
      ctx.rerender();
      return;
    }
    uiState.picker = { groupIndex, mode, replaceGemIndex, search: "", showAll: false, loading: true, result: null, error: "" };
    void runGemPicker(ctx);
  };
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-add-support").forEach((el) => {
    el.addEventListener("click", () => openPicker(Number(el.dataset.group), "support"));
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-add-active").forEach((el) => {
    el.addEventListener("click", () => openPicker(Number(el.dataset.group), "active"));
  });
  document.querySelectorAll<HTMLButtonElement>(".btn-sk-replace-gem").forEach((el) => {
    el.addEventListener("click", () =>
      openPicker(Number(el.dataset.group), (el.dataset.mode as "support" | "active") || "support", Number(el.dataset.gem))
    );
  });
  document.getElementById("btn-picker-close")?.addEventListener("click", () => {
    uiState.picker = null;
    ctx.rerender();
  });
  document.getElementById("btn-picker-mode")?.addEventListener("click", () => {
    if (!uiState.picker) return;
    uiState.picker.mode = uiState.picker.mode === "support" ? "active" : "support";
    void runGemPicker(ctx);
  });
  document.getElementById("chk-picker-show-all")?.addEventListener("change", (e) => {
    if (!uiState.picker) return;
    uiState.picker.showAll = (e.target as HTMLInputElement).checked;
    void runGemPicker(ctx);
  });
  document.getElementById("gem-picker-search")?.addEventListener("input", (e) => {
    if (!uiState.picker) return;
    uiState.picker.search = (e.target as HTMLInputElement).value;
    filterGemRows(uiState.picker.search);
  });
  if (uiState.picker?.search) filterGemRows(uiState.picker.search);
  document.querySelectorAll<HTMLButtonElement>(".btn-pick-gem").forEach((el) => {
    el.addEventListener("click", async () => {
      if (!uiState.picker) return;
      const p = uiState.picker;
      const gemName = el.dataset.gemName || "";
      const gemId = el.dataset.gemId || "";
      const repIdxRaw = el.dataset.replaceIdx || "";
      const repIdx = repIdxRaw ? Number(repIdxRaw) : p.replaceGemIndex;
      uiState.picker = null;
      playGemSocket();
      if (repIdx && repIdx >= 1) {
        await safeAction(
          { op: "replace_gem", groupIndex: p.groupIndex, gemIndex: repIdx, gemName, gemId },
          `Replaced with ${gemName}`
        );
      } else {
        await safeAction({ op: "add_gem", groupIndex: p.groupIndex, gemName, gemId }, `Added ${gemName}`);
      }
    });
  });
}
