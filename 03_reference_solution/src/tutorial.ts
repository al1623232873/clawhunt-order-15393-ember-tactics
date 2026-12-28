/**
 * The tutorial: four short lessons on their own little maps, apart from the three battles. Every step names one
 * action; the board waits until the player has done it. The rules are the ones of the real game, and with a
 * fixed seed and fixed steps a lesson always plays out the same way.
 */
import * as E from './engine/index.ts';
import type { BattleState, Command, EncounterDef, Hex } from './engine/index.ts';

type Cell = [col: number, row: number];

export type Step =
  /** Something to read; `afterEnemies` first lets the enemies take their turns. */
  | { do: 'read'; text: string; look?: 'order'; afterEnemies?: boolean }
  | { do: 'move'; hero: string; to: Cell; text: string }
  | { do: 'skill'; hero: string; skill: string; at: Cell; text: string }
  | { do: 'end'; hero: string; text: string };

export interface Lesson {
  /** Short label on the lesson picker. */
  tab: string;
  title: string;
  seed: number;
  map: EncounterDef;
  steps: Step[];
  learned: string;
}

const MEADOW = ['.,.....,.', '..b...r..', '.........', '......b..', '.,.....,.'];

function field(n: number, name: string, nameZh: string, heroes: EncounterDef['heroes'], enemies: EncounterDef['enemies'], map = MEADOW): EncounterDef {
  return { id: `tutorial-${n}`, index: 0, name, nameZh, intro: name, map, heroes, enemies, victory: 'rout', turnLimit: 99 };
}

