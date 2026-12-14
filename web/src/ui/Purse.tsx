import { useEffect, useState } from "react";
import type { JsonRpcSigner } from "ethers";
import { armPurse, loadPurse, readBalance, type Purse as PurseState } from "../chain/crowns";
import { explainError } from "../chain/keep";
import { sound } from "../audio/sound";

/**
 * Your Crowns purse (ERC-7984). The balance is encrypted on-chain; it opens only for you,
 * through a decryption permit, and never in anyone else's browser.
 */
export default function Purse({ signer, address, refreshKey }: { signer: JsonRpcSigner; address: string; refreshKey: number }) {
  const [state, setState] = useState<PurseState | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    loadPurse(address).then(setState).catch(() => setState(null));
    setBalance(null);
  }, [address, refreshKey]);

  const open = async () => {
    setBusy(true);
    setErr(null);
    try {
      setBalance(await readBalance(signer));
      sound.play("crack");
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy(false);
    }
  };

  const claim = async () => {
    setBusy(true);
    setErr(null);
    try {
      await armPurse(signer);
      sound.play("seal");
      setState(await loadPurse(address));
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy(false);
    }
  };

  if (!state) return null;
  return (
    <span className="purse" title={err ?? "Your Crowns (ERC-7984): encrypted on-chain, visible only to you"}>
      <span className="purse-icon" aria-hidden>
        ♛
      </span>
      {!state.claimed ? (
        <button className="btn small primary" onClick={claim} disabled={busy}>
          {busy ? "Minting…" : "Claim 100 Crowns"}
        </button>
      ) : balance === null ? (
        <button className="btn small ghost" onClick={open} disabled={busy}>
          {busy ? "Unsealing…" : "Purse sealed · open"}
        </button>
      ) : (
        <button className="purse-amount display" onClick={open} disabled={busy} aria-label={`${balance} Crowns, refresh`}>
          {balance} <span className="muted small">Crowns</span>
        </button>
      )}
    </span>
  );
}
