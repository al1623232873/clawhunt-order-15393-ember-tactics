/**
 * EmberTactics combat engine — shared type definitions.
 * The engine is pure & deterministic: no DOM, no timers, no ambient randomness.
 * All state is JSON-serialisable so it can be hashed, cloned and replayed.
 */

export type Element = 'physical' | 'fire' | 'water' | 'lightning' | 'oil';
export type Team = 'hero' | 'enemy';
export type BaseTerrain = 'plain' | 'moss' | 'brush' | 'rubble' | 'wall';
export type Surface = 'none' | 'oil' | 'water' | 'burning' | 'steam';
export type StatusId = 'burning' | 'shocked' | 'slowed' | 'stunned' | 'empowered' | 'weakened' | 'haste';
export type SkillTarget = 'enemy' | 'ally' | 'self' | 'area';
export type Outcome = 'ongoing' | 'victory' | 'defeat';

export interface Hex {
  q: number;
  r: number;
}

export interface Tile {
  q: number;
  r: number;
  col: number;
  row: number;
  base: BaseTerrain;
  surface: Surface;
  /** Clock tick when the current surface expires; -1 = permanent. */
  surfaceUntil: number;
  /** Surface the tile reverts to when a temporary surface expires (natural ponds / oil pools). */
  natural: Surface;
  /** Clock tick until which the tile shows an electrified flash (visual only). */
  electrifiedUntil: number;
}

export interface Status {
  id: StatusId;
  stacks: number;
  turns: number;
}

export interface Unit {
  id: string;
  type: string;
  name: string;
  nameZh: string;
  team: Team;
  q: number;
  r: number;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  speed: number;
  move: number;
  shield: number;
  shieldTurns: number;
  gauge: number;
  statuses: Status[];
  cooldowns: Record<string, number>;
  skills: string[];
  alive: boolean;
  resist: Partial<Record<Element, number>>;
  burnImmune: boolean;
  isBoss: boolean;
  phase: number;
  turnsTaken: number;
}

export interface StatusApplication {
  id: StatusId;
  stacks: number;
  turns: number;
}

export interface SkillDef {
  id: string;
  name: string;
  nameZh: string;
  element: Element;
  target: SkillTarget;
  /** Single-target skills that may also be aimed at an empty tile (to trigger terrain reactions). */
  tile?: boolean;
  range: number;
  minRange?: number;
  radius: number;
  power: number;
  accuracy: number;
  cooldown: number;
  surface?: Surface;
  statuses?: StatusApplication[];
  shield?: { amount: number; turns: number };
  heal?: number;
  cleanse?: StatusId[];
  desc: string;
}

export interface UnitTemplate {
  id: string;
  name: string;
  nameZh: string;
  role: string;
  maxHp: number;
  atk: number;
  def: number;
  speed: number;
  move: number;
  skills: string[];
  resist?: Partial<Record<Element, number>>;
  burnImmune?: boolean;
  isBoss?: boolean;
  color: string;
}

export interface UnitSpawn {
  type: string;
  col: number;
  row: number;
  overrides?: Partial<Unit>;
}

export interface EncounterDef {
  id: string;
  index: number;
  name: string;
  nameZh: string;
  intro: string;
  map: string[];
  heroes: UnitSpawn[];
  enemies: UnitSpawn[];
  victory: 'rout' | 'boss';
  turnLimit: number;
  summonPoints?: Array<[number, number]>;
}

export type Command =
  | { t: 'move'; unitId: string; to: Hex }
  | { t: 'skill'; unitId: string; skillId: string; target: Hex }
  | { t: 'end'; unitId: string };

export type GameEvent =
  | { type: 'turn'; unitId: string; clock: number }
  | { type: 'move'; unitId: string; path: Hex[] }
  | { type: 'skill'; unitId: string; skillId: string; target: Hex; area: Hex[] }
  | { type: 'damage'; unitId: string; amount: number; absorbed: number; element: Element; source: string }
  | { type: 'miss'; unitId: string; source: string }
  | { type: 'dot'; unitId: string; amount: number }
  | { type: 'status'; unitId: string; status: StatusId; stacks: number }
  | { type: 'cleanse'; unitId: string; status: StatusId }
  | { type: 'shield'; unitId: string; amount: number; turns: number }
  | { type: 'heal'; unitId: string; amount: number }
  | { type: 'surface'; tiles: Hex[]; surface: Surface }
  | { type: 'reaction'; kind: 'ignite' | 'electrify' | 'steam'; origin: Hex; tiles: Hex[]; units: string[] }
  | { type: 'stunned'; unitId: string }
  | { type: 'death'; unitId: string }
  | { type: 'phase'; unitId: string; phase: number }
  | { type: 'summon'; unitIds: string[] }
  | { type: 'outcome'; outcome: Outcome; reason: string };

export interface LogEntry {
  seq: number;
  clock: number;
  kind: string;
  text: string;
}

export interface TurnState {
  unitId: string;
  hasMoved: boolean;
  hasActed: boolean;
}

export interface BattleState {
  version: 1;
  encounterId: string;
  encounterIndex: number;
  encounterName: string;
  victory: 'rout' | 'boss';
  turnLimit: number;
  summonPoints: Array<[number, number]>;
  seed: number;
  rng: number;
  clock: number;
  cols: number;
  rows: number;
  tiles: Record<string, Tile>;
  units: Unit[];
  activeId: string | null;
  turn: TurnState | null;
  outcome: Outcome;
  outcomeReason: string;
  log: LogEntry[];
  commands: Command[];
  spawnCounter: number;
  pendingPhase: string[];
  stats: { reactions: { ignite: number; electrify: number; steam: number }; damageDealt: number; turns: number };
}

export interface DispatchResult {
  ok: boolean;
  error?: string;
  events: GameEvent[];
}
