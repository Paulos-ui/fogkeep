import type { JsonRpcSigner, TransactionReceipt } from "ethers";
import { encryptSplit, publicDecrypt, userDecrypt } from "../chain/fhe";
import { loadSiegeHandles, readKeep, writeKeep } from "../chain/keep";
import { GATES } from "../config";
import { armPurse } from "../chain/crowns";

export type StepId = "arm" | "encrypt" | "sign" | "seal" | "permit" | "dispatch" | "verdict" | "resolve";
export type StepState = "pending" | "active" | "done" | "error";
export type OnStep = (id: StepId, state: StepState, detail?: string) => void;

export const SIEGE_STEPS: { id: StepId; label: string; hint: string }[] = [
  { id: "arm", label: "Preparing your war purse", hint: "First siege only: claim 100 free Crowns and let the keep collect its 10-Crown tribute (two quick transactions)." },
  {
    id: "encrypt",
    label: "Encrypting your army",
    hint: "Your split is encrypted in this browser and never leaves as plaintext. The first time, the FHE engine loads (up to a minute on slower PCs). If Chrome says the page is unresponsive, choose “Wait”.",
  },
  { id: "sign", label: "Signing the march", hint: "Confirm the transaction. It also pays 10 Crowns of tribute, encrypted, into the King's war chest." },
  { id: "seal", label: "Sealing the siege on Sepolia", hint: "The block is being mined. The coprocessor fights every gate under fog." },
  { id: "permit", label: "Unsealing your dispatch", hint: "Sign once (free, off-chain) so only you can read your report." },
  { id: "dispatch", label: "Reading your private dispatch", hint: "Zama's KMS re-encrypts the result for your key only." },
  { id: "verdict", label: "Awaiting the public verdict", hint: "One bit is decrypted for everyone: held or fell." },
  { id: "resolve", label: "Settling the siege", hint: "Submit the verdict with its KMS proof." },
];

export type SiegeOutcome = { siegeId: number; gatesWon: number; breached: boolean; txHash: string };

function siegeIdFromReceipt(receipt: TransactionReceipt): number {
  for (const log of receipt.logs) {
    try {
      const parsed = readKeep.interface.parseLog(log);
      if (parsed?.name === "SiegeLaid") return Number(parsed.args.siegeId);
    } catch {
      /* other contract's log */
    }
  }
  throw new Error("Siege transaction mined but no SiegeLaid event was found.");
}

async function run<T>(id: StepId, on: OnStep, fn: () => Promise<T>, detail?: (v: T) => string): Promise<T> {
  on(id, "active");
  try {
    const v = await fn();
    on(id, "done", detail?.(v));
    return v;
  } catch (e) {
    on(id, "error");
    throw e;
  }
}

/** Full siege: encrypt → tx → private dispatch → public verdict → resolve. */
export async function laySiegeFlow(signer: JsonRpcSigner, split: number[], on: OnStep): Promise<SiegeOutcome> {
  const user = await signer.getAddress();
  const keep = writeKeep(signer);
  await run("arm", on, () => armPurse(signer), () => "purse ready");
  const enc = await run("encrypt", on, () => encryptSplit(user, split));
  const tx = await run("sign", on, () => keep.laySiege(enc.handles, enc.proof), (t) => t.hash);
  const receipt = await run("seal", on, async () => (await tx.wait())!, (r) => `block ${r.blockNumber}`);
  const siegeId = siegeIdFromReceipt(receipt);
  const handles = await loadSiegeHandles(siegeId);

  const gatesWon = await readDispatch(signer, handles.gatesWon, on);
  const breached = await resolveFlow(signer, siegeId, on, handles.breachedEnc);
  return { siegeId, gatesWon, breached, txHash: receipt.hash };
}

