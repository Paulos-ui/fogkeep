import { useEffect, useRef } from "react";
import { SIEGE_STEPS, type StepId, type StepState } from "../game/actions";
import { EXPLORER } from "../config";

export type SiegeRun = {
  steps: Partial<Record<StepId, { state: StepState; detail?: string }>>;
  outcome?: { gatesWon: number; breached: boolean; siegeId: number; txHash: string };
  error?: string;
  startedAt: number;
  /** Local simulation, no chain involved. */
  practice?: boolean;
};

/** Honest progress for the ~60 s an encrypted siege takes on Sepolia. */
export default function SiegeOverlay({ run, onClose }: { run: SiegeRun; onClose: () => void }) {
  const done = !!run.outcome || !!run.error;
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (done) closeRef.current?.focus();
  }, [done]);

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="siege-title">
      <div className="overlay-card">
        {run.practice && !run.outcome ? (
          <>
            <h2 id="siege-title" className="display">
              The army marches into the fog…
            </h2>
            <p className="muted">Campaign fights are simulated in your browser with the contract's exact rules. On Sepolia the same fight runs inside FHE ciphertext.</p>
          </>
        ) : !run.outcome ? (
          <>
            <h2 id="siege-title" className="display">
              {run.error ? "The march faltered" : "The army marches into the fog"}
            </h2>
            <ol className="steps">
              {SIEGE_STEPS.map((s) => {
                const st = run.steps[s.id]?.state ?? "pending";
                return (
                  <li key={s.id} className={`step-row ${st}`}>
                    <span className="step-dot" aria-hidden />
                    <div>
                      <div className="step-label">
                        {s.label}
                        {st === "active" && <span className="sr-only"> (in progress)</span>}
                        {st === "done" && <span className="sr-only"> (done)</span>}
                      </div>
                      {st === "active" && <div className="step-hint">{s.hint}</div>}
                      {run.steps[s.id]?.detail && st === "done" && (
                        <div className="step-hint mono">
                          {s.id === "sign" ? (
                            <a href={`${EXPLORER}/tx/${run.steps[s.id]!.detail}`} target="_blank" rel="noreferrer">
                              view transaction ↗
                            </a>
                          ) : (
                            run.steps[s.id]!.detail
                          )}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
            {run.error && <p className="error" role="alert">{run.error}</p>}
            {run.error && (
              <button ref={closeRef} className="btn" onClick={onClose}>
                Back to the war table
              </button>
            )}
          </>
        ) : (
          <div className={`verdict ${run.outcome.breached ? "fell" : "held"}`}>
            <div className="verdict-kicker">{run.practice ? "Campaign siege · simulated off-chain" : `Siege #${run.outcome.siegeId}`}</div>
            <h2 id="siege-title" className="display verdict-title">
              {run.outcome.breached ? "The keep has fallen." : "The keep holds."}
            </h2>
            <p className="verdict-dispatch">
              <span className="seal" aria-hidden>
                ✶
              </span>
              Your private dispatch: <strong>{run.outcome.gatesWon} of 5 gates</strong> fell to you.
            </p>
            <p className="muted">
              {run.practice
                ? run.outcome.breached
                  ? "The walls are yours. Close this to see the garrison revealed."
                  : "Read the dispatch, shift your soldiers, and march again."
                : run.outcome.breached
                  ? "Your army now garrisons the walls. Your split is the new secret defence."
                  : "The world saw only “held”. Your gate count is yours alone. Share it with an ally, or keep it."}
            </p>
            <button ref={closeRef} className="btn primary" onClick={onClose}>
              {run.practice ? "Back to the war table" : run.outcome.breached ? "Take the throne" : "Return to the war table"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
