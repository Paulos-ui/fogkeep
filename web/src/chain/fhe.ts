import { createInstance, initSDK, SepoliaConfig, type FhevmInstance } from "@zama-fhe/relayer-sdk/web";
import type { BrowserProvider, JsonRpcSigner } from "ethers";
import { CROWNS_ADDRESS, FOGKEEP_ADDRESS, PUBLIC_RPC } from "../config";

/** Contracts a decryption permit covers: the keep (dispatches, garrison, war chest) and the Crowns token (purses). */
const PERMIT_CONTRACTS = [FOGKEEP_ADDRESS, CROWNS_ADDRESS];

let instancePromise: Promise<FhevmInstance> | null = null;

/** Loads the TFHE/KMS WASM once and creates the Sepolia relayer instance. */
export function getFhe(eip1193?: unknown): Promise<FhevmInstance> {
  if (!instancePromise) {
    instancePromise = (async () => {
      await initSDK();
      // A string RPC works for read-only visitors (public decryption) before any wallet connects.
      const network = (eip1193 ?? (window as unknown as { ethereum?: unknown }).ethereum ?? PUBLIC_RPC) as never;
      return createInstance({ ...SepoliaConfig, network });
    })().catch((e) => {
      instancePromise = null;
      throw e;
    });
  }
  return instancePromise;
}

export type EncryptedSplit = { handles: string[]; proof: string };

const toHex = (b: Uint8Array) => "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** Encrypts five gate values (0-255) in the browser, bound to this contract and user. */
export async function encryptSplit(user: string, split: number[]): Promise<EncryptedSplit> {
  const fhe = await getFhe();
  const input = fhe.createEncryptedInput(FOGKEEP_ADDRESS, user);
  for (const v of split) input.add8(v);
  const enc = await input.encrypt();
  return { handles: enc.handles.slice(0, 5).map(toHex), proof: toHex(enc.inputProof) };
}

/**
 * Session-scoped user-decryption permit: one ephemeral keypair and one EIP-712 signature
 * per wallet, valid for a day. The keypair lives in memory only.
 */
type Permit = {
  user: string;
  keypair: { publicKey: string; privateKey: string };
  signature: string;
  start: number;
  days: number;
};
let permit: Permit | null = null;

async function getPermit(signer: JsonRpcSigner): Promise<Permit> {
  const user = await signer.getAddress();
  if (permit && permit.user === user) return permit;
  const fhe = await getFhe();
  const keypair = fhe.generateKeypair();
  const start = Math.floor(Date.now() / 1000);
  const days = 1;
  const eip712 = fhe.createEIP712(keypair.publicKey, PERMIT_CONTRACTS, start, days);
  const signature = await signer.signTypedData(
    eip712.domain as never,
    { UserDecryptRequestVerification: [...eip712.types.UserDecryptRequestVerification] },
    eip712.message as never,
  );
  permit = { user, keypair, signature, start, days };
  return permit;
}

export function hasPermitFor(user: string | null) {
  return !!user && permit?.user === user;
}

/** Decrypts handles the connected wallet is allowed to read (ACL). Retries while the coprocessor catches up. */
export async function userDecrypt(
  signer: JsonRpcSigner,
  handles: string[],
  contractAddress: string = FOGKEEP_ADDRESS,
): Promise<Record<string, bigint | boolean>> {
  const fhe = await getFhe();
  const p = await getPermit(signer);
  const pairs = handles.map((handle) => ({ handle, contractAddress }));
  const res = await withRetry(() =>
    fhe.userDecrypt(
      pairs,
      p.keypair.privateKey,
      p.keypair.publicKey,
      p.signature.replace(/^0x/, ""),
      PERMIT_CONTRACTS,
      p.user,
      p.start,
      p.days,
    ),
  );
  return normalize(res);
}

/** Public decryption with KMS proof (for resolveSiege and the Chronicle). */
export async function publicDecrypt(handles: string[]) {
  const fhe = await getFhe();
  const res = await withRetry(() => fhe.publicDecrypt(handles));
  return { values: normalize(res.clearValues), abiEncoded: res.abiEncodedClearValues, proof: res.decryptionProof };
}

function normalize(values: Readonly<Record<string, unknown>>) {
  const out: Record<string, bigint | boolean> = {};
  for (const [k, v] of Object.entries(values)) out[k.toLowerCase()] = v as bigint | boolean;
  return out;
}

/** The coprocessor computes asynchronously after a tx is mined; early requests can fail. */
async function withRetry<T>(fn: () => Promise<T>, attempts = 12, delayMs = 5000): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const msg = String((e as Error)?.message ?? e);
      if (/user rejected|denied/i.test(msg)) throw e;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw last;
}

export type { BrowserProvider };
