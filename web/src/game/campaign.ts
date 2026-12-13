import { ARMY, GATES, REINFORCE_MAX_SHIFT } from "../config";
import { practiceSiege, type PracticeAttempt } from "./practice";

/**
 * The no-wallet Campaign: five missions that each teach one real rule of FOGKEEP.
 * Every fight uses the contract's exact rules (100 soldiers, fog 0-3 per side, 3 gates
 * to breach), simulated locally. Nothing here touches the chain; the UI says so.
 */

export type MissionId = 1 | 2 | 3 | 4 | 5;

export type Mission = {
  id: MissionId;
  title: string;
  lord: string;
  /** Seed address used only to give the lord a stable crest. */
  crestSeed: string;
  brief: string;
  lesson: string;
  attempts: number;
  /** Generates a fresh hidden garrison for each run of the mission. */
  garrison: () => number[];
  /** The lord secretly moves up to 30 soldiers every N failed sieges. */
  reinforceEvery?: number;
  /** Intel an ally shares before the mission starts. */
  allyIntel?: (garrison: number[]) => PracticeAttempt;
};

const randInt = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));

/** Spreads `total` across `n` slots with per-slot bounds, randomly but exactly. */
function spread(total: number, mins: number[], maxs: number[]): number[] {
  const v = [...mins];
  let left = total - v.reduce((a, b) => a + b, 0);
  let guard = 0;
  while (left > 0 && guard++ < 10_000) {
    const i = randInt(0, v.length - 1);
    if (v[i] < maxs[i]) {
      v[i]++;
      left--;
    }
  }
  return v;
}

function shuffled<T>(a: T[]): T[] {
  const out = [...a];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export const MISSIONS: Mission[] = [
  {
    id: 1,
    title: "The Thin Wall",
    lord: "Baron Ashford",
    crestSeed: "0x00000000000000000000000000000000000a5f01",
    brief: "A careless baron left two gates nearly bare and piled everyone else on the other three. Find the bare gates, then break one more.",
    lesson: "Start even (20 each). Your dispatch says how many gates fell; then move soldiers and watch the number rise or drop.",
    attempts: 5,
    garrison: () => shuffled(spread(ARMY, [1, 1, 28, 28, 28], [6, 6, 40, 40, 40])),
  },
  {
    id: 2,
    title: "Even Fog",
    lord: "Lady Fenmere",
    crestSeed: "0x00000000000000000000000000000000000b7e02",
    brief: "Lady Fenmere spreads her guard evenly. Brute force fails: concentrate where it counts.",
    lesson: "Three strong gates beat five average ones. You may abandon two gates entirely.",
    attempts: 5,
    garrison: () => shuffled(spread(ARMY, [15, 15, 20, 20, 20], [24, 24, 26, 26, 26])),
  },
  {
    id: 3,
    title: "A Shared Dispatch",
    lord: "Thane Ravenhold",
    crestSeed: "0x00000000000000000000000000000000000c3d03",
    brief: "An ally already struck Ravenhold's walls and sends you their sealed dispatch. Use it.",
    lesson: "On Sepolia, shareDispatch grants an ally the right to decrypt your report. Intel is a weapon.",
    attempts: 3,
    garrison: () => shuffled(spread(ARMY, [2, 2, 30, 30, 30], [8, 8, 33, 33, 33])),
    allyIntel: (g) => {
      // The ally probed with a spearhead on three random gates.
      const idx = shuffled([0, 1, 2, 3, 4]).slice(0, 3);
      const split = Array(GATES).fill(0);
      split[idx[0]] = 34;
      split[idx[1]] = 33;
      split[idx[2]] = 33;
      return practiceSiege(g, split);
    },
  },
  {
    id: 4,
    title: "The Lord Reinforces",
    lord: "Marshal Stormgard",
    crestSeed: "0x00000000000000000000000000000000000d9a04",
    brief: "Stormgard watches your probes and quietly moves troops to the gates you hit hardest.",
    lesson: "Every 3 repelled sieges a King may move up to 30 soldiers in secret. Old intel goes stale.",
    attempts: 6,
    garrison: () => shuffled(spread(ARMY, [3, 4, 30, 30, 30], [8, 10, 33, 33, 34])),
    reinforceEvery: 2,
  },
  {
    id: 5,
    title: "The Iron Keep",
    lord: "Countess Ironveil",
    crestSeed: "0x00000000000000000000000000000000000e1f05",
    brief: "The Countess plays a near-perfect mixed defence. Four sieges. No ally. Only your wits.",
    lesson: "No split is safe against every defence. Read the dispatches and commit.",
    attempts: 4,
    garrison: () => {
      // Three walls just above a spearhead, two gates left almost bare: find them or fail.
      return shuffled(spread(ARMY, [0, 0, 32, 32, 32], [2, 2, 34, 34, 34]));
    },
  },
];

/** Adaptive reinforcement: move up to 30 soldiers toward the gates the player favours. */
export function reinforce(garrison: number[], history: PracticeAttempt[]): number[] {
  const pressure = Array(GATES).fill(0);
  for (const a of history) a.split.forEach((v, i) => (pressure[i] += v));
  const order = [...pressure.keys()].sort((a, b) => pressure[b] - pressure[a]);
  const hot = order.slice(0, 2);
  const cold = order.slice(-3);
  const g = [...garrison];
  // The contract caps the total L1 shift at 30, i.e. 15 soldiers actually moved.
  let budget = REINFORCE_MAX_SHIFT / 2;
  for (const from of cold) {
    for (const to of hot) {
      const take = Math.min(g[from], budget, 5);
      if (take <= 0) continue;
      g[from] -= take;
      g[to] += take;
      budget -= take;
    }
  }
  return g;
}

export const starsFor = (won: boolean, used: number, allowed: number) => {
  if (!won) return 0;
  if (used <= Math.max(1, Math.ceil(allowed / 3))) return 3;
  if (used <= Math.ceil((allowed * 2) / 3)) return 2;
  return 1;
};

/* ------------------------------------------------------------------ progress */

const KEY = "fogkeep:campaign";
export type Progress = Partial<Record<MissionId, number>>; // best stars per mission

export function loadProgress(): Progress {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function saveStars(id: MissionId, stars: number) {
  const p = loadProgress();
  p[id] = Math.max(p[id] ?? 0, stars);
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode */
  }
  return p;
}

export const unlocked = (p: Progress, id: MissionId) => id === 1 || (p[(id - 1) as MissionId] ?? 0) > 0;
export const totalStars = (p: Progress) => Object.values(p).reduce((a, b) => a + (b ?? 0), 0);
