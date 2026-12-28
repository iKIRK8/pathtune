import { api } from "./api";
import type { BuildSnapshot, GuideEntry, GuidesState } from "./types";

export interface GuidesModalCtx {
  snapshot: BuildSnapshot;
  guidesState: GuidesState | null;
  esc: (v: unknown) => string;
  onGuidesState: (gs: GuidesState) => void;
  onCompareGuide: (entry: GuideEntry) => Promise<void>;
  onOpenGuideCopy: (entry: GuideEntry) => Promise<void>;
  showToast: (msg: string) => void;
  rerender: () => void;
}

const gmState = {
  filterMode: "match" as "match" | "all" | "pinned",
  currentPatchOnly: true,
  classFilter: "All",
  pinUrl: "",
  pinTitle: "",
  pinning: false,
  refreshing: false,
  error: "",
};

function matchesCurrentChar(g: GuideEntry, snap: BuildSnapshot): boolean {
  const myClass = (snap.meta.className || "").toLowerCase();
  const myAsc = (snap.meta.ascendClassName || "").toLowerCase();
  if (!myClass || myClass === "unknown") return true;
  if (myAsc && myAsc !== "none" && g.ascendClassName.toLowerCase() === myAsc) return true;
  return g.className.toLowerCase() === myClass;
}

