import { beforeAll, describe, expect, mock, test } from 'bun:test';
import type { DieValue, GameState } from '../src/types/game.ts';
import { analyzeAvailableDice, evaluateSelection } from '../src/engine/scoring.ts';
import {
  createGameFromPlayers,
  performBank,
  performLockSelected,
  performRoll,
  performToggleDie,
  performZeroTurn,
} from '../src/engine/gameTransitions.ts';

const first = { isFirstRollOfTurn: true };
const later = { isFirstRollOfTurn: false };

describe('spilleregler: scoring', () => {
  test('enkelt 1 = 100, enkelt 5 = 50', () => {
    expect(evaluateSelection([1], first)).toMatchObject({ isValid: true, score: 100 });
    expect(evaluateSelection([5], first)).toMatchObject({ isValid: true, score: 50 });
    expect(evaluateSelection([1, 5, 1], first)).toMatchObject({ isValid: true, score: 250 });
  });

  test('døde terninger (2, 3, 4, 6) gør udvalget ugyldigt', () => {
    for (const dead of [2, 3, 4, 6] as DieValue[]) {
      expect(evaluateSelection([dead], first).isValid).toBe(false);
      expect(evaluateSelection([1, dead], first).isValid).toBe(false);
    }
    expect(evaluateSelection([], first).isValid).toBe(false);
  });

  test('3 ens: 3×1 = 1000, 3×N = N×100', () => {
    expect(evaluateSelection([1, 1, 1], first).score).toBe(1000);
    expect(evaluateSelection([2, 2, 2], first).score).toBe(200);
    expect(evaluateSelection([5, 5, 5], first).score).toBe(500);
    expect(evaluateSelection([6, 6, 6], first).score).toBe(600);
  });

  test('fordobling: 4 ens = 2×, 5 ens = 4×, 6 ens = 8×', () => {
    expect(evaluateSelection([4, 4, 4, 4], first)).toMatchObject({ score: 800, isDoubling: true });
    expect(evaluateSelection([4, 4, 4, 4, 4], first).score).toBe(1600);
    expect(evaluateSelection([1, 1, 1, 1, 1, 1], first).score).toBe(8000);
  });

  test('fordobling af allerede låst 3-ens i samme 6-terningers cyklus', () => {
    const r = evaluateSelection([3], { isFirstRollOfTurn: false, lockedCycleTriples: { 3: 3 } });
    expect(r.isValid).toBe(true);
    expect(r.score).toBe(300); // 600 - 300
    expect(r.extendedTripleCounts).toEqual({ 3: 1 });
  });

  test('lille (1-5) = 500, stor (2-6) = 1000, Cameron (1-6) = 2000', () => {
    expect(evaluateSelection([1, 2, 3, 4, 5], first)).toMatchObject({ isValid: true, score: 500 });
    expect(evaluateSelection([2, 3, 4, 5, 6], first)).toMatchObject({ isValid: true, score: 1000 });
    expect(evaluateSelection([1, 2, 3, 4, 5, 6], first)).toMatchObject({ isValid: true, score: 2000 });
  });

  test('3 par = 1500', () => {
    expect(evaluateSelection([2, 2, 4, 4, 6, 6], first)).toMatchObject({ isValid: true, score: 1500 });
    expect(evaluateSelection([3, 3, 3, 3, 5, 5], first).score).toBe(1500); // 4 ens + par tæller som 3 par
  });

  test('2 × 3 ens = 2500 kun på første kast i turen', () => {
    expect(evaluateSelection([2, 2, 2, 5, 5, 5], first).score).toBe(2500);
    expect(evaluateSelection([2, 2, 2, 5, 5, 5], later).score).toBe(700);
  });

  test('farkle: kast uden pointgivende terninger', () => {
    const bust = analyzeAvailableDice(
      [2, 3, 4, 6, 2, 3].map((v, id) => ({ id, value: v as DieValue })),
      first
    );
    expect(bust.scoringDieIds.size).toBe(0);
    expect(bust.bestSubset).toBeNull();

    const ok = analyzeAvailableDice(
      [2, 3, 4, 6, 2, 1].map((v, id) => ({ id, value: v as DieValue })),
      first
    );
    expect([...ok.scoringDieIds]).toEqual([5]);
  });
});

function newGame(players = 2): GameState {
  return createGameFromPlayers({
    mode: 'online_multiplayer',
    aiDifficulty: 'taktisk',
    players: Array.from({ length: players }, (_, i) => ({
      name: `Spiller ${i + 1}`,
      type: 'human' as const,
      clientId: `c${i + 1}`,
    })),
  });
}

