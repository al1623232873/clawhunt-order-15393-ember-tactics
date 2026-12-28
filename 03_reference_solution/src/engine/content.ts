/**
 * EmberTactics content tables: skills, hero classes, enemy archetypes and the
 * three escalating encounters. Pure data — the starter project's JSON files
 * (data/classes.json, data/encounters.json) are exported from these tables.
 */
import type { EncounterDef, SkillDef, StatusId, UnitTemplate } from './types.ts';

export const BURN_DOT_RATIO = 0.15;
export const STEAM_ACCURACY_PENALTY = 0.35;
export const ELECTRIFY_RADIUS = 2;
export const ELECTRIFY_POWER = 0.6;
export const BOSS_PHASE_THRESHOLD = 0.5;
export const TICKS_PER_ROUND = 10;

export const SURFACE_DURATION = {
  burning: 30,
  steam: 24,
  water: 60,
  oil: 80,
  electrified: 6,
} as const;

export const STATUS_DEFS: Record<StatusId, { name: string; nameZh: string; maxStacks: number; debuff: boolean; desc: string }> = {
  burning: { name: 'Burning', nameZh: '燃烧', maxStacks: 1, debuff: true, desc: 'Takes 15% max HP true damage at turn start.' },
  shocked: { name: 'Shocked', nameZh: '感电', maxStacks: 1, debuff: true, desc: '-3 speed.' },
  slowed: { name: 'Slowed', nameZh: '迟缓', maxStacks: 2, debuff: true, desc: '-2 speed and -1 move per stack.' },
  stunned: { name: 'Stunned', nameZh: '眩晕', maxStacks: 1, debuff: true, desc: 'Skips the next turn.' },
  empowered: { name: 'Empowered', nameZh: '强化', maxStacks: 3, debuff: false, desc: '+20% damage per stack.' },
  weakened: { name: 'Weakened', nameZh: '虚弱', maxStacks: 3, debuff: true, desc: '-15% damage per stack.' },
  haste: { name: 'Haste', nameZh: '迅捷', maxStacks: 2, debuff: false, desc: '+3 speed per stack.' },
};

