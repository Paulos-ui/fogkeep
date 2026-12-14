# Decisions

## 2026-12-05: Concept
Chose a king-of-the-hill siege game built on a Colonel Blotto duel (100 soldiers across 5 gates) over SAFECRACKER (too close to Crackd) and CARTEL (needs several live players, hard to demo).
Why: the King's garrison stays encrypted across many sieges, each fight leaks only one public bit, and attackers collect private intel. Nothing comparable was found among fhEVM entries. The closest rival is Snare (async defender), which reveals cells as raiders explore.

## 2026-12-05: Name
"Holdfast" was rejected because *Holdfast: Nations At War* is a commercial game. Chose **FOGKEEP**: no exact-match game found. This was a web search, not a trademark search.

## 2026-12-09: Toolchain (to confirm with a smoke test on day 1)
- Contracts: `@fhevm/solidity` ^0.11 (`FHE.sol`, `ZamaEthereumConfig`), Hardhat template v0.4.1 with `@fhevm/hardhat-plugin` for mock-mode tests.
- Public decryption is a three-step flow: `FHE.makePubliclyDecryptable` → off-chain `publicDecrypt` → `FHE.checkSignatures` in a resolve call. There is no oracle callback.
- Randomness: `FHE.randEuint8(upperBound)`, where the bound is a power of 2. It works in transactions only.
- Frontend SDK: the docs now point to `@zama-fhe/sdk` / `@zama-fhe/react-sdk` (3.x), while the template pins `@zama-fhe/relayer-sdk` 0.4.x. Decide with a smallest-possible encrypt + decrypt test against Sepolia before building UI.
- Node: building on v26. Hardhat may warn, so fall back to an older LTS if it breaks.

## 2026-12-09: Day 1 contract results
- `contracts/contracts/Fogkeep.sol` compiles with the template toolchain on Node v26. Hardhat works, so no Node downgrade is needed.
- 15/15 mock-mode tests pass (38 after the 2026-12-13 edge-case suite) (`npx hardhat test`): genesis fallback, ACL privacy, deterministic breach/hold, silent invalid split, pending lock, double-resolve, forged cleartext, ally sharing, chronicle unseal with client-side recomputation of every gate, reinforce shift limit, and HCU budget.
- Measured HCU: `laySiege` 2.38M total / 0.72M depth; `reinforce` 2.88M / 0.75M. Limits are 20M / 5M, so fog stays on both sides with plenty of headroom.
- Design details fixed in code:
  - Sums are checked in `euint16`, so five values of up to 255 can't wrap around to 100.
  - An invalid attack yields `gatesWon = 0`.
  - The breaching army becomes the garrison.
  - `unsealChronicle` is paginated.
  - `reinforce` is allowed after every 3 repels, with a hidden L1 shift of at most 30.
  - Only one siege can be pending at a time, and anyone can resolve it with the KMS proof.
- Tests must use only deterministic fights (no defending gate at 0 vs an attack of 0), because fog is truly random.

## 2026-12-12: Sepolia deployment (verified live)
- Fogkeep: `0xe8392C1d6f6b83bFD243c0EEaE23FEA8F9ACdAB5` (deploy tx `0x76b2e96d…1aa1`).
- Secrets: `hardhat vars` are stored under `%APPDATA%` and were not visible from every shell on this machine. Switched to `contracts/.env` (git-ignored, Node `process.loadEnvFile`) with `hardhat vars` as a fallback.
- `scripts/smoke.ts` ran end to end on Sepolia via the real relayer:
  - claim: ~43 s
  - laySiege: ~37 s, 6.87M gas
  - private dispatch userDecrypt: ~4 s, returned "1 gate fell"
  - publicDecrypt + resolveSiege with KMS proof: ~20 s, returned `breached=false`, repelled=1
- The frontend must show honest progress for roughly 40 s of sealing plus 20 s of resolving. This becomes the march and fog animation.

