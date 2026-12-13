/** Deployed Fogkeep contract on Ethereum Sepolia. */
export const FOGKEEP_ADDRESS = (import.meta.env.VITE_FOGKEEP_ADDRESS ??
  "0xe8392C1d6f6b83bFD243c0EEaE23FEA8F9ACdAB5") as `0x${string}`;

/** Block of the Fogkeep deployment, the lower bound for event queries. */
export const DEPLOY_BLOCK = Number(import.meta.env.VITE_DEPLOY_BLOCK ?? 12320317);

export const SEPOLIA_CHAIN_ID = 11155111;
export const SEPOLIA_HEX = "0xaa36a7";
/** Public read-only RPC, used before a wallet is connected. */
export const PUBLIC_RPC = import.meta.env.VITE_SEPOLIA_RPC ?? "https://ethereum-sepolia-rpc.publicnode.com";
export const EXPLORER = "https://sepolia.etherscan.io";

export const GATES = 5;
export const ARMY = 100;
export const GATES_TO_BREACH = 3;
export const FOG_MAX = 3;
export const REINFORCE_EVERY = 3;
export const REINFORCE_MAX_SHIFT = 30;

export const GATE_NAMES = ["North Gate", "Ember Gate", "Mire Gate", "Bell Gate", "Raven Gate"] as const;