export const SKILLS: Record<string, SkillDef> = {
  // ── Ironclad Guardian ────────────────────────────────────────────
  guard_strike: {
    id: 'guard_strike', name: 'Shield Strike', nameZh: '盾击', element: 'physical', target: 'enemy',
    range: 1, radius: 0, power: 1.0, accuracy: 0.95, cooldown: 0,
    desc: 'Melee strike with the tower shield.',
  },
  bulwark: {
    id: 'bulwark', name: 'Bulwark', nameZh: '壁垒', element: 'physical', target: 'self',
    range: 0, radius: 1, power: 0, accuracy: 1, cooldown: 3, shield: { amount: 35, turns: 2 },
    desc: 'Self and adjacent allies gain a 35-point shield for 2 turns.',
  },
  tide_hammer: {
    id: 'tide_hammer', name: 'Tide Hammer', nameZh: '潮涌重锤', element: 'water', target: 'area',
    range: 2, radius: 1, power: 0.8, accuracy: 0.95, cooldown: 3, surface: 'water', cleanse: ['burning'],
    desc: 'Floods a radius-1 area with water, damaging foes and extinguishing fire (fire -> steam).',
  },
  concussive_bash: {
    id: 'concussive_bash', name: 'Concussive Bash', nameZh: '震荡猛击', element: 'physical', target: 'enemy',
    range: 1, radius: 0, power: 0.7, accuracy: 0.9, cooldown: 4, statuses: [{ id: 'stunned', stacks: 1, turns: 1 }],
    desc: 'Melee bash that stuns the target for its next turn.',
  },
  // ── Pyromancer ───────────────────────────────────────────────────
  ember_bolt: {
    id: 'ember_bolt', name: 'Ember Bolt', nameZh: '余烬弹', element: 'fire', target: 'enemy', tile: true,
    range: 3, radius: 0, power: 0.9, accuracy: 0.92, cooldown: 0,
    desc: 'Single fire bolt. Can target an empty tile to ignite oil.',
  },
  fireball: {
    id: 'fireball', name: 'Fireball', nameZh: '炎爆术', element: 'fire', target: 'area',
    range: 4, radius: 1, power: 1.25, accuracy: 0.95, cooldown: 3,
    desc: 'Radius-1 explosion. Ignites connected oil (Burning) and boils water into Steam.',
  },
  kindle: {
    id: 'kindle', name: 'Kindle', nameZh: '燃魂', element: 'fire', target: 'ally',
    range: 3, radius: 0, power: 0, accuracy: 1, cooldown: 2, statuses: [{ id: 'empowered', stacks: 1, turns: 3 }],
    desc: 'Ally gains +1 Empowered stack (+20% damage, max 3 stacks).',
  },
  cinder_veil: {
    id: 'cinder_veil', name: 'Cinder Veil', nameZh: '烬幕', element: 'fire', target: 'ally',
    range: 3, radius: 0, power: 0, accuracy: 1, cooldown: 3, shield: { amount: 25, turns: 2 }, heal: 20, cleanse: ['burning'],
    desc: 'Ally recovers 20 HP, gains a 25-point shield and is cleansed of Burning.',
  },
  // ── Gale Ranger ──────────────────────────────────────────────────
  gale_arrow: {
    id: 'gale_arrow', name: 'Gale Arrow', nameZh: '疾风箭', element: 'physical', target: 'enemy',
    range: 4, radius: 0, power: 0.85, accuracy: 0.95, cooldown: 0,
    desc: 'Long-range arrow.',
  },
  oil_flask: {
    id: 'oil_flask', name: 'Oil Flask', nameZh: '油火瓶', element: 'oil', target: 'area',
    range: 4, radius: 1, power: 0, accuracy: 1, cooldown: 2, surface: 'oil', statuses: [{ id: 'slowed', stacks: 1, turns: 2 }],
    desc: 'Coats a radius-1 area in oil and slows foes inside.',
  },
  storm_arrow: {
    id: 'storm_arrow', name: 'Storm Arrow', nameZh: '雷鸣箭', element: 'lightning', target: 'enemy', tile: true,
    range: 5, radius: 0, power: 1.1, accuracy: 0.95, cooldown: 3,
    desc: 'Lightning arrow. On water it Electrifies: splash to every unit within 2 hexes.',
  },
  tailwind: {
    id: 'tailwind', name: 'Tailwind', nameZh: '顺风', element: 'physical', target: 'ally',
    range: 3, radius: 0, power: 0, accuracy: 1, cooldown: 3, statuses: [{ id: 'haste', stacks: 1, turns: 3 }], cleanse: ['slowed'],
    desc: 'Ally gains +1 Haste stack (+3 speed, max 2) and sheds Slowed.',
  },
  // ── Enemies ──────────────────────────────────────────────────────
  cleave: {
    id: 'cleave', name: 'Cleave', nameZh: '劈砍', element: 'physical', target: 'enemy',
    range: 1, radius: 0, power: 1.0, accuracy: 0.9, cooldown: 0, desc: 'Melee chop.',
  },
  fire_arrow: {
    id: 'fire_arrow', name: 'Fire Arrow', nameZh: '火矢', element: 'fire', target: 'enemy', tile: true,
    range: 4, radius: 0, power: 0.9, accuracy: 0.9, cooldown: 0, desc: 'Flaming arrow; ignites oil.',
  },
  rust_curse: {
    id: 'rust_curse', name: 'Rust Curse', nameZh: '锈蚀诅咒', element: 'physical', target: 'enemy',
    range: 3, radius: 0, power: 0.55, accuracy: 0.95, cooldown: 0, statuses: [{ id: 'weakened', stacks: 1, turns: 3 }],
    desc: 'Corrodes the target: +1 Weakened stack.',
  },
  oil_spit: {
    id: 'oil_spit', name: 'Oil Spit', nameZh: '喷油', element: 'oil', target: 'area',
    range: 3, radius: 1, power: 0, accuracy: 1, cooldown: 3, surface: 'oil', statuses: [{ id: 'slowed', stacks: 1, turns: 2 }],
    desc: 'Sprays oil over heroes, priming them for fire.',
  },
  bog_slam: {
    id: 'bog_slam', name: 'Bog Slam', nameZh: '泥沼重击', element: 'water', target: 'enemy',
    range: 1, radius: 0, power: 1.15, accuracy: 0.9, cooldown: 0, surface: 'water', desc: 'Heavy slam that leaves a puddle.',
  },
  brine_bolt: {
    id: 'brine_bolt', name: 'Brine Bolt', nameZh: '盐潮弹', element: 'water', target: 'enemy',
    range: 3, radius: 0, power: 0.8, accuracy: 0.95, cooldown: 0, statuses: [{ id: 'slowed', stacks: 1, turns: 2 }],
    desc: 'Stinging brine; slows the target.',
  },
  storm_claw: {
    id: 'storm_claw', name: 'Storm Claw', nameZh: '雷霆爪', element: 'physical', target: 'enemy',
    range: 2, radius: 0, power: 0.9, accuracy: 0.95, cooldown: 0, desc: 'Crackling talons with reach 2.',
  },
  magma_lash: {
    id: 'magma_lash', name: 'Magma Lash', nameZh: '熔岩鞭笞', element: 'fire', target: 'enemy', tile: true,
    range: 2, radius: 0, power: 1.0, accuracy: 0.95, cooldown: 0, desc: 'Molten whip with reach 2.',
  },
  ember_rain: {
    id: 'ember_rain', name: 'Ember Rain', nameZh: '余烬之雨', element: 'fire', target: 'area',
    range: 5, radius: 1, power: 0.75, accuracy: 0.95, cooldown: 3, desc: 'Burning hail over a radius-1 area.',
  },
  tempest_lance: {
    id: 'tempest_lance', name: 'Tempest Lance', nameZh: '风暴长枪', element: 'lightning', target: 'enemy', tile: true,
    range: 4, radius: 0, power: 0.85, accuracy: 0.95, cooldown: 2, desc: 'Lightning spear; electrifies water (splash within 2 hexes).',
  },
  maelstrom: {
    id: 'maelstrom', name: 'Maelstrom', nameZh: '怒涛漩涡', element: 'water', target: 'self',
    range: 0, radius: 2, power: 0.6, accuracy: 0.95, cooldown: 3, surface: 'water', desc: 'Radius-2 tidal burst around the Sovereign.',
  },
};

