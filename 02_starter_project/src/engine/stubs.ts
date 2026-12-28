/**
 * Engine contract stubs for candidates building the decoupled deterministic combat engine.
 * Your engine entry is `src/engine/index.ts`; required exports: 01_prompt/engine_api_contract.md.
 * Keep this module free of DOM globals and ambient randomness so Node tests can import it directly.
 */
import type { Hex } from '../hex.ts';

export type ElementKind = 'physical' | 'fire' | 'water' | 'lightning' | 'oil';
export type SurfaceKind = 'none' | 'oil' | 'water' | 'burning' | 'steam';

export type CombatCommand =
  | { t: 'move'; unitId: string; to: Hex }
  | { t: 'skill'; unitId: string; skillId: string; target: Hex }
  | { t: 'end'; unitId: string };

export interface EngineStateSummary {
  encounterIndex: number;
  seed: number;
  clock: number;
  outcome: 'ongoing' | 'victory' | 'defeat';
}

export function createStarterStubSummary(encounterIndex: number, seed: number): EngineStateSummary {
  return { encounterIndex, seed: seed >>> 0, clock: 0, outcome: 'ongoing' };
}