export async function readDispatch(signer: JsonRpcSigner, gatesWonHandle: string, on?: OnStep): Promise<number> {
  const step = on ?? (() => {});
  step("permit", "active");
  let values: Record<string, bigint | boolean>;
  try {
    const p = userDecrypt(signer, [gatesWonHandle]);
    // The permit signature happens first inside userDecrypt; mark it done once decryption starts returning.
    values = await p;
    step("permit", "done");
    step("dispatch", "done");
  } catch (e) {
    step("permit", "error");
    throw e;
  }
  return Number(values[gatesWonHandle.toLowerCase()]);
}

/** Anyone can settle a pending siege with the KMS-signed public decryption of its breached bit. */
export async function resolveFlow(signer: JsonRpcSigner, siegeId: number, on?: OnStep, breachedHandle?: string): Promise<boolean> {
  const step: OnStep = on ?? (() => {});
  const handle = breachedHandle ?? (await loadSiegeHandles(siegeId)).breachedEnc;
  const pd = await run("verdict", step, () => publicDecrypt([handle]));
  const keep = writeKeep(signer);
  await run("resolve", step, async () => {
    const tx = await keep.resolveSiege(siegeId, pd.abiEncoded, pd.proof);
    return (await tx.wait())!;
  });
  return Boolean(pd.values[handle.toLowerCase()]);
}

export async function claimFlow(signer: JsonRpcSigner, split: number[]) {
  const enc = await encryptSplit(await signer.getAddress(), split);
  const tx = await writeKeep(signer).claimEmptyKeep(enc.handles, enc.proof);
  return (await tx.wait())!;
}

export async function reinforceFlow(signer: JsonRpcSigner, split: number[]): Promise<boolean> {
  const enc = await encryptSplit(await signer.getAddress(), split);
  const tx = await writeKeep(signer).reinforce(enc.handles, enc.proof);
  await tx.wait();
  const handle = (await readKeep.lastReinforceAccepted()) as string;
  const v = await userDecrypt(signer, [handle]);
  return Boolean(v[handle.toLowerCase()]);
}

export async function readGarrison(signer: JsonRpcSigner): Promise<number[]> {
  const handles = [...((await readKeep.getGarrison()) as string[])];
  const v = await userDecrypt(signer, handles);
  return handles.map((h) => Number(v[h.toLowerCase()]));
}

export async function shareFlow(signer: JsonRpcSigner, siegeId: number, ally: string) {
  const tx = await writeKeep(signer).shareDispatch(siegeId, ally);
  return (await tx.wait())!;
}

export async function unsealFlow(signer: JsonRpcSigner, reignId: number, count: number) {
  const tx = await writeKeep(signer).unsealChronicle(reignId, count);
  return (await tx.wait())!;
}

export type ChronicleRow = {
  siegeId: number;
  attack: number[];
  defence: number[];
  fogAttack: number[];
  fogDefence: number[];
  gatesWon: number;
  gateFalls: boolean[];
  recomputedWon: number;
  valid: boolean;
  /** Client re-derivation agrees with the contract's encrypted result. */
  verified: boolean;
};

/** Decrypts an unsealed siege publicly and re-checks every gate in the browser. */
export async function readChronicleSiege(siegeId: number): Promise<ChronicleRow> {
  const h = await loadSiegeHandles(siegeId);
  const all = [...h.attack, ...h.defence, ...h.fogAttack, ...h.fogDefence, h.gatesWon];
  const { values } = await publicDecrypt(all);
  const n = (x: string) => Number(values[x.toLowerCase()]);
  const attack = h.attack.map(n);
  const defence = h.defence.map(n);
  const fogAttack = h.fogAttack.map(n);
  const fogDefence = h.fogDefence.map(n);
  const gatesWon = n(h.gatesWon);
  const valid = attack.reduce((a, b) => a + b, 0) === 100;
  const gateFalls = Array.from({ length: GATES }, (_, i) => attack[i] + fogAttack[i] > defence[i] + fogDefence[i]);
  const raw = gateFalls.filter(Boolean).length;
  const recomputedWon = valid ? raw : 0;
  return { siegeId, attack, defence, fogAttack, fogDefence, gatesWon, gateFalls, recomputedWon, valid, verified: recomputedWon === gatesWon };
}
