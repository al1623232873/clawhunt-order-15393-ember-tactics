/**
 * Public surface of the pure EmberTactics combat engine.
 * Importable from the browser (Vite) and directly from Node >= 22.18 (native type stripping).
 */
export * from './types.ts';
export * from './rng.ts';
export * from './hex.ts';
export * from './content.ts';
export * from './grid.ts';
export * from './pathfinding.ts';
export * from './battle.ts';
export * from './ai.ts';

export const ENGINE_VERSION = '1.0.0';
