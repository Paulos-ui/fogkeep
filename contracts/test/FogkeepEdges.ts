import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { Fogkeep, Fogkeep__factory } from "../types";

type Split = [number, number, number, number, number];

/**
 * Edge cases and adversarial inputs: access control, ACL boundaries across a reign change,
 * the 8-bit wraparound attack on the sum check, chronicle pagination, events and fog bounds.
 */
describe("Fogkeep edge cases", function () {
  let king: HardhatEthersSigner;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let carol: HardhatEthersSigner;
  let dave: HardhatEthersSigner;
  let keep: Fogkeep;
  let keepAddress: string;

  before(async function () {
    [, king, alice, bob, carol, dave] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    const factory = (await ethers.getContractFactory("Fogkeep")) as Fogkeep__factory;
    keep = (await factory.deploy()) as Fogkeep;
    keepAddress = await keep.getAddress();
  });

  async function enc(signer: HardhatEthersSigner, split: Split) {
    const input = fhevm.createEncryptedInput(keepAddress, signer.address);
    for (const v of split) input.add8(v);
    const e = await input.encrypt();
    return { handles: e.handles.slice(0, 5) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array], proof: e.inputProof };
  }
  async function claim(signer: HardhatEthersSigner, split: Split) {
    const e = await enc(signer, split);
    await (await keep.connect(signer).claimEmptyKeep(e.handles, e.proof)).wait();
  }
  async function siege(signer: HardhatEthersSigner, split: Split) {
    const e = await enc(signer, split);
    await (await keep.connect(signer).laySiege(e.handles, e.proof)).wait();
    return Number(await keep.pendingSiegeId());
  }
  async function resolve(id: number) {
    const h = await keep.getSiegeHandles(id);
    const res = await fhevm.publicDecrypt([h.breachedEnc]);
    return keep.resolveSiege(id, res.abiEncodedClearValues, res.decryptionProof);
  }
  async function settle(id: number) {
    await (await resolve(id)).wait();
    return (await keep.getSiege(id)).breached;
  }
  const dec8 = async (handle: string, signer: HardhatEthersSigner) =>
    Number(await fhevm.userDecryptEuint(FhevmType.euint8, handle, keepAddress, signer));
  async function cannotDecrypt(handle: string, signer: HardhatEthersSigner) {
    try {
      await dec8(handle, signer);
      return false;
    } catch {
      return true;
    }
  }
  async function cannotPublicDecrypt(handle: string) {
    try {
      await fhevm.publicDecrypt([handle]);
      return false;
    } catch {
      return true;
    }
  }

  // Deterministic garrison: no empty gate, so fog (0-3 each side) cannot flip these fights.
  const G: Split = [30, 30, 20, 10, 10];
  const LOSE_1: Split = [100, 0, 0, 0, 0]; // wins gate 0 only
  const LOSE_2: Split = [0, 0, 0, 50, 50]; // wins Bell and Raven only
  const WIN_3: Split = [0, 0, 24, 62, 14]; // wins Mire, Bell, Raven by > fog range

  describe("access control", function () {
    it("starts empty: no King, no reigns", async function () {
      expect(await keep.currentKing()).to.eq(ethers.ZeroAddress);
      expect(await keep.reignCount()).to.eq(0n);
    });

    it("rejects a siege before anyone holds the keep", async function () {
      const e = await enc(alice, LOSE_1);
      await expect(keep.connect(alice).laySiege(e.handles, e.proof)).to.be.revertedWithCustomError(keep, "NoKing");
    });

    it("rejects reinforcement before anyone holds the keep", async function () {
      const e = await enc(alice, G);
      await expect(keep.connect(alice).reinforce(e.handles, e.proof)).to.be.revertedWithCustomError(keep, "NoKing");
    });

    it("rejects resolving or sharing a siege that does not exist", async function () {
      await claim(king, G);
      await expect(keep.resolveSiege(7, "0x", "0x")).to.be.revertedWithCustomError(keep, "UnknownSiege");
      await expect(keep.connect(alice).shareDispatch(7, bob.address)).to.be.revertedWithCustomError(keep, "UnknownSiege");
    });

    it("rejects sharing a dispatch with the zero address or yourself", async function () {
      await claim(king, G);
      const id = await siege(alice, LOSE_1);
      await expect(keep.connect(alice).shareDispatch(id, ethers.ZeroAddress)).to.be.revertedWithCustomError(keep, "InvalidAlly");
      await expect(keep.connect(alice).shareDispatch(id, alice.address)).to.be.revertedWithCustomError(keep, "InvalidAlly");
    });

    it("only the King may reinforce", async function () {
      await claim(king, G);
      for (const s of [alice, bob, carol]) await settle(await siege(s, LOSE_1));
      const e = await enc(alice, G);
      await expect(keep.connect(alice).reinforce(e.handles, e.proof)).to.be.revertedWithCustomError(keep, "NotKing");
    });

    it("the King cannot reinforce while a siege is pending", async function () {
      await claim(king, G);
      for (const s of [alice, bob, carol]) await settle(await siege(s, LOSE_1));
      await siege(dave, LOSE_1);
      const e = await enc(king, G);
      await expect(keep.connect(king).reinforce(e.handles, e.proof)).to.be.revertedWithCustomError(keep, "SiegeInProgress");
    });

    it("rejects unsealing a reign that does not exist", async function () {
      await claim(king, G);
      await expect(keep.unsealChronicle(5, 10)).to.be.revertedWithCustomError(keep, "UnknownSiege");
    });

    it("a new King cannot besiege their own walls", async function () {
      await claim(king, G);
      await settle(await siege(alice, WIN_3));
      const e = await enc(alice, LOSE_1);
      await expect(keep.connect(alice).laySiege(e.handles, e.proof)).to.be.revertedWithCustomError(keep, "KingCannotBesiege");
    });
  });

  describe("encrypted input validation", function () {
    it("rejects the 8-bit wraparound attack: 120+120+116 = 356 ≡ 100 (mod 256)", async function () {
      await claim(king, [10, 10, 10, 35, 35]);
      // Would crush three gates if accepted; the 16-bit sum check must reject it.
      const id = await siege(alice, [120, 120, 116, 0, 0]);
      const h = await keep.getSiegeHandles(id);
      expect(await dec8(h.gatesWon, alice)).to.eq(0);
      expect(await settle(id)).to.eq(false);
    });

    it("rejects a wraparound genesis garrison and falls back to 20 per gate", async function () {
      await claim(king, [255, 101, 0, 0, 0]);
      const g = await keep.getGarrison();
      const out: number[] = [];
      for (const h of g) out.push(await dec8(h, king));
      expect(out).to.deep.eq([20, 20, 20, 20, 20]);
    });

    it("needs exactly three gates: two gates hold, three gates fall", async function () {
      await claim(king, G);
      const two = await siege(alice, LOSE_2);
      expect(await dec8((await keep.getSiegeHandles(two)).gatesWon, alice)).to.eq(2);
      expect(await settle(two)).to.eq(false);
      const three = await siege(bob, WIN_3);
      expect(await dec8((await keep.getSiegeHandles(three)).gatesWon, bob)).to.eq(3);
      expect(await settle(three)).to.eq(true);
    });
  });

  describe("confidentiality (ACL) boundaries", function () {
    it("the attacker can read their own split; the King cannot", async function () {
      await claim(king, G);
      const id = await siege(alice, LOSE_2);
      const h = await keep.getSiegeHandles(id);
      expect(await dec8(h.attack[3], alice)).to.eq(50);
      expect(await cannotDecrypt(h.attack[3], king)).to.eq(true);
    });

    it("the King cannot read an attacker's dispatch", async function () {
      await claim(king, G);
      const id = await siege(alice, LOSE_2);
      expect(await cannotDecrypt((await keep.getSiegeHandles(id)).gatesWon, king)).to.eq(true);
    });

    it("attacks, garrisons and fog stay sealed from the public while the reign stands", async function () {
      await claim(king, G);
      const id = await siege(alice, LOSE_1);
      await settle(id);
      const h = await keep.getSiegeHandles(id);
      expect(await cannotPublicDecrypt(h.attack[0])).to.eq(true);
      expect(await cannotPublicDecrypt(h.defence[0])).to.eq(true);
      expect(await cannotPublicDecrypt(h.fogAttack[0])).to.eq(true);
      expect(await cannotPublicDecrypt(h.gatesWon)).to.eq(true);
    });

    it("after a breach the old King cannot read the new garrison; the new King can", async function () {
      await claim(king, G);
      await settle(await siege(alice, WIN_3));
      const g = await keep.getGarrison();
      expect(await cannotDecrypt(g[3], king)).to.eq(true);
      expect(await dec8(g[3], alice)).to.eq(62);
    });

    it("a shared dispatch reaches the ally but not a third party", async function () {
      await claim(king, G);
      const id = await siege(alice, LOSE_2);
      await (await keep.connect(alice).shareDispatch(id, bob.address)).wait();
      const won = (await keep.getSiegeHandles(id)).gatesWon;
      expect(await dec8(won, bob)).to.eq(2);
      expect(await cannotDecrypt(won, carol)).to.eq(true);
      expect(await cannotDecrypt(won, king)).to.eq(true);
    });
  });

  describe("reigns, events and the chronicle", function () {
    it("emits SiegeLaid, SiegeResolved and ReignFallen with the right arguments", async function () {
      await claim(king, G);
      const e = await enc(alice, WIN_3);
      await expect(keep.connect(alice).laySiege(e.handles, e.proof)).to.emit(keep, "SiegeLaid").withArgs(0, 0, alice.address);
      await expect(resolve(0))
        .to.emit(keep, "SiegeResolved")
        .withArgs(0, 0, alice.address, true)
        .and.to.emit(keep, "ReignFallen")
        .withArgs(0, king.address, alice.address, 0)
        .and.to.emit(keep, "KeepClaimed")
        .withArgs(1, alice.address);
    });

    it("tracks sieges per reign across a handover", async function () {
      await claim(king, G);
      await settle(await siege(alice, LOSE_1));
      await settle(await siege(bob, WIN_3));
      await settle(await siege(carol, LOSE_1)); // against Bob's garrison [0,0,24,62,14]
      const r0 = await keep.getReign(0);
      const r1 = await keep.getReign(1);
      expect([Number(r0.firstSiege), Number(r0.siegeCount), Number(r0.repelled), r0.fallen]).to.deep.eq([0, 2, 1, true]);
      expect([Number(r1.firstSiege), Number(r1.siegeCount), r1.fallen]).to.deep.eq([2, 1, false]);
      expect(r1.king).to.eq(bob.address);
    });

    it("resets the reinforcement counter when a new King takes the keep", async function () {
      await claim(king, G);
      await settle(await siege(alice, LOSE_1));
      await settle(await siege(bob, LOSE_1));
      expect(await keep.repelledSinceReinforce()).to.eq(2);
      await settle(await siege(carol, WIN_3));
      expect(await keep.repelledSinceReinforce()).to.eq(0);
    });

    it("unseals the chronicle page by page and stops at the end", async function () {
      await claim(king, G);
      await settle(await siege(alice, LOSE_1));
      await settle(await siege(bob, LOSE_2));
      await settle(await siege(carol, WIN_3));
      await expect(keep.unsealChronicle(0, 1)).to.emit(keep, "ChronicleUnsealed").withArgs(0, 0, 1);
      expect((await keep.getReign(0)).unsealedUpTo).to.eq(1);
      await expect(keep.unsealChronicle(0, 10)).to.emit(keep, "ChronicleUnsealed").withArgs(0, 1, 3);
      await expect(keep.unsealChronicle(0, 10)).to.emit(keep, "ChronicleUnsealed").withArgs(0, 3, 3);
      const h = await keep.getSiegeHandles(2);
      const res = await fhevm.publicDecrypt([h.attack[3]]);
      expect(Number(res.clearValues[h.attack[3] as `0x${string}`])).to.eq(62);
    });

    it("keeps the standing reign sealed while a fallen one is public", async function () {
      await claim(king, G);
      await settle(await siege(alice, WIN_3));
      await (await keep.unsealChronicle(0, 10)).wait();
      await expect(keep.unsealChronicle(1, 10)).to.be.revertedWithCustomError(keep, "ReignStillStanding");
    });

    it("rolls genuinely random fog within 0-3 on both sides", async function () {
      await claim(king, G);
      const signers = [alice, bob, carol, dave];
      for (const s of signers) await settle(await siege(s, LOSE_1));
      await settle(await siege(alice, WIN_3));
      await (await keep.unsealChronicle(0, 10)).wait();
      const fog: number[] = [];
      for (let id = 0; id < 5; id++) {
        const h = await keep.getSiegeHandles(id);
        const handles = [...h.fogAttack, ...h.fogDefence];
        const res = await fhevm.publicDecrypt(handles);
        for (const x of handles) fog.push(Number(res.clearValues[x as `0x${string}`]));
      }
      expect(fog).to.have.length(50);
      for (const f of fog) expect(f).to.be.within(0, 3);
      // 50 draws from {0,1,2,3}: all identical has probability 4 * 4^-50.
      expect(new Set(fog).size).to.be.greaterThan(1);
    });
  });
});
