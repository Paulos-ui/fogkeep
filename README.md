# FOGKEEP

**A king-of-the-hill siege fought entirely in ciphertext.** Built on the Zama Protocol (FHEVM) for the Zama Developer Program Mainnet Season 5: Confidential Gaming.

The King hides 100 soldiers across five gates. Challengers send their own hidden split. The contract fights every gate under encrypted random fog and reveals **one bit**: did the keep hold or fall? Each attacker privately learns how many gates they took, and can share that dispatch with allies. The defence stays secret across many sieges. When a reign finally falls, its whole history is unsealed so anyone can verify every fight.

- **Live contracts (Sepolia, v2 with War Chest):**
  - Fogkeep [`0xBE8E9E1636CD59513ab86D3E9E2662E52aA2d6C2`](https://sepolia.etherscan.io/address/0xBE8E9E1636CD59513ab86D3E9E2662E52aA2d6C2)
  - Crowns, ERC-7984 [`0x060C2F9C7fF94c4a88370D324D4fF20BEE19f4DC`](https://sepolia.etherscan.io/address/0x060C2F9C7fF94c4a88370D324D4fF20BEE19f4DC)
  - v1 archive (no token; 7 sieges and a verified Chronicle) [`0xe8392C1d6f6b83bFD243c0EEaE23FEA8F9ACdAB5`](https://sepolia.etherscan.io/address/0xe8392C1d6f6b83bFD243c0EEaE23FEA8F9ACdAB5)
- **Play:** https://fogkeep-game.vercel.app (MetaMask on Sepolia for real sieges, or the no-wallet Campaign)
- **Source:** https://github.com/Paulos-ui/fogkeep

## Why this game needs FHE

| Approach | What breaks |
|---|---|
| Public chain | The first attacker reads the garrison. Game over. |
| Commit-reveal | The garrison must be revealed after the first fight. |
| **FHEVM** | The garrison stays encrypted through any number of fights. Results are enforced on-chain, and the full history is auditable afterwards. |

The hidden information *is* the game. Attackers do deduction from leaks: one public bit per siege, plus their private gate counts and any intel allies share. The King fights back by secretly reinforcing, which makes old intel stale.

## Architecture

```mermaid
sequenceDiagram
    autonumber
    actor A as Attacker (browser)
    participant SDK as Zama relayer SDK (WASM)
    participant K as Fogkeep.sol (Sepolia)
    participant CP as FHE coprocessor
    participant KMS as Zama KMS / relayer
    actor W as Anyone

    A->>SDK: split [a1..a5] (plaintext, never leaves the browser)
    SDK-->>A: 5 encrypted handles + input proof
    A->>K: laySiege(handles, proof)
    K->>CP: sum==100? fog = randEuint8(4) ×10, gate i falls if a+fogA > d+fogD
    CP-->>K: gatesWon (ACL: attacker) · breached (public)
    A->>KMS: EIP-712 permit → userDecrypt(gatesWon)
    KMS-->>A: private dispatch: "2 of 5 gates"
    W->>KMS: publicDecrypt(breached)
    KMS-->>W: cleartext + decryption proof
    W->>K: resolveSiege(id, cleartext, proof) → FHE.checkSignatures
    Note over K: breach ⇒ attacker's split becomes the new garrison
    W->>K: unsealChronicle(fallen reign)
    W->>KMS: publicDecrypt(all attacks, garrisons, fog)
    Note over W: browser re-derives every gate and checks the contract's result
```

| Layer | Tech |
|---|---|
| Contract | Solidity 0.8.27, `@fhevm/solidity` 0.11 (`euint8`, `euint16`, `ebool`, `randEuint8`, ACL, `makePubliclyDecryptable`, `checkSignatures`) |
| Tests | Hardhat + `@fhevm/hardhat-plugin` mock coprocessor (HCU measured against real per-tx limits) |
| Client | Vite + React 19 + TypeScript strict, ethers v6, `@zama-fhe/relayer-sdk` 0.4 (browser WASM) |
| Scene | three.js via React Three Fiber, procedural geometry and textures, no external assets |
| Audio | Web Audio API, fully synthesized |

## Rules

1. The keep has 5 gates. The King's garrison is `euint8[5]` and sums to 100.
2. A siege is an encrypted split of 100. The contract checks `sum == 100` homomorphically. An invalid split silently counts as zero gates, and nobody learns why.
3. Fog: for each gate, both sides get `FHE.randEuint8(4)` (0–3). A gate falls if `attack + fogA > defence + fogD`.
4. **3 of 5 gates** breaches the keep. The attacker's army becomes the new garrison.
5. **Public:** `breached` (one bit), via `FHE.makePubliclyDecryptable` → relayer `publicDecrypt` → `resolveSiege(..., proof)` → `FHE.checkSignatures`.
6. **Private dispatch:** `gatesWon` is ACL'd to the attacker. `shareDispatch` grants an ally read access with `FHE.allow`.
7. **Reinforce:** after every 3 repelled sieges the King submits a new split. It is accepted only if the total moved (Σ|new−old|, computed in FHE) is ≤ 30. Only the King learns whether it was accepted.
8. **Chronicle:** after a fall, `unsealChronicle` (paginated) makes every attack, garrison, fog roll and gate count publicly decryptable. The app re-derives each gate and checks it against the contract's encrypted result.

## The War Chest (ERC-7984)

- **Crowns** is a confidential ERC-7984 token, built on OpenZeppelin's audited `ERC7984`. Every player can claim a free 100-Crown purse once, and balances are encrypted.
- Players approve the keep as an ERC-7984 **operator**. Each `laySiege` then pulls a **10-Crown tribute** with `confidentialTransferFrom`, inside the same encrypted transaction.
- ERC-7984 transfers don't revert on a low balance; they move 0. So the contract checks `paid == 10` homomorphically and ANDs it into the siege's validity. **An unpaid siege fails, and nobody learns who was broke.**
- Tribute accumulates in an encrypted **war chest** that only the King can decrypt. The King can `collectWarChest()` at any time. A breach transfers whatever is left to the conqueror.
- Measured: `laySiege` with tribute costs 3.24M HCU, 16% of the 20M per-transaction limit.

## Who can see what

| Value | During the reign | After it falls |
|---|---|---|
| King's garrison | King only | Everyone |
| Attacker's split | That attacker | Everyone |
| Fog rolls | Nobody | Everyone |
| Gates won | Attacker + chosen allies | Everyone |
| Crowns purse | Holder only | Holder only |
| King's war chest | King only | Seized by the conqueror |
| Held / fell | Everyone | Everyone |

## Fairness

- Randomness comes from on-chain encrypted RNG (`FHE.randEuint8`). Neither player, nor the deployer, can see or bias a roll.
- The breach bit is settled only with a KMS decryption proof checked on-chain (`FHE.checkSignatures`). Forged cleartexts revert, and this is tested.
- Every fallen reign is fully re-verifiable in the browser (Chronicle → *Replay & verify*).

## Repository

```
contracts/   Hardhat + FHEVM: Fogkeep.sol, tests, deploy and Sepolia scripts
web/         Vite + React + three.js app (relayer SDK, ethers v6)
PLAN.md      spec and acceptance tests
DECISIONS.md decisions with measured results
```

## Run it

Requirements: Node 20+, a browser wallet (MetaMask) on Sepolia with a little test ETH.

```bash
# contracts
cd contracts
npm ci
npx hardhat test                 # 38 tests in FHEVM mock mode
cp .env.example .env             # MNEMONIC (test wallet) + INFURA_API_KEY
npx hardhat deploy --network sepolia
npx hardhat run --network sepolia scripts/smoke.ts   # live end-to-end siege

# web
cd ../web
npm install
npm run dev                      # http://localhost:5173
npm run build
```

Optional web environment variables (`web/.env.example`): `VITE_FOGKEEP_ADDRESS`, `VITE_SEPOLIA_RPC`, `VITE_DEPLOY_BLOCK`.

## Measured

- `laySiege`: 2.38M HCU (limit 20M), depth 0.72M (limit 5M), 6.87M gas on Sepolia.
- `reinforce`: 2.88M HCU, depth 0.75M.
- Live Sepolia siege: about 37 s to seal, about 4 s for the private dispatch, about 20 s for verdict and resolve.

## Practice mode

Players without a wallet can run *practice* sieges. They are simulated locally with the same rules against a hidden random garrison, and the UI labels them as off-chain. Real sieges always go through FHEVM on Sepolia.

## Demo activity on Sepolia

To give judges a living keep and a fallen reign to verify, the developer ran `contracts/scripts/seed.ts` from their own test accounts:
- a few sieges the keep repelled;
- one breach, planned with the King's own garrison. As King, the deployer may decrypt their own garrison;
- unsealing the fallen reign's Chronicle.

Every fight still ran fully encrypted on-chain, and the Chronicle lets anyone re-check each gate. Real players' sieges are their own.

## Limitations

- Testnet only (Sepolia). Not audited.
- Only one siege can be pending at a time. Anyone can settle it, and the app does this automatically for the attacker.
- `shareDispatch` grants are permanent (FHE ACL has no revoke).
- The app reads the last 60 sieges directly from the contract. There is no indexer.

## Credits

Built by Jayking ([@paulos-ui](https://github.com/paulos-ui), X [@__official__1](https://x.com/__official__1)). Uses Zama FHEVM (`@fhevm/solidity`, `@zama-fhe/relayer-sdk`) and the official `fhevm-hardhat-template` (BSD-3-Clause-Clear). 3D scene and sounds are generated in code. No third-party assets.
