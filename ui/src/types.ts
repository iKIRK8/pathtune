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
  FireResistMax?: number;
  ColdResist: number;
  ColdResistOverCap: number;
  ColdResistMax?: number;
  LightningResist: number;
  LightningResistOverCap: number;
  LightningResistMax?: number;
  ChaosResist: number;
  ChaosResistOverCap: number;
  ChaosResistMax?: number;
  PhysicalMaximumHitTaken: number;
  FireMaximumHitTaken: number;
  ColdMaximumHitTaken: number;
  LightningMaximumHitTaken: number;
  ChaosMaximumHitTaken: number;
  Str: number;
  Dex: number;
  Int: number;
  MovementSpeedMod: number;
  /** Damage of one minion, when the main skill is a minion skill. */
  MinionDPS?: number;
  [key: string]: number | undefined;
}

export interface ResistElemState {
  value: number;
  max: number;
  overCap: number;
  locked: boolean;
  lockedValue: number | null;
  lockSource: string;
  ignored: boolean;
  armourAppliesPct: number;
}

export interface ResistState {
  fire: ResistElemState;
  cold: ResistElemState;
  lightning: ResistElemState;
  chaos: ResistElemState;
}

export interface CoachHint {
  id: string;
  kind: "rune" | "config";
  severity: "caution" | "info";
  title: string;
  detail: string;
  slotName?: string;
  runeName?: string;
  var?: string;
  value?: number | boolean | string;
  actionLabel: string;
}

export interface CoachSupportUpgrade {
  groupIndex: number;
  groupLabel: string;
  gemId: string;
  gemName: string;
  level: number;
  dpsPct: number;
  dpsDiff: number;
}

export interface CoachReport {
  hints: CoachHint[];
  supportUpgrades: CoachSupportUpgrade[];
}

export type HitType = "Physical" | "Fire" | "Cold" | "Lightning" | "Chaos";

export interface SurvivalSummary {
  /** Biggest single hit survived, weakest first. */
  hits: Array<{ type: HitType; hit: number; immune: boolean }>;
  why: string;
  risks: Array<{ id: string; title: string; detail: string }>;
  unspentPoints: number;
}

export interface UpgradeMeasure {
  /** The damage is that of one minion */
  minion?: boolean;
  /** Life and Energy Shield back per second while hitting, after what the skill costs. */
  heal: number;
  dps: number;
  ehp: number;
  hit: number;
  hitType: string;
}

export interface UpgradeStep {
  id: string;
  kind: "passive" | "support" | "rune" | "quality" | "anoint" | "trade";
  effort: "free" | "craft" | "trade";
  ready: boolean;
  title: string;
  detail: string;
  before: UpgradeMeasure;
  after: UpgradeMeasure;
  dpsPct: number;
  ehpPct: number;
  hitPct: number;
  score: number;
  slotName?: string;
  emotions?: string[];
  wantedStats?: string[];
  tradeMode?: string;
  maxPrice?: number;
  currency?: string;
  apply?:
    | { kind: "passive"; nodeId: number }
    | { kind: "item"; slotName: string; rawText: string }
    | { kind: "support"; groupIndex: number; gemId: string; replaceGemIndex?: number; level: number };
}

/** What the main skill keeps up by itself, for the Average settings */
export interface AverageSettings {
  skill?: string;
  rows: Array<{ var: string; value: number | boolean; why: string }>;
  /** Settings Path of Building has on unless you switch them off */
  keep: string[];
}

export interface SurvivalFixes {
  fixes: UpgradeStep[];
  /** Usable too, but not in the best three */
  more: UpgradeStep[];
  /** Needs points you do not have yet */
  later: UpgradeStep[];
}

export interface SupportSwaps {
  groupIndex?: number;
  skillName?: string;
  emptyReason?: string;
  checkedGems: number;
  checkedPairs: number;
  skippedLineage: number;
  current: Array<{ gemIndex: number; name: string; level: number }>;
  isMain?: boolean;
  deals?: boolean;
  /** The part of the skill that was measured, when its first part deals no damage. */
  part?: string;
  swaps: SupportSwap[];
  /** Strong on paper, but they add a cost or condition PoB 2 does not charge for. */
  setups: Array<SupportSwap & { needs: SupportNeed[]; now: string[]; helps: string[] }>;
  aspects: Array<SupportChange & { id: string; label: string; before: number; after: number; unit: string; ownPct?: number }>;
  ideas: Array<{ gemId: string; name: string; why: string; text: string[] }>;
  kept: Array<{ name: string; text: string }>;
  /** Supports that do not change the DPS number, so they were not swapped away. */
  left: Array<{ name: string; text: string }>;
}