export const LESSONS: Lesson[] = [
  {
    tab: '移动和攻击',
    title: '移动、攻击、结束回合',
    seed: 2,
    map: field(1, 'Move, attack, end the turn', '移动和攻击', [{ type: 'ranger', col: 1, row: 2 }, { type: 'ironclad', col: 0, row: 3 }], [{ type: 'ash_grunt', col: 7, row: 2 }]),
    steps: [
      { do: 'move', hero: 'ranger', to: [3, 2], text: '蓝色是这回合能走到的范围。点<b>闪烁的格子</b>，让疾风游侠走过去' },
      { do: 'skill', hero: 'ranger', skill: 'gale_arrow', at: [7, 2], text: '射中灰烬步卒' },
      { do: 'read', look: 'order', text: '每回合能<b>移动 1 次、放 1 个技能</b>，两样都用完就换人。看最上面的<b>行动顺序</b>：接下来轮到铁甲守卫' },
      { do: 'move', hero: 'ironclad', to: [3, 3], text: '轮到铁甲守卫。它血厚，点<b>闪烁的格子</b>，让它顶到前面' },
      { do: 'end', hero: 'ironclad', text: '敌人太远，打不到。不想做的事可以不做，按 <b>E</b> 结束回合' },
      { do: 'skill', hero: 'ranger', skill: 'gale_arrow', at: [4, 2], text: '这次反过来，先攻击再移动' },
      { do: 'move', hero: 'ranger', to: [1, 2], text: '射完还能走。点<b>闪烁的格子</b>，退到安全的地方' },
    ],
    learned: '移动和技能<b>先后随意，也都可以不用</b>。选了技能又想移动，按 <b>Esc</b> 或右键返回',
  },
  {
    tab: '油 + 火',
    title: '油 + 火 = 连片起火',
    seed: 1,
    map: field(
      2,
      'Oil and fire',
      '油 + 火',
      [{ type: 'ranger', col: 2, row: 3 }, { type: 'pyromancer', col: 2, row: 1 }],
      [
        { type: 'ash_grunt', col: 6, row: 2, overrides: { move: 0 } },
        { type: 'ash_grunt', col: 6, row: 1, overrides: { move: 0 } },
        { type: 'ash_grunt', col: 6, row: 3, overrides: { move: 0 } },
      ],
    ),
    steps: [
      { do: 'skill', hero: 'ranger', skill: 'oil_flask', at: [6, 2], text: '先把油泼到敌人脚下' },
      { do: 'end', hero: 'ranger', text: '油铺好了，还差一把火。按 <b>E</b> 结束回合，换炎术师' },
      { do: 'skill', hero: 'pyromancer', skill: 'fireball', at: [6, 2], text: '用火去点油' },
      { do: 'end', hero: 'pyromancer', text: '整片油都烧起来了，三个敌人全部着火！按 <b>E</b> 结束回合，看看会怎样' },
      { do: 'read', afterEnemies: true, text: '着火的敌人<b>每次行动前掉 15% 生命</b>，一般烧 3 次，站在火里不走会一直烧。护盾也挡不住' },
    ],
    learned: '<b>游侠泼油，炎术师点火</b>。连在一起的油会全部烧起来，自己人站在上面也会着火',
  },
  {
    tab: '水 + 雷',
    title: '水 + 雷 = 周围触电',
    seed: 1,
    map: field(
      3,
      'Water and lightning',
      '水 + 雷',
      [{ type: 'ironclad', col: 4, row: 2, overrides: { gauge: 90 } }, { type: 'ranger', col: 2, row: 3 }],
      [
        { type: 'ash_grunt', col: 6, row: 2, overrides: { move: 0 } },
        { type: 'ash_grunt', col: 7, row: 1, overrides: { move: 0 } },
        { type: 'ash_grunt', col: 7, row: 3, overrides: { move: 0 } },
      ],
    ),
    steps: [
      { do: 'skill', hero: 'ironclad', skill: 'tide_hammer', at: [6, 2], text: '砸伤敌人，还会在地上留一滩水' },
      { do: 'move', hero: 'ironclad', to: [2, 2], text: '水会导电，<b>2 格内的自己人也会触电</b>。点<b>闪烁的格子</b>，先退远一点' },
      { do: 'skill', hero: 'ranger', skill: 'storm_arrow', at: [6, 2], text: '把雷打进水里' },
      { do: 'read', text: '一箭电到三个！触电的敌人<b>受伤，还会变慢</b>，更晚才轮到它们' },
    ],
    learned: '<b>铁甲铺水，游侠放雷</b>。地图上本来就有的水也能用。水碰到火会起雾，雾里更难打中',
  },
  {
    tab: 'Boss',
    title: 'Boss 半血变身，弱点反过来',
    seed: 1,
    map: {
      ...field(
        4,
        'The boss turns',
        'Boss 的弱点',
        [
          { type: 'ironclad', col: 4, row: 2, overrides: { gauge: 99 } },
          { type: 'ranger', col: 2, row: 3, overrides: { gauge: 85 } },
          { type: 'pyromancer', col: 2, row: 1, overrides: { gauge: 80 } },
        ],
        [{ type: 'ember_lord', col: 6, row: 2, overrides: { hp: 195, gauge: 70 } }],
      ),
      victory: 'boss',
      summonPoints: [
        [8, 0],
        [8, 4],
      ],
    },
    steps: [
      { do: 'skill', hero: 'ironclad', skill: 'tide_hammer', at: [6, 2], text: 'Boss 现在<b>怕水、不怕火</b>，用水砸它，伤害 ×1.5' },
      { do: 'read', text: '半血了，它<b>变身</b>了！弱点跟着反过来：现在<b>怕火、不怕雷</b>' },
      { do: 'end', hero: 'ironclad', text: '用水不再加伤害了。按 <b>E</b> 结束回合，换游侠' },
      { do: 'skill', hero: 'ranger', skill: 'oil_flask', at: [6, 2], text: '老办法，先泼油' },
      { do: 'end', hero: 'ranger', text: '按 <b>E</b> 结束回合，换炎术师' },
      { do: 'skill', hero: 'pyromancer', skill: 'fireball', at: [6, 2], text: '再点火' },
      { do: 'end', hero: 'pyromancer', text: 'Boss 着火了！按 <b>E</b> 结束回合，看它掉多少血' },
      { do: 'read', afterEnemies: true, text: 'Boss 着火后，<b>每次行动前掉 54 生命</b>，护盾也挡不住。火灭了就再来一次' },
    ],
    learned: '<b>变身前用水，变身后用油和火</b>。这就是第三关的打法',
  },
];

const hex = ([col, row]: Cell): Hex => E.offsetToAxial(col, row);

/** `n` counts from 1. */
export function createLesson(n: number): BattleState {
  const { map, seed } = LESSONS[n - 1];
  const state = E.createBattle(map, seed);
  state.log[0].text = `第 ${n} 课：${map.nameZh} · Lesson ${n}: ${map.name}`;
  return state;
}

/** The one command this step asks for; null while there is only something to read. */
export function wanted(step: Step): Command | null {
  if (step.do === 'move') return { t: 'move', unitId: step.hero, to: hex(step.to) };
  if (step.do === 'skill') return { t: 'skill', unitId: step.hero, skillId: step.skill, target: hex(step.at) };
  return step.do === 'end' ? { t: 'end', unitId: step.hero } : null;
}
