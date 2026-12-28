/** Which tips the player does not want to see. Kinds are hidden everywhere, single tips only in their own build. */
export type TipKind = "supports" | "levels" | "runes" | "settings";
export const TIP_KINDS: Array<[TipKind, string]> = [
  ["supports", "Support gems"],
  ["levels", "Gem levels"],
  ["runes", "Runes"],
  ["settings", "Settings"],
];

const KEY = "pathtune-hidden-tips";
interface Hidden {
  kinds: string[];
  /** Build to tip ids */
  tips: Record<string, string[]>;
}

function read(): Hidden {
  try {
    const h = JSON.parse(localStorage.getItem(KEY) || "null") as Partial<Hidden> | null;
    return { kinds: h?.kinds || [], tips: h?.tips || {} };
  } catch {
    return { kinds: [], tips: {} };
  }
}
const write = (h: Hidden) => localStorage.setItem(KEY, JSON.stringify(h));

export const kindHidden = (kind: string): boolean => read().kinds.includes(kind);
export const tipHidden = (build: string, id: string): boolean => (read().tips[build] || []).includes(id);

export function toggleKind(kind: string): void {
  const h = read();
  h.kinds = h.kinds.includes(kind) ? h.kinds.filter((k) => k !== kind) : [...h.kinds, kind];
  write(h);
}

export function hideTip(build: string, id: string): void {
  const h = read();
  h.tips[build] = [...new Set([...(h.tips[build] || []), id])];
  write(h);
}

export function showHiddenTips(build: string): void {
  const h = read();
  delete h.tips[build];
  write(h);
}