export type SupportResource = "mana" | "life" | "rage" | "glory";

/** What Optimize Supports is asked for (2.1). Anything left out uses the engine's own default. */
export interface GemInfo {
  gemId: string;
  name: string;
  support: boolean;
  lineage: boolean;
  tags: string;
  description: string;
  lines: string[];
  cost: string;
  context: string;
  needsTest: boolean;
  costMultiplier: number;
}

/** One line of an item and what this build loses without it */
export interface ModValue {
  line: string;
  dpsPct: number;
  ehpPct: number;
}

export type TradePart = "move" | "wait" | "setup" | "area" | "duration" | "control" | "ailment" | "defence" | "damage" | "other";

export interface SupportPlanRequest {
  groupIndex?: number;
  use?: Partial<Record<SupportResource, boolean>>;
  /** Only these skills change. Without it PathTune picks them. */
  groups?: number[];
  allow?: { flow?: boolean; sometimes?: boolean; givesup?: boolean; parts?: Partial<Record<TradePart, boolean>> };
  lullSeconds?: number;
  lineage?: boolean;
  replaceUnseen?: boolean;
  focus?: "main" | "finisher" | "balanced";
  /** Seconds between the enemy hits the player parries. False = never. */
  parryEvery?: number | false;
  sockets?: Record<string, number>;
  locked?: Array<{ groupIndex: number; gemIndex: number }>;
  accept?: Array<{ groupIndex: number; gemId: string }>;
  refuse?: Array<{ groupIndex: number; gemId: string }>;
  /** Plan passives in the same go */
  passives?: { goal: BudgetPlan["goal"]; points: number; refunds: number };
}

export interface SupportResources {
  skill: string;
  uses: Record<SupportResource, boolean>;
  mana: { spent: number; back: number; lull: number; hold: number };
  life: { spent: number; back: number };
  rage: { perSec: number; steady: number; max: number; covered: boolean; set: number };
  glory: string[];
}

/** What a skill does for the build. `also` holds further jobs. */
export interface SkillJob {
  job?: "damage" | "feeds" | "strengthens" | "weakens" | "protects" | "unmeasured";
  also?: string[];
  /** The skills it feeds */
  serves?: string[];
  jobText?: string;
}

export interface SupportCheck {
  resources?: SupportResources;
  whole?: { dps: number; needsParry: boolean };
  lullSeconds: number;
  skills: Array<SkillJob & { groupIndex: number; name: string; planned: boolean; deals: boolean; dps: number; isMain: boolean; maxSockets: number }>;
}

export interface SupportPlanSkill extends SkillJob {
  groupIndex: number;
  name: string;
  part?: string;
  /** With passives in the plan: the damage from the support changes alone */
  supportsOnly?: number;
  isMain: boolean;
  role: "damage" | "helper" | "skipped";
  sockets: number;
  before: number;
  after: number;
  /** Damage with the bonuses PoB 2 leaves out, when their conditions are met */
  ifMet?: number;
  waitsFor?: string[];
  in: Array<{ gemId: string; name: string; lineage: boolean; why: string; cost: string; everySeconds?: number; needsTest: boolean; accepted: boolean; text: string[] }>;
  out: string[];
  keep: Array<{ name: string; gemId: string; gemIndex: number; why: string; measured: boolean }>;
  lullBefore?: number;
  lullAfter?: number;
  notes: string[];
}

export interface SupportPlan {
  emptyReason?: string;
  lullSeconds?: number;
  skills: SupportPlanSkill[];
  main?: { groupIndex: number; name: string; before: number; after: number };
  /** One number for all skills together. An estimate, never PoB's DPS. */
  whole?: { before: number; after: number; early: boolean; notCounted: string[] };
  glory?: { support: string; skill: string; fedBy: string; seconds?: number };
  helpers: Array<{ change: string; why: string; gain: number; wants: string; needsTest: boolean; apply: SupportPlanApply }>;
  leftOut: Array<{ groupIndex: number; skill: string; gemId: string; name: string; lineage: boolean; groups: string[]; parts?: TradePart[]; cost: string; why?: string; gain: number; usedNow: boolean; hidden: boolean; needsTest: boolean; everySeconds?: number; play: string }>;
  apply: SupportPlanApply;
  passives?: { points: number; refunds: number; unspentPoints: number; plan?: TreePlan };
}

