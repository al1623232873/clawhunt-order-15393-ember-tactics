import './style.css';
import * as E from './engine/index.ts';
import type { BattleState, Command, Hex, Tile, Unit } from './engine/index.ts';
import { Sfx } from './audio.ts';
import { Fx } from './fx.ts';
import { ELEMENT_COLORS, STATUS_COLORS, UNIT_GLYPH, glyphSvg, skillIconSvg } from './icons.ts';
import { Renderer } from './render.ts';

const TERRAIN_ZH: Record<string, string> = {
  plain: '灰岩平地 Plain',
  moss: '苔藓地 Moss',
  brush: '灌木丛 Brush (移动+1)',
  rubble: '废墟碎石 Rubble (移动+2)',
  wall: '石柱障碍 Wall (不可通行)',
};

const SURFACE_INFO: Record<string, { name: string; hint: string }> = {
  none: { name: '干燥 Dry', hint: '无元素附着。可泼油或布水准备连锁反应。' },
  oil: { name: '油面 Oil', hint: '遇火引燃整片连通油面 → 燃烧（每回合15%最大HP真伤）。' },
  water: { name: '浅水 Water (移动+1)', hint: '遇雷触发2格感电扩散；遇火蒸发为蒸汽迷雾。' },
  burning: { name: '燃烧 Burning', hint: '经过或停留附加燃烧（15%真伤）；遇水扑灭并升腾蒸汽。' },
  steam: { name: '蒸汽迷雾 Steam Fog', hint: '雾内发动或承受攻击时命中率 −35%。' },
};

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj);
    for (const v of Object.values(obj as Record<string, unknown>)) {
      if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
    }
  }
  return obj;
}

function parseQuery(): { encounter: number; seed: number; fast: boolean; auto: boolean } {
  const sp = new URLSearchParams(window.location.search);
  const encRaw = Number(sp.get('encounter') ?? '1');
  const encounter = encRaw === 2 || encRaw === 3 ? encRaw : 1;
  const seedRaw = sp.get('seed');
  const seed = seedRaw !== null && seedRaw !== '' && Number.isFinite(Number(seedRaw)) ? (Number(seedRaw) >>> 0) : 15393;
  const fast = sp.get('fast') === '1' || sp.get('fast') === 'true';
  const auto = sp.get('auto') === '1' || sp.get('auto') === 'true';
  return { encounter, seed, fast, auto };
}

class EmberTacticsApp {
  state: BattleState;
  sfx: Sfx;
  fx: Fx;
  renderer: Renderer;
  canvas: HTMLCanvasElement;

  selectedSkillId: string | null = null;
  cursor: Hex | null = null;
  inspectedUnitId: string | null = null;
  autoBattle = false;
  speedIndex = 0; // 0: 1x, 1: 2x, 2: 6x
  readonly speeds = [1, 2, 6] as const;

  // Deterministic replay playback state
  replaying = false;
  replayQueue: Command[] = [];
  replayExpectedHash = '';
  lastRecorded: { encounterIndex: number; seed: number; commands: Command[]; hash: string } | null = null;

  // Pending AI command queue for step-by-step animation
  aiQueue: Command[] = [];
  aiCooldownMs = 0;

  // Frame timing metrics
  lastTime = 0;
  frameDeltas: number[] = [];
  frameWorks: number[] = [];
  framesRendered = 0;
  hudDirty = true;
  outcomeShown = false;

  // DOM refs
  elSubtitle = document.getElementById('encounter-subtitle') as HTMLElement;
  elRoundPill = document.getElementById('round-pill') as HTMLElement;
  elSeedInput = document.getElementById('seed-input') as HTMLInputElement;
  elBtnSpeed = document.getElementById('btn-speed') as HTMLButtonElement;
  elBtnAuto = document.getElementById('btn-auto') as HTMLButtonElement;
  elBtnReplay = document.getElementById('btn-replay') as HTMLButtonElement;
  elBtnMute = document.getElementById('btn-mute') as HTMLButtonElement;
  elBtnRestart = document.getElementById('btn-restart') as HTMLButtonElement;
  elBtnHelp = document.getElementById('btn-help') as HTMLButtonElement;
  elTimeline = document.getElementById('timeline-strip') as HTMLElement;
  elBossBar = document.getElementById('boss-bar') as HTMLElement;
  elBossName = document.getElementById('boss-name') as HTMLElement;
  elBossPhaseTag = document.getElementById('boss-phase-tag') as HTMLElement;
  elBossHpText = document.getElementById('boss-hp-text') as HTMLElement;
  elBossHpFill = document.getElementById('boss-hp-fill') as HTMLElement;
  elBossShieldFill = document.getElementById('boss-shield-fill') as HTMLElement;
  elModeBanner = document.getElementById('mode-banner') as HTMLElement;
  elActorSummary = document.getElementById('actor-summary') as HTMLElement;
  elSkillBar = document.getElementById('skill-bar') as HTMLElement;
  elBtnCancel = document.getElementById('btn-cancel') as HTMLButtonElement;
  elBtnEndTurn = document.getElementById('btn-end-turn') as HTMLButtonElement;
  elUnitTeam = document.getElementById('unit-team-badge') as HTMLElement;
  elUnitCard = document.getElementById('unit-card') as HTMLElement;
  elTileCoords = document.getElementById('tile-coords') as HTMLElement;
  elTileCard = document.getElementById('tile-card') as HTMLElement;
  elHashPill = document.getElementById('hash-pill') as HTMLElement;
  elCombatLog = document.getElementById('combat-log') as HTMLOListElement;
  elOutcomeModal = document.getElementById('outcome-modal') as HTMLElement;
  elOutcomeTitle = document.getElementById('outcome-title') as HTMLElement;
  elOutcomeReason = document.getElementById('outcome-reason') as HTMLElement;
  elOutcomeStats = document.getElementById('outcome-stats') as HTMLElement;
  elBtnNextEnc = document.getElementById('btn-next-enc') as HTMLButtonElement;
  elBtnModalReplay = document.getElementById('btn-modal-replay') as HTMLButtonElement;
  elBtnModalRestart = document.getElementById('btn-modal-restart') as HTMLButtonElement;
  elHelpModal = document.getElementById('help-modal') as HTMLElement;
  elBtnHelpClose = document.getElementById('btn-help-close') as HTMLButtonElement;
  encTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.enc-tab'));