/** Sæt terningerne som om der lige er kastet. */
function withRoll(game: GameState, values: DieValue[], turnScore = 0): GameState {
  return {
    ...game,
    turn: {
      ...game.turn,
      rollCountInTurn: Math.max(1, game.turn.rollCountInTurn),
      turnScore,
      subPhase: 'SELECTING_DICE',
      dice: game.turn.dice.map((d, i) => ({ ...d, value: values[i], status: 'available' })),
    },
  };
}

function select(game: GameState, ids: number[]): GameState {
  let g = game;
  for (const id of ids) g = performToggleDie(g, id).game;
  return g;
}

describe('spilleregler: tur, åbning og sejr', () => {
  test('åbning kræver mindst 1000 point for at gemme', () => {
    // 3×5 = 500: under åbningsgrænsen
    let g = select(withRoll(newGame(), [5, 5, 5, 2, 3, 4]), [0, 1, 2]);
    g = performLockSelected(g).game;
    expect(g.turn.turnScore).toBe(500);
    const banked = performBank(g);
    expect(banked.game).toBe(g);
    expect(banked.game.players[0].totalScore).toBe(0);

    // 3×2 = 200 oveni -> 700, stadig for lidt; 3×1 = 1000 kan gemmes
    let h = select(withRoll(newGame(), [1, 1, 1, 2, 3, 4]), [0, 1, 2]);
    h = performLockSelected(h).game;
    const ok = performBank(h);
    expect(ok.game.players[0]).toMatchObject({ totalScore: 1000, isOnBoard: true });
    expect(ok.game.turn.playerIndex).toBe(1);
  });

  test('efter åbning kræves mindst 350 point', () => {
    const base = newGame();
    base.players[0] = { ...base.players[0], isOnBoard: true, totalScore: 1000 };
    let low = select(withRoll(base, [5, 5, 5, 2, 3, 4]), [0, 1]); // 2×5 = 100
    low = performLockSelected(low).game;
    expect(performBank(low).game.players[0].totalScore).toBe(1000);

    let ok = select(withRoll(base, [5, 5, 5, 2, 3, 4]), [0, 1, 2]); // 500
    ok = performLockSelected(ok).game;
    expect(performBank(ok).game.players[0].totalScore).toBe(1500);
  });

  test('farkle giver nul-tur og sender turen videre', () => {
    const g = withRoll(newGame(), [2, 3, 4, 6, 2, 3]);
    const farkle: GameState = { ...g, turn: { ...g.turn, subPhase: 'FARKLE_PAUSE' } };
    const res = performZeroTurn(farkle);
    expect(res.game.players[0].roundScores).toEqual([0]);
    expect(res.game.turn.playerIndex).toBe(1);
    expect(res.game.turn.subPhase).toBe('AWAITING_ROLL');
  });

  test('slutrunde: når en spiller når 10.000, spiller resten af runden færdig', () => {
    const base = newGame(2);
    base.players[0] = { ...base.players[0], isOnBoard: true, totalScore: 9500 };
    let g = select(withRoll(base, [1, 1, 1, 2, 3, 4]), [0, 1, 2]);
    g = performLockSelected(g).game;
    const p1 = performBank(g);
    expect(p1.gameOver).toBe(false); // spiller 2 har stadig sin tur i runden
    expect(p1.game.finalRoundTriggered).toBe(true);
    expect(p1.game.turn.playerIndex).toBe(1);

    let h = select(withRoll(p1.game, [1, 1, 1, 2, 3, 4]), [0, 1, 2]);
    h = performLockSelected(h).game;
    const p2 = performBank(h);
    expect(p2.gameOver).toBe(true);
    expect(p2.game.winnerIndex).toBe(0);
    expect(p2.sound).toBe('victory');
  });

  test('kast: rul sætter subPhase og registrerer farkle', () => {
    const seq = [0.2, 0.4, 0.6, 0.9, 0.2, 0.4]; // 2,3,4,6,2,3 = ingen point
    let i = 0;
    const spy = mock(() => seq[i++ % seq.length]);
    const orig = Math.random;
    const g0 = newGame();
    Math.random = spy as unknown as typeof Math.random;
    try {
      const r = performRoll(g0);
      expect(r.game.turn.dice.map((d) => d.value)).toEqual([2, 3, 4, 6, 2, 3]);
      expect(r.game.turn.subPhase).toBe('FARKLE_PAUSE');
      expect(r.sound).toBe('farkle');
    } finally {
      Math.random = orig;
    }
    const g1 = newGame();
    Math.random = (() => 0.0) as typeof Math.random; // giver 1'ere
    try {
      const r = performRoll(g1);
      expect(r.game.turn.subPhase).toBe('SELECTING_DICE');
      expect(r.sound).toBe('roll');
    } finally {
      Math.random = orig;
    }
  });
});