export interface SupportPlanApply {
  tree?: TreePlan["apply"];
  groups: Array<{ groupIndex: number; gems: Array<{ gemIndex: number; gemId: string; level: number; quality: number }>; remove: number[] }>;
}

export interface SupportNeed {
  id: string;
  text: string;
}

export interface SupportChange {
  changes: Array<{ from?: string; fromUnseen?: string[]; to: string; level: number; lineage: boolean; text: string[] }>;
  apply: { groupIndex: number; gems: Array<{ gemIndex: number; gemId: string; level: number }> };
}

export interface SupportSwap extends SupportChange {
  before: UpgradeMeasure;
  after: UpgradeMeasure;
  dpsPct: number;
  ehpPct: number;
  hitPct: number;
}

export interface PlanNode {
  nodeId: number;
  name: string;
  type: string;
  noChange?: boolean;
}

export interface TreePlan {
  points: number;
  before: UpgradeMeasure;
  after: UpgradeMeasure;
  dpsPct: number;
  ehpPct: number;
  hitPct: number;
  /** The whole-build estimate, when the plan was judged by it */
  wholeBefore?: number;
  wholeAfter?: number;
  add: PlanNode[];
  remove: PlanNode[];
  apply: { refunds: number[]; adds: number[] };
}

/** What Armour, Evasion and Energy Shield versions of the same gear would give */
export interface DefenceNumbers extends UpgradeMeasure {
  life: number;
  armour: number;
  evasion: number;
  energyShield: number;
}
export interface DefenceVersion {
  id: "Armour" | "Evasion" | "EnergyShield";
  label: string;
  stay: boolean;
  pieces: Array<{ slotName: string; baseName: string }>;
  short: Array<{ attribute: string; missing: number }>;
  lostResist?: boolean;
  /** Only the gear changed */
  gear: DefenceNumbers;
  /** The gear and the refunded passives changed */
  full: DefenceNumbers;
  take: PlanNode[];
  back: PlanNode[];
}
export interface DefenceAdvice {
  emptyReason?: string;
  now: DefenceVersion["id"];
  best: DefenceVersion["id"];
  close: boolean;
  kept: string[];
  refunds: number;
  versions: DefenceVersion[];
}

/** What to take, use and wear in each act */
export interface ActGuide {
  level: number;
  stages: boolean;
  main?: { name: string; level: number };
  acts: Array<{
    name: string;
    from: number;
    to: number;
    passives: Array<{ nodeId: number; name: string; type: string; points: number; level: number }>;
    skills: Array<{ name: string; gemId: string; level: number; main: boolean }>;
    supports: Array<{ name: string; gemId: string; skill: string; level: number; lineage?: boolean }>;
    items: Array<{ slotName: string; name: string; level: number }>;
    stages: Array<{ name: string; raw: string; level: number; skill?: string }>;
  }>;
}

export interface TreePlans {
  goal: BudgetPlan["goal"];
  points: number;
  refunds: number;
  unspentPoints: number;
  plans: TreePlan[];
  noChange: PlanNode[];
  /** The time ran out before every passive was tried */
  early?: boolean;
}

export interface BudgetPlan {
  goal: "survive" | "damage" | "balanced";
  budget?: number;
  currency: "exalted" | "divine";
  unspentPoints: number;
  free: UpgradeStep[];
  craft: UpgradeStep[];
  trade: UpgradeStep[];
  later: UpgradeStep[];
  settings: CoachHint[];
}

export interface BuildMeta {
  name: string;
  level: number;
  className: string;
  ascendClassName: string;
  league?: string;
  weaponSet: number;
  weaponSetCount?: number;
  pobVersion: string;
  pobCommit: string;
  pointsUsed: number;
  pointsMax: number;
  ascUsed: number;
  ascMax: number;
}

export interface ItemRequirements {
  level: number;
  str: number;
  dex: number;
  int: number;
}

export interface ItemArmourData {
  armour: number;
  evasion: number;
  es: number;
  block: number;
}

export interface ItemWeaponData {
  totalDPS: number;
  physDPS: number;
  elemDPS: number;
  aps: number;
  crit: number;
}

export interface GearSlot {
  slotName: string;
  itemId: number;
  empty: boolean;
  occupiedBy2H?: boolean;
  occupiedByName?: string;
  active?: boolean;
  name: string;
  baseName: string;
  rarity: string;
  type: string;
  raw: string;
  mods: string[];
  implicitMods?: string[];
  explicitMods?: string[];
  quality?: number;
  sockets?: number;
  usedRunes?: number;
  corrupted?: boolean;
  requirements?: ItemRequirements | null;
  armourData?: ItemArmourData | null;
  weaponData?: ItemWeaponData | null;
  isWeaponSwap: boolean;
}