## 2026-12-14: v2 War Chest (ERC-7984) live
- Why: competitor review showed ThePit and Deadfall using ERC-7984 stakes, our biggest gap in Zama ecosystem fit.
- Crowns `0x060C2F9C7fF94c4a88370D324D4fF20BEE19f4DC` is OpenZeppelin `ERC7984` (confidential-contracts 0.5.3) with a one-time 100-Crown purse. Fogkeep v2 `0xBE8E9E1636CD59513ab86D3E9E2662E52aA2d6C2` pulls a 10-Crown tribute per siege via `confidentialTransferFrom`. An unpaid tribute (transfer moves 0) ANDs into siege validity.
- The encrypted war chest is King-only, can be collected with `collectWarChest()`, and is seized on a breach.
- 47 mock tests pass. A siege with tribute costs 3.24M HCU.
- Seeded on Sepolia: 3 tribute-paying repelled sieges, King-only chest read = 30, a breach seized the chest, Chronicle 4/4 unsealed. The v1 keep stays as an archive (7 sieges, verified Chronicle).
- The slow connection caused several dropped runs. The seed script is idempotent for purses and operators and was resumed with retries.

## 2026-12-14: Live keep seeded and Chronicle verified on Sepolia
- Played real MetaMask sieges from `0xa826…05cc` (sieges #1 and #2), both repelled.
- `scripts/seed.ts` (developer test accounts 2–5, 0.006 test ETH funded) ran 3 repelled sieges and one breach. The breach was planned from the King's own decrypted garrison `30,30,20,10,10`, using split `0,0,24,62,14`. Reign 0 fell after 6 repels, and Warden Thornhold (`0x6E72…99CD`) now reigns.
- `unsealChronicle(0)` made 7/7 sieges public. On the live site with no wallet, *Replay & verify* decrypted every siege via relayer `publicDecrypt` and re-derived every gate: **7 verified, 0 mismatches**.
- A resolve right after a siege can revert while the KMS proof lags, so `seed.ts` now retries. The app's `withRetry` already does.
- Infura is slow on this connection. `SEPOLIA_RPC_URL` in `.env` overrides it, and the network timeout is now 180 s.
- The demo seeding is disclosed in the README.

## 2026-12-13: Frontend
- **Vite + React SPA instead of Next.js:** the relayer SDK is browser WASM, there are no server routes to justify SSR, and it means fewer dependencies on a flaky network. Uses ethers v6 BrowserProvider directly (no wagmi).
- `@zama-fhe/relayer-sdk` 0.4.1 `/web` with `SepoliaConfig`. Verified in a real browser: `encryptSplit` returned 5 handles plus a 358-byte input proof from `relayer.testnet.zama.org/v2` (~43 s cold, including WASM and key download). The app now warms the SDK up on page load.
- User decryption uses one EIP-712 permit per session (keypair in memory only). The app retries while the coprocessor catches up.
- **Practice mode** (no wallet): same rules simulated locally against a hidden random garrison, labelled off-chain everywhere. It lets judges feel the deduction loop in seconds.
- The "What the world sees" feed shows the single public bit per siege next to sealed placeholders.
- Camera uses `setViewOffset` so the keep sits centred beside the war table on wide screens. On narrow screens the stage becomes an in-flow band.
- Typecheck and build pass. Bundle: app 233 kB gz, 3D chunk 245 kB gz (lazy), tfhe WASM 1.3 MB gz.

## 2026-12-09: Visuals and sound
- The 3D keep is procedural (React Three Fiber, low-poly geometry authored in code). No Blender and no third-party models.
- Fog is the encryption metaphor: unknown state is fogged, decrypted state clears only for the viewer, and a fallen keep clears for everyone.
- Sound is synthesized with the Web Audio API, so it is original and needs no licences. It starts muted until the first click.
- Function before polish: if time runs short, cut visual effects, never game function.