  constructor() {
    const q = parseQuery();
    this.canvas = document.getElementById('board') as HTMLCanvasElement;
    this.renderer = new Renderer(this.canvas);
    this.sfx = new Sfx();
    this.state = E.createBattle(q.encounter, q.seed);
    this.fx = new Fx(this.sfx, () => this.state);
    this.fx.reset(this.state);

    if (q.fast) {
      this.speedIndex = 2;
      this.fx.speed = this.speeds[this.speedIndex];
    }
    this.autoBattle = q.auto;
    this.elSeedInput.value = String(this.state.seed);
    this.focusActiveUnit();
    this.bindEvents();
    this.installProbe();
    this.renderer.layout(this.state);
    this.renderHud();
    requestAnimationFrame((t) => this.loop(t));
  }

  private installProbe(): void {
    const self = this;
    Object.defineProperty(window, '__RPG_STATE__', {
      enumerable: true,
      configurable: false,
      get() {
        return self.buildSnapshot();
      },
    });
  }

  private buildSnapshot() {
    const s = this.state;
    const active = s.activeId ? E.getUnit(s, s.activeId) ?? null : null;
    const counts = { oil: 0, water: 0, burning: 0, steam: 0 };
    const byKey: Record<string, string> = {};
    for (const k in s.tiles) {
      const surf = s.tiles[k].surface;
      if (surf !== 'none') {
        counts[surf]++;
        byKey[k] = surf;
      }
    }
    const reachable: Hex[] = [];
    const skillTargets: Hex[] = [];
    if (active && active.team === 'hero' && s.outcome === 'ongoing' && s.turn) {
      if (!s.turn.hasMoved) {
        const reach = E.reachableTiles(s, active, E.effectiveMove(active));
        for (const k of reach.keys()) {
          if (k !== E.hexKey(active)) reachable.push(E.parseHexKey(k));
        }
      }
      if (this.selectedSkillId && !s.turn.hasActed) {
        for (const h of E.validSkillTargets(s, active, this.selectedSkillId)) skillTargets.push(h);
      }
    }
    const rect = this.canvas.getBoundingClientRect();
    const sorted = [...this.frameDeltas].sort((a, b) => a - b);
    const avgMs = sorted.length ? Number((sorted.reduce((a, b) => a + b, 0) / sorted.length).toFixed(2)) : 0;
    const p95Ms = sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2)) : 0;
    const avgWorkMs = this.frameWorks.length
      ? Number((this.frameWorks.reduce((a, b) => a + b, 0) / this.frameWorks.length).toFixed(2))
      : 0;

    const hash = E.stateHash(s);

    return deepFreeze({
      version: E.ENGINE_VERSION,
      encounterId: s.encounterId,
      encounterIndex: s.encounterIndex,
      encounterName: s.encounterName,
      seed: s.seed,
      clock: s.clock,
      round: E.currentRound(s),
      turnLimit: s.turnLimit,
      activeId: s.activeId,
      activeUnitId: s.activeId,
      activeTeam: active?.team ?? null,
      turn: s.turn ? { ...s.turn } : null,
      outcome: s.outcome,
      outcomeReason: s.outcomeReason,
      selectedSkillId: this.selectedSkillId,
      cursor: this.cursor ? { ...this.cursor } : null,
      autoBattle: this.autoBattle,
      speed: this.fx.speed,
      muted: this.sfx.muted,
      animating: this.fx.busy,
      replaying: this.replaying,
      timeline: E.predictTimeline(s, 10),
      units: s.units.map((u) => {
        const off = E.axialToOffset(u);
        return {
          id: u.id,
          type: u.type,
          name: u.name,
          nameZh: u.nameZh,
          team: u.team,
          q: u.q,
          r: u.r,
          col: off.col,
          row: off.row,
          hp: u.hp,
          maxHp: u.maxHp,
          shield: u.shield,
          shieldTurns: u.shieldTurns,
          atk: u.atk,
          def: u.def,
          speed: u.speed,
          effectiveSpeed: E.effectiveSpeed(u),
          move: u.move,
          effectiveMove: E.effectiveMove(u),
          gauge: u.gauge,
          alive: u.alive,
          isBoss: u.isBoss,
          phase: u.phase,
          skills: [...u.skills],
          cooldowns: { ...u.cooldowns },
          statuses: u.statuses.map((st) => ({ ...st })),
        };
      }),
      surfaces: { ...counts, byKey },
      reactions: { ...s.stats.reactions },
      damageDealt: s.stats.damageDealt,
      turns: s.stats.turns,
      commandCount: s.commands.length,
      logSize: s.log.length,
      logCount: s.log.length,
      recentLog: s.log.slice(-12).map((l) => ({ ...l })),
      hash,
      stateHash: hash,
      avgFrameMs: avgMs,
      layout: {
        hexSize: Number(this.renderer.size.toFixed(3)),
        ox: Number(this.renderer.ox.toFixed(3)),
        oy: Number(this.renderer.oy.toFixed(3)),
        canvasLeft: Number(rect.left.toFixed(2)),
        canvasTop: Number(rect.top.toFixed(2)),
        canvasWidth: Number(rect.width.toFixed(2)),
        canvasHeight: Number(rect.height.toFixed(2)),
      },
      validTargets: { reachable, skillTargets },
      audio: { state: this.sfx.state, muted: this.sfx.muted, requested: this.sfx.requested, played: this.sfx.played },
      perf: { frames: this.framesRendered, avgMs, p95Ms, avgWorkMs },
    });
  }

  private focusActiveUnit(): void {
    const active = this.state.activeId ? E.getUnit(this.state, this.state.activeId) : undefined;
    if (active) {
      this.cursor = { q: active.q, r: active.r };
      this.inspectedUnitId = active.id;
    }
  }

  startEncounter(index: number, seed: number): void {
    this.replaying = false;
    this.replayQueue = [];
    this.aiQueue = [];
    this.selectedSkillId = null;
    this.outcomeShown = false;
    this.elOutcomeModal.classList.add('hidden');
    this.state = E.createBattle(index, seed);
    this.elSeedInput.value = String(this.state.seed);
    this.fx.reset(this.state);
    this.renderer.layout(this.state);
    this.focusActiveUnit();
    this.hudDirty = true;
    this.renderHud();
  }

  startReplay(): void {
    const cmds = this.state.commands.length
      ? (JSON.parse(JSON.stringify(this.state.commands)) as Command[])
      : this.lastRecorded
        ? (JSON.parse(JSON.stringify(this.lastRecorded.commands)) as Command[])
        : [];
    if (!cmds.length) {
      this.sfx.play('error');
      this.fx.banner('无可回放指令 NO COMMANDS', 'Perform at least one move or skill first', '#a69c92', false, 1200);
      return;
    }
    const encIdx = this.state.commands.length ? this.state.encounterIndex : (this.lastRecorded?.encounterIndex ?? this.state.encounterIndex);
    const seed = this.state.commands.length ? this.state.seed : (this.lastRecorded?.seed ?? this.state.seed);
    const expectedHash = this.state.commands.length ? E.stateHash(this.state) : (this.lastRecorded?.hash ?? '');
    this.lastRecorded = { encounterIndex: encIdx, seed, commands: cmds, hash: expectedHash };

    this.autoBattle = false;
    this.aiQueue = [];
    this.selectedSkillId = null;
    this.outcomeShown = false;
    this.elOutcomeModal.classList.add('hidden');
    this.state = E.createBattle(encIdx, seed);
    this.fx.reset(this.state);
    this.renderer.layout(this.state);
    this.replaying = true;
    this.replayQueue = [...cmds];
    this.replayExpectedHash = expectedHash;
    this.fx.banner('▶ 确定性回放 REPLAY', `Seed ${seed} · ${cmds.length} commands`, '#8fb8de', false, 1300);
    this.hudDirty = true;
  }

  private dispatch(cmd: Command): boolean {
    const res = E.applyCommand(this.state, cmd);
    if (!res.ok) {
      this.sfx.play('error');
      return false;
    }
    this.fx.enqueue(res.events, this.state);
    if (this.state.commands.length > 0) {
      this.lastRecorded = {
        encounterIndex: this.state.encounterIndex,
        seed: this.state.seed,
        commands: JSON.parse(JSON.stringify(this.state.commands)) as Command[],
        hash: E.stateHash(this.state),
      };
    }
    if (cmd.t === 'skill' || cmd.t === 'end') this.selectedSkillId = null;
    if (this.state.activeId && this.state.activeId !== cmd.unitId) {
      const next = E.getUnit(this.state, this.state.activeId);
      if (next && next.team === 'hero') {
        this.cursor = { q: next.q, r: next.r };
        this.inspectedUnitId = next.id;
      }
    }
    this.hudDirty = true;
    return true;
  }

  private selectSkill(skillId: string): void {
    if (this.replaying || this.fx.busy || this.state.outcome !== 'ongoing') return;
    const hero = this.activeHero();
    if (!hero || !this.state.turn || this.state.turn.hasActed) return;
    if (!hero.skills.includes(skillId) || (hero.cooldowns[skillId] ?? 0) > 0) {
      this.sfx.play('error');
      return;
    }
    const skill = E.SKILLS[skillId];
    // Pressing an already-selected self skill casts it immediately
    if (this.selectedSkillId === skillId && skill.target === 'self') {
      this.dispatch({ t: 'skill', unitId: hero.id, skillId, target: { q: hero.q, r: hero.r } });
      return;
    }
    this.selectedSkillId = this.selectedSkillId === skillId ? null : skillId;
    this.sfx.play('select');
    if (this.selectedSkillId) {
      const targets = E.validSkillTargets(this.state, hero, this.selectedSkillId);
      if (skill.target === 'self') {
        this.cursor = { q: hero.q, r: hero.r };
      } else if (targets.length) {
        const occupied = targets.find((h) => {
          const u = E.unitAt(this.state, h);
          return u && (skill.target === 'ally' ? u.team === 'hero' : u.team === 'enemy');
        });
        this.cursor = occupied ?? targets[0];
      }
    }
    this.hudDirty = true;
  }

  private activeHero(): Unit | null {
    if (!this.state.activeId) return null;
    const u = E.getUnit(this.state, this.state.activeId);
    return u && u.alive && u.team === 'hero' ? u : null;
  }

  private handleTileAction(hex: Hex): void {
    if (!this.state.tiles[E.hexKey(hex)]) return;
    this.cursor = { q: hex.q, r: hex.r };
    const occ = E.unitAt(this.state, hex);
    if (occ) this.inspectedUnitId = occ.id;

    if (this.replaying || this.autoBattle || this.fx.busy || this.state.outcome !== 'ongoing') {
      this.hudDirty = true;
      return;
    }
    const hero = this.activeHero();
    if (!hero || !this.state.turn) {
      this.hudDirty = true;
      return;
    }
    if (this.selectedSkillId) {
      if (E.canUseSkill(this.state, hero, this.selectedSkillId, hex) === null) {
        this.dispatch({ t: 'skill', unitId: hero.id, skillId: this.selectedSkillId, target: hex });
      } else {
        this.sfx.play('error');
      }
      this.hudDirty = true;
      return;
    }
    // Move mode: click reachable tile to move, or enemy in basic attack range to strike
    if (!this.state.turn.hasMoved) {
      const reach = E.reachableTiles(this.state, hero, E.effectiveMove(hero));
      const k = E.hexKey(hex);
      if (reach.has(k) && k !== E.hexKey(hero)) {
        this.dispatch({ t: 'move', unitId: hero.id, to: hex });
        return;
      }
    }
    if (!this.state.turn.hasActed && occ && E.isFoe(hero, occ)) {
      const basic = hero.skills[0];
      if (E.canUseSkill(this.state, hero, basic, hex) === null) {
        this.dispatch({ t: 'skill', unitId: hero.id, skillId: basic, target: hex });
        return;
      }
    }
    this.hudDirty = true;
  }

  private moveCursorByOffset(dc: number, dr: number): void {
    const base = this.cursor ?? (this.state.activeId ? E.getUnit(this.state, this.state.activeId) : null) ?? { q: 0, r: 0 };
    const off = E.axialToOffset(base);
    const col = Math.max(0, Math.min(this.state.cols - 1, off.col + dc));
    const row = Math.max(0, Math.min(this.state.rows - 1, off.row + dr));
    const next = E.offsetToAxial(col, row);
    if (this.state.tiles[E.hexKey(next)]) {
      this.cursor = next;
      const occ = E.unitAt(this.state, next);
      if (occ) this.inspectedUnitId = occ.id;
      this.hudDirty = true;
    }
  }

  private cycleTargets(): void {
    const hero = this.activeHero();
    if (!hero) return;
    let list: Hex[] = [];
    if (this.selectedSkillId) {
      list = E.validSkillTargets(this.state, hero, this.selectedSkillId);
      // Prioritize occupied enemy/ally tiles first
      const skill = E.SKILLS[this.selectedSkillId];
      list.sort((a, b) => {
        const ua = E.unitAt(this.state, a);
        const ub = E.unitAt(this.state, b);
        const pa = ua && (skill.target === 'ally' ? ua.team === 'hero' : ua.team === 'enemy') ? 0 : 1;
        const pb = ub && (skill.target === 'ally' ? ub.team === 'hero' : ub.team === 'enemy') ? 0 : 1;
        return pa - pb || E.hexDistance(hero, a) - E.hexDistance(hero, b);
      });
    } else {
      list = this.state.units.filter((u) => u.alive && u.team === 'enemy').map((u) => ({ q: u.q, r: u.r }));
    }
    if (!list.length) return;
    const idx = this.cursor ? list.findIndex((h) => E.hexEquals(h, this.cursor as Hex)) : -1;
    const next = list[(idx + 1) % list.length];
    this.cursor = { q: next.q, r: next.r };
    const occ = E.unitAt(this.state, next);
    if (occ) this.inspectedUnitId = occ.id;
    this.sfx.play('select');
    this.hudDirty = true;
  }

  private bindEvents(): void {
    const unlock = () => this.sfx.unlock();

    this.canvas.addEventListener('pointermove', (ev) => {
      const rect = this.canvas.getBoundingClientRect();
      const h = this.renderer.screenToHex(ev.clientX - rect.left, ev.clientY - rect.top);
      if (this.state.tiles[E.hexKey(h)] && (!this.cursor || !E.hexEquals(this.cursor, h))) {
        this.cursor = h;
        const occ = E.unitAt(this.state, h);
        if (occ) this.inspectedUnitId = occ.id;
        this.hudDirty = true;
      }
    });

    this.canvas.addEventListener('pointerdown', (ev) => {
      unlock();
      if (ev.button === 2) {
        if (this.selectedSkillId) {
          this.selectedSkillId = null;
          this.hudDirty = true;
        }
        return;
      }
      if (ev.button !== 0) return;
      const rect = this.canvas.getBoundingClientRect();
      const h = this.renderer.screenToHex(ev.clientX - rect.left, ev.clientY - rect.top);
      this.handleTileAction(h);
    });

    this.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

    this.encTabs.forEach((btn) => {
      btn.addEventListener('click', () => {
        unlock();
        const idx = Number(btn.dataset.enc || '1');
        const seed = Math.max(0, Number(this.elSeedInput.value) || 15393) >>> 0;
        this.startEncounter(idx, seed);
      });
    });

    this.elSeedInput.addEventListener('change', () => {
      unlock();
      const seed = Math.max(0, Number(this.elSeedInput.value) || 15393) >>> 0;
      this.startEncounter(this.state.encounterIndex, seed);
    });

    this.elBtnSpeed.addEventListener('click', () => {
      unlock();
      this.speedIndex = (this.speedIndex + 1) % this.speeds.length;
      this.fx.speed = this.speeds[this.speedIndex];
      this.hudDirty = true;
    });

    this.elBtnAuto.addEventListener('click', () => {
      unlock();
      this.autoBattle = !this.autoBattle;
      this.selectedSkillId = null;
      this.hudDirty = true;
    });

    this.elBtnReplay.addEventListener('click', () => {
      unlock();
      this.startReplay();
    });

    this.elBtnMute.addEventListener('click', () => {
      unlock();
      this.sfx.setMuted(!this.sfx.muted);
      this.hudDirty = true;
    });

    this.elBtnRestart.addEventListener('click', () => {
      unlock();
      const seed = Math.max(0, Number(this.elSeedInput.value) || this.state.seed) >>> 0;
      this.startEncounter(this.state.encounterIndex, seed);
    });

    this.elBtnHelp.addEventListener('click', () => {
      unlock();
      this.elHelpModal.classList.toggle('hidden');
    });

    this.elBtnHelpClose.addEventListener('click', () => {
      this.elHelpModal.classList.add('hidden');
    });

    this.elBtnCancel.addEventListener('click', () => {
      unlock();
      this.selectedSkillId = null;
      this.hudDirty = true;
    });

    this.elBtnEndTurn.addEventListener('click', () => {
      unlock();
      const hero = this.activeHero();
      if (hero && !this.fx.busy && !this.replaying && !this.autoBattle) {
        this.dispatch({ t: 'end', unitId: hero.id });
      }
    });

    this.elBtnNextEnc.addEventListener('click', () => {
      unlock();
      const next = Math.min(3, this.state.encounterIndex + 1);
      this.startEncounter(next, this.state.seed);
    });

    this.elBtnModalReplay.addEventListener('click', () => {
      unlock();
      this.startReplay();
    });

    this.elBtnModalRestart.addEventListener('click', () => {
      unlock();
      this.startEncounter(this.state.encounterIndex, this.state.seed);
    });

    window.addEventListener('resize', () => {
      this.renderer.layout(this.state);
    });

    window.addEventListener('keydown', (ev) => {
      if (document.activeElement === this.elSeedInput) {
        if (ev.key === 'Enter') this.elSeedInput.blur();
        return;
      }
      unlock();
      const k = ev.key;
      if (k === 'Escape') {
        if (!this.elHelpModal.classList.contains('hidden')) {
          this.elHelpModal.classList.add('hidden');
          return;
        }
        this.selectedSkillId = null;
        this.hudDirty = true;
        return;
      }
      if (k === 'h' || k === 'H') {
        this.elHelpModal.classList.toggle('hidden');
        return;
      }
      if (!this.elHelpModal.classList.contains('hidden')) return;

      if (k === 'ArrowLeft') {
        ev.preventDefault();
        this.moveCursorByOffset(-1, 0);
      } else if (k === 'ArrowRight') {
        ev.preventDefault();
        this.moveCursorByOffset(1, 0);
      } else if (k === 'ArrowUp') {
        ev.preventDefault();
        this.moveCursorByOffset(0, -1);
      } else if (k === 'ArrowDown') {
        ev.preventDefault();
        this.moveCursorByOffset(0, 1);
      } else if (k === 'Tab') {
        ev.preventDefault();
        this.cycleTargets();
      } else if (k === 'Enter' || k === ' ') {
        ev.preventDefault();
        if (this.cursor) this.handleTileAction(this.cursor);
      } else if (k >= '1' && k <= '4') {
        const hero = this.activeHero();
        if (hero) {
          const skillId = hero.skills[Number(k) - 1];
          if (skillId) this.selectSkill(skillId);
        }
      } else if (k === 'e' || k === 'E') {
        const hero = this.activeHero();
        if (hero && !this.fx.busy && !this.replaying && !this.autoBattle) {
          this.dispatch({ t: 'end', unitId: hero.id });
        }
      } else if (k === 'a' || k === 'A') {
        this.autoBattle = !this.autoBattle;
        this.selectedSkillId = null;
        this.hudDirty = true;
      } else if (k === 'f' || k === 'F') {
        this.speedIndex = (this.speedIndex + 1) % this.speeds.length;
        this.fx.speed = this.speeds[this.speedIndex];
        this.hudDirty = true;
      } else if (k === 'm' || k === 'M') {
        this.sfx.setMuted(!this.sfx.muted);
        this.hudDirty = true;
      } else if (k === 'r' || k === 'R') {
        this.startEncounter(this.state.encounterIndex, this.state.seed);
      }
    });
  }

  private tickAutomation(dtMs: number): void {
    if (this.fx.busy) return;

    if (this.replaying) {
      this.aiCooldownMs -= dtMs;
      if (this.aiCooldownMs > 0) return;
      const next = this.replayQueue.shift();
      if (next) {
        const res = E.applyCommand(this.state, next);
        if (res.ok) this.fx.enqueue(res.events, this.state);
        this.aiCooldownMs = Math.max(20, 120 / this.fx.speed);
        this.hudDirty = true;
      } else {
        this.replaying = false;
        const hash = E.stateHash(this.state);
        const matched = !this.replayExpectedHash || hash === this.replayExpectedHash;
        this.fx.banner(
          matched ? '✓ 回放一致 REPLAY MATCHED' : '⚠ 回放分歧 REPLAY MISMATCH',
          `Hash ${hash}`,
          matched ? '#5fdc6a' : '#ff5a4a',
          false,
          1800,
        );
        this.hudDirty = true;
      }
      return;
    }

    if (this.state.outcome !== 'ongoing') {
      if (!this.outcomeShown) {
        this.outcomeShown = true;
        this.showOutcomeModal();
      }
      return;
    }

    if (this.aiQueue.length > 0) {
      this.aiCooldownMs -= dtMs;
      if (this.aiCooldownMs > 0) return;
      const cmd = this.aiQueue.shift() as Command;
      if (cmd.unitId === this.state.activeId) {
        this.dispatch(cmd);
      }
      this.aiCooldownMs = Math.max(15, 90 / this.fx.speed);
      return;
    }

    const active = this.state.activeId ? E.getUnit(this.state, this.state.activeId) : null;
    if (!active) return;
    if (active.team === 'enemy' || this.autoBattle) {
      const plan = E.planTurn(this.state);
      if (plan && plan.commands.length) {
        this.aiQueue = [...plan.commands];
        this.aiCooldownMs = Math.max(15, 90 / this.fx.speed);
      } else {
        this.dispatch({ t: 'end', unitId: active.id });
      }
    }
  }

  private showOutcomeModal(): void {
    const s = this.state;
    const win = s.outcome === 'victory';
    this.elOutcomeTitle.textContent = win ? '🏆 战役胜利 · VICTORY' : '💀 战线崩溃 · DEFEAT';
    this.elOutcomeReason.textContent = s.outcomeReason;
    const r = s.stats.reactions;
    this.elOutcomeStats.innerHTML = `
      <div class="outcome-stat"><span>回合 Rounds</span><strong>${E.currentRound(s)}</strong></div>
      <div class="outcome-stat"><span>元素连锁 Reactions</span><strong>${r.ignite + r.electrify + r.steam}</strong></div>
      <div class="outcome-stat"><span>总伤害 Damage</span><strong>${s.stats.damageDealt}</strong></div>
    `;
    this.elBtnNextEnc.classList.toggle('hidden', !win || s.encounterIndex >= 3);
    this.elOutcomeModal.classList.remove('hidden');
  }

  private renderHud(): void {
    const s = this.state;
    const enc = E.resolveEncounter(s.encounterIndex);
    this.elSubtitle.textContent = `${enc.nameZh} ${enc.name} · ${enc.intro}`;
    this.elRoundPill.textContent = `R${E.currentRound(s)}/${s.turnLimit} · T${s.clock}`;
    this.elHashPill.textContent = `#${E.stateHash(s)}`;

    this.encTabs.forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.enc) === s.encounterIndex);
    });
    this.elBtnSpeed.textContent = `${this.fx.speed}×`;
    this.elBtnSpeed.classList.toggle('on', this.fx.speed > 1);
    this.elBtnAuto.classList.toggle('on', this.autoBattle);
    this.elBtnAuto.textContent = this.autoBattle ? '自动中 [A]' : '自动 [A]';
    this.elBtnMute.classList.toggle('on', this.sfx.muted);
    this.elBtnMute.textContent = this.sfx.muted ? '静音 [M]' : '音效 [M]';
    this.elBtnReplay.classList.toggle('on', this.replaying);

    // ATB Timeline
    const order = E.predictTimeline(s, 10);
    this.elTimeline.innerHTML = order
      .map((id, i) => {
        const u = E.getUnit(s, id);
        if (!u) return '';
        const tpl = E.HERO_CLASSES[u.type] ?? E.ENEMY_TYPES[u.type];
        const col = u.isBoss && u.phase === 2 ? '#6fd3ff' : tpl?.color ?? '#ccc';
        return `<button type="button" class="tl-item ${u.team} ${i === 0 ? 'active' : ''}" data-inspect="${u.id}" title="${u.nameZh} ${u.name} (SPD ${E.effectiveSpeed(u)})">
          ${glyphSvg(UNIT_GLYPH[u.type] ?? 'skull', col, 16)}
          <span>${u.nameZh}</span>
        </button>`;
      })
      .join('');
    this.elTimeline.querySelectorAll<HTMLButtonElement>('[data-inspect]').forEach((b) => {
      b.addEventListener('click', () => {
        const u = E.getUnit(this.state, b.dataset.inspect || '');
        if (u && u.alive) {
          this.inspectedUnitId = u.id;
          this.cursor = { q: u.q, r: u.r };
          this.hudDirty = true;
        }
      });
    });

    // Boss bar
    const boss = s.units.find((u) => u.isBoss && u.alive);
    if (boss) {
      this.elBossBar.classList.remove('hidden');
      this.elBossBar.classList.toggle('phase2', boss.phase >= 2);
      this.elBossName.textContent = `${boss.nameZh} · ${boss.name}`;
      this.elBossPhaseTag.textContent = boss.phase >= 2 ? 'PHASE 2 · 风暴形态' : 'PHASE 1 · 灰烬形态';
      this.elBossHpText.textContent = `${boss.hp}/${boss.maxHp}${boss.shield > 0 ? ` (+${boss.shield}🛡)` : ''}`;
      this.elBossHpFill.style.width = `${Math.max(0, Math.min(100, (boss.hp / boss.maxHp) * 100))}%`;
      this.elBossShieldFill.style.width = `${Math.min(100, (boss.shield / boss.maxHp) * 100)}%`;
    } else {
      this.elBossBar.classList.add('hidden');
    }

    // Active hero & skill bar
    const active = s.activeId ? E.getUnit(s, s.activeId) : null;
    const hero = this.activeHero();
    if (active) {
      const tpl = E.HERO_CLASSES[active.type] ?? E.ENEMY_TYPES[active.type];
      const col = active.isBoss && active.phase === 2 ? '#6fd3ff' : tpl?.color ?? '#ccc';
      const moved = s.turn?.hasMoved ?? false;
      const acted = s.turn?.hasActed ?? false;
      this.elActorSummary.innerHTML = `
        <div class="actor-avatar" style="border-color:${active.team === 'hero' ? '#8fb8de' : '#e8574a'}">
          ${glyphSvg(UNIT_GLYPH[active.type] ?? 'skull', col, 22)}
        </div>
        <div class="actor-meta">
          <div class="actor-name">${active.nameZh}</div>
          <div class="actor-flags">
            <span class="${moved ? 'flag-used' : 'flag-ok'}">移动</span>
            <span class="${acted ? 'flag-used' : 'flag-ok'}">行动</span>
          </div>
        </div>
      `;
    } else {
      this.elActorSummary.innerHTML = `<div class="actor-meta"><div class="actor-name">${s.outcome === 'victory' ? '战役胜利' : '战局结束'}</div></div>`;
    }

    const canControl = !!hero && !this.autoBattle && !this.replaying && s.outcome === 'ongoing';
    this.elBtnEndTurn.disabled = !canControl;
    this.elBtnCancel.disabled = !canControl || !this.selectedSkillId;

    if (hero) {
      this.elSkillBar.innerHTML = hero.skills
        .map((id, i) => {
          const sk = E.SKILLS[id];
          const cd = hero.cooldowns[id] ?? 0;
          const disabled = !canControl || (s.turn?.hasActed ?? false) || cd > 0;
          const sel = this.selectedSkillId === id;
          return `<button type="button" class="skill-btn ${sel ? 'selected' : ''}" data-skill-id="${id}" ${disabled ? 'disabled' : ''} title="${sk.desc}">
            <span class="skill-key">${i + 1}</span>
            <span class="skill-icon">${skillIconSvg(id, 24)}</span>
            <span class="skill-info">
              <div class="skill-title">${sk.nameZh} ${sk.name}</div>
              <div class="skill-meta">射程${sk.range}${sk.radius > 0 ? ` · 半径${sk.radius}` : ''}${sk.cooldown > 0 ? ` · CD${sk.cooldown}` : ''}</div>
            </span>
            ${cd > 0 ? `<span class="cd-badge">CD ${cd}</span>` : ''}
          </button>`;
        })
        .join('');
      this.elSkillBar.querySelectorAll<HTMLButtonElement>('[data-skill-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.sfx.unlock();
          this.selectSkill(btn.dataset.skillId || '');
        });
      });
    } else {
      this.elSkillBar.innerHTML = `<div class="tile-hint" style="grid-column:1/-1;padding:6px">
        ${this.replaying ? '正在执行确定性指令回放…' : active ? `${active.nameZh} 思考行动中…` : '战斗已结束。'}
      </div>`;
    }

    // Mode banner
    if (this.replaying) {
      this.elModeBanner.textContent = `▶ 回放模式 · 剩余指令 ${this.replayQueue.length}`;
    } else if (this.autoBattle) {
      this.elModeBanner.textContent = '⚙ 自动战斗运行中 · 按 [A] 切回手动操作';
    } else if (hero && this.selectedSkillId) {
      const sk = E.SKILLS[this.selectedSkillId];
      let preview = '';
      if (this.cursor && E.canUseSkill(s, hero, this.selectedSkillId, this.cursor) === null) {
        const occ = E.unitAt(s, this.cursor);
        if (occ && E.isFoe(hero, occ) && sk.power > 0) {
          const dmg = E.computeDamage(hero, occ, sk.power, sk.element);
          const hit = Math.round(E.hitChance(s, hero, occ, sk.accuracy) * 100);
          const inSteam = E.tileAt(s, hero)?.surface === 'steam' || E.tileAt(s, occ)?.surface === 'steam';
          preview = ` · 预计伤害 ${dmg} · 命中 ${hit}%${inSteam ? ' (蒸汽 −35%)' : ''}`;
        }
      }
      this.elModeBanner.textContent = `瞄准 [${sk.nameZh} ${sk.name}]：${sk.desc}${preview} · 点击橙色格或按 Enter 施放`;
    } else if (hero) {
      this.elModeBanner.textContent = `当前回合：${hero.nameZh} · 点击蓝格移动 / 按 1–4 选技能 / Tab 切换目标 / E 结束回合`;
    } else if (active) {
      this.elModeBanner.textContent = `敌方回合：${active.nameZh} ${active.name}`;
    } else {
      this.elModeBanner.textContent = s.outcomeReason;
    }

    // Unit card
    const insp =
      (this.inspectedUnitId ? E.getUnit(s, this.inspectedUnitId) : null) ??
      (this.cursor ? E.unitAt(s, this.cursor) ?? null : null) ??
      active;
    if (insp) {
      this.elUnitTeam.textContent = insp.team === 'hero' ? '友军 HERO' : insp.isBoss ? '领主 BOSS' : '敌军 ENEMY';
      this.elUnitTeam.className = `team-badge ${insp.team}`;
      const tpl = E.HERO_CLASSES[insp.type] ?? E.ENEMY_TYPES[insp.type];
      const col = insp.isBoss && insp.phase === 2 ? '#6fd3ff' : tpl?.color ?? '#ccc';
      const hpPct = Math.max(0, Math.min(100, (insp.hp / insp.maxHp) * 100));
      const shPct = Math.min(100, (insp.shield / insp.maxHp) * 100);
      const resistPills = Object.entries(insp.resist)
        .filter(([, v]) => v !== undefined && v !== 1)
        .map(([el, v]) => `<span class="status-pill" style="border-color:${ELEMENT_COLORS[el as E.Element]}">${el} ×${v}</span>`)
        .join('');
      const statusPills = insp.statuses.length
        ? insp.statuses
            .map((st) => {
              const def = E.STATUS_DEFS[st.id];
              return `<span class="status-pill" style="border-color:${STATUS_COLORS[st.id]};color:${STATUS_COLORS[st.id]}">${def.nameZh}${def.maxStacks > 1 ? `×${st.stacks}` : ''} (${st.turns}T)</span>`;
            })
            .join('')
        : '<span class="tile-hint">无状态效果</span>';
      this.elUnitCard.innerHTML = `
        <div class="unit-head">
          ${glyphSvg(UNIT_GLYPH[insp.type] ?? 'skull', col, 26)}
          <div>
            <div class="unit-title">${insp.nameZh} <span class="unit-sub">${insp.name}</span></div>
            <div class="unit-sub">${tpl?.role ?? ''}${insp.isBoss ? ` · Phase ${insp.phase}` : ''}</div>
          </div>
        </div>
        <div class="bar-row">
          <div class="bar-label"><span>HP ${insp.hp}/${insp.maxHp}</span><span>${insp.shield > 0 ? `护盾 ${insp.shield} (${insp.shieldTurns}T)` : `ATB ${Math.min(100, insp.gauge)}%`}</span></div>
          <div class="bar-track"><div class="bar-fill-hp ${insp.team}" style="width:${hpPct}%"></div></div>
          ${insp.shield > 0 ? `<div class="bar-track" style="height:4px"><div class="bar-fill-shield" style="width:${shPct}%"></div></div>` : ''}
        </div>
        <div class="stat-grid">
          <div class="stat-cell"><span>ATK</span><strong>${insp.atk}</strong></div>
          <div class="stat-cell"><span>DEF</span><strong>${insp.def}</strong></div>
          <div class="stat-cell"><span>SPD</span><strong>${E.effectiveSpeed(insp)}</strong></div>
          <div class="stat-cell"><span>MOV</span><strong>${E.effectiveMove(insp)}</strong></div>
        </div>
        <div class="pill-row">${statusPills}${resistPills}</div>
      `;
    }

    // Tile inspector
    const tile: Tile | undefined = this.cursor ? E.tileAt(s, this.cursor) : undefined;
    if (tile) {
      this.elTileCoords.textContent = `(${tile.q}, ${tile.r})`;
      const cost = E.tileMoveCost(tile);
      const sInfo = SURFACE_INFO[tile.surface];
      this.elTileCard.innerHTML = `
        <div><strong>${TERRAIN_ZH[tile.base]}</strong> · 移动消耗 ${Number.isFinite(cost) ? cost : '∞'}</div>
        <div>元素地表：<strong>${sInfo.name}</strong>${tile.surfaceUntil >= 0 ? ` (至 T${tile.surfaceUntil})` : ''}</div>
        <div class="tile-hint">${sInfo.hint}</div>
      `;
    } else {
      this.elTileCoords.textContent = '(-, -)';
      this.elTileCard.innerHTML = '<div class="tile-hint">移动鼠标或方向键查看六边形地形与元素状态。</div>';
    }

    // Combat log (most recent 50)
    const entries = s.log.slice(-50);
    this.elCombatLog.innerHTML = entries
      .map((l) => `<li class="k-${l.kind}"><span class="mono" style="color:#8b8178">[T${l.clock}]</span> ${escapeHtml(l.text)}</li>`)
      .join('');
    this.elCombatLog.scrollTop = this.elCombatLog.scrollHeight;
  }

  private loop(now: number): void {
    const dt = this.lastTime ? Math.min(50, Math.max(0, now - this.lastTime)) : 16.67;
    if (this.lastTime) {
      this.frameDeltas.push(now - this.lastTime);
      if (this.frameDeltas.length > 60) this.frameDeltas.shift();
    }
    this.lastTime = now;
    const workStart = performance.now();

    const finished = this.fx.update(dt);
    this.fx.ambient(dt);
    if (finished) {
      this.fx.sync(this.state);
      this.hudDirty = true;
    }
    this.tickAutomation(dt);

    if (this.hudDirty) {
      this.hudDirty = false;
      this.renderHud();
    }

    // Prepare canvas highlights
    const s = this.state;
    const hero = this.activeHero();
    const interactive = !!hero && !this.autoBattle && !this.replaying && !this.fx.busy && s.outcome === 'ongoing';
    const showReach = new Set<string>();
    const showTargets = new Set<string>();
    const friendlyFireIds = new Set<string>();
    let aoe: Hex[] = [];
    let aoeColor = '#ffaa44';
    let path: Hex[] = [];

    if (interactive && hero && s.turn) {
      if (this.selectedSkillId && !s.turn.hasActed) {
        const sk = E.SKILLS[this.selectedSkillId];
        aoeColor = ELEMENT_COLORS[sk.element];
        for (const h of E.validSkillTargets(s, hero, this.selectedSkillId)) showTargets.add(E.hexKey(h));
        if (this.cursor && showTargets.has(E.hexKey(this.cursor))) {
          aoe = E.skillArea(s, sk, this.cursor);
          const areaTiles = aoe.map((h) => E.tileAt(s, h)).filter((t): t is Tile => !!t);
          if (sk.element === 'lightning' && areaTiles.some((t) => t.surface === 'water')) {
            for (const u of s.units) {
              if (u.alive && u.team === 'hero' && u.id !== hero.id && E.hexDistance(u, this.cursor) <= E.ELECTRIFY_RADIUS) {
                friendlyFireIds.add(u.id);
              }
            }
          } else if (sk.element === 'fire') {
            const oilSeeds = areaTiles.filter((t) => t.surface === 'oil');
            if (oilSeeds.length) {
              const seen = new Set(oilSeeds.map((t) => E.hexKey(t)));
              const q = [...oilSeeds];
              while (q.length) {
                const cur = q.shift() as Tile;
                for (const nb of E.hexNeighbors(cur)) {
                  const nt = E.tileAt(s, nb);
                  const nk = E.hexKey(nb);
                  if (nt && nt.surface === 'oil' && !seen.has(nk)) {
                    seen.add(nk);
                    q.push(nt);
                  }
                }
              }
              for (const u of s.units) {
                if (u.alive && u.team === 'hero' && !u.burnImmune && seen.has(E.hexKey(u))) {
                  friendlyFireIds.add(u.id);
                }
              }
            }
          }
        }
      } else if (!s.turn.hasMoved) {
        const reach = E.reachableTiles(s, hero, E.effectiveMove(hero));
        const hk = E.hexKey(hero);
        for (const k of reach.keys()) if (k !== hk) showReach.add(k);
        if (this.cursor && showReach.has(E.hexKey(this.cursor))) {
          const found = E.findPath(s, hero, this.cursor, { moverId: hero.id, maxCost: E.effectiveMove(hero) });
          if (found) path = found.path;
        }
      }
    }

    this.renderer.draw({
      state: s,
      fx: this.fx,
      activeId: s.activeId,
      showReach,
      showTargets,
      aoe,
      aoeColor,
      friendlyFireIds,
      path,
      cursor: this.cursor,
      hoverId: this.inspectedUnitId,
      time: now,
    });

    const workMs = performance.now() - workStart;
    this.frameWorks.push(workMs);
    if (this.frameWorks.length > 60) this.frameWorks.shift();
    this.framesRendered++;

    requestAnimationFrame((t) => this.loop(t));
  }
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

new EmberTacticsApp();