export interface WeakestSlot {
  slotName: string;
  itemName: string;
  rarity: string;
  empty: boolean;
  dpsContributionPct: number;
  ehpContributionPct: number;
  sustainWarnings?: string[];
  score: number;
}

export interface GemAdvisory {
  groupIndex: number;
  groupLabel?: string;
  gemIndex: number;
  gemName: string;
  isSupport: boolean;
  currentLevel: number;
  charMaxLevel: number;
  safeMaxLevel: number;
  dpsGainPct: number;
  manaCostNow: number;
  manaCostAtTarget: number;
  manaPerSecAtTarget: number;
  manaRegen: number;
  attrBlocker?: string | null;
  manaWarning?: string | null;
  canUpgradeNow: boolean;
}

export interface SkillGem {
  index: number;
  gemId?: string;
  name: string;
  level: number;
  quality: number;
  count?: number;
  enabled: boolean;
  isSupport: boolean;
  /** A support that is no longer in the game. */
  retired?: boolean;
  spiritCost: number;
  skillMinion?: string;
  advisory?: GemAdvisory | null;
}

export interface SkillGroup {
  index: number;
  label: string;
  displayName?: string;
  enabled: boolean;
  slot: string;
  includeInFullDPS?: boolean;
  groupCount?: number;
  weaponSet?: number;
  weaponSetLabel?: string;
  mainActiveSkill: number;
  displaySkills?: string[];
  activeContext?: SkillActiveContext[];
  gems: SkillGem[];
}

export interface TreeNodeOption {
  id: number;
  name: string;
  icon?: string;
  stats: string[];
}

export interface TreeNodeOverlay {
  alloc: string;
  path: string;
  unalloc: string;
}

export interface TreeStaticNode {
  id: number;
  name: string;
  type: string;
  x: number;
  y: number;
  group?: number;
  isAscendancy: boolean;
  ascendancyName: string;
  isAttribute: boolean;
  isQuestReward: boolean;
  isMultipleChoiceVariant?: boolean;
  isOnlyWeaponSet: boolean;
  icon?: string;
  effectImage?: string;
  overlay?: TreeNodeOverlay | null;
  sd: string[];
  options?: TreeNodeOption[] | null;
}

export interface TreeWatermark {
  id: number;
  x: number;
  y: number;
  group: number;
  image: string;
  isAscendancy: boolean;
  ascendancyName: string;
}

export interface TreeGroup {
  id: number;
  x: number;
  y: number;
  r: number;
  isAscendancy: boolean;
  ascendancyName: string;
}

export interface TreeAscendancyBg {
  image: string;
  x: number;
  y: number;
  width: number;
  height: number;
  replaceBy?: string | null;
  isReplacement?: boolean;
}

export interface TreeClassBg {
  image: string;
  x: number;
  y: number;
  width: number;
  height: number;
  bgW: number;
  bgH: number;
  activeW: number;
  activeH: number;
}

export interface TreeClassMeta {
  id: number;
  name: string;
  startNodeId: number;
  bg?: TreeClassBg | null;
  ascendancies: Array<{ id: number; name: string; bg?: TreeAscendancyBg | null }>;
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
  watermarks?: TreeWatermark[];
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
  slotName?: string;
  itemId: number;
  itemName: string;
  baseName?: string;
  title?: string;
  rarity: string;
  mods?: string[];
  radius: number;
}

export interface TreeDynamicState {
  treeVersion: string;
  latestTreeVersion?: string;
  treeVersionDisplay?: string;
  latestTreeVersionDisplay?: string;
  isOutdatedTree?: boolean;
  classId: number;
  ascendClassId: number;
  allocMode: number;
  weaponSet1Used: number;
  weaponSet2Used: number;
  weaponSet3Used?: number;
  weaponSetMax: number;
  allocNodes: Array<{ id: number; allocMode: number; dependCount: number }>;
  hiddenNodes?: number[];
  frontier: Array<{ id: number; name: string; type: string; isAscendancy: boolean; pathLen: number }>;
  overrides: Record<string, { name: string; icon?: string; sd: string[]; effectId: number }>;
  questNodes: TreeQuestNode[];
  jewels: TreeJewelSocket[];
}

