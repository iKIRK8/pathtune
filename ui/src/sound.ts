// Subtle, low-volume tactile audio engine for PathTune v1.2.
// Supports optional custom sound packs (e.g. generated via Whisper Flow Sound Maker MCP)
// placed in /sounds/manifest.json, with automatic zero-latency WebAudio synthesis fallback.

const STORAGE_KEY = "pathtune-sound";

export type SoundCue =
  | "node_alloc"
  | "node_refund"
  | "gem_socket"
  | "item_equip"
  | "verdict_up"
  | "verdict_down";

let soundEnabled = true;
try {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === "off") soundEnabled = false;
} catch {
  // ignore storage errors
}

let audioCtx: AudioContext | null = null;
let manifestChecked = false;
const customBuffers = new Map<SoundCue, AudioBuffer>();
const customUrls = new Map<SoundCue, string>();

function getCtx(): AudioContext | null {
  if (!soundEnabled || typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  ensureCustomPack(audioCtx);
  return audioCtx;
}

function ensureCustomPack(ctx: AudioContext): void {
  if (manifestChecked || typeof fetch === "undefined") return;
  manifestChecked = true;
  fetch("/sounds/manifest.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((m: { cues?: Partial<Record<SoundCue, string>> } | null) => {
      if (!m?.cues) return;
      for (const [cue, rel] of Object.entries(m.cues) as Array<[SoundCue, string]>) {
        if (!rel) continue;
        const url = rel.startsWith("/") ? rel : `/sounds/${rel}`;
        customUrls.set(cue, url);
        fetch(url)
          .then((res) => (res.ok ? res.arrayBuffer() : null))
          .then((buf) => (buf ? ctx.decodeAudioData(buf) : null))
          .then((decoded) => {
            if (decoded) customBuffers.set(cue, decoded);
          })
          .catch(() => {});
      }
    })
    .catch(() => {});
}

function playCustomCue(ctx: AudioContext, cue: SoundCue, volume = 0.35): boolean {
  const buf = customBuffers.get(cue);
  if (!buf) return false;
  try {
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(0);
    return true;
  } catch {
    return false;
  }
}

function tone(
  ctx: AudioContext,
  freqStart: number,
  freqEnd: number,
  durationS: number,
  gainPeak: number,
  type: OscillatorType = "triangle",
  delayS = 0
): void {
  const t0 = ctx.currentTime + delayS;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, t0);
  if (freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), t0 + durationS);
  }
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(gainPeak, t0 + Math.min(0.008, durationS * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durationS);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + durationS + 0.01);
}

export function isSoundEnabled(): boolean {
  return soundEnabled;
}

export function hasCustomSoundPack(): boolean {
  return customUrls.size > 0;
}

export function toggleSound(): boolean {
  soundEnabled = !soundEnabled;
  try {
    localStorage.setItem(STORAGE_KEY, soundEnabled ? "on" : "off");
  } catch {
    // ignore
  }
  if (soundEnabled) {
    playNodeAlloc();
  }
  return soundEnabled;
}

/** Warm tactile brass/stone lock-in when allocating a passive node. */
export function playNodeAlloc(): void {
  const ctx = getCtx();
  if (!ctx) return;
  if (playCustomCue(ctx, "node_alloc", 0.38)) return;
  tone(ctx, 210, 320, 0.052, 0.055, "triangle", 0);
  tone(ctx, 440, 528, 0.045, 0.032, "sine", 0.012);
}

/** Soft descending release when refunding a passive node. */
export function playNodeRefund(): void {
  const ctx = getCtx();
  if (!ctx) return;
  if (playCustomCue(ctx, "node_refund", 0.34)) return;
  tone(ctx, 285, 165, 0.055, 0.048, "triangle", 0);
}

/** Subtle crystalline socket chime when slotting, replacing, or leveling a gem. */
export function playGemSocket(): void {
  const ctx = getCtx();
  if (!ctx) return;
  if (playCustomCue(ctx, "gem_socket", 0.36)) return;
  tone(ctx, 523.25, 659.25, 0.055, 0.045, "sine", 0);
  tone(ctx, 783.99, 987.77, 0.068, 0.034, "triangle", 0.024);
}

/** Grounded metallic latch when equipping or crafting a piece of gear. */
export function playItemEquip(): void {
  const ctx = getCtx();
  if (!ctx) return;
  if (playCustomCue(ctx, "item_equip", 0.4)) return;
  tone(ctx, 155, 118, 0.05, 0.058, "triangle", 0);
  tone(ctx, 370, 466.16, 0.06, 0.038, "sine", 0.018);
}

/** Harmonic comparison chord: warm uplifting major dyad on upgrade, soft muted interval on downgrade. */
export function playVerdict(isUpgrade: boolean): void {
  const ctx = getCtx();
  if (!ctx) return;
  if (playCustomCue(ctx, isUpgrade ? "verdict_up" : "verdict_down", 0.38)) return;
  if (isUpgrade) {
    tone(ctx, 392.0, 392.0, 0.085, 0.042, "sine", 0);
    tone(ctx, 493.88, 587.33, 0.11, 0.044, "triangle", 0.035);
  } else {
    tone(ctx, 311.13, 277.18, 0.085, 0.036, "sine", 0);
  }
}
