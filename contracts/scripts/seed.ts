import { FhevmType } from "@fhevm/hardhat-plugin";
import { deployments, ethers, fhevm } from "hardhat";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { Fogkeep } from "../types";

/**
 * Demo seeding for the public Sepolia keep, run by the developer's own test accounts.
 *
 *   SEED_DRY=1 npx hardhat run --network sepolia scripts/seed.ts   # read-only plan
 *   npx hardhat run --network sepolia scripts/seed.ts              # execute
 *
 * Plan: a few sieges from different test accounts that the keep repels, then one that
 * breaches it (crafted from the King's own garrison, which only the deployer-King can
 * decrypt), then unseal the fallen reign's Chronicle so anyone can replay and verify it.
 */

const LOSING_SPLITS = [
  [100, 0, 0, 0, 0],
  [0, 0, 50, 50, 0],
  [10, 10, 10, 35, 35],
];
const FUND_EACH = ethers.parseEther("0.002");
const SIEGE_GAS = 7_200_000n;
const RESOLVE_GAS = 400_000n;

const log = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

async function main() {
  const dry = !!process.env.SEED_DRY;
  const signers = await ethers.getSigners();
  const [deployer] = signers;
  const { address } = await deployments.get("Fogkeep");
  const keep = (await ethers.getContractAt("Fogkeep", address)) as unknown as Fogkeep;

  const crowns = await ethers.getContractAt("Crowns", await keep.crowns());
  const fresh = (await keep.reignCount()) === 0n;
  const king = fresh ? deployer.address : await keep.currentKing();
  const reignId = fresh ? 0n : (await keep.reignCount()) - 1n;
  const reign = fresh ? { repelled: 0 } : await keep.getReign(reignId);
  const pending = await keep.hasPendingSiege();
  log(`crowns ${await crowns.getAddress()} (fresh keep: ${fresh})`);
  const fee = await ethers.provider.getFeeData();
  const gasPrice = fee.maxFeePerGas ?? fee.gasPrice ?? 0n;

  const attackers = signers.slice(1, 1 + LOSING_SPLITS.length + 1);
  const sieges = BigInt(LOSING_SPLITS.length + 1);
  const perAccountCost = (SIEGE_GAS + RESOLVE_GAS) * gasPrice;

  log(`contract ${address}`);
  log(`king ${king} (deployer is king: ${king.toLowerCase() === deployer.address.toLowerCase()}), reign ${reignId}, repelled ${reign.repelled}, pending siege: ${pending}`);
  log(`gas price ${ethers.formatUnits(gasPrice, "gwei")} gwei, est. per siege+resolve ${ethers.formatEther(perAccountCost)} ETH`);
  log(`deployer ${deployer.address} balance ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} ETH`);
  let toFund = 0n;
  for (const a of attackers) {
    const bal = await ethers.provider.getBalance(a.address);
    const need = bal < perAccountCost * 2n ? FUND_EACH : 0n;
    toFund += need;
    log(`attacker ${a.address} balance ${ethers.formatEther(bal)} ETH ${need ? `-> will receive ${ethers.formatEther(need)}` : "(enough)"}`);
  }
  const unsealCost = 3_000_000n * gasPrice;
  log(`plan: ${LOSING_SPLITS.length} repelled sieges + 1 breach + unseal chronicle`);
  log(`total ETH moved from deployer to own test accounts: ${ethers.formatEther(toFund)}; est. total gas: ${ethers.formatEther(perAccountCost * sieges + unsealCost)} ETH`);

  if (king.toLowerCase() !== deployer.address.toLowerCase()) {
    log("STOP: the deployer is not the King, so a breach cannot be planned from the garrison. Re-plan needed.");
    return;
  }
  if (dry) {
    log("dry run only: nothing sent.");
    return;
  }

  await fhevm.initializeCLIApi();

  async function split(signer: HardhatEthersSigner, v: number[]) {
    const input = fhevm.createEncryptedInput(address, signer.address);
    v.forEach((x) => input.add8(x));
    const enc = await input.encrypt();
    return { handles: enc.handles.slice(0, 5) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array], proof: enc.inputProof };
  }

  /** Settle the pending siege; retries because the KMS proof can lag the mined siege. */
  async function resolvePending() {
    if (!(await keep.hasPendingSiege())) return null;
    const id = await keep.pendingSiegeId();
    const h = await keep.getSiegeHandles(id);
    for (let attempt = 1; attempt <= 6; attempt++) {
      try {
        const res = await fhevm.publicDecrypt([h.breachedEnc]);
        await (await keep.connect(deployer).resolveSiege(id, res.abiEncodedClearValues, res.decryptionProof)).wait();
        break;
      } catch (e) {
        if (!(await keep.hasPendingSiege())) break; // someone else settled it
        log(`  resolve #${id} attempt ${attempt} failed (${(e as Error).message.slice(0, 80)}), retrying in 15 s`);
        if (attempt === 6) throw e;
        await new Promise((r) => setTimeout(r, 15_000));
      }
    }
    const s = await keep.getSiege(id);
    log(`  resolved #${id}: ${s.breached ? "FELL" : "held"}`);
    return s.breached;
  }

  async function siege(attacker: HardhatEthersSigner, v: number[]) {
    await resolvePending();
    const s = await split(attacker, v);
    const r = await (await keep.connect(attacker).laySiege(s.handles, s.proof)).wait();
    log(`siege by ${attacker.address.slice(0, 8)} [${v.join(",")}] tx ${r!.hash}`);
    return resolvePending();
  }

  for (const a of attackers) {
    if ((await ethers.provider.getBalance(a.address)) < perAccountCost * 2n) {
      await (await deployer.sendTransaction({ to: a.address, value: FUND_EACH })).wait();
      log(`funded ${a.address} with ${ethers.formatEther(FUND_EACH)} ETH`);
    }
  }

  // Everyone gets a purse; attackers approve the keep to pull siege tribute (ERC-7984 operator).
  const keepAddr = address;
  for (const p of [deployer, ...attackers]) {
    if (!(await crowns.hasClaimed(p.address))) {
      await (await crowns.connect(p).claimPurse()).wait();
      log(`${p.address.slice(0, 8)} claimed 100 Crowns`);
    }
    if (p !== deployer && !(await crowns.isOperator(p.address, keepAddr))) {
      await (await crowns.connect(p).setOperator(keepAddr, 2n ** 47n)).wait();
      log(`${p.address.slice(0, 8)} approved the keep as Crowns operator`);
    }
  }

  // A fresh keep: the deployer claims it with a known demo garrison.
  if (fresh) {
    const s = await split(deployer, [30, 30, 20, 10, 10]);
    await (await keep.connect(deployer).claimEmptyKeep(s.handles, s.proof)).wait();
    log("deployer claimed the empty keep");
  }

  // The deployer-King reads their own garrison (ACL-permitted) to plan the demo breach.
  const g = await keep.getGarrison();
  const garrison: number[] = [];
  for (const h of g) garrison.push(Number(await fhevm.userDecryptEuint(FhevmType.euint8, h, address, deployer)));
  log(`king's garrison (decrypted by the king only): ${garrison.join(",")}`);

  // Repelled sieges: only keep splits that cannot reach 3 gates even with maximum fog.
  const safeLoss = (v: number[]) => v.filter((x, i) => x + 3 > garrison[i]).length < 3;
  // SEED_FINISH=1 resumes an interrupted run: settle what is pending, then breach.
  if (process.env.SEED_FINISH) await resolvePending();
  let li = 0;
  for (const v of process.env.SEED_FINISH ? [] : LOSING_SPLITS) {
    const attacker = attackers[li++];
    if (!safeLoss(v)) {
      log(`skip [${v.join(",")}] (could win by fog)`);
      continue;
    }
    await siege(attacker, v);
  }

  // Breach: beat the three weakest gates by more than the fog range.
  // The King peeks at their own war chest before the breach seizes it.
  const chest = Number(await fhevm.userDecryptEuint(FhevmType.euint64, await keep.warChest(), address, deployer));
  log(`war chest before the breach (King-only view): ${chest} Crowns`);

  const order = [0, 1, 2, 3, 4].sort((a, b) => garrison[a] - garrison[b]).slice(0, 3);
  const win = [0, 0, 0, 0, 0];
  order.forEach((i) => (win[i] = garrison[i] + 4));
  const used = win.reduce((a, b) => a + b, 0);
  if (used > 100) throw new Error("garrison too strong for a guaranteed breach");
  win[order[0]] += 100 - used;
  const breacher = attackers[attackers.length - 1];
  const fell = await siege(breacher, win);
  if (!fell) throw new Error("breach siege unexpectedly held");

  const fallenReign = (await keep.reignCount()) - 2n;
  await (await keep.connect(deployer).unsealChronicle(fallenReign, 20)).wait();
  const r = await keep.getReign(fallenReign);
  log(`unsealed chronicle of reign ${fallenReign}: ${r.unsealedUpTo}/${r.siegeCount} sieges public`);
  log(`new king: ${await keep.currentKing()}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
