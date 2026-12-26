export interface Vitals {
  CombinedDPS: number;
  TotalDPS: number;
  AverageDamage: number;
  Speed: number;
  CritChance: number;
  CritMultiplier: number;
  HitChance: number;
  TotalEHP: number;
  Life: number;
  LifeUnreserved: number;
  EnergyShield: number;
  Mana: number;
  ManaUnreserved: number;
  Spirit: number;
  SpiritUnreserved: number;
  Armour: number;
  Evasion: number;
  BlockChance: number;
  FireResist: number;
  FireResistOverCap: number;
  ColdResist: number;
  ColdResistOverCap: number;
  LightningResist: number;
  LightningResistOverCap: number;
  ChaosResist: number;
  ChaosResistOverCap: number;
  PhysicalMaximumHitTaken: number;
  FireMaximumHitTaken: number;
  ColdMaximumHitTaken: number;
  LightningMaximumHitTaken: number;
  ChaosMaximumHitTaken: number;
  Str: number;
  Dex: number;
  Int: number;
  MovementSpeedMod: number;
  [key: string]: number;
}

export interface BuildMeta {
  name: string;
  level: number;
  className: string;
  ascendClassName: string;
  weaponSet: number;
  pobVersion: string;
  pobCommit: string;
  pointsUsed: number;
  pointsMax: number;
  ascUsed: number;
  ascMax: number;
}

export interface GearSlot {
  slotName: string;
  itemId: number;
  empty: boolean;
  name: string;
  baseName: string;
  rarity: string;
  type: string;
  raw: string;
  mods: string[];
  isWeaponSwap: boolean;
}

export interface WeakestSlot {
  slotName: string;
  itemName: string;
  rarity: string;
  empty: boolean;
  dpsContributionPct: number;
  ehpContributionPct: number;
  score: number;
}

export interface SkillGem {
  index: number;
  name: string;
  level: number;
  quality: number;
  enabled: boolean;
  isSupport: boolean;
  spiritCost: number;
}

export interface SkillGroup {
  index: number;
  label: string;
  enabled: boolean;
  slot: string;
  mainActiveSkill: number;
  gems: SkillGem[];
}

export interface TreeNode {
  id: number;
  name: string;
  type: string;
  x: number;
  y: number;
  alloc: boolean;
  allocMode: number;
  isAscendancy: boolean;
  ascendancyName: string;
  sd: string[];
  pathLen: number;
  dependCount: number;
  linkedIds: number[];
  hop: number;
}

export interface ConfigOption {
  var: string;
  section: string;
  label: string;
  type: string;
  value: string | number | boolean | null;
  shown: boolean;
  alreadyActiveFrom: string | null;
  list?: Array<{ val: string | number; label: string }> | null;
}

export interface BuildSnapshot {
  meta: BuildMeta;
  vitals: Vitals;
  warnings: string[];
  gear: GearSlot[];
  weakestSlots: WeakestSlot[];
  skills: {
    mainSocketGroup: number;
    groups: SkillGroup[];
  };
  tree: {
    classId: number;
    ascendClassId: number;
    nodes: TreeNode[];
    edges: Array<[number, number]>;
  };
  config: {
    options: ConfigOption[];
    customMods: string;
    enemyIsBoss: string;
    notes: string;
  };
}

export interface Deltas {
  dpsDiff: number;
  dpsPct: number;
  ehpDiff: number;
  ehpPct: number;
  lifeDiff: number;
  esDiff: number;
  manaDiff: number;
  spiritDiff: number;
  spiritUnreservedDiff: number;
  armourDiff: number;
  evasionDiff: number;
  strDiff: number;
  dexDiff: number;
  intDiff: number;
  resDiffs: { fire: number; cold: number; lightning: number; chaos: number };
  maxHitDiffs: {
    physical: number;
    fire: number;
    cold: number;
    lightning: number;
    chaos: number;
  };
}

export interface ItemPreviewPayload {
  item: {
    name: string;
    baseName: string;
    rarity: string;
    type: string;
    mods: string[];
    resolvedSlot: string;
    validSlots: string[];
  };
  slotName: string;
  base: Vitals;
  preview: Vitals;
  deltas: Deltas;
}

export interface TreePreviewPayload {
  nodeId: number;
  name: string;
  action: "allocate" | "refund";
  pointDelta: number;
  affectedIds: number[];
  base: Vitals;
  preview: Vitals;
  deltas: Deltas;
}

export interface CachedResponse<T> {
  data: T;
  cached: boolean;
  elapsedMs: number;
  elapsedUs: number;
}

export interface HealthStatus {
  ok: boolean;
  pid: number;
  respawnCount: number;
  pobVersion: string;
  pobCommit: string;
  bootMs: number;
  buildRev: number;
  cache: {
    capacity: number;
    len: number;
    hits: number;
    misses: number;
    lastHitUs: number;
  };
}

export interface GoldenBuildMeta {
  id: string;
  file: string;
  name: string;
  className: string;
  ascendClassName: string;
  summary: string;
}

export interface AskResponse {
  query: string;
  headline: string;
  body: string;
  groundedFacts: string[];
  suggestedTab: string | null;
}

export interface OAuthAuthorizationRequest {
  authorizeUrl: string;
  state: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  keychainBackend: string;
}
