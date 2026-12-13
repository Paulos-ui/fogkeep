import { ARMY, GATES, GATE_NAMES } from "../config";
import { sound } from "../audio/sound";

type Props = {
  value: number[];
  onChange: (v: number[]) => void;
  onFocusGate: (g: number | null) => void;
  disabled?: boolean;
  /** Optional reference split, e.g. the King's current garrison when reinforcing. */
  reference?: number[] | null;
  /** Show the battlefield-command tip (off where gate clicks are disabled). */
  commandTip?: boolean;
};

export const total = (v: number[]) => v.reduce((a, b) => a + b, 0);

const PRESETS: { name: string; make: () => number[] }[] = [
  { name: "Even", make: () => [20, 20, 20, 20, 20] },
  { name: "Spearhead", make: () => [34, 33, 33, 0, 0] },
  { name: "Flanks", make: () => [0, 34, 0, 33, 33] },
  {
    name: "Scatter",
    make: () => {
      const cuts = Array.from({ length: GATES - 1 }, () => Math.floor(Math.random() * (ARMY + 1))).sort((a, b) => a - b);
      const pts = [0, ...cuts, ARMY];
      return Array.from({ length: GATES }, (_, i) => pts[i + 1] - pts[i]);
    },
  },
];

/** Splits exactly 100 soldiers across 5 gates. Every change keeps the total visible. */
export default function Allocator({ value, onChange, onFocusGate, disabled, reference, commandTip = true }: Props) {
  const left = ARMY - total(value);

  const set = (i: number, next: number) => {
    const v = [...value];
    const others = total(v) - v[i];
    v[i] = Math.max(0, Math.min(next, ARMY - others));
    if (v[i] !== value[i]) sound.play("tick");
    onChange(v);
  };

  return (
    <div className="alloc" aria-disabled={disabled}>
      <div className="alloc-head">
        <span className={`alloc-left ${left === 0 ? "ok" : ""}`} aria-live="polite">
          {left === 0 ? "All 100 soldiers assigned" : `${left} soldier${left === 1 ? "" : "s"} still in reserve`}
        </span>
        <div className="presets" role="group" aria-label="Formation presets">
          {PRESETS.map((p) => (
            <button key={p.name} type="button" className="chip" disabled={disabled} onClick={() => onChange(p.make())}>
              {p.name}
            </button>
          ))}
        </div>
      </div>
      {commandTip && (
        <p className="command-tip">
          <span aria-hidden>⚔</span> Command on the battlefield: <strong>click a gate</strong> to send 5 soldiers, <strong>right-click</strong> to pull 5 back.
        </p>
      )}
      <div className="gates">
        {value.map((n, i) => (
          <div
            key={i}
            className="gate-col"
            onMouseEnter={() => onFocusGate(i)}
            onMouseLeave={() => onFocusGate(null)}
            onFocus={() => onFocusGate(i)}
            onBlur={() => onFocusGate(null)}
          >
            <label htmlFor={`g${i}`} className="gate-name">
              {GATE_NAMES[i]}
            </label>
            <div className="gate-bar" aria-hidden>
              <div className="gate-fill" style={{ height: `${n}%` }} />
              {reference && <div className="gate-ref" style={{ bottom: `${reference[i]}%` }} title={`Now: ${reference[i]}`} />}
            </div>
            <div className="gate-ctrl">
              <button type="button" className="step" aria-label={`Fewer at ${GATE_NAMES[i]}`} disabled={disabled || n === 0} onClick={() => set(i, n - 5)}>
                −
              </button>
              <input
                id={`g${i}`}
                className="gate-num"
                type="number"
                inputMode="numeric"
                min={0}
                max={ARMY}
                value={n}
                disabled={disabled}
                onChange={(e) => set(i, Number(e.target.value) || 0)}
              />
              <button type="button" className="step" aria-label={`More at ${GATE_NAMES[i]}`} disabled={disabled || left === 0} onClick={() => set(i, n + 5)}>
                +
              </button>
            </div>
            <input
              className="gate-range"
              type="range"
              min={0}
              max={ARMY}
              value={n}
              disabled={disabled}
              aria-label={`${GATE_NAMES[i]} soldiers`}
              onChange={(e) => set(i, Number(e.target.value))}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
