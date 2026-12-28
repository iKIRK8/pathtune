/** Update at each new league. Grinding Gear Games offers apps no list to ask for, so other leagues are typed in. */
const known = ["Conquerors of Wraeclast", "HC Conquerors of Wraeclast", "Standard", "Hardcore"];
const OTHER = "__other";
/** League fields that are being typed in now */
const typing = new Set<string>();

export const currentLeague = (): string => known[0];

/** `value` always stays in the list, so a private league from the build is not lost. */
export function leagueSelect(id: string, value: string, esc: (v: unknown) => string, attrs = ""): string {
  if (typing.has(id)) return `<input id="${id}" class="field-input field-xs" aria-label="League name" placeholder="League name" maxlength="60" ${attrs} />`;
  const list = value && !known.includes(value) ? [value, ...known] : known;
  return `<select id="${id}" class="field-select field-xs" aria-label="League" ${attrs}>
    ${value ? "" : `<option value="" selected>Choose league</option>`}
    ${list.map((l) => `<option value="${esc(l)}" ${l === value ? "selected" : ""}>${esc(l)}</option>`).join("")}
    <option value="${OTHER}">Another league...</option>
  </select>`;
}

/** `set` gets the chosen or typed name. An empty name leaves the league as it was. */
export function bindLeague(id: string, set: (league: string) => void, rerender: () => void): void {
  const el = document.getElementById(id) as HTMLSelectElement | HTMLInputElement | null;
  if (!el) return;
  const typed = typing.has(id);
  const done = (enter = false) => {
    if (!el.isConnected || (typed && !typing.has(id))) return;
    if (el.value === OTHER) {
      typing.add(id);
      rerender();
      document.getElementById(id)?.focus();
      return;
    }
    typing.delete(id);
    const league = el.value.trim();
    if (league) set(league);
    // Not on blur: drawing again would swallow the click that left the field
    if (enter) rerender();
  };
  el.addEventListener(typed ? "blur" : "change", () => done());
  if (typed) el.addEventListener("keydown", (e) => (e as KeyboardEvent).key === "Enter" && done(true));
}