export interface TreePowerEntry {
  rank?: number;
  nodeId: number;
  name: string;
  type: string;
  points: number;
  pathIds?: number[];
  diff: number;
  pct: number;
  perPointPct: number;
  /** What the passive says about Rage or Glory */
  text?: string;
  dpsPct: number;
  ehpPct: number;
}

export interface TreePowerReport {
  stat: string;
  maxDepth: number;
  evaluated: number;
  baseValue?: number;
  emptyReason?: string;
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
  /** Set for leveling stages: the level the stage is made for. */
  level?: number;
}

export interface WizardSkill {
  gemId: string;
  name: string;
  kind: string;
  level: number;
  dps: number;
  weapon: string;
  tags: string;
  detail: string;
  attribute: string;
  fits: boolean;
  setup: boolean;
  /** The part that is counted, for skills with more than one */
  part?: string;
}

export interface WizardInfo {
  unmet: string[];
  measure: UpgradeMeasure;
  resists: { fire: number; cold: number; lightning: number; chaos: number };
  chaosImmune?: boolean;
  part?: string;
  hitRate?: number;
  pointsUsed: number;
  pointsLeft: number;
  ascUsed: number;
  /** Seconds without a flask, while hitting and with nothing to hit. 999 means it does not run out. `more` names a support with a cost PoB 2 leaves out. */
  lasts?: { manaHit: number; manaLull: number; lifeHit: number; lifeLull: number; more?: string; fight: { mana: number; life: number; flask?: string; ok: Record<FightLength, boolean> } };
  questRewards: number;
  skill?: { name: string; level: number; maxLevel?: number };
  notes?: string[];
  checked?: number;
  supports?: Array<{ gemId: string; name: string; gain?: number; before?: number; after?: number }>;
  /** Set on screen: this build came from the search for one that lasts this long, and `before` is the one it replaced. */
  adopted?: FightLength;
  /** Gear step only: the build after its first try, and the supports it ended with. */
  before?: UpgradeMeasure;
  supportsNow?: Array<{ gemId: string; name: string }>;
  supportsChanged?: boolean;
  notables?: Array<{ nodeId: number; name: string; ascendancy?: boolean }>;
  targets?: Array<{ slotName: string; baseName: string; stats: Array<{ hash: string; line: string }>; rune?: string; note: string }>;
  stages?: Array<{ name: string; level: number; dps: number; ehp: number; points: number; skill: string; instead?: string; unmet: string[] }>;
}

/** How long the main skill has to last. The seconds are in engine/long_fight.lua. */
export type FightLength = "short" | "boss" | "forever";

/** The search in helper engines for a build that lasts as long as the player wants. */
export interface LongFightStatus {
  state: "none" | "running" | "done";
  starts?: number;
  finished?: number;
  progress?: number;
  best?: { measure: UpgradeMeasure; supports: Array<{ gemId: string; name: string }> } | null;
  error?: string | null;
}

export type WizardSnapshot = BuildSnapshot & { wizard: WizardInfo };

export interface SetsState {
  loadouts: LoadoutEntry[];
  treeSpecs: Array<{ index: number; title: string; active: boolean }>;
  skillSets: Array<{ id: number; title: string; active: boolean }>;
  itemSets: Array<{ id: number; title: string; active: boolean }>;
  configSets: Array<{ id: number; title: string; active: boolean }>;
  /** Which passives to take in each leveling stage, first one first. Only when PathTune made stages. */
  passiveOrder?: PassiveStage[];
}

export interface PassiveStage {
  stage: string;
  level: number;
  steps: Array<{ nodeId: number; name: string; type: string; points: number; point: number; level: number }>;
}

export interface ConfigOption {
  var: string;
  section: string;
  label: string;
  type: string;
  value: string | number | boolean | null;
  placeholder?: number | string | null;
  /** Highest stack count PoB 2 states, if it states one. */
  max?: number | null;
  shown: boolean;
  alreadyActiveFrom: string | null;
  list?: Array<{ val: string | number; label: string }> | null;
}