export function renderGuidesDialog(ctx: GuidesModalCtx): string {
  const { guidesState, snapshot, esc } = ctx;
  const latest = guidesState?.latestTreeVersion || snapshot.tree.latestTreeVersion || "1_0";
  const allCurated = guidesState?.guides || [];
  const allPinned = guidesState?.pinned || [];

  const uniqueClasses = Array.from(new Set(allCurated.map((g) => g.className))).sort();
  const matchCount = allCurated.filter(
    (g) => (!gmState.currentPatchOnly || g.isCurrentPatch) && matchesCurrentChar(g, snapshot)
  ).length;

  let list: GuideEntry[];
  if (gmState.filterMode === "pinned") {
    list = allPinned;
  } else if (gmState.filterMode === "match") {
    list = allCurated.filter((g) => matchesCurrentChar(g, snapshot));
    if (list.length === 0) list = allCurated;
  } else {
    list = gmState.classFilter === "All"
      ? allCurated
      : allCurated.filter((g) => g.className === gmState.classFilter);
  }
  if (gmState.currentPatchOnly && gmState.filterMode !== "pinned") {
    list = list.filter((g) => g.isCurrentPatch);
  }

  return `
    <dialog id="dlg-guides" class="wide-dialog" closedby="any" aria-labelledby="dlg-guides-title">
      <div class="dialog-head">
        <div>
          <h1 id="dlg-guides-title">Browse Meta &amp; Community Guides</h1>
          <div class="text-muted" style="font-size:11.5px;margin-top:2px">
            ${allCurated.length > 0 ? `Catalog (${esc(guidesState?.source || "local")}) · ` : ""}Checked against Tree ${esc(latest.replace("_", "."))}
          </div>
        </div>
        <div class="btn-row">
          <button type="button" id="btn-guides-refresh-cat" class="btn btn-xs" ${gmState.refreshing ? "disabled" : ""}>${gmState.refreshing ? "Refreshing…" : "Refresh Catalog"}</button>
          <form method="dialog"><button class="btn btn-sm" value="close">Close</button></form>
        </div>
      </div>

      <div class="guides-toolbar">
        <div class="btn-row" role="group" aria-label="Guide Filters">
          <button type="button" class="btn btn-xs ${gmState.filterMode === "match" ? "btn-primary" : ""}" data-gm-tab="match">Matches My Character (${matchCount})</button>
          <button type="button" class="btn btn-xs ${gmState.filterMode === "all" ? "btn-primary" : ""}" data-gm-tab="all">All Classes (${allCurated.length})</button>
          <button type="button" class="btn btn-xs ${gmState.filterMode === "pinned" ? "btn-primary" : ""}" data-gm-tab="pinned">My Pinned Links (${allPinned.length})</button>
        </div>
        <label class="guides-patch-toggle">
          <input type="checkbox" id="chk-guides-current-patch" ${gmState.currentPatchOnly ? "checked" : ""} />
          <span>Current Patch Only (Tree ${esc(latest.replace("_", "."))})</span>
        </label>
      </div>

      ${
        gmState.filterMode === "all" && uniqueClasses.length > 0
          ? `<div class="btn-row" style="flex-wrap:wrap">
              <button type="button" class="chip ${gmState.classFilter === "All" ? "chip-active" : ""}" data-gm-cls="All">All</button>
              ${uniqueClasses.map((c) => `<button type="button" class="chip ${gmState.classFilter === c ? "chip-active" : ""}" data-gm-cls="${esc(c)}">${esc(c)}</button>`).join("")}
            </div>`
          : ""
      }

      ${
        gmState.filterMode === "pinned" || allCurated.length === 0
          ? `<div class="guides-pin-box">
              <input id="guides-pin-url" type="url" class="field-input field-xs" style="flex:1 1 240px" placeholder="Paste maxroll.gg/poe2/pob/…, pobb.in/…, or poe.ninja/poe2/pob/…" value="${esc(gmState.pinUrl)}" />
              <input id="guides-pin-title" type="text" class="field-input field-xs" style="width:180px" placeholder="Label (optional)" value="${esc(gmState.pinTitle)}" />
              <button type="button" id="btn-guides-pin" class="btn btn-xs btn-primary" ${gmState.pinning ? "disabled" : ""}>${gmState.pinning ? "Pinning…" : "Pin Creator Link"}</button>
            </div>`
          : ""
      }

      ${gmState.error ? `<div class="warn-strip"><span>${esc(gmState.error)}</span></div>` : ""}

      <div class="guides-grid">
        ${
          list.length === 0
            ? `<div class="section-card" style="grid-column:1/-1;text-align:center;padding:24px">
                <strong style="display:block;margin-bottom:6px;font-size:13.5px">${
                  gmState.filterMode === "pinned"
                    ? "No creator links pinned yet"
                    : allCurated.length === 0
                      ? "No curated full endgame guides loaded yet"
                      : "No guides match this filter"
                }</strong>
                <p class="text-muted" style="margin:0;font-size:12.5px">${
                  gmState.filterMode === "pinned"
                    ? "Paste a creator's pobb.in, maxroll.gg, or poe.ninja link above to compare it against your build and refresh it anytime."
                    : allCurated.length === 0
                      ? "Incomplete sample builds were removed so new players aren't misled. Curated guides only appear after passing full tree, ascendancy, gear, and skill checks. Paste any creator's pobb.in or maxroll.gg link above to pin and compare it live."
                      : "Try switching to All Classes or unchecking Current Patch Only."
                }</p>
                ${gmState.filterMode !== "pinned" && allCurated.length === 0 ? `<button type="button" id="btn-guides-wizard" class="btn btn-primary" style="margin-top:12px">Start a New Build Step by Step</button>` : ""}
              </div>`
            : list
                .map(
                  (g) => `
                <article class="guide-card">
                  <div class="guide-card-head">
                    <div>
                      <strong>${esc(g.title)}</strong>
                      <div class="small-label muted">${esc(g.ascendClassName || g.className)} (${esc(g.className)}) · ${esc(g.mainSkill)}</div>
                    </div>
                    <span class="badge ${g.isCurrentPatch ? "badge-ok" : "badge-caution"}">
                      ${g.isCurrentPatch ? `Tree version matches (${esc(g.treeVersion.replace("_", "."))})` : `Older tree (${esc(g.treeVersion.replace("_", "."))})`}
                    </span>
                  </div>
                  <div class="small-label muted">
                    ${esc(g.playstyle || g.author)}${g.verifiedAt ? ` · Checked ${esc(g.verifiedAt)}` : ""}
                  </div>
                  <div class="btn-row" style="margin-top:6px;flex-wrap:wrap">
                    <button type="button" class="btn btn-xs btn-primary btn-guide-compare" data-guide-id="${esc(g.id)}">Compare With My Build</button>
                    <button type="button" class="btn btn-xs btn-guide-open" data-guide-id="${esc(g.id)}">Open as Separate Copy</button>
                    ${
                      g.isPinned
                        ? `<button type="button" class="btn btn-xs btn-guide-refresh" data-guide-id="${esc(g.id)}">Refresh from Creator Link</button>
                           <button type="button" class="btn btn-xs btn-guide-unpin" data-guide-id="${esc(g.id)}">Remove</button>`
                        : ""
                    }
                  </div>
                </article>`
                )
                .join("")
        }
      </div>
    </dialog>
  `;
}

