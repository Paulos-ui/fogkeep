import { useState } from "react";
import { GATE_NAMES, GATES_TO_BREACH } from "../config";
import { MISSIONS, loadProgress, reinforce, saveStars, starsFor, totalStars, unlocked, type Mission, type MissionId, type Progress } from "../game/campaign";
import { practiceSiege, type PracticeAttempt } from "../game/practice";
import Allocator, { total } from "./Allocator";
import { Crest } from "./Heraldry";
import { sound } from "../audio/sound";

type Props = {
  split: number[];
  setSplit: (v: number[]) => void;
  onFocusGate: (g: number | null) => void;
  /** Plays the march animation and verdict overlay, resolving with the attempt. */
  runPractice: (compute: () => PracticeAttempt) => Promise<PracticeAttempt>;
  busy: boolean;
  onGoReal: () => void;
};

type Run = {
  mission: Mission;
  garrison: number[];
  history: PracticeAttempt[];
  ally: PracticeAttempt | null;
  scoutReports: number[]; // attempt indices after which the lord reinforced
  status: "playing" | "won" | "lost";
  stars: number;
};

const Stars = ({ n, of = 3 }: { n: number; of?: number }) => (
  <span className="stars" aria-label={`${n} of ${of} stars`}>
    {Array.from({ length: of }, (_, i) => (
      <span key={i} className={i < n ? "on" : ""} aria-hidden>
        ★
      </span>
    ))}
  </span>
);

