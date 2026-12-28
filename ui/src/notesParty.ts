import { api } from "./api";
import type { BuildSnapshot, PartyState } from "./types";

const POB_COLORS: Record<string, string> = {
  "0": "#4d5566",
  "1": "#c84b3b",
  "2": "#2ea86b",
  "3": "#3b82c4",
  "4": "#c9a42a",
  "5": "#1d8c9e",
  "6": "#a855c9",
  "7": "currentColor",
  "8": "#7f8796",
  "9": "#b36b2c",
};

/** Safely renders PoB 2 inline color codes (^xRRGGBB and ^0-^9) as escaped HTML spans. */
export function formatPobNotesHtml(raw: string, esc: (v: unknown) => string): string {
  if (!raw) return `<span class="muted">No build notes yet. Switch to Edit to add levelling tips or reminders.</span>`;
  const parts: string[] = [];
  let curColor = "";
  const regex = /\^x([0-9a-fA-F]{6})|\^([0-9])/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const chunk = raw.slice(last, match.index);
    if (chunk) {
      const htmlChunk = esc(chunk).replaceAll("\n", "<br/>");
      parts.push(curColor ? `<span style="color:${curColor}">${htmlChunk}</span>` : htmlChunk);
    }
    if (match[1]) {
      curColor = `#${match[1]}`;
    } else if (match[2]) {
      curColor = POB_COLORS[match[2]] === "currentColor" ? "" : POB_COLORS[match[2]] || "";
    }
    last = regex.lastIndex;
  }
  const tail = raw.slice(last);
  if (tail) {
    const htmlTail = esc(tail).replaceAll("\n", "<br/>");
    parts.push(curColor ? `<span style="color:${curColor}">${htmlTail}</span>` : htmlTail);
  }
  return parts.join("");
}

export function renderNotesPanel(
  notes: string,
  editing: boolean,
  esc: (v: unknown) => string
): string {
  return `
    <article class="card notes-panel">
      <div class="panel-header-row" style="margin-bottom:8px;">
        <h3>Build Notes</h3>
        <div class="btn-row">
          <button type="button" id="btn-notes-mode" class="btn btn-xs">${editing ? "Preview Formatted" : "Edit Notes"}</button>
          ${editing ? `<button type="button" id="btn-notes-save" class="btn btn-xs btn-primary">Save Notes</button>` : ""}
        </div>
      </div>
      ${
        editing
          ? `
        <div class="btn-row" style="margin-bottom:6px;">
          <span class="small-label muted">Color tags:</span>
          <button type="button" class="btn btn-xs btn-note-tag" data-tag="^1">Red</button>
          <button type="button" class="btn btn-xs btn-note-tag" data-tag="^2">Green</button>
          <button type="button" class="btn btn-xs btn-note-tag" data-tag="^3">Blue</button>
          <button type="button" class="btn btn-xs btn-note-tag" data-tag="^4">Gold</button>
          <button type="button" class="btn btn-xs btn-note-tag" data-tag="^7">Reset</button>
        </div>
        <textarea id="build-notes-input" rows="5" class="field-textarea" placeholder="Write build guide notes, gearing priorities, or use ^x3b82c4 / ^2 color tags...">${esc(notes)}</textarea>
      `
          : `<div class="notes-preview" id="build-notes-preview">${formatPobNotesHtml(notes, esc)}</div>`
      }
    </article>
  `;
}

