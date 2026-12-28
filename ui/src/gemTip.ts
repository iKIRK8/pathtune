import { api } from "./api";
import type { GemInfo } from "./types";

/** Put this on a gem's name: its description shows on hover and on keyboard focus. */
export const gemTip = (gemId: string | undefined, esc: (v: unknown) => string, focusable = true): string =>
  gemId ? ` data-gem-tip="${esc(gemId)}"${focusable ? ` tabindex="0"` : ""}` : "";

const known = new Map<string, Promise<GemInfo>>();
let box: HTMLDivElement | null = null;
let target: HTMLElement | null = null;
let timer = 0;

function hide(): void {
  window.clearTimeout(timer);
  target?.removeAttribute("aria-describedby");
  target = null;
  if (box) box.hidden = true;
}

function place(el: HTMLElement): void {
  if (!box) return;
  const at = el.getBoundingClientRect();
  const below = at.bottom + 6 + box.offsetHeight <= window.innerHeight;
  box.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - box.offsetWidth - 8))}px`;
  box.style.top = `${below ? at.bottom + 6 : Math.max(8, at.top - 6 - box.offsetHeight)}px`;
}

function body(g: GemInfo, esc: (v: unknown) => string): string {
  return `<strong>${esc(g.name)}</strong>${g.lineage ? ` <span class="badge badge-caution">Lineage</span>` : ""}
    ${g.tags ? `<div class="small-label muted">${esc(g.tags)}</div>` : ""}
    ${g.description ? `<p>${esc(g.description)}</p>` : ""}
    ${g.lines.length ? `<ul>${g.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
    ${g.support && g.costMultiplier ? `<div class="small-label">Skill cost: ${g.costMultiplier > 0 ? "+" : ""}${g.costMultiplier}%</div>` : ""}
    ${g.cost ? `<div class="small-label text-caution">Trade-off: ${esc(g.cost)}</div>` : ""}
    ${g.context ? `<div class="small-label">${esc(g.context)}</div>` : ""}`;
}

/** One listener for the whole page, so it survives every redraw. */
export function startGemTips(esc: (v: unknown) => string): void {
  box = document.createElement("div");
  box.id = "gem-tip";
  box.className = "gem-tip";
  box.setAttribute("role", "tooltip");
  box.hidden = true;
  document.body.append(box);
  const show = (el: HTMLElement) => {
    if (el === target) return;
    hide();
    target = el;
    timer = window.setTimeout(async () => {
      const id = el.dataset.gemTip || "";
      if (!known.has(id)) known.set(id, api.gemInfo(id));
      try {
        const info = await known.get(id)!;
        if (target !== el || !el.isConnected || !box) return;
        box.innerHTML = body(info, esc);
        box.hidden = false;
        el.setAttribute("aria-describedby", "gem-tip");
        place(el);
      } catch {
        known.delete(id);
      }
    }, 180);
  };
  const find = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>("[data-gem-tip]") || null;
  document.addEventListener("mouseover", (e) => {
    const el = find(e);
    if (el) show(el);
    else if (target && target !== document.activeElement) hide();
  });
  document.addEventListener("focusin", (e) => {
    const el = find(e);
    if (el) show(el);
    else hide();
  });
  document.addEventListener("focusout", hide);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hide();
  });
  document.addEventListener("click", hide, true);
  // Tabbing to a gem further down scrolls the page, so the description moves along
  document.addEventListener("scroll", () => target && box && !box.hidden && place(target), true);
}
