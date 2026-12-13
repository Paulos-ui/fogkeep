import { ARMY, FOG_MAX, GATES, GATES_TO_BREACH } from "../config";

/**
 * Practice mode: the same rules as the contract, simulated locally against a hidden
 * garrison. Nothing is encrypted or sent on-chain; the UI labels it as practice.
 */
export type PracticeAttempt = { split: number[]; gatesWon: number; breached: boolean };

/** A plausible human-like defence: a few heavy gates, a thin one. */
export function randomGarrison(): number[] {
  const weights = Array.from({ length: GATES }, () => Math.random() ** 1.6 + 0.05);
  const sum = weights.reduce((a, b) => a + b, 0);
  const g = weights.map((w) => Math.floor((w / sum) * ARMY));
  let left = ARMY - g.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % GATES, left--) g[i]++;
  return g;
}

const fog = () => Math.floor(Math.random() * (FOG_MAX + 1));

export function practiceSiege(garrison: number[], split: number[]): PracticeAttempt {
  const valid = split.reduce((a, b) => a + b, 0) === ARMY;
  let won = 0;
  for (let i = 0; i < GATES; i++) if (split[i] + fog() > garrison[i] + fog()) won++;
  const gatesWon = valid ? won : 0;
  return { split: [...split], gatesWon, breached: gatesWon >= GATES_TO_BREACH };
}
