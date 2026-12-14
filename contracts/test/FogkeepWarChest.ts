import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { Crowns, Fogkeep } from "../types";
import { deployWithCrowns } from "./helpers";

type Split = [number, number, number, number, number];

/** The War Chest: encrypted ERC-7984 tribute, King-only visibility, collection and seizure. */
describe("Fogkeep war chest (ERC-7984 Crowns)", function () {
  let king: HardhatEthersSigner;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let pauper: HardhatEthersSigner;
  let crowns: Crowns;
  let crownsAddress: string;
  let keep: Fogkeep;
  let keepAddress: string;

  const G: Split = [30, 30, 20, 10, 10];
  const LOSE: Split = [100, 0, 0, 0, 0];
  const WIN: Split = [0, 0, 24, 62, 14];

  before(async function () {
    [, king, alice, bob, pauper] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    ({ crowns, crownsAddress, keep, keepAddress } = await deployWithCrowns([king, alice, bob]));
    const input = fhevm.createEncryptedInput(keepAddress, king.address);
    for (const v of G) input.add8(v);
    const e = await input.encrypt();
    await (await keep.connect(king).claimEmptyKeep(e.handles.slice(0, 5) as never, e.inputProof)).wait();
  });

  async function siege(signer: HardhatEthersSigner, split: Split) {
    const input = fhevm.createEncryptedInput(keepAddress, signer.address);
    for (const v of split) input.add8(v);
    const e = await input.encrypt();
    await (await keep.connect(signer).laySiege(e.handles.slice(0, 5) as never, e.inputProof)).wait();
    return Number(await keep.pendingSiegeId());
  }
  async function settle(id: number) {
    const h = await keep.getSiegeHandles(id);
    const res = await fhevm.publicDecrypt([h.breachedEnc]);
    await (await keep.resolveSiege(id, res.abiEncodedClearValues, res.decryptionProof)).wait();
    return (await keep.getSiege(id)).breached;
  }
  const balanceOf = async (s: HardhatEthersSigner) =>
    Number(await fhevm.userDecryptEuint(FhevmType.euint64, await crowns.confidentialBalanceOf(s.address), crownsAddress, s));
  const chestFor = async (s: HardhatEthersSigner) =>
    Number(await fhevm.userDecryptEuint(FhevmType.euint64, await keep.warChest(), keepAddress, s));
  async function cannot(fn: () => Promise<unknown>) {
    try {
      await fn();
      return false;
    } catch {
      return true;
    }
  }

  it("gives each player a 100-Crown purse once", async function () {
    expect(await balanceOf(alice)).to.eq(100);
    await expect(crowns.connect(alice).claimPurse()).to.be.revertedWithCustomError(crowns, "AlreadyClaimed");
  });

  it("keeps purses private: others cannot decrypt your balance", async function () {
    const handle = await crowns.confidentialBalanceOf(alice.address);
    expect(await cannot(() => fhevm.userDecryptEuint(FhevmType.euint64, handle, crownsAddress, bob))).to.eq(true);
  });

  it("charges a 10-Crown tribute per siege into the war chest", async function () {
    await settle(await siege(alice, LOSE));
    expect(await balanceOf(alice)).to.eq(90);
    expect(await chestFor(king)).to.eq(10);
    await settle(await siege(bob, LOSE));
    expect(await chestFor(king)).to.eq(20);
  });

  it("lets only the King see the war chest", async function () {
    await settle(await siege(alice, LOSE));
    expect(await cannot(() => chestFor(alice))).to.eq(true);
    expect(await cannot(() => chestFor(bob))).to.eq(true);
  });

  it("refuses a siege from an attacker who never approved the keep as operator", async function () {
    await (await crowns.connect(pauper).claimPurse()).wait();
    const input = fhevm.createEncryptedInput(keepAddress, pauper.address);
    for (const v of WIN) input.add8(v);
    const e = await input.encrypt();
    await expect(keep.connect(pauper).laySiege(e.handles.slice(0, 5) as never, e.inputProof)).to.be.revertedWithCustomError(
      crowns,
      "ERC7984UnauthorizedSpender",
    );
  });

  it("treats an unpaid tribute as an invalid siege, even with a winning split", async function () {
    // The pauper approves the keep but holds no Crowns: the transfer silently moves 0.
    await (await crowns.connect(pauper).setOperator(keepAddress, 2n ** 47n)).wait();
    const id = await siege(pauper, WIN);
    const h = await keep.getSiegeHandles(id);
    expect(Number(await fhevm.userDecryptEuint(FhevmType.euint8, h.gatesWon, keepAddress, pauper))).to.eq(0);
    expect(await settle(id)).to.eq(false);
    expect(await chestFor(king)).to.eq(0);
    expect(await keep.currentKing()).to.eq(king.address);
  });

  it("lets the King collect the chest, and only the King", async function () {
    await settle(await siege(alice, LOSE));
    await settle(await siege(bob, LOSE));
    await expect(keep.connect(alice).collectWarChest()).to.be.revertedWithCustomError(keep, "NotKing");
    await expect(keep.connect(king).collectWarChest()).to.emit(keep, "WarChestCollected").withArgs(0, king.address);
    expect(await balanceOf(king)).to.eq(120);
    expect(await chestFor(king)).to.eq(0);
  });

  it("hands the uncollected chest to the conqueror on a breach", async function () {
    await settle(await siege(bob, LOSE)); // chest 10
    const id = await siege(alice, WIN); // chest 20, then seized
    const h = await keep.getSiegeHandles(id);
    const res = await fhevm.publicDecrypt([h.breachedEnc]);
    await expect(keep.resolveSiege(id, res.abiEncodedClearValues, res.decryptionProof))
      .to.emit(keep, "WarChestSeized")
      .withArgs(0, alice.address);
    expect(await keep.currentKing()).to.eq(alice.address);
    expect(await balanceOf(alice)).to.eq(90 + 20);
    expect(await chestFor(alice)).to.eq(0);
    expect(await balanceOf(king)).to.eq(100); // the old King never collected
  });

  it("keeps a siege with tribute inside the per-transaction HCU limits", async function () {
    const input = fhevm.createEncryptedInput(keepAddress, alice.address);
    for (const v of LOSE) input.add8(v);
    const e = await input.encrypt();
    const receipt = await (await keep.connect(alice).laySiege(e.handles.slice(0, 5) as never, e.inputProof)).wait();
    const hcu = fhevm.computeTransactionHCU(receipt!);
    console.log(`      laySiege with tribute HCU: ${hcu.globalHCU} total, ${hcu.maxHCUDepth} depth`);
    expect(hcu.globalHCU).to.be.lessThan(20_000_000);
    expect(hcu.maxHCUDepth).to.be.lessThan(5_000_000);
  });
});
