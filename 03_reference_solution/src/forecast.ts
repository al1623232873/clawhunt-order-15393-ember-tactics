/** Skill preview: what each unit takes if every hit lands, in the order the engine resolves it. Reads state only. */
import * as E from './engine/index.ts';
import type { BattleState, Hex, SkillDef, Tile, Unit } from './engine/index.ts';

export interface UnitForecast {
  /** Damage of the skill itself; null when the unit is only touched by the reaction. */
  direct: number | null;
  /** Chance to hit in percent (direct part only; reactions never miss). */
  hit: number;
  /** The hit chance is lowered by steam around the caster or the target. */
  fogged: boolean;
  /** Electrify splash damage. */
  splash: number;
  burns: boolean;
  kills: boolean;
  ally: boolean;
}

export function forecastSkill(state: BattleState, caster: Unit, skill: SkillDef, target: Hex): Map<string, UnitForecast> {
  const out = new Map<string, UnitForecast>();
  const area = E.skillArea(state, skill, target);
  const keys = new Set(area.map((h) => E.hexKey(h)));
  const tiles = area.map((h) => E.tileAt(state, h)).filter((t): t is Tile => !!t);
  const entry = (u: Unit): UnitForecast => {
    const f = out.get(u.id) ?? { direct: null, hit: 100, fogged: false, splash: 0, burns: false, kills: false, ally: !E.isFoe(caster, u) };
    out.set(u.id, f);
    return f;
  };
  const settle = (u: Unit, f: UnitForecast) => (f.kills = (f.direct ?? 0) + f.splash >= u.hp + u.shield);

  if (skill.power > 0) {
    for (const u of state.units) {
      if (!u.alive || !E.isFoe(caster, u) || !keys.has(E.hexKey(u))) continue;
      const f = entry(u);
      f.direct = E.computeDamage(caster, u, skill.power, skill.element);
      f.hit = Math.round(E.hitChance(state, caster, u, skill.accuracy) * 100);
      f.fogged = [caster, u].some((x) => E.tileAt(state, x)?.surface === 'steam');
      settle(u, f);
    }
  }
  // Units killed by the hit itself are gone before the reaction resolves.
  const standing = state.units.filter((u) => u.alive && !out.get(u.id)?.kills);

  if (skill.element === 'lightning' && tiles.some((t) => t.surface === 'water')) {
    for (const u of standing) {
      if (u.id === caster.id || E.hexDistance(u, target) > E.ELECTRIFY_RADIUS) continue;
      const splash = E.electrifyDamage(caster, u);
      if (splash <= 0) continue;
      const f = entry(u);
      f.splash = splash;
      settle(u, f);
    }
  } else if (skill.element === 'fire') {
    const chain = tiles.filter((t) => t.surface === 'oil');
    const lit = new Set(chain.map((t) => E.hexKey(t)));
    for (const t of chain) {
      for (const h of E.hexNeighbors(t)) {
        const next = E.tileAt(state, h);
        if (!next || next.surface !== 'oil' || lit.has(E.hexKey(h))) continue;
        lit.add(E.hexKey(h));
        chain.push(next);
      }
    }
    for (const u of standing) if (!u.burnImmune && lit.has(E.hexKey(u))) entry(u).burns = true;
  }
  return out;
}

export function forecastLabel(f: UnitForecast): string {
  const parts: string[] = [];
  if (f.direct !== null) parts.push(f.direct > 0 ? `-${f.direct} · ${f.hit}%` : '免疫');
  if (f.splash > 0) parts.push(`感电 -${f.splash}`);
  if (f.burns) parts.push(f.direct !== null ? '+燃烧' : '燃烧');
  if (f.ally) parts.push('误伤');
  if (f.kills) parts.push(f.ally ? '致死' : '击杀');
  return parts.join(' ');
}

/** One line for the mode banner covering everyone the skill touches, wherever it is aimed. */
export function forecastSummary(state: BattleState, forecast: Map<string, UnitForecast>): { damage: string; warning: string } {
  const named = [...forecast].map(([id, f]) => ({ f, name: E.getUnit(state, id)?.nameZh ?? id }));
  const hits = named
    .filter(({ f }) => f.direct !== null)
    .map(({ f, name }) => `${name} ${f.direct}${f.splash > 0 ? `+${f.splash}` : ''}（命中 ${f.hit}%${f.kills ? '，击杀' : ''}）`);
  const splashed = named.filter(({ f }) => f.direct === null && f.splash > 0 && !f.ally).map(({ f, name }) => `${name} ${f.splash}${f.kills ? '（击杀）' : ''}`);
  const burning = named.filter(({ f }) => f.burns && !f.ally).length;
  const allies = named
    .filter(({ f }) => f.ally)
    .map(({ f, name }) => `${name}${f.splash > 0 ? ` 感电 ${f.splash}` : ''}${f.burns ? ' 着火' : ''}${f.kills ? '（致死）' : ''}`);
  return {
    damage: [
      hits.length ? `预计伤害 ${hits.join('、')}` : '',
      splashed.length ? `感电 ${splashed.join('、')}` : '',
      burning ? `点燃 ${burning} 个敌人` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    warning: [named.some(({ f }) => f.fogged) ? '蒸汽 −35%' : '', allies.length ? `误伤 ${allies.join('、')}` : ''].filter(Boolean).join(' · '),
  };
}