export interface BuildSnapshot {
  /** Only after an account import: where the build was saved, or why it was not. */
  savedRelPath?: string;
  saveError?: string;
  meta: BuildMeta;
  vitals: Vitals;
  resistState?: ResistState;
  coachHints?: CoachHint[];
  survival?: SurvivalSummary;
  warnings: string[];
  gear: GearSlot[];
  benchItems?: BenchItem[];
  jewelSlots?: JewelSlotEntry[];
  weakestSlots: WeakestSlot[];
  skills: {
    mainSocketGroup: number;
    fullDPS?: number;
    fullDPSGroupCount?: number;
    advisories?: GemAdvisory[];
    groups: SkillGroup[];
  };
  tree: TreeDynamicState;
  sets: SetsState;
  config: {
    options: ConfigOption[];
    customMods: string;
    customModsList?: CustomModBlock[];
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
    id?: number;
    name: string;
    title?: string;
    baseName: string;
    rarity: string;
    type: string;
    raw?: string;
    wrappedStats?: boolean;
    mods: string[];
    implicitMods?: string[];
    explicitMods?: string[];
    quality?: number;
    sockets?: number;
    usedRunes?: number;
    corrupted?: boolean;
    requirements?: ItemRequirements | null;
    armourData?: ItemArmourData | null;
    weaponData?: ItemWeaponData | null;
    resolvedSlot: string;
    validSlots: string[];
  };
  rawText?: string;
  unrecognizedLines?: string[];
  modValues?: ModValue[];
  equippedModValues?: ModValue[];
  equippedItem?: BenchItem | null;
  reqWarnings?: string[];
  slotName: string;
  base: Vitals;
  preview: Vitals;
  deltas: Deltas;
}

export interface TreePreviewPayload {
  nodeId: number;
  name: string;
  action: "allocate" | "refund" | "start";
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
  /** Last ten changes in plain words, newest first. */
  history?: string[];
  redoLabel?: string | null;
  /** Set while the player is trying changes. */
  sandbox?: { changes: number; before: Vitals } | null;
  xmlHash?: string;
  startupNotice?: string | null;
  startupPath?: string | null;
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
  xmlHash?: string;
  damaged?: boolean;
}

