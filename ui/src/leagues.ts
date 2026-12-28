import { api } from "./api";

/** The leagues the official trade site lists now. Asked once, when a league field is first shown. */
let known: string[] = ["Standard", "Hardcore"];
let asked: Promise<void> | null = null;

/** The trade site lists the newest league first. */
export const currentLeague = (): string => known[0];

/** `value` always stays in the list, so a private league from the build is not lost. */
export function leagueSelect(id: string, value: string, esc: (v: unknown) => string, attrs = ""): string {
  const list = value && !known.includes(value) ? [value, ...known] : known;
  return `<select id="${id}" class="field-select field-xs" aria-label="League" ${attrs}>
    ${value ? "" : `<option value="" selected>Choose league</option>`}
    ${list.map((l) => `<option value="${esc(l)}" ${l === value ? "selected" : ""}>${esc(l)}</option>`).join("")}
  </select>`;
}

export function loadLeagues(rerender: () => void): void {
  if (asked) return;
  asked = api
    .tradeLeagues()
    .then((list) => {
      if (list.length === 0 || list.join() === known.join()) return;
      known = list;
      rerender();
    })
    .catch(() => undefined);
}
