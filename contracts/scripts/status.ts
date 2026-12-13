import { deployments, ethers } from "hardhat";
import { Fogkeep } from "../types";

/** Read-only snapshot of the live keep: reigns, sieges and any pending verdict. */
async function main() {
  const { address } = await deployments.get("Fogkeep");
  const keep = (await ethers.getContractAt("Fogkeep", address)) as unknown as Fogkeep;
  const rc = Number(await keep.reignCount());
  for (let i = 0; i < rc; i++) {
    const r = await keep.getReign(i);
    console.log(`reign ${i}: king ${r.king} repelled ${r.repelled} sieges ${r.siegeCount} unsealed ${r.unsealedUpTo} fallen ${r.fallen}`);
  }
  const sc = Number(await keep.siegeCount());
  for (let i = 0; i < sc; i++) {
    const s = await keep.getSiege(i);
    console.log(`siege #${i}: by ${s.attacker} reign ${s.reignId} resolved ${s.resolved} breached ${s.breached}`);
  }
  console.log(`pending: ${await keep.hasPendingSiege()} id ${await keep.pendingSiegeId()}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