export interface LibraryState {
  buildsDir: string;
  defaultBuildsDir: string;
  isCustomDir: boolean;
  pob2DetectedDir: string | null;
  pob2BuildCount: number;
  pob2Recent: SavedBuildMeta[];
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

export interface BenchItem {
  id: number;
  name: string;
  title: string;
  baseName: string;
  rarity: string;
  type: string;
  raw: string;
  mods: string[];
  implicitMods?: string[];
  explicitMods?: string[];
  quality?: number;
  sockets?: number;
  usedRunes?: number;
  corrupted?: boolean;
  requirements?: ItemRequirements | null;
  armourData?: ItemArmourData | null;
  weaponData?: ItemWeaponData | null;
  resolvedSlot: string;
  validSlots: string[];
  equippedIn?: string[];
}

export interface JewelSlotEntry {
  nodeId: number;
  slotName: string;
  itemId: number;
  empty: boolean;
  name: string;
  baseName: string;
  rarity: string;
  raw: string;
  mods: string[];
}

export interface CustomModBlock {
  title: string;
  text: string;
  enabled: boolean;
}

export interface SkillActiveContext {
  gemIndex: number;
  name: string;
  parts: Array<{ index: number; name: string }>;
  selectedPart: number;
  statSets: Array<{ index: number; label: string }>;
  selectedStatSet: number;
  count: number;
  hasMinions: boolean;
  minionName: string;
}

export interface RankedGemEntry {
  gemId: string;
  name: string;
  isSupport: boolean;
  defaultLevel?: number;
  dpsDiff: number;
  dpsPct: number;
  ehpDiff: number;
  spiritDelta: number;
  alreadyIn: "" | "same_group" | "other_group" | "same_slot";
  actionMode?: "add" | "swap";
  replaceGemIndex?: number | null;
  replaceGemName?: string | null;
  needs?: SupportNeed[];
  rank: number;
}

export interface RankedGemsResponse {
  groupIndex: number;
  mode: "support" | "active";
  checkedCount?: number;
  totalCompatible: number;
  hiddenCount?: number;
  actionMode?: "add" | "swap";
  replaceGemIndex?: number | null;
  replaceGemName?: string | null;
  gems: RankedGemEntry[];
}

export interface RankedUniqueEntry {
  name: string;
  baseName: string;
  type: string;
  slotName: string;
  rarity: string;
  raw: string;
  mods: string[];
  variants?: string[];
  selectedVariant?: number;
  dpsDiff: number;
  dpsPct: number;
  ehpDiff: number;
  ehpPct: number;
  physHitPct?: number;
  weakestHitPct?: number;
}

export interface RankedUniquesResponse {
  checkedCount?: number;
  totalMatches?: number;
  totalScanned: number;
  rollPct: number;
  sortBy?: string;
  uniques: RankedUniqueEntry[];
}

export interface CrafterBase {
  name: string;
  type: string;
  subType: string;
  reqLevel: number;
  reqStr?: number;
  reqDex?: number;
  reqInt?: number;
  socketLimit: number;
  implicit: string;
  weaponStats?: string;
  armourStats?: string;
}

export interface CrafterModTier {
  id: string;
  tier: number;
  level: number;
  affix: string;
  line: string;
  preview: string;
}

export interface CrafterMod {
  id: string;
  group: string;
  affix: string;
  type: string;
  level: number;
  line: string;
  preview: string;
  metaTier?: "core" | "popular" | "";
  tiers?: CrafterModTier[];
}

export interface CrafterRune {
  name: string;
  slotType: string;
  line: string;
}

export interface CrafterAnoint {
  nodeId: number;
  name: string;
  stats: string;
  recipe?: string[];
  dpsPct: number;
  ehpPct: number;
  physHitPct?: number;
  weakestHitPct?: number;
}

export interface BuildArchetype {
  primaryKind: string;
  damageStyle: string;
  defenseStyle: string;
  usesCrit: boolean;
  skillName: string;
  weaponType: string;
  label: string;
}

export interface CrafterCatalog {
  slotName: string;
  resolvedSlot?: string;
  itemLevel?: number;
  allowFantasy?: boolean;
  archetype?: BuildArchetype;
  selectedBase?: CrafterBase | null;
  bases: CrafterBase[];
  prefixes: CrafterMod[];
  suffixes: CrafterMod[];
  runes: CrafterRune[];
  corruptions: Array<{ id: string; line: string }>;
  anoints: CrafterAnoint[];
  anointCheckedCount?: number;
  anointTotalCount?: number;
  anointSortBy?: string;
}

export interface CalcsRow {
  stat: string;
  label: string;
  value: number;
  fmt: "num" | "pct" | "dec2";
  /** Shown in place of the number */
  text?: string;
  /** PoB 2 gives no number here */
  hide?: boolean;
}

export interface CalcsOverview {
  vitals: Vitals;
  sections: Array<{ title: string; rows: CalcsRow[] }>;
  mitigationCurves: {
    armour: { armour: number; baseDR: number; maxDR: number; overwhelm: number; refHit: number };
    evasion: { evasion: number; cap: number; configAccuracy: number };
    deflection: { deflection: number; cap: number; configAccuracy: number };
  };
}

export interface BreakdownSource {
  value: number;
  source: string;
  name: string;
}

export interface StatBreakdown {
  stat: string;
  value: number;
  formulaLines: string[];
  sources: {
    base: BreakdownSource[];
    inc: BreakdownSource[];
    more: BreakdownSource[];
  };
}

export interface DamageSource {
  kind: "support" | "item" | "jewel" | "passive" | "small" | "skill" | "setting";
  key: string;
  name: string;
  /** Damage lost without it, in percent. Below 0 when the build deals more without it. */
  pct: number;
  gemId?: string;
  nodeId?: number;
  slot?: string;
}

/** What the main skill's damage leans on: each thing taken away on its own. */
export interface DamageSources {
  skill?: string;
  dps: number;
  /** All numbers are those of one minion */
  minion: boolean;
  speed: number;
  hit: number;
  crit: number;
  manaCost: number;
  manaBack: number;
  lifeCost: number;
  lifeBack: number;
  holdSeconds?: number;
  rows: DamageSource[];
  types: Array<{ type: string; value: number }>;
  gems: Array<{ gemId: string; name: string; main: boolean; lineage: boolean; play: string; cost: string; needsTest: boolean }>;
  /** Items of the other build, tried on this one, and what this build is short of then */
  items: Array<{ slotName: string; dps: number; ehp: number; short: string }>;
}

export interface CompareReport {
  mode?: "normalized" | "as_saved";
  skillsComparable?: boolean;
  skillMismatchNote?: string | null;
  mineAssumptions?: string[];
  refAssumptions?: string[];
  mineMeta: BuildMeta;
  refMeta: BuildMeta;
  summary: string[];
  vitalsDiff: Array<{
    key: string;
    label: string;
    fmt: "num" | "pct" | "dec";
    mine: number;
    reference: number;
    mineText?: string | null;
    referenceText?: string | null;
    diff: number;
    pct: number;
  }>;
  treeDiff: {
    sharedCount: number;
    onlyInMine: number[];
    onlyInRef: number[];
  };
  gearDiff: Array<{
    slotName: string;
    same: boolean;
    changeNote?: string;
    mineName: string;
    mineRarity: string;
    mineRaw: string;
    refName: string;
    refRarity: string;
    refRaw: string;
  }>;
  skillsDiff: {
    onlyInMine: string[];
    onlyInRef: string[];
  };
  configDiff: Array<{ key: string; mine: string; reference: string }>;
}

export interface TradeWeightEntry {
  id: string;
  label: string;
  weight: number;
  dpsPct: number;
  ehpPct: number;
}

export interface TradeSuggestedStat {
  id: string;
  hash?: number;
  label: string;
  affixType: string;
  metaTag: "core" | "meta" | "";
  weight: number;
  dpsPct: number;
  ehpPct: number;
  physHitPct: number;
  weakestHitPct: number;
  onCurrent: boolean;
  currentLine: string;
  defaultState: "weight" | "require" | "off";
}

export interface TradeSlotSuggestion {
  slotName: string;
  unsupported: boolean;
  unsupportedReason?: string;
  league: string;
  leagueKnown: boolean;
  mode?: string;
  category?: string;
  archetype?: BuildArchetype;
  equippedName?: string;
  equippedBase?: string;
  equippedWeaponDps?: number;
  suggestedMinWeaponDps?: number;
  /** Weapon DPS a rare needs to equal the weapon in use, by + skill levels on it */
  weaponTargets?: Array<{ levels: number; weaponDps: number; word: string }>;
  weaponMods?: ModValue[];
  defenceNote?: string;
  maxReqLevel?: number;
  baseOptions: string[];
  ilvlPresets: number[];
  resistDeficits: Array<{ key: string; id: string; label: string; needed: number }>;
  spiritNeeded: number;
  suggestions: TradeSuggestedStat[];
}

export interface TradeQueryResult {
  slotName: string;
  league: string;
  leagueKnown?: boolean;
  mode: string;
  filterMode?: "weighted" | "manual";
  category?: string;
  status?: string;
  url: string;
  queryJson: string;
  weights: TradeWeightEntry[];
  requiredFilters?: Array<{ id: string; label: string; min?: number }>;
  floors?: {
    minIlvl?: number;
    maxReqLevel?: number;
    minWeaponDps?: number;
    maxPrice?: number;
    currency?: string;
    baseType?: string;
  };
}

export interface PartyState {
  partyMemberStats: string;
  auras: string;
  curses: string;
  warcries: string;
  links: string;
  enemyCond: string;
  enemyMods: string;
  appendNotReplace: boolean;
  common?: Array<{ id: string; label: string; detail: string; on: boolean }>;
}

export interface PoeCharacterSummary {
  name: string;
  class: string;
  level: number;
  league: string;
}

export interface OAuthSessionStatus {
  /** Off until PathTune has its own registration with Grinding Gear Games */
  available: boolean;
  authenticated: boolean;
  pending: boolean;
  authorizeUrl?: string | null;
  error?: string | null;
  clientId: string;
  expiresAt?: number | null;
  lastCharacter?: string | null;
  lastLeague?: string | null;
  keychainBackend: string;
}

export interface GuideEntry {
  id: string;
  title: string;
  author: string;
  className: string;
  ascendClassName: string;
  mainSkill: string;
  playstyle: string;
  gamePatch: string;
  treeVersion: string;
  verifiedAt: string;
  sourceType: string;
  sourceUrl?: string | null;
  bundledXmlPath?: string | null;
  isPinned: boolean;
  isCurrentPatch: boolean;
}

export interface GuidesState {
  latestTreeVersion: string;
  source: string;
  guides: GuideEntry[];
  pinned: GuideEntry[];
}

export interface UpdateCheckResult {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseTag: string;
  downloadUrl?: string | null;
  releaseUrl?: string | null;
  dataStatus?: DataStatus;
}

/** What the game data in this version is for, and whether something newer is out. */
export interface DataStatus {
  dataPatch: string;
  gamePatch?: string | null;
  pobVersion: string;
  latestPob?: string | null;
  state: "current" | "small-patch" | "new-patch" | "newer-data" | "unknown";
}

export interface TreeJewelCandidate {
  itemId: number;
  name: string;
  baseName: string;
  rarity: string;
  mods: string[];
  raw: string;
  dpsDiff: number;
  dpsPct: number;
  ehpDiff: number;
  ehpPct: number;
}

export interface TreeJewelPreviewResponse {
  nodeId: number;
  slotName: string;
  currentItemId: number;
  candidates: TreeJewelCandidate[];
}


