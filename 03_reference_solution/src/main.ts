import './style.css';
import * as E from './engine/index.ts';
import type { BattleState, Command, Hex, Tile, Unit } from './engine/index.ts';
import { Sfx } from './audio.ts';
import { forecastLabel, forecastSkill, forecastSummary } from './forecast.ts';
import { Fx } from './fx.ts';
import { ELEMENT_COLORS, STATUS_COLORS, UNIT_GLYPH, glyphSvg, skillIconSvg } from './icons.ts';
import { DEFEAT_TIP_ZH, ELEMENT_ZH, ENCOUNTER_INTRO_ZH, ROLE_ZH, SKILL_DESC_ZH, reasonZh, useErrorZh } from './i18n.ts';
import { Renderer } from './render.ts';
import type { Forecast } from './render.ts';
import { LESSONS, createLesson, wanted } from './tutorial.ts';
import type { Step } from './tutorial.ts';

const TERRAIN_ZH: Record<string, string> = {
  plain: '灰岩平地 Plain',
  moss: '苔藓地 Moss',
  brush: '灌木丛 Brush (移动+1)',
  rubble: '废墟碎石 Rubble (移动+2)',
  wall: '石柱障碍 Wall (不可通行)',
};

const SURFACE_INFO: Record<string, { name: string; hint: string }> = {
  none: { name: '干燥 Dry', hint: '普通地面。可以泼油或铺水，给队友做连招。' },
  oil: { name: '油面 Oil', hint: '碰到火会整片烧起来，站在上面的人着火，每次行动前掉 15% 生命。' },
  water: { name: '浅水 Water (移动+1)', hint: '会导电：被雷打中时，2 格内敌我都触电变慢，放雷的人自己除外。碰到火会起雾。' },
  burning: { name: '燃烧 Burning', hint: '踩上去就着火，每次行动前掉 15% 生命，站着不走会一直烧。用水能浇灭，同时起雾。' },
  steam: { name: '蒸汽迷雾 Steam Fog', hint: '站在雾里，打人和被打都更难命中（−35%）。' },
};

const PLAYED_KEY = 'ember-tactics.played';

/** Whether a real battle has ever been opened here; until then a plain visit starts with the tutorial. */
function hasPlayed(): boolean {
  try {
    return localStorage.getItem(PLAYED_KEY) === '1';
  } catch {
    return false; // storage blocked: the tutorial greets every plain visit
  }
}

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj);
    for (const v of Object.values(obj as Record<string, unknown>)) {
      if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
    }
  }
  return obj;
}

function parseQuery(): { encounter: number; seed: number; fast: boolean; auto: boolean; lesson: number } {
  const sp = new URLSearchParams(window.location.search);
  const encRaw = Number(sp.get('encounter') ?? '1');
  const encounter = encRaw === 2 || encRaw === 3 ? encRaw : 1;
  const seedRaw = sp.get('seed');
  const seed = seedRaw !== null && seedRaw !== '' && Number.isFinite(Number(seedRaw)) ? (Number(seedRaw) >>> 0) : 15393;
  const fast = sp.get('fast') === '1' || sp.get('fast') === 'true';
  const auto = sp.get('auto') === '1' || sp.get('auto') === 'true';
  // `?tutorial=1..4` opens a lesson; an address that asks for a battle never does.
  const wantsBattle = ['encounter', 'seed', 'auto'].some((k) => sp.has(k));
  const asked = Number(sp.get('tutorial'));
  const lesson = Number.isInteger(asked) && asked >= 1 && asked <= LESSONS.length ? asked : wantsBattle || hasPlayed() ? 0 : 1;
  return { encounter, seed, fast, auto: auto && !lesson, lesson };
}

