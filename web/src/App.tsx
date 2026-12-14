import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import type { JsonRpcSigner } from "ethers";
import { connectWallet, explainError, injected, loadKeep, type KeepState } from "./chain/keep";
import { claimFlow, laySiegeFlow, resolveFlow, type ChronicleRow, type StepId, type StepState } from "./game/actions";
import { sound } from "./audio/sound";
import { getFhe } from "./chain/fhe";
import Allocator, { total } from "./ui/Allocator";
import SiegeOverlay, { type SiegeRun } from "./ui/SiegeOverlay";
import { Chronicle, Dispatches, HowItWorks, KingPanel, WarNotes, ago, saveDispatch, short } from "./ui/Panels";
import { webglAvailable, type ScenePhase } from "./scene/webgl";
import { EXPLORER, GATES, GATE_NAMES, TRIBUTE } from "./config";
import type { PracticeAttempt } from "./game/practice";
import Campaign from "./ui/Campaign";
import { Crest, Player, displayName, identity } from "./ui/Heraldry";
import Briefing, { needsBriefing } from "./ui/Briefing";
import CipherSeal from "./ui/CipherSeal";
import Purse from "./ui/Purse";

const KeepScene = lazy(() => import("./scene/KeepScene"));
const POSTER = typeof location !== "undefined" && new URLSearchParams(location.search).has("poster");

type Tab = "siege" | "campaign" | "dispatches" | "chronicle" | "how";

function useReducedMotion() {
  const [r, setR] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  useEffect(() => {
    const m = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const f = () => setR(m.matches);
    m?.addEventListener("change", f);
    return () => m?.removeEventListener("change", f);
  }, []);
  return r;
}