export function renderPartyDialog(party: PartyState | null, esc: (v: unknown) => string): string {
  const p: PartyState = party || {
    partyMemberStats: "",
    auras: "",
    curses: "",
    warcries: "",
    links: "",
    enemyCond: "",
    enemyMods: "",
    appendNotReplace: false,
  };
  return `
    <dialog id="dlg-party" closedby="any" aria-labelledby="dlg-party-title" class="wide-dialog">
      <div class="dlg-head">
        <h2 id="dlg-party-title">Party &amp; Co-op Buffs</h2>
        <form method="dialog"><button type="submit" class="btn btn-sm">Close</button></form>
      </div>
      <p class="muted small-label" style="margin-bottom:10px;">
        Tick what your teammates do. Your own gear and skills stay the same.
      </p>
      <div class="party-ticks">
        ${(p.common || [])
          .map(
            (c) => `<label class="checkbox-inline"><input type="checkbox" class="party-common" value="${esc(c.id)}" ${c.on ? "checked" : ""} />
              <span><strong>${esc(c.label)}</strong><span class="text-muted"> ${esc(c.detail)}</span></span></label>`
          )
          .join("")}
      </div>
      <p class="muted small-label">Curse numbers are for a level 20 gem without bonuses. An enemy can only have a few curses at once, and your own come first.</p>
      <details class="party-advanced">
      <summary>Advanced: paste lines from Path of Building</summary>
      <p class="muted small-label">For auras, warcries and links, ask your teammate to open their build in Path of Building, go to the Party tab and copy the lines.</p>
      <div class="party-grid">
        <label><span class="field-label">Party Auras</span>
          <textarea id="party-auras" rows="3" class="field-textarea" placeholder="Paste PoB Aura buff lines...">${esc(p.auras)}</textarea>
        </label>
        <label><span class="field-label">Party Curses</span>
          <textarea id="party-curses" rows="3" class="field-textarea" placeholder="Paste PoB Curse buff lines...">${esc(p.curses)}</textarea>
        </label>
        <label><span class="field-label">Warcries</span>
          <textarea id="party-warcries" rows="2" class="field-textarea" placeholder="Paste PoB Warcry lines...">${esc(p.warcries)}</textarea>
        </label>
        <label><span class="field-label">Link Skills</span>
          <textarea id="party-links" rows="2" class="field-textarea" placeholder="Paste PoB Link lines...">${esc(p.links)}</textarea>
        </label>
        <label><span class="field-label">Enemy Conditions</span>
          <textarea id="party-enemy-cond" rows="2" class="field-textarea" placeholder="e.g. Condition:Blinded">${esc(p.enemyCond)}</textarea>
        </label>
        <label><span class="field-label">Enemy Mods</span>
          <textarea id="party-enemy-mods" rows="2" class="field-textarea" placeholder="Paste formatted PoB enemy mods...">${esc(p.enemyMods)}</textarea>
        </label>
      </div>
      </details>
      <div class="btn-row" style="margin-top:12px;justify-content:space-between;">
        <button type="button" id="btn-party-clear" class="btn btn-sm btn-danger">Clear All Party Buffs</button>
        <button type="button" id="btn-party-apply" class="btn btn-sm btn-primary">Apply &amp; Recalculate</button>
      </div>
    </dialog>
  `;
}

export function partyActiveCount(party: PartyState | null): number {
  if (!party) return 0;
  return [party.auras, party.curses, party.warcries, party.links, party.enemyCond, party.enemyMods, party.partyMemberStats]
    .filter((s) => s && s.trim().length > 0).length;
}

export function bindPartyDialog(
  onUpdate: (party: PartyState, snap: BuildSnapshot) => Promise<void>,
  showToast: (msg: string) => void
): void {
  document.getElementById("btn-party-apply")?.addEventListener("click", async () => {
    try {
      const payload = {
        op: "set",
        auras: (document.getElementById("party-auras") as HTMLTextAreaElement)?.value || "",
        curses: (document.getElementById("party-curses") as HTMLTextAreaElement)?.value || "",
        warcries: (document.getElementById("party-warcries") as HTMLTextAreaElement)?.value || "",
        links: (document.getElementById("party-links") as HTMLTextAreaElement)?.value || "",
        enemyCond: (document.getElementById("party-enemy-cond") as HTMLTextAreaElement)?.value || "",
        enemyMods: (document.getElementById("party-enemy-mods") as HTMLTextAreaElement)?.value || "",
        common: Array.from(document.querySelectorAll<HTMLInputElement>(".party-common:checked"), (el) => el.value),
      };
      const res = await api.partyAction(payload);
      (document.getElementById("dlg-party") as HTMLDialogElement | null)?.close();
      await onUpdate(res.party, res.snapshot);
      showToast("Party buffs applied");
    } catch (e) {
      showToast((e as Error).message);
    }
  });
  document.getElementById("btn-party-clear")?.addEventListener("click", async () => {
    try {
      const res = await api.partyAction({ op: "clear" });
      await onUpdate(res.party, res.snapshot);
      showToast("Cleared all party buffs");
    } catch (e) {
      showToast((e as Error).message);
    }
  });
}
