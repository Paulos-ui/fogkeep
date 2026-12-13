import { ARMY, FOG_MAX, GATES, GATES_TO_BREACH } from "../config";

/**
 * Practice mode: the same rules as the contract, simulated locally against a hidden
 * garrison. Nothing is encrypted or sent on-chain; the UI labels it as practice.
 */
export type PracticeAttempt = { split: number[]; gatesWon: number; breached: boolean };

const fog = () => Math.floor(Math.random() * (FOG_MAX + 1));

export function practiceSiege(garrison: number[], split: number[]): PracticeAttempt {
  const valid = split.reduce((a, b) => a + b, 0) === ARMY;
  let won = 0;
  for (let i = 0; i < GATES; i++) if (split[i] + fog() > garrison[i] + fog()) won++;
  const gatesWon = valid ? won : 0;
  return { split: [...split], gatesWon, breached: gatesWon >= GATES_TO_BREACH };
}