export function bindGuidesDialogEvents(ctx: GuidesModalCtx): void {
  const findGuide = (id: string): GuideEntry | undefined => {
    const gs = ctx.guidesState;
    if (!gs) return undefined;
    return gs.pinned.find((g) => g.id === id) || gs.guides.find((g) => g.id === id);
  };

  document.querySelectorAll<HTMLButtonElement>("[data-gm-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      gmState.filterMode = (btn.dataset.gmTab as "match" | "all" | "pinned") || "match";
      gmState.error = "";
      ctx.rerender();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-gm-cls]").forEach((btn) => {
    btn.addEventListener("click", () => {
      gmState.classFilter = btn.dataset.gmCls || "All";
      ctx.rerender();
    });
  });

  document.getElementById("chk-guides-current-patch")?.addEventListener("change", (e) => {
    gmState.currentPatchOnly = (e.target as HTMLInputElement).checked;
    ctx.rerender();
  });

  document.getElementById("btn-guides-refresh-cat")?.addEventListener("click", async () => {
    gmState.refreshing = true;
    gmState.error = "";
    ctx.rerender();
    try {
      const gs = await api.guidesList(true);
      ctx.onGuidesState(gs);
      ctx.showToast(`Guides catalog refreshed (${gs.source})`);
    } catch (e) {
      gmState.error = (e as Error).message;
    } finally {
      gmState.refreshing = false;
      ctx.rerender();
    }
  });

  document.getElementById("btn-guides-pin")?.addEventListener("click", async () => {
    const url = (document.getElementById("guides-pin-url") as HTMLInputElement | null)?.value.trim() || "";
    const title = (document.getElementById("guides-pin-title") as HTMLInputElement | null)?.value.trim() || undefined;
    gmState.pinUrl = url;
    gmState.pinTitle = title || "";
    if (!url) return;
    gmState.pinning = true;
    gmState.error = "";
    ctx.rerender();
    try {
      await api.guidesPinUrl(url, title);
      const gs = await api.guidesList(false);
      gmState.pinUrl = "";
      gmState.pinTitle = "";
      ctx.onGuidesState(gs);
      ctx.showToast("Creator guide link pinned");
    } catch (e) {
      gmState.error = (e as Error).message;
    } finally {
      gmState.pinning = false;
      ctx.rerender();
    }
  });

  document.querySelectorAll<HTMLButtonElement>(".btn-guide-compare").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const g = findGuide(btn.dataset.guideId || "");
      if (!g) return;
      (document.getElementById("dlg-guides") as HTMLDialogElement | null)?.close();
      await ctx.onCompareGuide(g);
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".btn-guide-open").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const g = findGuide(btn.dataset.guideId || "");
      if (!g) return;
      (document.getElementById("dlg-guides") as HTMLDialogElement | null)?.close();
      await ctx.onOpenGuideCopy(g);
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".btn-guide-refresh").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.guideId || "";
      if (!id) return;
      try {
        await api.guidesRefreshPinned(id);
        const gs = await api.guidesList(false);
        ctx.onGuidesState(gs);
        ctx.showToast("Creator guide re-synced from source link");
      } catch (e) {
        gmState.error = (e as Error).message;
      }
      ctx.rerender();
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".btn-guide-unpin").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.guideId || "";
      if (!id) return;
      try {
        await api.guidesUnpin(id);
        const gs = await api.guidesList(false);
        ctx.onGuidesState(gs);
        ctx.showToast("Pinned guide removed");
      } catch (e) {
        gmState.error = (e as Error).message;
      }
      ctx.rerender();
    });
  });
}
