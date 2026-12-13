# FOGKEEP: Spec and Build Plan

## One-line pitch
A king-of-the-hill siege where the King's defence is encrypted on-chain and never revealed until the keep falls. Every attack leaks one public bit, and every attacker keeps a private dispatch that only they can read or choose to share.

## Core rules (v1)
- **The Keep** has 5 gates. The King holds it with a secret garrison of exactly 100 soldiers split across the gates (`euint8[5]`).
- **Siege:** a challenger submits an encrypted split of 100 across 5 gates.
  - The contract checks `sum == 100` without decrypting it. An invalid split loses automatically, and nobody learns why.
  - **Fog of war:** each gate gets an FHE-random bonus of 0–3 for the defender and 0–3 for the attacker (`randEuint8(4)`), so nobody, including the deployer, can predict a fight.
  - A gate falls if `attack + fogA > defence + fogD`. The keep is **breached** if 3 or more gates fall.
- **Outputs of one siege:**
  - Public: `breached` (one bit), via public decryption plus `checkSignatures` in `resolveSiege`.
  - Private dispatch: `gatesWon` (0–5), decryptable only by the attacker.
- **Breach:** the attacker's surviving army becomes the new garrison (no extra transaction). Every garrison and dispatch handle from the fallen reign is made publicly decryptable, which powers the **Chronicle** replay.
- **Share dispatch:** an attacker can grant an ally read access to a dispatch (`FHE.allow`). The intel is genuine because it is the contract's ciphertext.
- **Reinforce (M4, stretch):** once every 3 sieges the King may submit a new split whose total moved distance is at most 30, checked homomorphically. The gates touched stay secret.
- **Renown:** sieges repelled and length of reign, both public, shown on a leaderboard.
- One siege is pending at a time. Anyone, usually the frontend automatically, can resolve it with the public decryption proof.

## Why the game needs FHE
- On a public chain, the first attacker reads the garrison and the game is over.
- With commit-reveal, the garrison must be revealed after each fight.
- Only FHE lets a secret survive many fights, while results stay enforced and auditable afterwards.

## Stack
- **Contracts:** Solidity with `@fhevm/solidity` (`ZamaEthereumConfig`), Hardhat + `@fhevm/hardhat-plugin` for mock tests, deployed to Sepolia.
- **Frontend:** Next.js App Router, TypeScript strict, Tailwind, wagmi/viem, Zama SDK (version chosen by smoke test), React Three Fiber for the keep, Web Audio for sound, deployed on Vercel.
- **Screens:** Keep (3D keep, King, renown, live siege), Siege (drag 100 tokens onto 5 gates), Dispatches (decrypt and share), Chronicle (replay of fallen reigns), and /docs.

## Acceptance tests
1. A wallet on Sepolia can lay siege with an encrypted split. A split that doesn't total 100 is treated as a loss without revealing the reason.
2. After the siege, anyone sees only Held or Fell. The attacker alone can decrypt `gatesWon`.
3. On a breach, the attacker becomes King and the attack split becomes the garrison.
4. When a reign falls, the Chronicle decrypts and replays every siege. The client re-checks the gate math against the decrypted values.
5. A shared dispatch can be decrypted by the ally and by no one else.
6. Mock-mode Hardhat tests cover validation, fog bounds, breach threshold, access rights and resolve replay protection.
7. The UI works with keyboard, reduced motion (2D fallback) and on mobile. Sound starts muted and has a mute toggle.

## Milestones (deadline Dec 14 23:59 AOE)
| Day | Goal | Done when |
|---|---|---|
| Dec 9–10 | Template, contract, mock tests, HCU check, Sepolia deploy | Tests pass and the contract is verified on Sepolia |
| Dec 10–11 | Frontend vertical slice: connect, siege, resolve, decrypt dispatch | One real siege played end to end in the browser |
| Dec 11–12 | 3D keep, fog, siege animation, sound | Visuals behind a 2D fallback, still playable |
| Dec 12–13 | Chronicle, share dispatch, reinforce (if time), edge cases, /docs, README | All acceptance tests pass |
| Dec 13–14 | QA, Vercel deploy, demo seed sieges, video script, X post draft | Video recorded and entry submitted |

## Non-goals
Tokens or prizes paid in-game, mainnet, multiple keeps, chat, AI opponents.

## Risks
- **HCU / gas per siege:** about 10 random draws plus comparisons. Mitigation: measure on day 1, and if it's too heavy, use fog on the defender side only.
- **SDK churn:** `@zama-fhe/sdk` 3.x and `relayer-sdk` 0.4. Mitigation: a smoke test before any UI work.
- **Sepolia latency:** cover it with honest progress states ("sealing…", "awaiting decryption proof").
- **Time:** about 5 days. Function comes first, then visuals.

## Needed before launch
- A Sepolia deployer wallet with test ETH, set via `npx hardhat vars set MNEMONIC`. Never committed.
- An RPC key (Infura or Alchemy) via `npx hardhat vars set INFURA_API_KEY`.
- The 3-minute video (real voice), the X post and the form submission.
