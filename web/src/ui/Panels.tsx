import { useEffect, useState } from "react";
import { isAddress, type JsonRpcSigner } from "ethers";
import type { KeepState, Reign, SiegeHeader } from "../chain/keep";
import { explainError, loadSiegeHandles, readKeep } from "../chain/keep";
import { readChronicleSiege, readDispatch, readGarrison, reinforceFlow, shareFlow, unsealFlow, type ChronicleRow } from "../game/actions";
import { DEPLOY_BLOCK, EXPLORER, GATE_NAMES, REINFORCE_EVERY, REINFORCE_MAX_SHIFT, TRIBUTE } from "../config";
import { collectWarChest, readWarChest } from "../chain/crowns";
import { sound } from "../audio/sound";
import Allocator, { total } from "./Allocator";
import { Player } from "./Heraldry";

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const ago = (ts: number) => {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 90) return `${s}s ago`;
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  if (s < 129600) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};

/*
 * Local war notes: what this browser learned (decrypted dispatches) and the splits it sent.
 * Only the player's own information, kept on their device.
 */
const dispatchKey = (addr: string) => `fogkeep:dispatch:${addr.toLowerCase()}`;
const splitKey = (addr: string) => `fogkeep:splits:${addr.toLowerCase()}`;

function readJson<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "") as T;
  } catch {
    return fallback;
  }
}
export function loadDispatchCache(addr: string): Record<number, number> {
  return readJson(dispatchKey(addr), {});
}
export function loadSplits(addr: string): Record<number, number[]> {
  return readJson(splitKey(addr), {});
}
export function saveDispatch(addr: string, id: number, won: number, split?: number[]) {
  const c = loadDispatchCache(addr);
  c[id] = won;
  localStorage.setItem(dispatchKey(addr), JSON.stringify(c));
  if (split) {
    const s = loadSplits(addr);
    s[id] = split;
    localStorage.setItem(splitKey(addr), JSON.stringify(s));
  }
}

