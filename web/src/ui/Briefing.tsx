import { useEffect, useRef } from "react";

const KEY = "fogkeep:briefed";
export const needsBriefing = () => {
  try {
    return !localStorage.getItem(KEY);
  } catch {
    return false;
  }
};

/** First-visit briefing: the whole game in three lines. */
export default function Briefing({ onPractice, onClose }: { onPractice: () => void; onClose: () => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  const done = (f: () => void) => () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* private mode */
    }
    f();
  };
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="brief-title" onKeyDown={(e) => e.key === "Escape" && done(onClose)()}>
      <div className="overlay-card briefing">
        <div className="verdict-kicker">A sealed order from the war council</div>
        <h2 id="brief-title" className="display">The keep is shrouded in cipher-fog.</h2>
        <ol className="brief-steps">
          <li>
            <span className="brief-num display">I</span>
            <div>
              <strong>The King hid 100 soldiers across five gates.</strong> It's encrypted on-chain. No one has ever seen it.
            </div>
          </li>
          <li>
            <span className="brief-num display">II</span>
            <div>
              <strong>Send your own hidden army of 100.</strong> Win 3 gates and the keep, and the secret, become yours.
            </div>
          </li>
          <li>
            <span className="brief-num display">III</span>
            <div>
              <strong>The world learns only “held” or “fell”.</strong> You alone receive a sealed dispatch. Use it to find the weak gates.
            </div>
          </li>
        </ol>
        <div className="brief-cta">
          <button ref={first} className="btn primary" onClick={done(onPractice)}>
            Start the Campaign (no wallet)
          </button>
          <button className="btn" onClick={done(onClose)}>
            Take me to the real keep
          </button>
        </div>
      </div>
    </div>
  );
}