function sameCommand(a: Command, b: Command): boolean {
  if (a.t !== b.t || a.unitId !== b.unitId) return false;
  if (a.t === 'move') return b.t === 'move' && E.hexEquals(a.to, b.to);
  return a.t === 'end' || (b.t === 'skill' && a.skillId === b.skillId && E.hexEquals(a.target, b.target));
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
  /** The turn `aiQueue` was planned for; a plan never outlives it. */
  private aiTurn: BattleState['turn'] = null;
  aiCooldownMs = 0;

  // Frame timing metrics
  lastTime = 0;
  frameDeltas: number[] = [];
  frameWorks: number[] = [];
  framesRendered = 0;
  /** Script time of every frame since page load; two readings give the average of any window. */
  totalWorkMs = 0;
  hudDirty = true;
  outcomeShown = false;

  /** State before the command being animated: the HUD shows this until the animation lands. */
  shown: BattleState | null = null;
  /** Short-lived explanation of a rejected input. */
  notice: { text: string; msLeft: number } | null = null;

  /** Where the player is in the tutorial; null in a real battle. */
  private lesson: { n: number; step: number; praised: boolean } | null = null;
  /** Time shown by the board; stands still while the help dialog is open. */
  private sceneTime = 0;

  // DOM refs
  elApp = document.getElementById('app') as HTMLElement;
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
  elCoach = document.getElementById('coach') as HTMLElement;
  elCoachTitle = document.getElementById('coach-title') as HTMLElement;
  elCoachSteps = document.getElementById('coach-steps') as HTMLElement;
  elCoachNow = document.getElementById('coach-now') as HTMLElement;
  elBtnCoachNext = document.getElementById('btn-coach-next') as HTMLButtonElement;
  elBtnCoachClose = document.getElementById('btn-coach-close') as HTMLButtonElement;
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
  elOutcomeTip = document.getElementById('outcome-tip') as HTMLElement;
  elBtnNextEnc = document.getElementById('btn-next-enc') as HTMLButtonElement;
  elBtnModalReplay = document.getElementById('btn-modal-replay') as HTMLButtonElement;
  elBtnModalRestart = document.getElementById('btn-modal-restart') as HTMLButtonElement;
  elHelpModal = document.getElementById('help-modal') as HTMLElement;
  elBtnHelpClose = document.getElementById('btn-help-close') as HTMLButtonElement;
  elBtnLessons = document.getElementById('btn-lessons') as HTMLButtonElement;
  encTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.enc-tab'));

  constructor() {
    const q = parseQuery();
    this.canvas = document.getElementById('board') as HTMLCanvasElement;
    this.renderer = new Renderer(this.canvas);
    this.sfx = new Sfx();
    if (q.lesson) this.lesson = { n: q.lesson, step: 0, praised: false };
    else this.rememberPlayed();
    this.state = q.lesson ? createLesson(q.lesson) : E.createBattle(q.encounter, q.seed);
    this.fx = new Fx(this.sfx, () => this.state);
    this.fx.reset(this.state);

    if (q.fast) {
      this.speedIndex = 2;
      this.fx.speed = this.speeds[this.speedIndex];
    }
    this.autoBattle = q.auto;
    this.elSeedInput.value = String(q.seed);
    this.focusActiveUnit();
    this.bindEvents();
    this.installProbe();
    this.renderHud();
    this.renderer.layout(this.state, this.lesson !== null);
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
      tutorial: this.lessonSnapshot(),
      timeline: E.predictTimeline(s, 8),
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
          resist: { ...u.resist },
          burnImmune: u.burnImmune,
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
      perf: { frames: this.framesRendered, avgMs, p95Ms, avgWorkMs, totalWorkMs: Number(this.totalWorkMs.toFixed(2)) },
    });
  }

  private focusActiveUnit(): void {
    const active = this.state.activeId ? E.getUnit(this.state, this.state.activeId) : undefined;
    if (active) this.pointAt(active);
  }

  /** Every cursor change goes through here, so the unit card always follows it. */
  private pointAt(h: Hex): void {
    this.cursor = { q: h.q, r: h.r };
    const occ = E.unitAt(this.state, h);
    if (occ) this.inspectedUnitId = occ.id;
    // The last mistake is history once the cursor rests on something the selected skill can do.
    const hero = this.activeHero();
    if (this.notice && hero && this.selectedSkillId && E.canUseSkill(this.state, hero, this.selectedSkillId, h) === null) this.notice = null;
    this.hudDirty = true;
  }

  /** Unit under the cursor, else the one looked at last, else the one acting. */
  private inspected(s: BattleState): Unit | null {
    return (
      (this.cursor ? E.unitAt(s, this.cursor) : null) ??
      (this.inspectedUnitId ? E.getUnit(s, this.inspectedUnitId) : null) ??
      (s.activeId ? E.getUnit(s, s.activeId) : null) ??
      null
    );
  }

  private parseSeedInput(fallback: number): number {
    const raw = this.elSeedInput.value.trim();
    if (raw === '') return fallback >>> 0;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(0, Math.floor(n)) >>> 0 : fallback >>> 0;
  }

  startEncounter(index: number, seed: number): void {
    if (this.state.encounterIndex !== index || this.state.seed !== seed >>> 0) this.lastRecorded = null;
    this.lesson = null;
    this.rememberPlayed();
    this.elSeedInput.value = String(seed >>> 0);
    this.open(E.createBattle(index, seed));
  }

  startLesson(n: number): void {
    this.lastRecorded = null;
    this.autoBattle = false;
    this.lesson = { n, step: 0, praised: false };
    this.open(createLesson(n));
  }

  /** Starts from the beginning whatever is on the board. */
  private restart(seed = this.state.seed): void {
    if (this.lesson) this.startLesson(this.lesson.n);
    else this.startEncounter(this.state.encounterIndex, seed);
  }

  private open(state: BattleState): void {
    this.replaying = false;
    this.replayQueue = [];
    this.aiQueue = [];
    this.aiCooldownMs = 0;
    this.shown = null;
    this.notice = null;
    this.selectedSkillId = null;
    this.outcomeShown = false;
    this.elOutcomeModal.classList.add('hidden');
    this.state = state;
    this.inspectedUnitId = null;
    this.fx.reset(this.state);
    this.focusActiveUnit();
    // The HUD decides how much room is left for the board
    this.renderHud();
    this.renderer.layout(this.state, this.lesson !== null);
  }

  startReplay(): void {
    if (this.lesson) return;
    // While a replay runs the state holds only what has been played so far; the full record is `lastRecorded`.
    const fromState = !this.replaying && this.state.commands.length > 0;
    const record = fromState
      ? { encounterIndex: this.state.encounterIndex, seed: this.state.seed, commands: this.state.commands, hash: E.stateHash(this.state) }
      : this.lastRecorded;
    if (!record) {
      this.sfx.play('error');
      this.fx.banner('无可回放指令 NO COMMANDS', '请先移动或施放一次技能', '#a69c92');
      return;
    }
    const { encounterIndex: encIdx, seed, hash: expectedHash } = record;
    const cmds = JSON.parse(JSON.stringify(record.commands)) as Command[];
    this.lastRecorded = { encounterIndex: encIdx, seed, commands: cmds, hash: expectedHash };

    this.autoBattle = false;
    this.aiQueue = [];
    this.shown = null;
    this.notice = null;
    this.selectedSkillId = null;
    this.outcomeShown = false;
    this.elOutcomeModal.classList.add('hidden');
    this.state = E.createBattle(encIdx, seed);
    this.fx.reset(this.state);
    this.replaying = true;
    this.renderer.layout(this.state);
    this.replayQueue = [...cmds];
    this.replayExpectedHash = expectedHash;
    this.fx.banner('▶ 确定性回放 REPLAY', `种子 ${seed} · 共 ${cmds.length} 条指令`, '#8fb8de');
    this.hudDirty = true;
  }

  /** Applies a command and queues its animation, keeping the pre-command state for the HUD. */
  private commit(cmd: Command) {
    const before = E.cloneState(this.state);
    const res = E.applyCommand(this.state, cmd);
    if (res.ok) {
      this.fx.enqueue(res.events, this.state);
      this.shown = this.fx.busy ? before : null;
    }
    return res;
  }

  private warn(text: string): void {
    this.sfx.play('error');
    this.notice = { text, msLeft: 1600 };
    this.hudDirty = true;
  }

  private cancelTargeting(): void {
    if (!this.selectedSkillId && !this.notice) return;
    this.selectedSkillId = null;
    this.notice = null;
    this.hudDirty = true;
  }

  private dispatch(cmd: Command): boolean {
    const res = this.commit(cmd);
    if (!res.ok) {
      this.sfx.play('error');
      return false;
    }
    this.notice = null;
    if (!this.lesson) {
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
      if (next && next.team === 'hero') this.pointAt(next);
    }
    this.hudDirty = true;
    return true;
  }

  // ── Tutorial ───────────────────────────────────────────────────────────────

  private rememberPlayed(): void {
    try {
      localStorage.setItem(PLAYED_KEY, '1');
    } catch {
      // storage blocked: nothing to remember
    }
  }

  /** The step to do now; null in a real battle, after the last step, and while the enemies or an animation are busy. */
  private step(): Step | null {
    if (!this.lesson || this.fx.busy) return null;
    const step = LESSONS[this.lesson.n - 1].steps[this.lesson.step];
    if (!step) return null;
    if (step.do === 'read') return step.afterEnemies && !this.activeHero() ? null : step;
    return this.state.activeId === step.hero ? step : null;
  }

  private lessonDone(): boolean {
    return !!this.lesson && this.lesson.step >= LESSONS[this.lesson.n - 1].steps.length;
  }

  /** The enemies wait while the player reads. */
  private lessonWaits(): boolean {
    return this.lessonDone() || this.step()?.do === 'read';
  }

  /** Goes on from something to read, and from a finished lesson to the next one or to the first battle. */
  private readOn(): void {
    if (!this.lesson || this.fx.busy) return;
    if (this.lessonDone()) {
      if (this.lesson.n < LESSONS.length) this.startLesson(this.lesson.n + 1);
      else this.leaveTutorial();
    } else if (this.step()?.do === 'read') {
      this.lesson.step++;
      this.notice = null;
      this.hudDirty = true;
    }
  }

  private leaveTutorial(): void {
    this.startEncounter(1, this.parseSeedInput(15393));
  }

  /** Says what the lesson is waiting for instead. */
  private refuse(): void {
    const step = this.step();
    if (this.lessonWaits()) this.warn('先按 Enter 继续');
    else if (step?.do === 'move') this.warn('这一步先走到闪烁的格子');
    else if (step?.do === 'end') this.warn('这一步按 E 结束回合');
    else if (step?.do === 'skill') {
      const slot = (E.getUnit(this.state, step.hero)?.skills.indexOf(step.skill) ?? 0) + 1;
      this.warn(this.selectedSkillId === step.skill ? '目标是闪烁的格子' : `这一步先按 ${slot} 选「${E.SKILLS[step.skill].nameZh}」`);
    }
  }

  /** A command given by the player. A lesson takes only the one it asks for. */
  private order(cmd: Command): void {
    if (!this.lesson) {
      this.dispatch(cmd);
      return;
    }
    const step = this.step();
    const want = step && wanted(step);
    if (!want || !sameCommand(want, cmd)) this.refuse();
    else if (this.dispatch(cmd)) this.lesson.step++;
  }

  private endTurn(): void {
    const hero = this.activeHero();
    if (hero && !this.fx.busy && !this.replaying && !this.autoBattle) this.order({ t: 'end', unitId: hero.id });
  }

  /** The hex to click now; while the skill is not selected yet, its button is marked instead. */
  private hintHex(): Hex | null {
    const step = this.step();
    const want = step && wanted(step);
    if (want?.t === 'move') return want.to;
    return want?.t === 'skill' && want.skillId === this.selectedSkillId ? want.target : null;
  }

  private lessonHtml(): string {
    if (!this.lesson) return '';
    if (this.fx.busy) return '';
    if (this.lessonDone()) return `✓ ${LESSONS[this.lesson.n - 1].learned}`;
    const step = this.step();
    if (!step) return '轮到敌人行动，看它们怎么做…';
    if (step.do !== 'skill') return step.text;
    const hero = E.getUnit(this.state, step.hero);
    const at = hero?.skills.indexOf(step.skill) ?? 0;
    return this.selectedSkillId === step.skill
      ? `选好了，点<b>闪烁的格子</b>：${step.text}`
      : `轮到${hero?.nameZh}。按 <b>${at + 1}</b>（或点下面闪烁的按钮）选「${E.SKILLS[step.skill].nameZh}」：${step.text}`;
  }

  /** What a script needs to take the lesson: the next command, or that there is something to read. */
  private lessonSnapshot() {
    if (!this.lesson) return null;
    const step = this.step();
    return {
      lesson: this.lesson.n,
      lessons: LESSONS.length,
      step: this.lesson.step,
      steps: LESSONS[this.lesson.n - 1].steps.length,
      reading: this.lessonWaits(),
      want: step && wanted(step),
      done: this.lessonDone(),
    };
  }

  private selectSkill(skillId: string): void {
    if (this.replaying || this.autoBattle || this.fx.busy || this.state.outcome !== 'ongoing') return;
    const hero = this.activeHero();
    if (!hero || !this.state.turn) return;
    if (this.lesson) {
      const step = this.step();
      if (step?.do !== 'skill' || step.skill !== skillId) {
        this.refuse();
        return;
      }
    }
    if (this.state.turn.hasActed || !hero.skills.includes(skillId)) return;
    if ((hero.cooldowns[skillId] ?? 0) > 0) {
      this.warn(`${E.SKILLS[skillId].nameZh}还需冷却 ${hero.cooldowns[skillId]} 回合`);
      return;
    }
    const skill = E.SKILLS[skillId];
    this.selectedSkillId = this.selectedSkillId === skillId ? null : skillId;
    this.notice = null;
    this.sfx.play('select');
    if (this.selectedSkillId) {
      const targets = E.validSkillTargets(this.state, hero, this.selectedSkillId);
      const marked = this.hintHex();
      if (skill.target === 'self') {
        this.pointAt(hero);
      } else if (marked) {
        this.pointAt(marked);
      } else if (targets.length) {
        const occupied = targets.find((h) => {
          const u = E.unitAt(this.state, h);
          return u && (skill.target === 'ally' ? u.team === 'hero' : u.team === 'enemy');
        });
        // No unit in range: leave the cursor alone rather than jumping to an arbitrary hex.
        if (occupied) this.pointAt(occupied);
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
    this.pointAt(hex);
    const occ = E.unitAt(this.state, hex);

    if (this.replaying || this.autoBattle || this.fx.busy || this.state.outcome !== 'ongoing') {
      this.hudDirty = true;
      return;
    }
    const hero = this.activeHero();
    if (!hero || !this.state.turn) {
      this.hudDirty = true;
      return;
    }
    if (this.lesson) {
      const step = this.step();
      const goal = this.hintHex();
      const want = step && wanted(step);
      if (want && goal && E.hexEquals(goal, hex)) this.order(want);
      else this.refuse();
      return;
    }
    if (this.selectedSkillId) {
      const why = E.canUseSkill(this.state, hero, this.selectedSkillId, hex);
      if (why === null) {
        this.order({ t: 'skill', unitId: hero.id, skillId: this.selectedSkillId, target: hex });
      } else {
        this.warn(`${useErrorZh(why)}（右键或 Esc 取消）`);
      }
      this.hudDirty = true;
      return;
    }
    // Move mode: click reachable tile to move, or enemy in basic attack range to strike
    if (!this.state.turn.hasMoved) {
      const reach = E.reachableTiles(this.state, hero, E.effectiveMove(hero));
      const k = E.hexKey(hex);
      if (reach.has(k) && k !== E.hexKey(hero)) {
        this.order({ t: 'move', unitId: hero.id, to: hex });
        return;
      }
    }
    if (!this.state.turn.hasActed && occ && E.isFoe(hero, occ)) {
      const basic = hero.skills[0];
      if (E.canUseSkill(this.state, hero, basic, hex) === null) {
        this.order({ t: 'skill', unitId: hero.id, skillId: basic, target: hex });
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
    if (this.state.tiles[E.hexKey(next)]) this.pointAt(next);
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
    this.pointAt(next);
    this.sfx.play('select');
  }

  private bindEvents(): void {
    const unlock = () => this.sfx.unlock();

    this.canvas.addEventListener('pointermove', (ev) => {
      const rect = this.canvas.getBoundingClientRect();
      const h = this.renderer.screenToHex(ev.clientX - rect.left, ev.clientY - rect.top);
      if (this.state.tiles[E.hexKey(h)] && (!this.cursor || !E.hexEquals(this.cursor, h))) this.pointAt(h);
    });

    this.canvas.addEventListener('pointerdown', (ev) => {
      unlock();
      if (ev.button === 2) {
        this.cancelTargeting();
        return;
      }
      if (ev.button !== 0) return;
      const rect = this.canvas.getBoundingClientRect();
      const h = this.renderer.screenToHex(ev.clientX - rect.left, ev.clientY - rect.top);
      if (!this.state.tiles[E.hexKey(h)]) this.cancelTargeting();
      else this.handleTileAction(h);
    });

    this.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

    this.encTabs.forEach((btn) => {
      btn.addEventListener('click', () => {
        unlock();
        const idx = Number(btn.dataset.enc);
        if (idx === 0) this.startLesson(1);
        else this.startEncounter(idx, this.parseSeedInput(15393));
      });
    });

    this.elSeedInput.addEventListener('change', () => {
      unlock();
      const seed = this.parseSeedInput(15393);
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
      this.toggleAuto();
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
      this.restart(this.parseSeedInput(this.state.seed));
    });

    this.elBtnHelp.addEventListener('click', () => {
      unlock();
      this.toggleHelp();
    });

    this.elBtnHelpClose.addEventListener('click', () => this.toggleHelp(false));
    // Dropping the focus keeps a following Enter from pressing the button a second time.
    this.elBtnCoachNext.addEventListener('click', () => {
      unlock();
      this.elBtnCoachNext.blur();
      this.readOn();
    });
    this.elBtnCoachClose.addEventListener('click', () => {
      this.elBtnCoachClose.blur();
      this.leaveTutorial();
    });
    this.elCoachSteps.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-lesson]');
      if (btn) this.startLesson(Number(btn.dataset.lesson));
    });
    this.elBtnLessons.addEventListener('click', () => {
      this.toggleHelp(false);
      this.startLesson(1);
    });

    // Delegated so HUD refreshes never leave a button without its handler.
    this.elSkillBar.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-skill-id]');
      if (!btn || btn.disabled) return;
      unlock();
      this.selectSkill(btn.dataset.skillId || '');
    });
    this.elTimeline.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-inspect]');
      const u = btn ? E.getUnit(this.state, btn.dataset.inspect || '') : undefined;
      if (!u || !u.alive) return;
      this.pointAt(u);
    });

    this.elBtnCancel.addEventListener('click', () => {
      unlock();
      this.cancelTargeting();
    });

    this.elBtnEndTurn.addEventListener('click', () => {
      unlock();
      this.endTurn();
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
      this.restart();
    });

    window.addEventListener('resize', () => {
      this.renderer.layout(this.state, this.lesson !== null);
    });

    window.addEventListener('keydown', (ev) => {
      if (document.activeElement === this.elSeedInput) {
        if (ev.key === 'Enter') this.elSeedInput.blur();
        return;
      }
      // Leave browser shortcuts (Ctrl+R, Ctrl+F, Cmd+A…) alone.
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const k = ev.key;
      // A held key may scroll the cursor, but must never repeat an action (e.g. end several turns).
      if (ev.repeat && !k.startsWith('Arrow')) {
        ev.preventDefault();
        return;
      }
      unlock();
      if (k === 'Escape') {
        if (!this.elHelpModal.classList.contains('hidden')) {
          this.toggleHelp(false);
          return;
        }
        if (!this.elOutcomeModal.classList.contains('hidden')) {
          this.elOutcomeModal.classList.add('hidden');
          return;
        }
        this.cancelTargeting();
        return;
      }
      if (k === 'h' || k === 'H') {
        this.toggleHelp();
        return;
      }
      const modal = this.openModal();
      if (modal) {
        if (k === 'Tab') {
          ev.preventDefault();
          this.cycleModalFocus(modal, ev.shiftKey ? -1 : 1);
          return;
        }
        // Enter / Space activate the focused dialog button natively; only restart and mute pass through.
        const passes = modal === this.elOutcomeModal && /^[rm]$/i.test(k);
        if (!passes) return;
      }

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
        if (this.lessonWaits()) this.readOn();
        else if (this.cursor) this.handleTileAction(this.cursor);
      } else if (k >= '1' && k <= '4') {
        const hero = this.activeHero();
        if (hero) {
          const skillId = hero.skills[Number(k) - 1];
          if (skillId) this.selectSkill(skillId);
        }
      } else if (k === 'e' || k === 'E') {
        this.endTurn();
      } else if (k === 'a' || k === 'A') {
        this.toggleAuto();
      } else if (k === 'f' || k === 'F') {
        this.speedIndex = (this.speedIndex + 1) % this.speeds.length;
        this.fx.speed = this.speeds[this.speedIndex];
        this.hudDirty = true;
      } else if (k === 'm' || k === 'M') {
        this.sfx.setMuted(!this.sfx.muted);
        this.hudDirty = true;
      } else if (k === 'r' || k === 'R') {
        this.restart();
      }
    });
  }

  private toggleAuto(): void {
    if (this.lesson) {
      this.warn('教学里没有自动战斗，请自己动手');
      return;
    }
    this.autoBattle = !this.autoBattle;
    // Hand control back at once: drop what the AI had planned for a hero, keep enemy plans.
    if (!this.autoBattle && this.activeHero()) this.aiQueue = [];
    this.selectedSkillId = null;
    this.notice = null;
    this.hudDirty = true;
  }

  /** Reading the guide pauses the battle and its animations, so nothing is missed and no result dialog opens underneath. */
  private helpOpen(): boolean {
    return !this.elHelpModal.classList.contains('hidden');
  }

  private openModal(): HTMLElement | null {
    if (this.helpOpen()) return this.elHelpModal;
    if (!this.elOutcomeModal.classList.contains('hidden')) return this.elOutcomeModal;
    return null;
  }

  private cycleModalFocus(modal: HTMLElement, step: number): void {
    const buttons = Array.from(modal.querySelectorAll<HTMLButtonElement>('button:not(.hidden)'));
    if (!buttons.length) return;
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(i + step + buttons.length) % buttons.length].focus();
  }

  private toggleHelp(open = this.elHelpModal.classList.contains('hidden')): void {
    this.elHelpModal.classList.toggle('hidden', !open);
    this.elApp.classList.toggle('paused', open);
    for (const a of document.getAnimations()) if (a instanceof CSSTransition) open ? a.pause() : a.play();
    if (open) this.elBtnHelpClose.focus();
    else if (!this.elOutcomeModal.classList.contains('hidden')) this.focusOutcomeModal();
    else (document.activeElement as HTMLElement | null)?.blur();
  }

  private tickAutomation(dtMs: number): void {
    if (this.fx.busy || this.helpOpen()) return;
    if (this.lessonWaits()) {
      if (this.lesson && this.lessonDone() && !this.lesson.praised) {
        this.lesson.praised = true;
        this.fx.banner('✓ 学会了', LESSONS[this.lesson.n - 1].title, '#5fdc6a');
        this.sfx.play('victory');
      }
      return;
    }

    if (this.replaying) {
      this.aiCooldownMs -= dtMs;
      if (this.aiCooldownMs > 0) return;
      const next = this.replayQueue.shift();
      if (next) {
        this.commit(next);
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
      if (this.state.turn === this.aiTurn) this.dispatch(cmd);
      else this.aiQueue = [];
      this.aiCooldownMs = Math.max(15, 90 / this.fx.speed);
      return;
    }

    const active = this.state.activeId ? E.getUnit(this.state, this.state.activeId) : null;
    if (!active) return;
    if (active.team === 'enemy' || this.autoBattle) {
      const plan = E.planTurn(this.state);
      if (plan && plan.commands.length) {
        this.aiQueue = [...plan.commands];
        this.aiTurn = this.state.turn;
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
    this.elOutcomeReason.textContent = `${reasonZh(s.outcomeReason)} · ${s.outcomeReason}`;
    const r = s.stats.reactions;
    this.elOutcomeStats.innerHTML = `
      <div class="outcome-stat"><span>回合 Rounds</span><strong>${E.currentRound(s)}</strong></div>
      <div class="outcome-stat"><span>元素连锁 Reactions</span><strong>${r.ignite + r.electrify + r.steam}</strong></div>
      <div class="outcome-stat"><span>总伤害 Damage</span><strong>${s.stats.damageDealt}</strong></div>
    `;
    this.elOutcomeTip.textContent = win ? '' : `下次试试：${DEFEAT_TIP_ZH[s.encounterIndex]}。`;
    this.elOutcomeTip.classList.toggle('hidden', win);
    this.elBtnNextEnc.classList.toggle('hidden', !win || s.encounterIndex >= 3);
    this.elOutcomeModal.classList.remove('hidden');
    this.focusOutcomeModal();
  }

  private focusOutcomeModal(): void {
    (this.elBtnNextEnc.classList.contains('hidden') ? this.elBtnModalRestart : this.elBtnNextEnc).focus();
  }

  /** Unit with HP / shield / statuses as currently animated on the board. */
  private onScreen(u: Unit): Unit {
    const d = this.fx.units.get(u.id);
    if (!d || !this.fx.busy) return u;
    // Once the phase change has landed, name, stats and resistances switch together.
    const base = d.phase !== u.phase ? E.getUnit(this.state, u.id) ?? u : u;
    return { ...base, gauge: u.gauge, hp: d.hp, shield: d.shield, shieldTurns: d.shieldTurns, statuses: d.statuses, phase: d.phase };
  }

  private renderHud(): void {
    const s = this.shown ?? this.state;
    if (this.lesson) {
      this.elSubtitle.title = '';
      this.elSubtitle.textContent = `教学 · ${LESSONS[this.lesson.n - 1].title}`;
    } else {
      const enc = E.resolveEncounter(s.encounterIndex);
      this.elSubtitle.title = enc.intro;
      this.elSubtitle.textContent = `${enc.nameZh} · ${ENCOUNTER_INTRO_ZH[enc.index] ?? enc.intro}`;
    }
    const step = this.step();
    this.elRoundPill.textContent = `R${Math.min(E.currentRound(s), s.turnLimit)}/${s.turnLimit} · T${s.clock}`;
    this.elHashPill.textContent = `#${E.stateHash(this.state)}`;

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
    // A lesson is played by hand, on its own map, with its own seed: those controls are not shown
    this.elApp.classList.toggle('in-lesson', this.lesson !== null);

    // Turn order
    const order = E.predictTimeline(s, 8);
    this.elTimeline.innerHTML = order
      .map((id, i) => {
        const u = E.getUnit(s, id);
        if (!u) return '';
        const tpl = E.HERO_CLASSES[u.type] ?? E.ENEMY_TYPES[u.type];
        const col = u.isBoss && u.phase === 2 ? '#6fd3ff' : tpl?.color ?? '#ccc';
        return `<button type="button" class="tl-item ${u.team} ${u.isBoss ? 'boss' : ''} ${i === 0 ? 'active' : ''}" data-inspect="${u.id}" title="${u.nameZh} ${u.name} · 速度 ${E.effectiveSpeed(u)} · 行动条 ${Math.min(100, u.gauge)}%">
          ${glyphSvg(UNIT_GLYPH[u.type] ?? 'skull', col, 16)}
          <span>${u.nameZh}</span>${i < 2 ? `<span class="tl-tag">${i === 0 ? '现在' : '下一个'}</span>` : ''}
        </button>`;
      })
      .join('');

    // Boss bar
    const bossUnit = s.units.find((u) => u.isBoss && u.alive);
    const boss = bossUnit ? this.onScreen(bossUnit) : undefined;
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
    const hero = active && active.alive && active.team === 'hero' ? active : null;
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
            <span class="${moved ? 'flag-used' : 'flag-ok'}">${moved ? '✕ 已移动' : '✓ 可移动'}</span>
            <span class="${acted ? 'flag-used' : 'flag-ok'}">${acted ? '✕ 已施放' : '✓ 可施放'}</span>
          </div>
        </div>
      `;
    } else {
      this.elActorSummary.innerHTML = `<div class="actor-meta"><div class="actor-name">${s.outcome === 'victory' ? '战役胜利' : '战局结束'}</div></div>`;
    }

    const canControl = !!hero && !this.autoBattle && !this.replaying && s.outcome === 'ongoing';
    this.elBtnEndTurn.disabled = !canControl;
    this.elBtnEndTurn.innerHTML = `结束回合 [E]<small>行动条 −${s.turn?.hasActed ? 100 : s.turn?.hasMoved ? 80 : 60}</small>`;
    this.elBtnEndTurn.classList.toggle('hinted', step?.do === 'end');
    this.elBtnCancel.disabled = !canControl || !this.selectedSkillId;

    if (hero) {
      this.elSkillBar.innerHTML = hero.skills
        .map((id, i) => {
          const sk = E.SKILLS[id];
          const cd = hero.cooldowns[id] ?? 0;
          const disabled = !canControl || (s.turn?.hasActed ?? false) || cd > 0;
          const sel = this.selectedSkillId === id;
          const hinted = !sel && step?.do === 'skill' && step.skill === id;
          const element = sk.element === 'physical' ? '' : `<b style="color:${ELEMENT_COLORS[sk.element]}">${ELEMENT_ZH[sk.element]}</b> · `;
          return `<button type="button" class="skill-btn ${sel ? 'selected' : ''} ${hinted ? 'hinted' : ''}" data-skill-id="${id}" ${disabled ? 'disabled' : ''} title="${SKILL_DESC_ZH[id] ?? sk.desc}">
            <span class="skill-key">${i + 1}</span>
            <span class="skill-icon">${skillIconSvg(id, 24)}</span>
            <span class="skill-info">
              <div class="skill-title">${sk.nameZh} <span class="en">${sk.name}</span></div>
              <div class="skill-meta">${element}射程${sk.range}${sk.radius > 0 ? ` · 半径${sk.radius}` : ''}${sk.cooldown > 0 ? ` · 冷却${sk.cooldown}` : ''}</div>
            </span>
            ${cd > 0 ? `<span class="cd-badge">还要 ${cd} 回合</span>` : ''}
          </button>`;
        })
        .join('');
    } else {
      this.elSkillBar.innerHTML = `<div class="tile-hint" style="grid-column:1/-1;padding:6px">
        ${this.replaying ? '正在执行确定性指令回放…' : active ? `${active.nameZh} 思考行动中…` : '战斗已结束。'}
      </div>`;
    }

    // Mode banner
    this.elModeBanner.classList.toggle('warn', !!this.notice);
    // In a lesson the panel at the top says what to do; down here only previews and rejections remain
    this.elModeBanner.classList.toggle('hidden', !!this.lesson && !this.notice && !this.selectedSkillId);
    if (this.notice) {
      this.elModeBanner.textContent = `✕ ${this.notice.text}`;
    } else if (this.replaying) {
      this.elModeBanner.textContent = `▶ 回放模式 · 剩余指令 ${this.replayQueue.length}`;
    } else if (this.autoBattle) {
      this.elModeBanner.textContent = '⚙ 自动战斗运行中 · 按 [A] 切回手动操作';
    } else if (hero && this.selectedSkillId) {
      const sk = E.SKILLS[this.selectedSkillId];
      const targets = E.validSkillTargets(s, hero, this.selectedSkillId);
      const hasUnitTarget = targets.some((h) => {
        const t = E.unitAt(s, h);
        return !!t && E.isFoe(hero, t);
      });
      let preview = '';
      if (sk.target === 'enemy' && !hasUnitTarget) {
        preview = ` <b class="warn-text">射程内没有敌人${s.turn?.hasMoved ? '' : '，先移动靠近'}</b>`;
      }
      const occ = this.cursor ? E.unitAt(s, this.cursor) : undefined;
      const why = this.cursor ? E.canUseSkill(s, hero, sk.id, this.cursor) : null;
      if (why !== null && hasUnitTarget && occ && E.isFoe(hero, occ)) {
        preview = ` · <b class="warn-text">${occ.nameZh}：${useErrorZh(why)}</b>`;
      } else if (this.cursor && why === null) {
        const { damage, warning } = forecastSummary(s, forecastSkill(s, hero, sk, this.cursor));
        preview = [damage, warning && `<b class="warn-text">${warning}</b>`].filter(Boolean).map((t) => ` · ${t}`).join('');
      }
      this.elModeBanner.innerHTML = `<b>瞄准 ${escapeHtml(sk.nameZh)}</b>${preview} · 点橙格 / Enter 施放，右键 / Esc ${s.turn?.hasMoved ? '取消' : '返回移动'} · ${escapeHtml(SKILL_DESC_ZH[sk.id] ?? sk.desc)}`;
    } else if (hero && s.turn) {
      const route = this.hoverRoute(s, hero);
      const cost = route ? ` · 到这里 ${route.label}` : '';
      const text = !s.turn.hasMoved && !s.turn.hasActed
        ? `<b>移动中</b>：点蓝格移动${cost}，或按 1–4 选技能（先后随意） · E 结束回合`
        : s.turn.hasMoved
          ? '<b>已移动</b>：按 1–4 选技能，再点橙格施放 · E 结束回合'
          : `<b>已施放</b>：还可以点蓝格移动${cost} · E 结束回合`;
      this.elModeBanner.innerHTML = `${escapeHtml(hero.nameZh)} ${text}`;
    } else if (active) {
      this.elModeBanner.textContent = `敌方回合：${active.nameZh} ${active.name}`;
    } else {
      this.elModeBanner.textContent = reasonZh(s.outcomeReason);
    }

    // Tutorial panel
    this.elCoach.classList.toggle('hidden', !this.lesson);
    this.elTimeline.classList.toggle('hinted', step?.do === 'read' && step.look === 'order');
    if (this.lesson) {
      const { n } = this.lesson;
      this.elCoach.classList.toggle('below-boss', s.victory === 'boss');
      this.elCoach.classList.toggle('done', this.lessonDone() && !this.fx.busy);
      this.elCoachTitle.textContent = `教学 ${n}/${LESSONS.length}`;
      this.elCoachSteps.innerHTML = LESSONS.map(
        (l, i) => `<li><button type="button" data-lesson="${i + 1}" class="${i + 1 === n ? 'active' : ''}">${l.tab}</button></li>`,
      ).join('');
      // While something is moving the last words stay on screen
      const text = this.lessonHtml();
      if (text) this.elCoachNow.innerHTML = text;
      const waits = this.lessonWaits() && !this.fx.busy;
      this.elBtnCoachNext.classList.toggle('hidden', !waits);
      this.elBtnCoachNext.textContent = !this.lessonDone() ? '继续 [Enter]' : n < LESSONS.length ? '下一课 [Enter]' : '开始第一关 [Enter]';
    }

    // Unit card
    const inspRaw = this.inspected(s);
    const insp = inspRaw ? this.onScreen(inspRaw) : null;
    if (insp) {
      this.elUnitTeam.textContent = insp.team === 'hero' ? '友军 HERO' : insp.isBoss ? '领主 BOSS' : '敌军 ENEMY';
      this.elUnitTeam.className = `team-badge ${insp.team}`;
      const tpl = E.HERO_CLASSES[insp.type] ?? E.ENEMY_TYPES[insp.type];
      const col = insp.isBoss && insp.phase === 2 ? '#6fd3ff' : tpl?.color ?? '#ccc';
      const hpPct = Math.max(0, Math.min(100, (insp.hp / insp.maxHp) * 100));
      const shPct = Math.min(100, (insp.shield / insp.maxHp) * 100);
      const resistPills = Object.entries(insp.resist)
        .filter(([, v]) => v !== undefined && v !== 1)
        .map(([el, v]) => `<span class="status-pill" style="border-color:${ELEMENT_COLORS[el as E.Element]}">${ELEMENT_ZH[el as E.Element]}伤 ×${v}</span>`)
        .join('');
      const statusPills = insp.statuses.length
        ? insp.statuses
            .map((st) => {
              const def = E.STATUS_DEFS[st.id];
              return `<span class="status-pill" style="border-color:${STATUS_COLORS[st.id]};color:${STATUS_COLORS[st.id]}">${def.nameZh}${def.maxStacks > 1 ? `×${st.stacks}` : ''} 剩 ${st.turns} 回合</span>`;
            })
            .join('')
        : '<span class="tile-hint">无状态效果</span>';
      this.elUnitCard.innerHTML = `
        <div class="unit-head">
          ${glyphSvg(UNIT_GLYPH[insp.type] ?? 'skull', col, 26)}
          <div>
            <div class="unit-title">${insp.nameZh} <span class="unit-sub">${insp.name}</span></div>
            <div class="unit-sub">${ROLE_ZH[insp.type] ?? tpl?.role ?? ''}${insp.isBoss ? ` · 第 ${insp.phase} 阶段` : ''}</div>
          </div>
        </div>
        <div class="bar-row">
          <div class="bar-label"><span>HP ${insp.hp}/${insp.maxHp}${insp.shield > 0 ? ` · 护盾 ${insp.shield}（剩 ${insp.shieldTurns} 回合）` : ''}</span><span title="涨满 100% 就轮到这个单位；速度越快涨得越快">行动条 ${Math.min(100, insp.gauge)}%</span></div>
          <div class="bar-track"><div class="bar-fill-hp ${insp.team}" style="width:${hpPct}%"></div></div>
          ${insp.shield > 0 ? `<div class="bar-track" style="height:4px"><div class="bar-fill-shield" style="width:${shPct}%"></div></div>` : ''}
        </div>
        <div class="stat-grid">
          <div class="stat-cell"><span>攻击</span><strong>${insp.atk}</strong></div>
          <div class="stat-cell"><span>防御</span><strong>${insp.def}</strong></div>
          <div class="stat-cell"><span>速度</span><strong>${E.effectiveSpeed(insp)}</strong></div>
          <div class="stat-cell"><span>移动</span><strong>${E.effectiveMove(insp)}</strong></div>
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
      .map((l) => `<li class="k-${l.kind}"><span class="mono log-t">T${l.clock}</span> ${logHtml(l.text)}</li>`)
      .join('');
    this.elCombatLog.scrollTop = this.elCombatLog.scrollHeight;
  }

  /** Route to the hex under the cursor while the hero can still move there. */
  private hoverRoute(s: BattleState, hero: Unit): { path: Hex[]; burns: boolean; label: string } | null {
    if (!this.cursor || this.fx.busy || s.turn?.hasMoved || E.hexEquals(this.cursor, hero)) return null;
    const budget = E.effectiveMove(hero);
    const found = E.findPath(s, hero, this.cursor, { moverId: hero.id, maxCost: budget });
    if (!found) return null;
    const burns = !hero.burnImmune && found.path.slice(1).some((h) => E.tileAt(s, h)?.surface === 'burning');
    return { path: found.path, burns, label: `消耗 ${found.cost}/${budget}${burns ? ' · 会着火' : ''}` };
  }

  private loop(now: number): void {
    const rawDelta = this.lastTime ? Math.max(0, now - this.lastTime) : 16.67;
    const dt = this.lastTime ? Math.min(50, rawDelta) : 16.67;
    if (this.lastTime && rawDelta < 250) {
      this.frameDeltas.push(rawDelta);
      if (this.frameDeltas.length > 60) this.frameDeltas.shift();
    }
    this.lastTime = now;
    const workStart = performance.now();

    const paused = this.helpOpen();
    const finished = !paused && this.fx.update(dt);
    if (!paused) {
      this.sceneTime += dt;
      this.fx.ambient(dt);
    }
    if (this.fx.changed) {
      this.fx.changed = false;
      this.hudDirty = true;
    }
    if (this.notice && !paused && (this.notice.msLeft -= dt) <= 0) {
      this.notice = null;
      this.hudDirty = true;
    }
    if (finished) {
      this.shown = null;
      this.fx.sync(this.state);
      this.hudDirty = true;
    }
    this.tickAutomation(dt);

    if (this.hudDirty && !paused) {
      this.hudDirty = false;
      this.renderHud();
    }
    this.renderer.fit(this.state, this.lesson !== null);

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
    let pathLabel = '';
    let pathBurns = false;
    const forecast = new Map<string, Forecast>();

    if (interactive && hero && s.turn) {
      if (this.selectedSkillId && !s.turn.hasActed) {
        const sk = E.SKILLS[this.selectedSkillId];
        aoeColor = ELEMENT_COLORS[sk.element];
        for (const h of E.validSkillTargets(s, hero, this.selectedSkillId)) showTargets.add(E.hexKey(h));
        if (this.cursor && showTargets.has(E.hexKey(this.cursor))) {
          aoe = E.skillArea(s, sk, this.cursor);
          for (const [id, f] of forecastSkill(s, hero, sk, this.cursor)) {
            if (f.ally) friendlyFireIds.add(id);
            forecast.set(id, { text: forecastLabel(f), color: f.ally ? '#ff6b5b' : f.kills ? '#ffd76a' : f.splash > 0 ? '#ffe98a' : '#ffb38a' });
          }
        }
      } else if (!s.turn.hasMoved && (!this.lesson || this.step()?.do === 'move')) {
        const reach = E.reachableTiles(s, hero, E.effectiveMove(hero));
        const hk = E.hexKey(hero);
        for (const k of reach.keys()) if (k !== hk) showReach.add(k);
        const route = this.hoverRoute(s, hero);
        if (route) {
          path = route.path;
          pathBurns = route.burns;
          pathLabel = route.label;
        }
      }
    }

    this.renderer.draw({
      state: s,
      fx: this.fx,
      activeId: (this.shown ?? s).activeId,
      showReach,
      showTargets,
      aoe,
      aoeColor,
      friendlyFireIds,
      path,
      pathLabel,
      pathBurns,
      forecast,
      cursor: this.cursor,
      hint: interactive ? this.hintHex() : null,
      hoverId: this.inspected(this.shown ?? s)?.id ?? null,
      time: this.sceneTime,
    });

    const workMs = performance.now() - workStart;
    this.totalWorkMs += workMs;
    this.frameWorks.push(workMs);
    if (this.frameWorks.length > 60) this.frameWorks.shift();
    this.framesRendered++;

    requestAnimationFrame((t) => this.loop(t));
  }
}

/** Log entries are `中文 · English`; show the Chinese line first and the English one muted. */
function logHtml(text: string): string {
  const cut = text.indexOf(' · ');
  if (cut < 0) return escapeHtml(text);
  return `${escapeHtml(text.slice(0, cut))}<small>${escapeHtml(text.slice(cut + 3))}</small>`;
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

new EmberTacticsApp();
