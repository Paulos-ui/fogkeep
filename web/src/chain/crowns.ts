import { Contract, ZeroHash, type JsonRpcSigner } from "ethers";
import { CROWNS_ABI } from "./abi";
import { readProvider, readKeep } from "./keep";
import { userDecrypt } from "./fhe";
import { CROWNS_ADDRESS, FOGKEEP_ADDRESS } from "../config";

export const readCrowns = new Contract(CROWNS_ADDRESS, CROWNS_ABI, readProvider);

/** Operator approval lasts until this unix time (uint48), far in the future. */
const OPERATOR_UNTIL = 2n ** 47n;

export type Purse = { claimed: boolean; operator: boolean };

export async function loadPurse(user: string): Promise<Purse> {
  const [claimed, operator] = await Promise.all([
    readCrowns.hasClaimed(user) as Promise<boolean>,
    readCrowns.isOperator(user, FOGKEEP_ADDRESS) as Promise<boolean>,
  ]);
  return { claimed, operator };
}

/** First-siege setup: claim the free purse and let the keep collect tribute (ERC-7984 operator). */
export async function armPurse(signer: JsonRpcSigner) {
  const user = await signer.getAddress();
  const crowns = new Contract(CROWNS_ADDRESS, CROWNS_ABI, signer);
  const p = await loadPurse(user);
  if (!p.claimed) await (await crowns.claimPurse()).wait();
  if (!p.operator) await (await crowns.setOperator(FOGKEEP_ADDRESS, OPERATOR_UNTIL)).wait();
}

/** Your Crowns balance, decrypted for your eyes only. */
export async function readBalance(signer: JsonRpcSigner): Promise<number> {
  const handle = (await readCrowns.confidentialBalanceOf(await signer.getAddress())) as string;
  if (handle === ZeroHash) return 0;
  const v = await userDecrypt(signer, [handle], CROWNS_ADDRESS);
  return Number(v[handle.toLowerCase()]);
}

/** The King's war chest, decrypted (only the King is allowed). */
export async function readWarChest(signer: JsonRpcSigner): Promise<number> {
  const handle = (await readKeep.warChest()) as string;
  if (handle === ZeroHash) return 0;
  const v = await userDecrypt(signer, [handle]);
  return Number(v[handle.toLowerCase()]);
}

export async function collectWarChest(signer: JsonRpcSigner) {
  const keep = new Contract(FOGKEEP_ADDRESS, readKeep.interface, signer);
  await (await keep.collectWarChest()).wait();
}
