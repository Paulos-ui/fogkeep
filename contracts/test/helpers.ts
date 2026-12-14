import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers } from "hardhat";
import { Crowns, Crowns__factory, Fogkeep, Fogkeep__factory } from "../types";

/** Far-future operator expiry (uint48). */
export const OPERATOR_UNTIL = 2n ** 47n;

/**
 * Deploys Crowns + Fogkeep and arms each player: claim the starting purse and approve the
 * keep as ERC-7984 operator so it can pull siege tribute.
 */
export async function deployWithCrowns(players: HardhatEthersSigner[]) {
  const crowns = (await ((await ethers.getContractFactory("Crowns")) as Crowns__factory).deploy()) as Crowns;
  const crownsAddress = await crowns.getAddress();
  const keep = (await ((await ethers.getContractFactory("Fogkeep")) as Fogkeep__factory).deploy(crownsAddress)) as Fogkeep;
  const keepAddress = await keep.getAddress();
  for (const p of players) {
    await (await crowns.connect(p).claimPurse()).wait();
    await (await crowns.connect(p).setOperator(keepAddress, OPERATOR_UNTIL)).wait();
  }
  return { crowns, crownsAddress, keep, keepAddress };
}
