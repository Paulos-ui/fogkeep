import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { Fogkeep, Fogkeep__factory } from "../types";

type Split = [number, number, number, number, number];

describe("Fogkeep", function () {
  let king: HardhatEthersSigner;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let carol: HardhatEthersSigner;
  let keep: Fogkeep;
  let keepAddress: string;

  before(async function () {
    [, king, alice, bob, carol] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) {
      this.skip();
    }
    const factory = (await ethers.getContractFactory("Fogkeep")) as Fogkeep__factory;
    keep = (await factory.deploy()) as Fogkeep;
    keepAddress = await keep.getAddress();
  });

  async function encryptSplit(signer: HardhatEthersSigner, split: Split) {
    const input = fhevm.createEncryptedInput(keepAddress, signer.address);
    for (const v of split) input.add8(v);
    const enc = await input.encrypt();
    const handles = enc.handles.slice(0, 5) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array];
    return { handles, proof: enc.inputProof };
  }

  async function claim(signer: HardhatEthersSigner, split: Split) {
    const { handles, proof } = await encryptSplit(signer, split);
    await (await keep.connect(signer).claimEmptyKeep(handles, proof)).wait();
  }

  async function siege(signer: HardhatEthersSigner, split: Split) {
    const { handles, proof } = await encryptSplit(signer, split);
    const tx = await keep.connect(signer).laySiege(handles, proof);
    await tx.wait();
    return Number(await keep.pendingSiegeId());
  }

  /** Resolve with a real public-decryption proof, as the frontend does. */
  async function resolve(siegeId: number) {
    const h = await keep.getSiegeHandles(siegeId);
    const res = await fhevm.publicDecrypt([h.breachedEnc]);
    await (await keep.resolveSiege(siegeId, res.abiEncodedClearValues, res.decryptionProof)).wait();
    const header = await keep.getSiege(siegeId);
    return header.breached;
  }

  async function dec8(handle: string, signer: HardhatEthersSigner) {
    return Number(await fhevm.userDecryptEuint(FhevmType.euint8, handle, keepAddress, signer));
  }

  async function garrisonOf(signer: HardhatEthersSigner) {
    // Sequential: the mock coprocessor cursor does not support concurrent decryptions.
    const g = await keep.getGarrison();
    const out: number[] = [];
    for (const h of g) out.push(await dec8(h, signer));
    return out;
  }

  it("lets the first player claim the keep with a secret garrison", async function () {
    await claim(king, [10, 20, 30, 20, 20]);
    expect(await keep.currentKing()).to.eq(king.address);
    expect(await garrisonOf(king)).to.deep.eq([10, 20, 30, 20, 20]);
  });

  it("falls back to 20 per gate when the genesis split does not total 100", async function () {
    await claim(king, [50, 50, 50, 0, 0]);
    expect(await garrisonOf(king)).to.deep.eq([20, 20, 20, 20, 20]);
  });

  it("refuses a second genesis claim", async function () {
    await claim(king, [20, 20, 20, 20, 20]);
    const { handles, proof } = await encryptSplit(alice, [20, 20, 20, 20, 20]);
    await expect(keep.connect(alice).claimEmptyKeep(handles, proof)).to.be.revertedWithCustomError(
      keep,
      "KeepAlreadyHeld",
    );
  });

  it("does not let other accounts decrypt the garrison", async function () {
    await claim(king, [20, 20, 20, 20, 20]);
    const g = await keep.getGarrison();
    let failed = false;
    try {
      await dec8(g[0], alice);
    } catch {
      failed = true;
    }
    expect(failed).to.eq(true);
  });

  it("breaches when the attacker overwhelms 3+ gates beyond any fog", async function () {
    // Defender stacks two gates; attacker wins the three thin gates by > fog range.
    await claim(king, [50, 50, 0, 0, 0]);
    const id = await siege(alice, [0, 0, 34, 33, 33]);

    const h = await keep.getSiegeHandles(id);
    expect(await dec8(h.gatesWon, alice)).to.eq(3);

    expect(await resolve(id)).to.eq(true);
    expect(await keep.currentKing()).to.eq(alice.address);
    // The surviving army becomes the new garrison.
    expect(await garrisonOf(alice)).to.deep.eq([0, 0, 34, 33, 33]);

    const fallen = await keep.getReign(0);
    expect(fallen.fallen).to.eq(true);
  });

  it("holds when the attacker loses, and counts the repel", async function () {
    await claim(king, [20, 20, 20, 20, 20]);
    const id = await siege(alice, [100, 0, 0, 0, 0]);
    const h = await keep.getSiegeHandles(id);
    expect(await dec8(h.gatesWon, alice)).to.eq(1);
    expect(await resolve(id)).to.eq(false);
    expect(await keep.currentKing()).to.eq(king.address);
    expect((await keep.getReign(0)).repelled).to.eq(1);
  });

  it("treats an invalid attack split as a silent loss", async function () {
    await claim(king, [0, 0, 0, 0, 100]);
    // Sums to 255 and would win four gates if accepted.
    const id = await siege(alice, [51, 51, 51, 51, 51]);
    const h = await keep.getSiegeHandles(id);
    expect(await dec8(h.gatesWon, alice)).to.eq(0);
    expect(await resolve(id)).to.eq(false);
  });

  it("keeps fog within [0, 3] and the gate math consistent", async function () {
    await claim(king, [20, 20, 20, 20, 20]);
    const id = await siege(alice, [21, 19, 20, 22, 18]);
    await resolve(id);
    // Unseal is only possible after a fall, so check via the attacker's own ACL on attack
    // and the mock's direct decryption of stored handles through a fallen reign below.
    const h = await keep.getSiegeHandles(id);
    expect(await dec8(h.attack[0], alice)).to.eq(21);
  });

  it("blocks a new siege while one is pending, and the King cannot besiege", async function () {
    await claim(king, [20, 20, 20, 20, 20]);
    await siege(alice, [100, 0, 0, 0, 0]); // deterministic loss, so the King stays
    const b = await encryptSplit(bob, [20, 20, 20, 20, 20]);
    await expect(keep.connect(bob).laySiege(b.handles, b.proof)).to.be.revertedWithCustomError(
      keep,
      "SiegeInProgress",
    );
    await resolve(0);
    const k = await encryptSplit(king, [20, 20, 20, 20, 20]);
    await expect(keep.connect(king).laySiege(k.handles, k.proof)).to.be.revertedWithCustomError(
      keep,
      "KingCannotBesiege",
    );
  });

  it("rejects resolving twice", async function () {
    await claim(king, [20, 20, 20, 20, 20]);
    const id = await siege(alice, [100, 0, 0, 0, 0]);
    const h = await keep.getSiegeHandles(id);
    const res = await fhevm.publicDecrypt([h.breachedEnc]);
    await (await keep.resolveSiege(id, res.abiEncodedClearValues, res.decryptionProof)).wait();
    await expect(keep.resolveSiege(id, res.abiEncodedClearValues, res.decryptionProof)).to.be.revertedWithCustomError(
      keep,
      "AlreadyResolved",
    );
  });

  it("rejects a forged cleartext", async function () {
    await claim(king, [20, 20, 20, 20, 20]);
    const id = await siege(alice, [100, 0, 0, 0, 0]);
    const h = await keep.getSiegeHandles(id);
    const res = await fhevm.publicDecrypt([h.breachedEnc]);
    const forged = ethers.AbiCoder.defaultAbiCoder().encode(["bool"], [true]);
    await expect(keep.resolveSiege(id, forged, res.decryptionProof)).to.be.reverted;
  });

  it("shares a dispatch with an ally only", async function () {
    await claim(king, [20, 20, 20, 20, 20]);
    const id = await siege(alice, [100, 0, 0, 0, 0]);
    await (await keep.connect(alice).shareDispatch(id, bob.address)).wait();
    const h = await keep.getSiegeHandles(id);
    expect(await dec8(h.gatesWon, bob)).to.eq(1);

    let carolFailed = false;
    try {
      await dec8(h.gatesWon, carol);
    } catch {
      carolFailed = true;
    }
    expect(carolFailed).to.eq(true);

    await expect(keep.connect(bob).shareDispatch(id, carol.address)).to.be.revertedWithCustomError(
      keep,
      "NotAttacker",
    );
  });

  it("unseals the chronicle of a fallen reign so anyone can verify every fight", async function () {
    // No empty gates on defence, so both outcomes are deterministic despite fog.
    await claim(king, [30, 30, 20, 10, 10]);
    const lost = await siege(bob, [100, 0, 0, 0, 0]); // wins gate 0 only
    await resolve(lost);
    const won = await siege(alice, [0, 0, 30, 35, 35]); // wins gates 2-4 by > fog range
    await resolve(won);

    await expect(keep.unsealChronicle(1, 10)).to.be.revertedWithCustomError(keep, "ReignStillStanding");
    await (await keep.unsealChronicle(0, 10)).wait();

    for (const id of [lost, won]) {
      const h = await keep.getSiegeHandles(id);
      const handles = [...h.attack, ...h.defence, ...h.fogAttack, ...h.fogDefence, h.gatesWon];
      const res = await fhevm.publicDecrypt(handles);
      const v = handles.map((x) => Number(res.clearValues[x as `0x${string}`]));
      const [atk, def, fa, fd] = [v.slice(0, 5), v.slice(5, 10), v.slice(10, 15), v.slice(15, 20)];
      let recomputed = 0;
      for (let i = 0; i < 5; i++) {
        expect(fa[i]).to.be.within(0, 3);
        expect(fd[i]).to.be.within(0, 3);
        if (atk[i] + fa[i] > def[i] + fd[i]) recomputed++;
      }
      expect(recomputed).to.eq(v[20]);
      expect(def).to.deep.eq([30, 30, 20, 10, 10]);
    }
  });

  it("keeps siege and reinforce well inside the per-transaction HCU limits", async function () {
    const TX_LIMIT = 20_000_000;
    const DEPTH_LIMIT = 5_000_000;
    await claim(king, [20, 20, 20, 20, 20]);

    const report: Record<string, { globalHCU: number; maxHCUDepth: number }> = {};
    for (const s of [alice, bob, carol]) {
      const { handles, proof } = await encryptSplit(s, [100, 0, 0, 0, 0]);
      const receipt = await (await keep.connect(s).laySiege(handles, proof)).wait();
      const hcu = fhevm.computeTransactionHCU(receipt!);
      report.laySiege = { globalHCU: hcu.globalHCU, maxHCUDepth: hcu.maxHCUDepth };
      await resolve(Number(await keep.pendingSiegeId()));
    }
    const enc = await encryptSplit(king, [30, 10, 20, 20, 20]);
    const r = await (await keep.connect(king).reinforce(enc.handles, enc.proof)).wait();
    const rh = fhevm.computeTransactionHCU(r!);
    report.reinforce = { globalHCU: rh.globalHCU, maxHCUDepth: rh.maxHCUDepth };

    console.log("      HCU:", JSON.stringify(report));
    for (const v of Object.values(report)) {
      expect(v.globalHCU).to.be.lessThan(TX_LIMIT);
      expect(v.maxHCUDepth).to.be.lessThan(DEPTH_LIMIT);
    }
  });

  it("lets the King reinforce within the shift limit, and silently rejects larger shifts", async function () {
    await claim(king, [20, 20, 20, 20, 20]);
    for (const s of [alice, bob, carol]) {
      const id = await siege(s, [100, 0, 0, 0, 0]);
      await resolve(id);
    }

    // Shift of 40 (> 30): rejected, garrison unchanged.
    let enc = await encryptSplit(king, [40, 0, 20, 20, 20]);
    await (await keep.connect(king).reinforce(enc.handles, enc.proof)).wait();
    expect(await garrisonOf(king)).to.deep.eq([20, 20, 20, 20, 20]);
    const verdict = await keep.lastReinforceAccepted();
    expect(await fhevm.userDecryptEbool(verdict, keepAddress, king)).to.eq(false);

    await expect(keep.connect(king).reinforce(enc.handles, enc.proof)).to.be.revertedWithCustomError(
      keep,
      "ReinforceNotReady",
    );

    for (const s of [alice, bob, carol]) {
      const id = await siege(s, [100, 0, 0, 0, 0]);
      await resolve(id);
    }
    // Shift of 30: accepted.
    enc = await encryptSplit(king, [35, 5, 20, 20, 20]);
    await (await keep.connect(king).reinforce(enc.handles, enc.proof)).wait();
    expect(await garrisonOf(king)).to.deep.eq([35, 5, 20, 20, 20]);
  });
});