export const HERO_CLASSES: Record<string, UnitTemplate> = {
  ironclad: {
    id: 'ironclad', name: 'Ironclad Guardian', nameZh: '铁甲守卫', role: 'Vanguard / shields',
    maxHp: 150, atk: 15, def: 4, speed: 9, move: 3, color: '#8fb8de',
    skills: ['guard_strike', 'bulwark', 'tide_hammer', 'concussive_bash'],
  },
  pyromancer: {
    id: 'pyromancer', name: 'Pyromancer', nameZh: '炎术师', role: 'Burst caster / fire',
    maxHp: 95, atk: 18, def: 1, speed: 11, move: 3, color: '#ff8a4c',
    skills: ['ember_bolt', 'fireball', 'kindle', 'cinder_veil'],
  },
  ranger: {
    id: 'ranger', name: 'Gale Ranger', nameZh: '疾风游侠', role: 'Skirmisher / oil & lightning',
    maxHp: 105, atk: 16, def: 2, speed: 13, move: 4, color: '#7ee0a1',
    skills: ['gale_arrow', 'oil_flask', 'storm_arrow', 'tailwind'],
  },
};

export const ENEMY_TYPES: Record<string, UnitTemplate> = {
  ash_grunt: {
    id: 'ash_grunt', name: 'Ash Grunt', nameZh: '灰烬步卒', role: 'Melee',
    maxHp: 70, atk: 14, def: 2, speed: 8, move: 3, color: '#c9673f', skills: ['cleave'],
  },
  cinder_archer: {
    id: 'cinder_archer', name: 'Cinder Archer', nameZh: '余烬弓手', role: 'Ranged / fire',
    maxHp: 54, atk: 13, def: 1, speed: 10, move: 3, color: '#e09a3c', skills: ['fire_arrow'], resist: { fire: 0.5 },
  },
  rust_hexer: {
    id: 'rust_hexer', name: 'Rust Hexer', nameZh: '锈蚀咒师', role: 'Debuffer / oil',
    maxHp: 62, atk: 12, def: 1, speed: 9, move: 3, color: '#b07a54', skills: ['rust_curse', 'oil_spit'],
  },
  bog_brute: {
    id: 'bog_brute', name: 'Bog Brute', nameZh: '沼泽巨像', role: 'Heavy / water',
    maxHp: 120, atk: 17, def: 4, speed: 7, move: 2, color: '#5f8f7a', skills: ['bog_slam'], resist: { fire: 0.5, lightning: 1.25 },
  },
  tide_wisp: {
    id: 'tide_wisp', name: 'Tide Wisp', nameZh: '潮汐精魂', role: 'Summon / water (lightning-immune)',
    maxHp: 42, atk: 11, def: 0, speed: 12, move: 4, color: '#6fd3ff', skills: ['brine_bolt'], resist: { lightning: 0 },
  },
  ember_lord: {
    id: 'ember_lord', name: 'Varkhos, Ashen Sovereign', nameZh: '灰烬君王·瓦尔科斯', role: 'Elemental Lord (boss)',
    maxHp: 360, atk: 20, def: 3, speed: 10, move: 2, color: '#ff5a36', skills: ['magma_lash', 'ember_rain'],
    resist: { fire: 0.5, water: 1.5 }, burnImmune: true, isBoss: true,
  },
};

