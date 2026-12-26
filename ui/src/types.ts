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

export interface TreeNodeOption {
  id: number;
  name: string;
  stats: string[];
}

export interface TreeStaticNode {
  id: number;
  name: string;
  type: string;
  x: number;
  y: number;
  isAscendancy: boolean;
  ascendancyName: string;
  isAttribute: boolean;
  isQuestReward: boolean;
  isOnlyWeaponSet: boolean;
  sd: string[];
  options?: TreeNodeOption[] | null;
}

export interface TreeGroup {
  id: number;
  x: number;
  y: number;
  r: number;
  isAscendancy: boolean;
  ascendancyName: string;
}

export interface TreeClassMeta {
  id: number;
  name: string;
  startNodeId: number;
  ascendancies: Array<{ id: number; name: string }>;
}

/** Straight edge: [a, b]; Curved orbital arc: [a, b, cx, cy, r, startA, endA] */
export type TreeEdge = [number, number] | [number, number, number, number, number, number, number];

export interface TreeStaticPayload {
  treeVersion: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  classes: TreeClassMeta[];
  groups: TreeGroup[];
  nodes: TreeStaticNode[];
  edges: TreeEdge[];
}

export interface TreeNode extends TreeStaticNode {
  alloc: boolean;
  allocMode: number;
}

export interface TreeQuestNode {
  id: number;
  name: string;
  alloc: boolean;
  selectedEffectId: number;
  options: TreeNodeOption[];
}

export interface TreeJewelSocket {
  nodeId: number;
  itemId: number;
  itemName: string;
  rarity: string;
  radius: number;
}

export interface TreeDynamicState {
  treeVersion: string;
  classId: number;
  ascendClassId: number;
  allocMode: number;
  weaponSet1Used: number;
  weaponSet2Used: number;
  weaponSetMax: number;
  allocNodes: Array<{ id: number; allocMode: number; dependCount: number }>;
  frontier: Array<{ id: number; name: string; type: string; isAscendancy: boolean; pathLen: number }>;
  overrides: Record<string, { name: string; sd: string[]; effectId: number }>;
  questNodes: TreeQuestNode[];
  jewels: TreeJewelSocket[];
}

export interface TreePowerEntry {
  nodeId: number;
  name: string;
  type: string;
  points: number;
  diff: number;
  pct: number;
  perPointPct: number;
  dpsPct: number;
  ehpPct: number;
}

export interface TreePowerReport {
  stat: string;
  maxDepth: number;
  evaluated: number;
  top: TreePowerEntry[];
  scores: Record<string, number>;
}

export interface LoadoutEntry {
  name: string;
  specId: number;
  itemSetId: number;
  skillSetId: number;
  configSetId: number;
  active: boolean;
}

export interface SetsState {
  loadouts: LoadoutEntry[];
  treeSpecs: Array<{ index: number; title: string; active: boolean }>;
  skillSets: Array<{ id: number; title: string; active: boolean }>;
  itemSets: Array<{ id: number; title: string; active: boolean }>;
  configSets: Array<{ id: number; title: string; active: boolean }>;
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
  tree: TreeDynamicState;
  sets: SetsState;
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
  canUndo: boolean;
  canRedo: boolean;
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

export interface SavedBuildMeta {
  relPath: string;
  name: string;
  folder: string;
  level: number;
  className: string;
  ascendClassName: string;
  modifiedEpochS: number;
}

export interface LibraryState {
  buildsDir: string;
  defaultBuildsDir: string;
  isCustomDir: boolean;
  pob2DetectedDir: string | null;
  pob2BuildCount: number;
  folders: string[];
  builds: SavedBuildMeta[];
}

export interface Pob2ImportResult {
  imported: number;
  skipped: number;
  sourceDir: string;
  targetDir: string;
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