export default function Campaign({ split, setSplit, onFocusGate, runPractice, busy, onGoReal }: Props) {
  const [progress, setProgress] = useState<Progress>(loadProgress);
  const [run, setRun] = useState<Run | null>(null);

  const start = (m: Mission) => {
    const garrison = m.garrison();
    setRun({ mission: m, garrison, history: [], ally: m.allyIntel ? m.allyIntel(garrison) : null, scoutReports: [], status: "playing", stars: 0 });
    setSplit([20, 20, 20, 20, 20]);
    sound.play("seal");
  };

  const march = async () => {
    if (!run || run.status !== "playing") return;
    const r = run;
    const attempt = await runPractice(() => practiceSiege(r.garrison, split));
    const history = [...r.history, attempt];
    const used = history.length;
    if (attempt.breached) {
      const stars = starsFor(true, used, r.mission.attempts);
      setProgress(saveStars(r.mission.id, stars));
      setRun({ ...r, history, status: "won", stars });
      return;
    }
    if (used >= r.mission.attempts) {
      setRun({ ...r, history, status: "lost" });
      return;
    }
    let garrison = r.garrison;
    const scoutReports = [...r.scoutReports];
    if (r.mission.reinforceEvery && used % r.mission.reinforceEvery === 0) {
      garrison = reinforce(garrison, history);
      scoutReports.push(used);
    }
    setRun({ ...r, history, garrison, scoutReports });
  };

  /* ------------------------------------------------ mission select */
  if (!run) {
    const earned = totalStars(progress);
    return (
      <div className="campaign">
        <p className="lede">
          Five lords, five hidden garrisons. No wallet needed. Every fight uses the exact rules of the on-chain keep, simulated in your browser.
        </p>
        <div className="camp-meta">
          <span className="muted small">Campaign progress</span>
          <span className="camp-total display">
            {earned} <span className="muted">/ 15 ★</span>
          </span>
        </div>
        <ol className="missions">
          {MISSIONS.map((m) => {
            const open = unlocked(progress, m.id);
            const best = progress[m.id] ?? 0;
            return (
              <li key={m.id} className={`mission ${open ? "" : "locked"} ${best ? "cleared" : ""}`}>
                <Crest address={m.crestSeed} size={38} />
                <div className="mission-text">
                  <div className="mission-kicker">
                    Mission {m.id} · {m.attempts} sieges
                  </div>
                  <div className="mission-title display">{m.title}</div>
                  <div className="muted small">{open ? m.brief : "Clear the previous mission to unlock."}</div>
                </div>
                <div className="mission-side">
                  <Stars n={best} />
                  <button className="btn small primary" disabled={!open} onClick={() => start(m)}>
                    {best ? "Replay" : open ? "Begin" : "Locked"}
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
        {earned > 0 && (
          <button className="btn ghost" onClick={onGoReal}>
            Ready? Face the real keep on Sepolia →
          </button>
        )}
      </div>
    );
  }

  /* ------------------------------------------------ active mission */
  const m = run.mission;
  const used = run.history.length;
  const left = m.attempts - used;
  const last = run.history[run.history.length - 1];
  const next = MISSIONS.find((x) => x.id === ((m.id + 1) as MissionId));

  return (
    <div className="campaign">
      <header className="mission-head">
        <Crest address={m.crestSeed} size={46} />
        <div>
          <div className="mission-kicker">
            Mission {m.id} · {m.lord}
          </div>
          <div className="mission-title display">{m.title}</div>
        </div>
        <button className="btn small ghost" onClick={() => setRun(null)} disabled={busy}>
          All missions
        </button>
      </header>
      <p className="muted">{m.brief}</p>

      <div className="attempts" aria-label={`${left} of ${m.attempts} sieges left`}>
        {Array.from({ length: m.attempts }, (_, i) => {
          const a = run.history[i];
          return <span key={i} className={`pip ${a ? (a.breached ? "won" : "spent") : ""}`} title={a ? `${a.gatesWon}/5` : "unused"} />;
        })}
        <span className="muted small">{run.status === "playing" ? `${left} siege${left === 1 ? "" : "s"} left` : ""}</span>
      </div>

      {run.ally && (
        <div className="intel">
          <span className="seal" aria-hidden>
            ✶
          </span>
          <div>
            <div className="intel-title">An ally's sealed dispatch</div>
            <div className="mono small">
              {run.ally.split.join(" · ")} → <strong>{run.ally.gatesWon} / 5 gates</strong>
            </div>
          </div>
        </div>
      )}

      {run.status === "playing" ? (
        <>
          {run.scoutReports.length > 0 && run.scoutReports[run.scoutReports.length - 1] === used && (
            <p className="scout" role="status">
              Scouts report torches moving on the walls. {m.lord} has secretly reinforced. Your old intel may be stale.
            </p>
          )}
          <div className="lesson">
            <strong>Lesson:</strong> {m.lesson}
          </div>
          <Allocator value={split} onChange={setSplit} onFocusGate={onFocusGate} disabled={busy} />
          <button className="btn primary big wide" disabled={busy || total(split) !== 100} onClick={march}>
            March on {m.lord.split(" ")[1]}'s keep
          </button>
        </>
      ) : (
        <div className={`mission-result ${run.status}`}>
          <div className="display result-title">{run.status === "won" ? "Keep taken." : "Supplies exhausted."}</div>
          {run.status === "won" ? (
            <p>
              Breached in {used} of {m.attempts} sieges. <Stars n={run.stars} />
            </p>
          ) : (
            <p className="muted">
              {m.lord} held. You needed {GATES_TO_BREACH} gates; your best siege took {Math.max(...run.history.map((h) => h.gatesWon))}.
            </p>
          )}
          <table className="reveal">
            <caption className="sr-only">The garrison revealed</caption>
            <thead>
              <tr>
                <th scope="col">Gate</th>
                <th scope="col">Garrison</th>
                <th scope="col">Your last</th>
              </tr>
            </thead>
            <tbody>
              {GATE_NAMES.map((g, i) => (
                <tr key={g}>
                  <th scope="row">{g}</th>
                  <td className="mono">{run.garrison[i]}</td>
                  <td className="mono">{last?.split[i] ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">On Sepolia this reveal only happens when a reign falls and its Chronicle is unsealed, and anyone can verify it.</p>
          <div className="brief-cta">
            {run.status === "won" && next ? (
              <button className="btn primary" onClick={() => start(next)}>
                Next: {next.title}
              </button>
            ) : run.status === "won" ? (
              <button className="btn primary" onClick={onGoReal}>
                Campaign complete. Face the real keep →
              </button>
            ) : null}
            <button className={`btn ${run.status === "lost" ? "primary" : ""}`} onClick={() => start(m)}>
              {run.status === "lost" ? "Try again" : "Replay for 3 ★"}
            </button>
            <button className="btn ghost" onClick={() => setRun(null)}>
              All missions
            </button>
          </div>
        </div>
      )}

      {run.history.length > 0 && (
        <section aria-label="Your dispatches this mission">
          <h3 className="section-title">Your dispatches</h3>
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
              {run.history.map((a, i) => (
                <tr key={i} className={run.scoutReports.includes(i + 1) ? "scouted" : ""}>
                  <td className="mono muted">{i + 1}</td>
                  {a.split.map((v, k) => (
                    <td key={k} className="mono">
                      {v}
                    </td>
                  ))}
                  <td>
                    <span className="seal small-seal" aria-hidden>
                      ✶
                    </span>{" "}
                    {a.gatesWon}/5
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
