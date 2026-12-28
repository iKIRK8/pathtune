export interface VerdictInput {
  dpsPct: number;
  ehpPct: number;
  dpsDiff: number;
  ehpDiff: number;
  lifeDiff: number;
  reqWarnings: string[];
  uncapsResist: boolean;
  equipped: string;
}
export type VerdictTone = "upgrade" | "tradeoff" | "downgrade" | "neutral";

/** Smaller changes than this do not count as a gain or a loss. */
const NOTICEABLE = 0.35;
/** A gain must be at least this share of the loss, or the item is a downgrade. Our choice, not a game number. */
const FAIR_TRADE = 0.25;

const signed = (n: number) => `${n > 0 ? "+" : ""}${Math.round(n).toLocaleString("en-US")}`;
const pct = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;

/** What the replacement item means for the build, in one title and one sentence. */
export function itemVerdict(i: VerdictInput): { tone: VerdictTone; title: string; summary: string } {
  const attack = `${pct(i.dpsPct)} Attack (${signed(i.dpsDiff)} DPS)`;
  const defence = `${pct(i.ehpPct)} Defence (${signed(i.ehpDiff)} eHP)`;
  const life = `${signed(i.lifeDiff)} Life`;
  const gain = Math.max(i.dpsPct, i.ehpPct, 0);
  const loss = Math.max(-i.dpsPct, -i.ehpPct, 0);
  const gains = gain > NOTICEABLE;
  const loses = loss > NOTICEABLE;

  let tone: VerdictTone = "neutral";
  if (gains && loses) tone = gain >= loss * FAIR_TRADE ? "tradeoff" : "downgrade";
  else if (gains) tone = "upgrade";
  else if (loses || i.lifeDiff < -5) tone = "downgrade";

  const mana = i.reqWarnings.some((w) => w.startsWith("Mana sustain"));
  const requirement = i.reqWarnings.some((w) => !w.startsWith("Mana sustain"));
  const problem = requirement ? "Breaks Spirit / Requirements" : i.uncapsResist ? "Uncaps Resistance" : mana ? "Mana Runs Out" : "";
  const vs = `vs. ${i.equipped}`;
  if (problem) {
    const changes = [Math.abs(i.dpsPct) >= 0.1 ? attack : "", Math.abs(i.ehpPct) >= 0.1 ? defence : ""].filter(Boolean).join(", ");
    const summary = `${changes ? `${changes}. ` : ""}Fix the red warning below before you equip or buy it.`;
    if (tone === "downgrade" && problem === "Mana Runs Out") return { tone, title: `Downgrade ${vs}: ${problem}`, summary };
    const better = tone === "upgrade" || tone === "tradeoff";
    return { tone: better ? "tradeoff" : "downgrade", title: better ? `${problem}, but Gains Stats (${vs})` : `${problem} (${vs})`, summary };
  }
  if (tone === "upgrade") {
    const parts = [Math.abs(i.dpsPct) >= 0.1 ? attack : "", Math.abs(i.ehpPct) >= 0.1 ? defence : "", Math.abs(i.lifeDiff) >= 1 ? life : ""].filter(Boolean);
    return { tone, title: `Upgrade ${vs} — Worth Buying / Equipping`, summary: `Changes: ${parts.join(", ")}. No major stat loss.` };
  }
  if (tone === "tradeoff") {
    const [up, down] = i.dpsPct > 0 ? [attack, defence] : [defence, attack];
    return { tone, title: `Trade-Off ${vs}`, summary: `Gains ${up}, but loses ${down}.` };
  }
  if (tone === "downgrade") {
    const lost = [i.dpsPct < -NOTICEABLE ? attack : "", i.ehpPct < -NOTICEABLE ? defence : "", i.lifeDiff < -5 ? life : ""].filter(Boolean).join(", ");
    return { tone, title: `Downgrade ${vs} — Keep Current / Sell Candidate`, summary: `Loses ${lost} compared to what you are wearing.` };
  }
  return { tone, title: `Sidegrade ${vs}`, summary: `Almost no change to DPS (${pct(i.dpsPct)}) or survivability (${pct(i.ehpPct)}).` };
}