export default function App() {
  const [keep, setKeep] = useState<KeepState | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [wallet, setWallet] = useState<{ signer: JsonRpcSigner; address: string } | null>(null);
  const [walletErr, setWalletErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("siege");
  const [split, setSplit] = useState<number[]>([20, 20, 20, 20, 20]);
  const [focusGate, setFocusGate] = useState<number | null>(null);
  const [run, setRun] = useState<SiegeRun | null>(null);
  const [phase, setPhase] = useState<ScenePhase>("idle");
  const [replay, setReplay] = useState<ChronicleRow | null>(null);
  const [kingView, setKingView] = useState<number[] | null>(null);
  const [soundOn, setSoundOn] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [briefing, setBriefing] = useState(needsBriefing);
  const [marchBanner, setMarchBanner] = useState<string | null>(null);
  const [sealKey, setSealKey] = useState(0);
  const reducedMotion = useReducedMotion();
  const has3d = useMemo(webglAvailable, []);

  const refresh = useCallback(async () => {
    try {
      setKeep(await loadKeep());
      setLoadErr(null);
    } catch (e) {
      setLoadErr(explainError(e));
    }
  }, []);

  // Warm up the FHE engine (WASM + network keys) while the player plans, so the first
  // siege does not wait ~40 s for downloads.
  useEffect(() => {
    const t = setTimeout(() => getFhe().catch(() => undefined), 1500);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 12000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    const off = sound.onChange(setSoundOn);
    // Browsers allow audio only after a gesture: start on the first click or key press.
    const start = (e: Event) => {
      // A first click on the sound button itself is handled by that button's toggle.
      if ((e.target as Element | null)?.closest?.(".sound-btn")) return;
      sound.autoStart();
    };
    window.addEventListener("pointerdown", start, { once: true });
    window.addEventListener("keydown", start, { once: true });
    return () => {
      off();
      window.removeEventListener("pointerdown", start);
      window.removeEventListener("keydown", start);
    };
  }, []);

  // Follow wallet account switches.
  useEffect(() => {
    const eth = injected();
    if (!eth?.on) return;
    const onAccounts = () => {
      setWallet(null);
      setKingView(null);
    };
    eth.on("accountsChanged", onAccounts);
    return () => eth.removeListener?.("accountsChanged", onAccounts);
  }, []);

  const connect = async () => {
    setWalletErr(null);
    try {
      setWallet(await connectWallet());
    } catch (e) {
      setWalletErr(explainError(e));
    }
  };

  const reign = keep && keep.reigns.length ? keep.reigns[keep.reigns.length - 1] : null;
  const isKing = !!(wallet && reign && reign.king.toLowerCase() === wallet.address.toLowerCase());
  const pendingSiege = keep?.pendingId != null ? keep.sieges.find((s) => s.id === keep.pendingId) : null;

  const step = (id: StepId, state: StepState, detail?: string) => {
    setRun((r) => (r ? { ...r, steps: { ...r.steps, [id]: { state, detail } } } : r));
    if (id === "seal" && state === "active") sound.play("drums");
    if (id === "encrypt" && state === "done") sound.play("seal");
  };

  const march = async () => {
    if (!wallet) return connect();
    setActionErr(null);
    setReplay(null);
    setRun({ steps: {}, startedAt: Date.now() });
    setPhase("marching");
    try {
      const outcome = await laySiegeFlow(wallet.signer, split, step);
      saveDispatch(wallet.address, outcome.siegeId, outcome.gatesWon, split);
      sound.play("crack");
      setTimeout(() => sound.play(outcome.breached ? "horn" : "held"), 400);
      setPhase(outcome.breached ? "fell" : "held");
      setRun((r) => (r ? { ...r, outcome } : r));
      refresh();
    } catch (e) {
      setPhase("held");
      setRun((r) => (r ? { ...r, error: explainError(e) } : r));
      refresh();
    }
  };

  /**
   * Campaign fights: the same march and verdict as a real siege, simulated locally.
   * No blocking dialog, so the player watches the army march; the result lands in the panel.
   */
  const runPractice = (compute: () => PracticeAttempt) =>
    new Promise<PracticeAttempt>((resolve) => {
      setReplay(null);
      setSealKey((k) => k + 1);
      setMarchBanner("The army marches into the fog…");
      setPhase("marching");
      sound.play("seal");
      sound.play("drums");
      setTimeout(() => {
        const attempt = compute();
        sound.play("crack");
        setTimeout(() => sound.play(attempt.breached ? "horn" : "held"), 400);
        setPhase(attempt.breached ? "fell" : "held");
        setMarchBanner(attempt.breached ? "The gates break. The keep has fallen!" : `The walls hold. ${attempt.gatesWon} of 5 gates gave way.`);
        resolve(attempt);
        setTimeout(() => {
          setMarchBanner(null);
          if (!attempt.breached) setPhase("idle");
        }, 2600);
      }, reducedMotion ? 600 : 4200);
    });

  const resolvePending = async () => {
    if (!wallet) return connect();
    if (keep?.pendingId == null) return;
    setBusy("resolve");
    setActionErr(null);
    try {
      const breached = await resolveFlow(wallet.signer, keep.pendingId);
      sound.play(breached ? "horn" : "held");
      refresh();
    } catch (e) {
      setActionErr(explainError(e));
    } finally {
      setBusy(null);
    }
  };

  const claim = async () => {
    if (!wallet) return connect();
    setBusy("claim");
    setActionErr(null);
    try {
      sound.play("seal");
      await claimFlow(wallet.signer, split);
      refresh();
    } catch (e) {
      setActionErr(explainError(e));
    } finally {
      setBusy(null);
    }
  };

  /** Command troops on the battlefield: +5 from reserve (or from your biggest group), -5 back to reserve. */
  const canCommand = !run && phase !== "marching" && !replay && ((tab === "siege" && !!reign && !isKing) || tab === "campaign");
  const gateCommand = (g: number, delta: number) => {
    if (!canCommand) return;
    setSplit((cur) => {
      const v = [...cur];
      if (delta > 0) {
        const reserve = 100 - total(v);
        if (reserve > 0) v[g] += Math.min(delta, reserve);
        else {
          let from = -1;
          v.forEach((n, i) => {
            if (i !== g && n > 0 && (from < 0 || n > v[from])) from = i;
          });
          if (from < 0) return cur;
          const move = Math.min(delta, v[from]);
          v[from] -= move;
          v[g] += move;
        }
      } else v[g] = Math.max(0, v[g] + delta);
      sound.play("tick");
      return v;
    });
    setFocusGate(null);
  };

  // Scene inputs: what the viewer is entitled to see.
  const sceneAllocation = replay ? replay.attack : kingView && tab === "siege" && isKing ? kingView : split;
  const sceneFog = replay ? Array(GATES).fill(0) : Array(GATES).fill(phase === "fell" ? 0.2 : 1);
  const scenePhase: ScenePhase = replay ? (replay.gateFalls.some(Boolean) ? "fell" : "held") : phase;

  const splitOk = total(split) === 100;

  // `?poster` renders only the scene and title, used to capture the social preview image.
  if (POSTER)
    return (
      <div className="app poster">
        <div className="stage">
          {has3d && (
            <Suspense fallback={null}>
              <KeepScene allocation={[20, 20, 20, 20, 20]} phase="marching" fog={Array(GATES).fill(1)} focusGate={null} reducedMotion={false} />
            </Suspense>
          )}
          <div className="vignette" />
        </div>
        <div className="poster-title">
          <div className="display wordmark">FOGKEEP</div>
          <div className="poster-tag display">A siege fought entirely in ciphertext</div>
          <div className="poster-meta">Zama FHE · live on Sepolia · the King's defence is never revealed</div>
        </div>
      </div>
    );

  return (
    <div className="app">
      <a className="skip" href="#war-table">
        Skip to the war table
      </a>
      <div className="stage">
        {has3d ? (
          <Suspense fallback={<div className="stage-fallback">Raising the keep…</div>}>
            <KeepScene allocation={sceneAllocation} phase={scenePhase} fog={sceneFog} focusGate={focusGate} gateFalls={replay ? replay.gateFalls.map((f) => f && replay.valid) : null} reducedMotion={reducedMotion} onGateCommand={canCommand ? gateCommand : undefined} />
          </Suspense>
        ) : (
          <FlatKeep allocation={sceneAllocation} />
        )}
        <div className="vignette" />
        {phase === "marching" && <CipherSeal key={sealKey} values={split} reducedMotion={reducedMotion} />}
        {marchBanner && (
          <div className={`march-banner ${phase}`} role="status" aria-live="polite">
            <span className="display">{marchBanner}</span>
          </div>
        )}
      </div>

      <header className="topbar">
        <div className="brand">
          <span className="display wordmark">FOGKEEP</span>
          <span className="tagline">a siege fought entirely in ciphertext</span>
        </div>
        <div className="top-actions">
          <span className="net" title="Ethereum Sepolia testnet">
            Sepolia
          </span>
          <button className={`btn small sound-btn ${soundOn ? "on" : ""}`} aria-pressed={soundOn} onClick={() => sound.setEnabled(!soundOn)} title={soundOn ? "Mute" : "Unmute"}>
            <span aria-hidden>{soundOn ? "🔊" : "🔇"}</span> {soundOn ? "Sound on" : "Muted"}
          </button>
          {wallet && <Purse signer={wallet.signer} address={wallet.address} refreshKey={keep?.sieges.length ?? 0} />}
          {wallet ? (
            <span className="addr" title={wallet.address}>
              <Player address={wallet.address} size={18} />
              {isKing && <span className="you"> ♔</span>}
            </span>
          ) : (
            <button className="btn small primary" onClick={connect}>
              Connect wallet
            </button>
          )}
        </div>
      </header>

      <aside className="throne" aria-label="State of the keep">
        {loadErr && <p className="error">{loadErr}</p>}
        {!keep ? (
          <p className="muted">Reading the keep from Sepolia…</p>
        ) : !reign ? (
          <>
            <div className="kicker">The keep stands empty</div>
            <p className="muted">Set a secret garrison below and claim it.</p>
          </>
        ) : (
          <>
            <div className="kicker">The keep is held by</div>
            <div className="king-block">
              <Crest address={reign.king} size={46} />
              <div>
                <div className="king-name display">
                  {identity(reign.king).title} {identity(reign.king).name}
                  {isKing && <span className="you"> (you)</span>}
                </div>
                <div className="muted small">
                  {identity(reign.king).seat} ·{" "}
                  <a href={`${EXPLORER}/address/${reign.king}`} target="_blank" rel="noreferrer" className="mono addr-link">
                    {short(reign.king)} ↗
                  </a>
                </div>
              </div>
            </div>
            <dl className="stats">
              <div>
                <dt>Repelled</dt>
                <dd>{reign.repelled}</dd>
              </div>
              <div>
                <dt>Reign</dt>
                <dd>{ago(reign.startedAt).replace(" ago", "")}</dd>
              </div>
              <div>
                <dt>Reigns</dt>
                <dd>{keep.reigns.length}</dd>
              </div>
            </dl>
            <p className="fog-line">
              <span className="fog-dot" aria-hidden /> Garrison sealed for {reign.siegeCount} siege{reign.siegeCount === 1 ? "" : "s"}. Nobody outside the throne has seen it.
            </p>
            <p className="chest-line">
              <span aria-hidden>♛</span> War chest: <span className="mono">▒▒▒</span> sealed. Every siege pays {TRIBUTE} Crowns in; a breach seizes it.
            </p>
          </>
        )}
        {walletErr && <p className="error" role="alert">{walletErr}</p>}
      </aside>

      <main id="war-table" className="table" aria-label="War table">
        <nav className="tabs" role="tablist" aria-label="Sections">
          {(
            [
              ["siege", isKing ? "Throne" : "Siege"],
              ["campaign", "Campaign"],
              ["dispatches", "Dispatches"],
              ["chronicle", "Chronicle"],
              ["how", "How it works"],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              className={`tab ${tab === id ? "on" : ""}`}
              onClick={() => {
                setTab(id);
                if (id !== "chronicle") setReplay(null);
              }}
            >
              {label}
            </button>
          ))}
        </nav>

        <section className="panel" role="tabpanel">
          {actionErr && <p className="error" role="alert">{actionErr}</p>}
          {!keep && tab !== "how" && <p className="muted">Reading the keep from Sepolia…</p>}

          {tab === "siege" && keep && (
            <>
              {pendingSiege && !run ? (
                <div className="pending">
                  <p>
                    <strong>Siege #{pendingSiege.id}</strong> by {displayName(pendingSiege.attacker)} is still in the fog. Anyone can settle it with the public verdict.
                  </p>
                  <button className="btn primary" onClick={resolvePending} disabled={busy !== null}>
                    {busy === "resolve" ? "Fetching verdict proof…" : "Settle the pending siege"}
                  </button>
                </div>
              ) : isKing && wallet ? (
                <KingPanel keep={keep} signer={wallet.signer} onDone={refresh} onFocusGate={setFocusGate} onGarrison={setKingView} />
              ) : (
                <>
                  <p className="lede">
                    {reign
                      ? `Split exactly 100 soldiers across the five gates. Win three gates and the keep, and its war chest, are yours. Each siege costs ${TRIBUTE} Crowns of tribute, paid encrypted.`
                      : "The keep is empty. Choose your secret garrison and claim it."}
                  </p>
                  <Allocator value={split} onChange={setSplit} onFocusGate={setFocusGate} disabled={!!run} />
                  <div className="cta-row">
                    {reign ? (
                      <button className="btn primary big" disabled={!splitOk || !!run} onClick={march}>
                        {!wallet ? "Connect & march" : "Seal & march on the keep"}
                      </button>
                    ) : (
                      <button className="btn primary big" disabled={!splitOk || busy !== null} onClick={claim}>
                        {busy === "claim" ? "Sealing garrison…" : "Claim the empty keep"}
                      </button>
                    )}
                    <span className="muted small">
                      Takes about a minute on Sepolia. You'll confirm one transaction, sign one free decryption permit, then settle the verdict.
                    </span>
                    {reign && (
                      <button className="btn ghost" disabled={!!run} onClick={() => setTab("campaign")}>
                        No wallet? Play the 5-mission Campaign
                      </button>
                    )}
                  </div>
                </>
              )}
              {wallet && !isKing && <WarNotes address={wallet.address} sieges={keep.sieges} />}
              <RecentSieges sieges={keep.sieges} />
            </>
          )}

          {tab === "campaign" && (
            <Campaign
              split={split}
              setSplit={setSplit}
              onFocusGate={setFocusGate}
              runPractice={runPractice}
              busy={!!run || phase === "marching"}
              onGoReal={() => {
                setTab("siege");
                setPhase("idle");
              }}
            />
          )}
          {tab === "dispatches" && keep && <Dispatches keep={keep} signer={wallet?.signer ?? null} address={wallet?.address ?? null} onConnect={connect} />}
          {tab === "chronicle" && keep && <Chronicle keep={keep} signer={wallet?.signer ?? null} onConnect={connect} onReplay={setReplay} onDone={refresh} />}
          {tab === "how" && <HowItWorks />}
        </section>
      </main>

      {briefing && !run && (
        <Briefing
          onClose={() => setBriefing(false)}
          onPractice={() => {
            setBriefing(false);
            setTab("campaign");
          }}
        />
      )}

      {run && (
        <SiegeOverlay
          run={run}
          onClose={() => {
            setRun(null);
            setPhase("idle");
          }}
        />
      )}
    </div>
  );
}

/** The only thing the world learns about each siege: one bit. */
function RecentSieges({ sieges }: { sieges: KeepState["sieges"] }) {
  if (sieges.length === 0) return null;
  return (
    <section aria-label="Recent sieges">
      <h3 className="section-title">What the world sees</h3>
      <p className="muted small">Every siege on Sepolia reveals one public bit. Garrisons, armies, fog and gate counts stay sealed.</p>
      <ul className="ledger">
        {sieges.slice(0, 8).map((s) => (
          <li key={s.id} className="ledger-row">
            <span className="mono muted">#{s.id}</span>
            <Player address={s.attacker} size={18} />
            <span className={`tag ${!s.resolved ? "pending" : s.breached ? "fell" : "held"}`}>{!s.resolved ? "in the fog" : s.breached ? "fell" : "held"}</span>
            <span className="muted">{ago(s.timestamp)}</span>
            <span className="mono muted" aria-label="sealed values">
              ▒▒ ▒▒ ▒▒ ▒▒ ▒▒
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 2D fallback for devices without WebGL. */
function FlatKeep({ allocation }: { allocation: number[] }) {
  const pts = Array.from({ length: GATES }, (_, i) => {
    const a = (i / GATES) * Math.PI * 2 - Math.PI / 2;
    return [200 + Math.cos(a) * 120, 200 + Math.sin(a) * 120] as const;
  });
  return (
    <svg className="flat" viewBox="0 0 400 400" role="img" aria-label="The keep and its five gates">
      <polygon points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke="#6d6a62" strokeWidth="10" />
      <rect x="180" y="170" width="40" height="60" fill="#6d6a62" />
      {pts.map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r="16" fill="#2a1d14" stroke="#e7a54b" />
          <text x={x} y={y + 38} textAnchor="middle" fill="#e9dcbf" fontSize="12">
            {GATE_NAMES[i]} · {allocation[i]}
          </text>
        </g>
      ))}
    </svg>
  );
}