/** Your intel at a glance: every split you sent beside the gates it took. */
export function WarNotes({ address, sieges }: { address: string; sieges: SiegeHeader[] }) {
  const won = loadDispatchCache(address);
  const splits = loadSplits(address);
  const rows = sieges.filter((s) => s.attacker.toLowerCase() === address.toLowerCase() && splits[s.id] && won[s.id] !== undefined);
  if (rows.length === 0) return null;
  return (
    <section aria-label="War notes">
      <h3 className="section-title">Your war notes</h3>
      <p className="muted small">Only your browser knows these. Compare splits to work out where the walls are thin.</p>
      <table className="notes">
        <thead>
          <tr>
            <th scope="col">#</th>
            {GATE_NAMES.map((g) => (
              <th key={g} scope="col" title={g}>
                {g.split(" ")[0]}
              </th>
            ))}
            <th scope="col">Took</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id}>
              <td className="mono muted">{s.id}</td>
              {splits[s.id].map((v, i) => (
                <td key={i} className="mono">
                  {v}
                </td>
              ))}
              <td>
                <span className="seal small-seal" aria-hidden>
                  ✶
                </span>{" "}
                {won[s.id]}/5
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/* ---------------------------------------------------------------- Dispatches */

export function Dispatches({ keep, signer, address, onConnect }: { keep: KeepState; signer: JsonRpcSigner | null; address: string | null; onConnect: () => void }) {
  const [cache, setCache] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [shared, setShared] = useState<{ siegeId: number; from: string }[]>([]);
  const [allyFor, setAllyFor] = useState<number | null>(null);
  const [ally, setAlly] = useState("");
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!address) return;
    setCache(loadDispatchCache(address));
    const filter = readKeep.filters.DispatchShared(null, null, address);
    readKeep
      .queryFilter(filter, DEPLOY_BLOCK)
      .then((logs) =>
        setShared(
          logs.map((l) => {
            const args = (l as unknown as { args: { siegeId: bigint; attacker: string } }).args;
            return { siegeId: Number(args.siegeId), from: args.attacker };
          }),
        ),
      )
      .catch(() => setShared([]));
  }, [address, keep.loadedAt]);

  if (!address || !signer)
    return (
      <div className="empty">
        <p>Dispatches are private. Only the attacker, and any allies they trust, can read how many gates fell.</p>
        <button className="btn primary" onClick={onConnect}>
          Connect wallet to read yours
        </button>
      </div>
    );

  const mine = keep.sieges.filter((s) => s.attacker.toLowerCase() === address.toLowerCase());

  const open = async (id: number) => {
    setErr(null);
    setBusy(id);
    try {
      const h = await loadSiegeHandles(id);
      const won = await readDispatch(signer, h.gatesWon);
      sound.play("crack");
      saveDispatch(address, id, won);
      setCache(loadDispatchCache(address));
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy(null);
    }
  };

  const share = async (id: number) => {
    setErr(null);
    setNote(null);
    if (!isAddress(ally)) return setErr("That is not a valid address.");
    setBusy(id);
    try {
      await shareFlow(signer, id, ally);
      setNote(`Dispatch #${id} is now readable by ${short(ally)}. That permission is on-chain and cannot be revoked.`);
      setAllyFor(null);
      setAlly("");
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="dispatches">
      {err && <p className="error" role="alert">{err}</p>}
      {note && <p className="note" role="status">{note}</p>}
      <h3 className="section-title">Your sieges</h3>
      {mine.length === 0 && <p className="muted">You have not laid siege yet. Your sealed reports will appear here.</p>}
      <ul className="ledger">
        {mine.map((s) => (
          <li key={s.id} className="ledger-row">
            <span className="mono">#{s.id}</span>
            <span className={`tag ${!s.resolved ? "pending" : s.breached ? "fell" : "held"}`}>{!s.resolved ? "pending" : s.breached ? "fell" : "held"}</span>
            <span className="muted">{ago(s.timestamp)}</span>
            {cache[s.id] !== undefined ? (
              <span className="dispatch-open">
                <span className="seal" aria-hidden>
                  ✶
                </span>
                {cache[s.id]} / 5 gates
              </span>
            ) : (
              <button className="btn small" disabled={busy !== null} onClick={() => open(s.id)}>
                {busy === s.id ? "Breaking seal…" : "Break the seal"}
              </button>
            )}
            <button className="btn small ghost" onClick={() => setAllyFor(allyFor === s.id ? null : s.id)}>
              Share with ally
            </button>
            {allyFor === s.id && (
              <form
                className="ally-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  share(s.id);
                }}
              >
                <label className="sr-only" htmlFor={`ally-${s.id}`}>
                  Ally address
                </label>
                <input id={`ally-${s.id}`} className="input mono" placeholder="0x… ally address" value={ally} onChange={(e) => setAlly(e.target.value.trim())} />
                <button className="btn small primary" disabled={busy !== null}>
                  {busy === s.id ? "Granting…" : "Grant read access"}
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>

      <h3 className="section-title">Shared with you</h3>
      {shared.length === 0 && <p className="muted">No ally has shared a dispatch with you yet.</p>}
      <ul className="ledger">
        {shared.map((s) => (
          <li key={`${s.siegeId}-${s.from}`} className="ledger-row">
            <span className="mono muted">#{s.siegeId}</span>
            <span className="muted">from</span> <Player address={s.from} size={18} />
            {cache[s.siegeId] !== undefined ? (
              <span className="dispatch-open">
                <span className="seal" aria-hidden>
                  ✶
                </span>
                {cache[s.siegeId]} / 5 gates
              </span>
            ) : (
              <button className="btn small" disabled={busy !== null} onClick={() => open(s.siegeId)}>
                {busy === s.siegeId ? "Breaking seal…" : "Read their dispatch"}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------------------------------------------------------- King */

export function KingPanel({ keep, signer, onDone, onFocusGate, onGarrison }: { keep: KeepState; signer: JsonRpcSigner; onDone: () => void; onFocusGate: (g: number | null) => void; onGarrison: (g: number[] | null) => void }) {
  const [garrison, setGarrison] = useState<number[] | null>(null);
  const [draft, setDraft] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const ready = keep.repelledSinceReinforce >= REINFORCE_EVERY;

  const reveal = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const g = await readGarrison(signer);
      setGarrison(g);
      setDraft(g);
      onGarrison(g);
      sound.play("crack");
    } catch (e) {
      setMsg(explainError(e));
    } finally {
      setBusy(false);
    }
  };

  const shift = garrison && draft ? draft.reduce((a, v, i) => a + Math.abs(v - garrison[i]), 0) : 0;

  const reinforce = async () => {
    if (!draft) return;
    setBusy(true);
    setMsg(null);
    try {
      sound.play("seal");
      const ok = await reinforceFlow(signer, draft);
      setMsg(ok ? "Reinforcements took their posts. Every attacker's old intel is now stale." : "The order was refused (shift over 30 or not 100 soldiers). Your garrison is unchanged.");
      if (ok) {
        setGarrison(draft);
        onGarrison(draft);
      }
      onDone();
    } catch (e) {
      setMsg(explainError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="king">
      <p className="lede">
        You hold the keep. Only you can see your garrison. Attackers learn just one bit per siege, plus whatever their private dispatches whisper.
      </p>
      <WarChest signer={signer} />
      <h3 className="section-title">Garrison</h3>
      {!garrison ? (
        <button className="btn primary" onClick={reveal} disabled={busy}>
          {busy ? "Decrypting for your eyes…" : "Inspect my garrison"}
        </button>
      ) : (
        <>
          <ul className="garrison">
            {garrison.map((n, i) => (
              <li key={i}>
                <span className="muted">{GATE_NAMES[i]}</span> <strong>{n}</strong>
              </li>
            ))}
          </ul>
          <h3 className="section-title">Reinforce</h3>
          {ready ? (
            <>
              <p className="muted">
                Move up to {REINFORCE_MAX_SHIFT} soldiers in total. Which gates changed stays encrypted. Moved: <strong className={shift > REINFORCE_MAX_SHIFT ? "bad" : ""}>{shift}</strong>
              </p>
              <Allocator value={draft ?? garrison} onChange={setDraft} onFocusGate={onFocusGate} disabled={busy} reference={garrison} commandTip={false} />
              <button className="btn primary" onClick={reinforce} disabled={busy || !draft || total(draft) !== 100 || shift === 0}>
                {busy ? "Sealing new orders…" : "Seal new orders"}
              </button>
            </>
          ) : (
            <p className="muted">
              Reinforcements arrive after {REINFORCE_EVERY} repelled sieges ({keep.repelledSinceReinforce}/{REINFORCE_EVERY}).
            </p>
          )}
        </>
      )}
      {msg && <p className="note" role="status">{msg}</p>}
    </div>
  );
}

/** The King's encrypted treasury: tribute from every siege. Collect it, or risk it in a breach. */
function WarChest({ signer }: { signer: JsonRpcSigner }) {
  const [amount, setAmount] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const open = async () => {
    setBusy("open");
    setMsg(null);
    try {
      setAmount(await readWarChest(signer));
      sound.play("crack");
    } catch (e) {
      setMsg(explainError(e));
    } finally {
      setBusy(null);
    }
  };
  const collect = async () => {
    setBusy("collect");
    setMsg(null);
    try {
      await collectWarChest(signer);
      sound.play("seal");
      setMsg(`Collected${amount !== null ? ` ${amount} Crowns` : ""} into your purse. The transfer itself stayed encrypted.`);
      setAmount(0);
    } catch (e) {
      setMsg(explainError(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="chest">
      <div className="chest-head">
        <span className="chest-icon" aria-hidden>
          ♛
        </span>
        <div>
          <div className="mission-kicker">War chest · only you can see it</div>
          <div className="display chest-amount">{amount === null ? "Sealed" : `${amount} Crowns`}</div>
        </div>
      </div>
      <p className="muted small">Every siege pays {TRIBUTE} Crowns in. Collect it now, or leave it to grow and risk a conqueror seizing it all.</p>
      <div className="brief-cta">
        <button className="btn" onClick={open} disabled={busy !== null}>
          {busy === "open" ? "Unsealing…" : amount === null ? "Open the chest" : "Recount"}
        </button>
        <button className="btn primary" onClick={collect} disabled={busy !== null}>
          {busy === "collect" ? "Collecting…" : "Collect tribute"}
        </button>
      </div>
      {msg && <p className="note" role="status">{msg}</p>}
    </div>
  );
}

/* ---------------------------------------------------------------- Chronicle */

export function Chronicle({ keep, signer, onConnect, onReplay, onDone }: { keep: KeepState; signer: JsonRpcSigner | null; onConnect: () => void; onReplay: (row: ChronicleRow | null) => void; onDone: () => void }) {
  const fallen = keep.reigns.filter((r) => r.fallen).reverse();
  const [rows, setRows] = useState<Record<number, ChronicleRow>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  const unseal = async (r: Reign) => {
    if (!signer) return onConnect();
    setBusy(`u${r.id}`);
    setErr(null);
    try {
      await unsealFlow(signer, r.id, 20);
      onDone();
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy(null);
    }
  };

  const replay = async (r: Reign) => {
    setBusy(`r${r.id}`);
    setErr(null);
    try {
      const next = { ...rows };
      for (let k = 0; k < r.unsealedUpTo; k++) {
        const id = r.firstSiege + k;
        if (!next[id]) next[id] = await readChronicleSiege(id);
        setRows({ ...next });
      }
      sound.play("horn");
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy(null);
    }
  };

  const pick = (row: ChronicleRow) => {
    const same = selected === row.siegeId;
    setSelected(same ? null : row.siegeId);
    onReplay(same ? null : row);
  };

  if (fallen.length === 0)
    return (
      <div className="empty">
        <HallOfKings reigns={keep.reigns} />
        <p>No reign has fallen yet. While a King stands, every garrison and every fog roll stays sealed.</p>
        <p className="muted">The moment the keep falls, anyone can unseal that reign's history and check every fight, gate by gate.</p>
      </div>
    );

  return (
    <div className="chronicle">
      <HallOfKings reigns={keep.reigns} />
      {err && <p className="error" role="alert">{err}</p>}
      {fallen.map((r) => {
        const its = keep.sieges.filter((s: SiegeHeader) => s.reignId === r.id).sort((a, b) => a.id - b.id);
        return (
          <section key={r.id} className="reign">
            <header className="reign-head">
              <div>
                <div className="display reign-title">
                  <Player address={r.king} size={26} showAddress />
                </div>
                <div className="muted">
                  {r.repelled} siege{r.repelled === 1 ? "" : "s"} repelled · fell {r.endedAt ? ago(r.endedAt) : ""}
                </div>
              </div>
              {r.unsealedUpTo < r.siegeCount ? (
                <button className="btn" onClick={() => unseal(r)} disabled={busy !== null}>
                  {busy === `u${r.id}` ? "Unsealing…" : `Unseal ${r.siegeCount - r.unsealedUpTo} siege records`}
                </button>
              ) : (
                <button className="btn primary" onClick={() => replay(r)} disabled={busy !== null}>
                  {busy === `r${r.id}` ? "Decrypting history…" : "Replay & verify"}
                </button>
              )}
            </header>
            <ol className="chron-list">
              {its.map((s) => {
                const row = rows[s.id];
                return (
                  <li key={s.id} className={`chron-row ${selected === s.id ? "sel" : ""}`}>
                    <button className="chron-btn" disabled={!row} onClick={() => row && pick(row)}>
                      <span className="mono muted">#{s.id}</span>
                      <Player address={s.attacker} size={18} />
                      <span className={`tag ${s.breached ? "fell" : "held"}`}>{s.breached ? "fell" : "held"}</span>
                      {row ? (
                        <span className={`verify ${row.verified ? "ok" : "bad"}`}>{row.verified ? "✓ verified" : "✗ mismatch"}</span>
                      ) : (
                        <span className="muted">sealed</span>
                      )}
                    </button>
                    {row && selected === s.id && <GateTable row={row} />}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

/** Every ruler of the keep, ranked by sieges repelled. */
function HallOfKings({ reigns }: { reigns: Reign[] }) {
  if (reigns.length === 0) return null;
  const now = Date.now() / 1000;
  const ranked = [...reigns].sort((a, b) => b.repelled - a.repelled || (b.endedAt || now) - b.startedAt - ((a.endedAt || now) - a.startedAt));
  const dur = (r: Reign) => {
    const s = (r.endedAt || now) - r.startedAt;
    return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 172800 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;
  };
  return (
    <section aria-label="Hall of Kings" className="hall">
      <h3 className="section-title">Hall of Kings</h3>
      <ol className="hall-list">
        {ranked.map((r, i) => (
          <li key={r.id} className={`hall-row ${r.fallen ? "" : "reigning"}`}>
            <span className="hall-rank display">{i + 1}</span>
            <Player address={r.king} size={22} />
            <span className="muted small">{r.repelled} repelled · {dur(r)}</span>
            {!r.fallen && <span className="tag pending">reigning</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

function GateTable({ row }: { row: ChronicleRow }) {
  return (
    <table className="gate-table">
      <caption className="sr-only">Siege {row.siegeId} gate by gate</caption>
      <thead>
        <tr>
          <th scope="col">Gate</th>
          <th scope="col">Attack + fog</th>
          <th scope="col">Defence + fog</th>
          <th scope="col">Result</th>
        </tr>
      </thead>
      <tbody>
        {row.attack.map((a, i) => (
          <tr key={i}>
            <th scope="row">{GATE_NAMES[i]}</th>
            <td className="mono">
              {a} + {row.fogAttack[i]}
            </td>
            <td className="mono">
              {row.defence[i]} + {row.fogDefence[i]}
            </td>
            <td className={row.gateFalls[i] && row.valid ? "fell-txt" : "held-txt"}>{row.gateFalls[i] && row.valid ? "fell" : "held"}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={4} className="muted">
            {row.valid ? "" : "Invalid split (not 100). Counted as zero gates. "}
            Recomputed {row.recomputedWon} gate(s) vs. contract's encrypted result {row.gatesWon}.
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

/* ---------------------------------------------------------------- How it works */

export function HowItWorks() {
  return (
    <div className="how">
      <ol className="rules">
        <li>
          <strong>The King</strong> hides 100 soldiers across five gates. The split is encrypted on-chain with Zama FHE. Nobody else can read it, not even the game's developer.
        </li>
        <li>
          <strong>You besiege</strong> with your own encrypted split of 100. The contract fights every gate <em>without decrypting anything</em>. Each side gets a secret fog bonus of 0–3 per gate from on-chain encrypted randomness.
        </li>
        <li>
          Win <strong>3 of 5 gates</strong> and the keep falls. Your army becomes the new secret garrison.
        </li>
        <li>
          The world learns <strong>one bit</strong>: held or fell. You alone get a sealed <strong>dispatch</strong> saying how many gates you took. Share it with allies, or keep the edge.
        </li>
        <li>
          Every 3 repelled sieges the King may secretly <strong>reinforce</strong>, moving up to 30 soldiers. Old intel goes stale.
        </li>
        <li>
          <strong>The War Chest.</strong> Every siege pays {TRIBUTE} <strong>Crowns</strong>, a confidential ERC-7984 token, into the keep. Purses, tribute and the chest are all encrypted. Only the King can see the chest and collect it; a breach seizes whatever is left. A siege that can't pay simply fails, and nobody learns who was broke.
        </li>
        <li>
          When a reign falls, its <strong>Chronicle</strong> can be unsealed. Every garrison, attack and fog roll becomes public, and your browser re-checks every fight.
        </li>
      </ol>
      <table className="privacy">
        <caption>Who can see what</caption>
        <thead>
          <tr>
            <th scope="col">Value</th>
            <th scope="col">During the reign</th>
            <th scope="col">After it falls</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>King's garrison</td>
            <td>King only</td>
            <td>Everyone</td>
          </tr>
          <tr>
            <td>Attacker's split</td>
            <td>That attacker only</td>
            <td>Everyone</td>
          </tr>
          <tr>
            <td>Fog rolls</td>
            <td>Nobody</td>
            <td>Everyone</td>
          </tr>
          <tr>
            <td>Gates won (dispatch)</td>
            <td>Attacker + chosen allies</td>
            <td>Everyone</td>
          </tr>
          <tr>
            <td>Your Crowns purse</td>
            <td>You only</td>
            <td>You only</td>
          </tr>
          <tr>
            <td>King's war chest</td>
            <td>King only</td>
            <td>Seized by the conqueror</td>
          </tr>
          <tr>
            <td>Held / fell</td>
            <td>Everyone</td>
            <td>Everyone</td>
          </tr>
        </tbody>
      </table>
      <p className="muted">
        Contract on{" "}
        <a href={`${EXPLORER}/address/${readKeep.target}`} target="_blank" rel="noreferrer">
          Sepolia ↗
        </a>
        . Encryption, decryption permits and proofs use Zama's FHEVM and relayer.
      </p>
    </div>
  );
}
