import { FhevmType } from "@fhevm/hardhat-plugin";
import { deployments, ethers, fhevm } from "hardhat";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { Fogkeep } from "../types";

/**
 * End-to-end check against a live network (Sepolia): genesis claim, one siege from a
 * second account, private dispatch decryption, and resolution with a real KMS proof.
 */
async function main() {
  await fhevm.initializeCLIApi();
  const [king, attacker] = await ethers.getSigners();
  const { address } = await deployments.get("Fogkeep");
  const keep = (await ethers.getContractAt("Fogkeep", address)) as unknown as Fogkeep;
  const log = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

  async function split(signer: HardhatEthersSigner, v: number[]) {
    const input = fhevm.createEncryptedInput(address, signer.address);
    v.forEach((x) => input.add8(x));
    const enc = await input.encrypt();
    return { handles: enc.handles.slice(0, 5) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array], proof: enc.inputProof };
  }

  if ((await keep.reignCount()) === 0n) {
    log(`claiming empty keep as ${king.address}`);
    const s = await split(king, [30, 30, 20, 10, 10]);
    await (await keep.connect(king).claimEmptyKeep(s.handles, s.proof)).wait();
  }
  log(`king: ${await keep.currentKing()}`);

  const minBalance = ethers.parseEther("0.004");
  if ((await ethers.provider.getBalance(attacker.address)) < minBalance) {
    log(`funding attacker ${attacker.address} with 0.005 test ETH`);
    await (await king.sendTransaction({ to: attacker.address, value: ethers.parseEther("0.005") })).wait();
  }

  if (await keep.hasPendingSiege()) {
    log(`resolving leftover pending siege ${await keep.pendingSiegeId()}`);
  } else {
    log("laying siege [100,0,0,0,0]");
    const s = await split(attacker, [100, 0, 0, 0, 0]);
    const receipt = await (await keep.connect(attacker).laySiege(s.handles, s.proof)).wait();
    log(`siege tx ${receipt!.hash} gas ${receipt!.gasUsed}`);
  }
  const id = await keep.pendingSiegeId();
  const h = await keep.getSiegeHandles(id);

  log("attacker decrypting private dispatch via relayer…");
  const won = await fhevm.userDecryptEuint(FhevmType.euint8, h.gatesWon, address, attacker);
  log(`dispatch: ${won} gate(s) fell`);

  log("public-decrypting breached bit via relayer…");
  const res = await fhevm.publicDecrypt([h.breachedEnc]);
  const tx = await keep.resolveSiege(id, res.abiEncodedClearValues, res.decryptionProof);
  const r = await tx.wait();
  const header = await keep.getSiege(id);
  log(`resolved siege ${id}: breached=${header.breached} (tx ${r!.hash})`);
  log(`king now: ${await keep.currentKing()}, repelled: ${(await keep.getReign((await keep.reignCount()) - 1n)).repelled}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
