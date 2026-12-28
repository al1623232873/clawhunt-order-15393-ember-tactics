/**
 * Presentation-only Chinese copy. The engine and the starter JSON keep their
 * English descriptions; nothing here can influence rules or state hashes.
 */
import type { Element } from './engine/index.ts';

export const SKILL_DESC_ZH: Record<string, string> = {
  guard_strike: '用塔盾近身猛击单个敌人。',
  bulwark: '自身与相邻友军获得 35 点护盾，持续 2 回合。',
  tide_hammer: '伤害并铺水半径 1 的区域；扑灭燃烧并升起蒸汽。',
  concussive_bash: '近身重击，使目标眩晕并跳过下一回合。',
  ember_bolt: '单体火焰弹；也可瞄准空格点燃油面。',
  fireball: '半径 1 爆炸；引燃相连油面，把水面蒸成迷雾。',
  kindle: '友军（可选自己）伤害 +20%，最多叠 3 层。',
  cinder_veil: '友军回复 20 生命、获得 25 护盾并解除燃烧。',
  gale_arrow: '远程单体箭矢。',
  oil_flask: '给半径 1 的区域铺油，并让其中敌人迟缓。',
  storm_arrow: '雷电箭；命中水面时 2 格内敌我都会感电（自己和免疫雷的单位除外）。',
  tailwind: '友军速度 +3（最多 2 层），并解除迟缓。',
};

export const ENCOUNTER_INTRO_ZH: Record<number, string> = {
  1: '先泼油，再点火，最后在沼泽边收尾',
  2: '水道分割战场，小心咒师泼油后的火矢',
  3: '半血时领主褪去火冠，唤来风暴潮',
};

/** Shown after a defeat. */
export const DEFEAT_TIP_ZH: Record<number, string> = {
  1: '游侠把油泼到敌人脚下，炎术师再点火，整片一起烧',
  2: '雷打在有水的格子上，2 格内的敌人都会触电变慢；自己人先站开',
  3: '变身前怕水，用「潮涌重锤」砸；半血变身后怕火、不怕雷，先泼油再点火',
};

export const ROLE_ZH: Record<string, string> = {
  ironclad: '前排 · 护盾',
  pyromancer: '爆发 · 火焰',
  ranger: '游击 · 油与雷',
  ash_grunt: '近战',
  cinder_archer: '远程 · 火焰',
  rust_hexer: '削弱 · 泼油',
  bog_brute: '重装 · 水',
  tide_wisp: '召唤物 · 水（免疫雷）',
  ember_lord: '元素领主',
};

export const ELEMENT_ZH: Record<Element, string> = {
  physical: '物理',
  fire: '火',
  water: '水',
  lightning: '雷',
  oil: '油',
};

export function reasonZh(reason: string): string {
  if (/Elemental Lord/.test(reason)) return '元素领主已被击败';
  if (/All foes/.test(reason)) return '敌军全灭';
  if (/All heroes/.test(reason)) return '英雄全部倒下';
  if (/Turn limit/.test(reason)) return '超出回合上限';
  return reason;
}

/** Player-facing text for the reasons returned by `canUseSkill`. */
export function useErrorZh(reason: string): string {
  if (/range/.test(reason)) return '目标超出射程';
  if (/needs an ally/.test(reason)) return '需要选择友军';
  if (/needs an enemy/.test(reason)) return '需要选择敌人';
  if (/blocked/.test(reason)) return '石柱挡住了，不能作为目标';
  if (/cooldown/.test(reason)) return '技能冷却中';
  if (/acted/.test(reason)) return '本回合已经行动过';
  if (/self/.test(reason)) return '只能对自己施放';
  return '不能对这里施放';
}
