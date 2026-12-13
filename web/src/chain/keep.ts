import { BrowserProvider, Contract, JsonRpcProvider, type JsonRpcSigner, type Interface } from "ethers";
import { FOGKEEP_ABI, CUSTOM_ERROR_TEXT } from "./abi";
import { FOGKEEP_ADDRESS, PUBLIC_RPC, SEPOLIA_CHAIN_ID, SEPOLIA_HEX } from "../config";

type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown>; on?: (e: string, f: (...a: unknown[]) => void) => void; removeListener?: (e: string, f: (...a: unknown[]) => void) => void };

export const readProvider = new JsonRpcProvider(PUBLIC_RPC, SEPOLIA_CHAIN_ID, { staticNetwork: true });
export const readKeep = new Contract(FOGKEEP_ADDRESS, FOGKEEP_ABI, readProvider);

export function injected(): Eip1193 | null {
  return ((window as unknown as { ethereum?: Eip1193 }).ethereum ?? null) as Eip1193 | null;
}

/** Connects the injected wallet and makes sure it is on Sepolia. */
export async function connectWallet(): Promise<{ signer: JsonRpcSigner; address: string }> {
  const eth = injected();
  if (!eth) throw new Error("No browser wallet found. Install MetaMask (or any EIP-1193 wallet) to play.");
  await eth.request({ method: "eth_requestAccounts" });
  const chainId = (await eth.request({ method: "eth_chainId" })) as string;
  if (chainId.toLowerCase() !== SEPOLIA_HEX) {
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA_HEX }] });
    } catch {
      throw new Error("Please switch your wallet to the Sepolia test network.");
    }
  }
  const provider = new BrowserProvider(eth as never);
  const signer = await provider.getSigner();
  return { signer, address: await signer.getAddress() };
}

export function writeKeep(signer: JsonRpcSigner) {
  return new Contract(FOGKEEP_ADDRESS, FOGKEEP_ABI, signer);
}

export type Reign = {
  id: number;
  king: string;
  startedAt: number;
  endedAt: number;
  repelled: number;
  firstSiege: number;
  siegeCount: number;
  unsealedUpTo: number;
  fallen: boolean;
};

export type SiegeHeader = {
  id: number;
  attacker: string;
  reignId: number;
  timestamp: number;
  resolved: boolean;
  breached: boolean;
};

export type KeepState = {
  reigns: Reign[];
  sieges: SiegeHeader[];
  hasPending: boolean;
  pendingId: number | null;
  repelledSinceReinforce: number;
  loadedAt: number;
};

const MAX_SIEGES = 60;

export async function loadKeep(): Promise<KeepState> {
  const [reignCount, siegeCount, hasPending, pendingId, rsr] = await Promise.all([
    readKeep.reignCount() as Promise<bigint>,
    readKeep.siegeCount() as Promise<bigint>,
    readKeep.hasPendingSiege() as Promise<boolean>,
    readKeep.pendingSiegeId() as Promise<bigint>,
    readKeep.repelledSinceReinforce() as Promise<bigint>,
  ]);
  const rc = Number(reignCount);
  const sc = Number(siegeCount);
  const reigns = await Promise.all(
    Array.from({ length: rc }, (_, i) =>
      (readKeep.getReign(i) as Promise<Record<string, unknown>>).then(
        (r): Reign => ({
          id: i,
          king: String(r.king),
          startedAt: Number(r.startedAt),
          endedAt: Number(r.endedAt),
          repelled: Number(r.repelled),
          firstSiege: Number(r.firstSiege),
          siegeCount: Number(r.siegeCount),
          unsealedUpTo: Number(r.unsealedUpTo),
          fallen: Boolean(r.fallen),
        }),
      ),
    ),
  );
  const from = Math.max(0, sc - MAX_SIEGES);
  const sieges = await Promise.all(
    Array.from({ length: sc - from }, (_, k) => {
      const id = from + k;
      return (readKeep.getSiege(id) as Promise<unknown[]>).then(
        (s): SiegeHeader => ({
          id,
          attacker: String(s[0]),
          reignId: Number(s[1]),
          timestamp: Number(s[2]),
          resolved: Boolean(s[3]),
          breached: Boolean(s[4]),
        }),
      );
    }),
  );
  return {
    reigns,
    sieges: sieges.reverse(),
    hasPending,
    pendingId: hasPending ? Number(pendingId) : null,
    repelledSinceReinforce: Number(rsr),
    loadedAt: Date.now(),
  };
}

export type SiegeHandles = {
  attack: string[];
  defence: string[];
  fogAttack: string[];
  fogDefence: string[];
  gatesWon: string;
  breachedEnc: string;
};

export async function loadSiegeHandles(id: number): Promise<SiegeHandles> {
  const h = (await readKeep.getSiegeHandles(id)) as unknown as [string[], string[], string[], string[], string, string];
  return {
    attack: [...h[0]],
    defence: [...h[1]],
    fogAttack: [...h[2]],
    fogDefence: [...h[3]],
    gatesWon: h[4],
    breachedEnc: h[5],
  };
}

/** Turns wallet / revert errors into a sentence a player can act on. */
export function explainError(e: unknown, iface: Interface = readKeep.interface): string {
  const err = e as { code?: string | number; shortMessage?: string; message?: string; data?: string; info?: { error?: { data?: string } } };
  if (err?.code === "ACTION_REJECTED" || err?.code === 4001) return "You declined the request in your wallet.";
  const data = err?.data ?? err?.info?.error?.data;
  if (typeof data === "string" && data.startsWith("0x")) {
    try {
      const parsed = iface.parseError(data);
      if (parsed && CUSTOM_ERROR_TEXT[parsed.name]) return CUSTOM_ERROR_TEXT[parsed.name];
    } catch {
      /* not a Fogkeep error */
    }
  }
  const msg = err?.shortMessage ?? err?.message ?? String(e);
  for (const [name, text] of Object.entries(CUSTOM_ERROR_TEXT)) if (msg.includes(name)) return text;
  if (/insufficient funds/i.test(msg)) return "Not enough Sepolia ETH for gas. Grab some from a faucet.";
  return msg.length > 180 ? msg.slice(0, 180) + "…" : msg;
}
