import { useEffect, useState } from "react";
import { GATE_NAMES } from "../config";

/**
 * The moment of encryption, made visible: each gate's soldier count scrambles into a
 * ciphertext-like handle before the army leaves. Illustrative only. The real handles are
 * produced by the Zama SDK in fhe.ts and are what the contract receives.
 */
const HEX = "0123456789abcdef";
const randHex = (n: number) => Array.from({ length: n }, () => HEX[Math.floor(Math.random() * 16)]).join("");

export default function CipherSeal({ values, reducedMotion }: { values: number[]; reducedMotion: boolean }) {
  const [t, setT] = useState(reducedMotion ? 1 : 0);
  const [handles] = useState(() => values.map(() => `0x${randHex(4)}…${randHex(4)}`));

  useEffect(() => {
    if (reducedMotion) return;
    const start = performance.now();
    let raf = 0;
    const tick = () => {
      const k = Math.min(1, (performance.now() - start) / 1300);
      setT(k);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reducedMotion]);

  return (
    <div className="cipher-seal" aria-label="Your split is being encrypted">
      <div className="cipher-row">
        {values.map((v, i) => {
          // Each gate locks a little after the previous one, left to right.
          const local = Math.max(0, Math.min(1, (t - i * 0.1) / 0.5));
          const text = local <= 0 ? String(v) : local < 1 ? `0x${randHex(8)}` : handles[i];
          return (
            <div key={i} className={`cipher-cell ${local >= 1 ? "sealed" : local > 0 ? "scrambling" : ""}`}>
              <span className="cipher-gate">{GATE_NAMES[i].split(" ")[0]}</span>
              <span className="cipher-val mono">{text}</span>
            </div>
          );
        })}
      </div>
      <div className={`cipher-stamp ${t >= 1 ? "on" : ""}`}>sealed with FHE · only ciphertext leaves your browser</div>
    </div>
  );
}