/** Phase-2 overrides applied when the Elemental Lord drops to <=50% HP. */
export const BOSS_PHASE2 = {
  name: 'Varkhos, Storm-Tide Sovereign',
  nameZh: '风暴潮君·瓦尔科斯',
  skills: ['storm_claw', 'tempest_lance', 'maelstrom'],
  speedBonus: 2,
  move: 3,
  resist: { lightning: 0, fire: 1.5, water: 1 },
  shield: 60,
  shieldTurns: 3,
  floodRadius: 2,
  summonType: 'tide_wisp',
  summonCount: 2,
};

export const ENCOUNTERS: EncounterDef[] = [
  {
    id: 'cinder-outskirts',
    index: 1,
    name: 'Cinder Outskirts',
    nameZh: '余烬外郭',
    intro: 'An oil trail snakes toward the Ash Legion vanguard. Flask it, light it, then finish them at the marsh.',
    map: [
      '.,..b....#.,.',
      '..b......ww..',
      '.,...r..www..',
      '....,o.b..,..',
      '....ooo......',
      '..b..o...,.b.',
      '.,....ww.....',
      '..r..b...ww.,',
      '.......#..www',
    ],
    heroes: [
      { type: 'pyromancer', col: 2, row: 3 },
      { type: 'ironclad', col: 3, row: 4 },
      { type: 'ranger', col: 2, row: 5 },
    ],
    enemies: [
      { type: 'ash_grunt', col: 8, row: 3 },
      { type: 'ash_grunt', col: 8, row: 5 },
      { type: 'cinder_archer', col: 10, row: 4 },
    ],
    victory: 'rout',
    turnLimit: 30,
  },
  {
    id: 'drowned-foundry',
    index: 2,
    name: 'Drowned Foundry',
    nameZh: '沉没铸厂',
    intro: 'Flooded channels split the foundry floor; oil vats leak on the far bank. A Rust Hexer primes you for the archers.',
    map: [
      '..#..www..#..',
      '.b...ww.o..,.',
      '....r.w.oo...',
      '..,...w..o.b.',
      '.....ww......',
      '..b...w.o..r.',
      '....r.w.oo...',
      '.,...ww..o.,.',
      '..#..www..#..',
    ],
    heroes: [
      { type: 'pyromancer', col: 1, row: 3 },
      { type: 'ironclad', col: 2, row: 4 },
      { type: 'ranger', col: 1, row: 5 },
    ],
    enemies: [
      { type: 'bog_brute', col: 8, row: 4 },
      { type: 'rust_hexer', col: 10, row: 2 },
      { type: 'cinder_archer', col: 11, row: 6 },
      { type: 'ash_grunt', col: 9, row: 5 },
      { type: 'ash_grunt', col: 10, row: 3 },
    ],
    victory: 'rout',
    turnLimit: 35,
  },
  {
    id: 'throne-of-embers',
    index: 3,
    name: 'Throne of Embers',
    nameZh: '灰烬王座',
    intro: 'Varkhos, the Elemental Lord, rises from the throne. At half health he sheds his ember crown and calls the storm tide.',
    map: [
      '...#.....#...',
      '.b...o.o.....',
      '....o...,..b.',
      '..#..,.r...#.',
      '......o......',
      '..#..,.r...#.',
      '....o...,..b.',
      '.b...o.o.....',
      '...#.....#...',
    ],
    heroes: [
      { type: 'pyromancer', col: 1, row: 3 },
      { type: 'ironclad', col: 2, row: 4 },
      { type: 'ranger', col: 1, row: 5 },
    ],
    enemies: [
      { type: 'ember_lord', col: 9, row: 4 },
      { type: 'ash_grunt', col: 8, row: 2 },
      { type: 'ash_grunt', col: 8, row: 6 },
    ],
    victory: 'boss',
    turnLimit: 45,
    summonPoints: [
      [11, 2],
      [11, 6],
    ],
  },
];

export const TERRAIN_CHARS: Record<string, { base: 'plain' | 'moss' | 'brush' | 'rubble' | 'wall'; surface: 'none' | 'oil' | 'water' }> = {
  '.': { base: 'plain', surface: 'none' },
  ',': { base: 'moss', surface: 'none' },
  b: { base: 'brush', surface: 'none' },
  r: { base: 'rubble', surface: 'none' },
  '#': { base: 'wall', surface: 'none' },
  o: { base: 'plain', surface: 'oil' },
  w: { base: 'plain', surface: 'water' },
};

export const BASE_MOVE_COST: Record<string, number> = {
  plain: 1,
  moss: 1,
  brush: 2,
  rubble: 3,
  wall: Number.POSITIVE_INFINITY,
};
