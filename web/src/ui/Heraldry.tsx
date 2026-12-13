import { useMemo } from "react";
import { EXPLORER } from "../config";

/**
 * Deterministic heraldic identity for a wallet: the same address always gets the same
 * name and coat of arms. Purely cosmetic; the address stays one click away.
 */

const TITLES = ["Lord", "Lady", "Warden", "Baron", "Marshal", "Thane", "Countess", "Castellan"];
const FIRST = ["Ash", "Brine", "Cinder", "Dusk", "Ember", "Fen", "Gale", "Hollow", "Iron", "Moor", "Raven", "Rime", "Sable", "Thorn", "Vale", "Wyrm", "Grey", "Mire", "Storm", "Frost"];
const LAST = ["veil", "mark", "hold", "wick", "ford", "gard", "crest", "mere", "wald", "helm", "bane", "shaw", "fell", "ridge"];
const SEATS = ["of the Mire", "of Bell Hollow", "of the North Pass", "of Ravenmoor", "of Emberfall", "of the Grey Fen", "of Thornwald", "of Saltmarch", "of the Rime Coast", "of Duskridge"];

const TINCTURES = [
  ["#6e1f16", "#d9b25b"], // gules / or
  ["#1f3a5a", "#d8d2c2"], // azure / argent
  ["#1f3b26", "#d9b25b"], // vert / or
  ["#2a2226", "#c9c2b4"], // sable / argent
  ["#4a2a55", "#d9b25b"], // purpure / or
  ["#7a4a1c", "#1f2328"], // tenné / sable
  ["#8a2c22", "#d8d2c2"],
  ["#2b4b4a", "#e0c07a"],
] as const;

function hashBytes(addr: string): number[] {
  // FNV-1a over the address, expanded into 8 bytes. Stable and dependency-free.
  const out: number[] = [];
  let h = 0x811c9dc5;
  const s = addr.toLowerCase();
  for (let round = 0; round < 8; round++) {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i) + round * 131;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    out.push(h & 0xff);
  }
  return out;
}

export function identity(address: string) {
  const b = hashBytes(address);
  return {
    title: TITLES[b[0] % TITLES.length],
    name: FIRST[b[1] % FIRST.length] + LAST[b[2] % LAST.length],
    seat: SEATS[b[3] % SEATS.length],
    tincture: TINCTURES[b[4] % TINCTURES.length],
    division: b[5] % 5,
    charge: b[6] % 5,
    flip: b[7] % 2 === 1,
  };
}

export const displayName = (address: string) => {
  const i = identity(address);
  return `${i.title} ${i.name}`;
};

const SHIELD = "M4 3 H60 V30 C60 50 44 62 32 68 C20 62 4 50 4 30 Z";

function Charge({ kind, color }: { kind: number; color: string }) {
  switch (kind) {
    case 0: // tower
      return <path d="M24 46 V30 H22 V24 H27 V27 H30 V24 H34 V27 H37 V24 H42 V30 H40 V46 Z M30 46 V39 A2 2 0 0 1 34 39 V46 Z" fill={color} />;
    case 1: // mullet (star)
      return <path d="M32 20 L35.5 30.5 L46.5 30.5 L37.5 37 L41 47.5 L32 41 L23 47.5 L26.5 37 L17.5 30.5 L28.5 30.5 Z" fill={color} />;
    case 2: // key
      return <path d="M32 18 A6 6 0 1 1 31.9 18 Z M30 29 H34 V47 H38 V50 H34 V53 H30 Z" fill={color} fillRule="evenodd" />;
    case 3: // crescent
      return <path d="M38 22 A13 13 0 1 0 38 48 A10 10 0 1 1 38 22 Z" fill={color} />;
    default: // raven
      return <path d="M18 40 C24 30 34 26 44 28 L50 24 L48 31 C44 38 36 42 26 42 L22 48 L21 42 Z" fill={color} />;
  }
}

/** A small coat of arms rendered as SVG. */
export function Crest({ address, size = 28 }: { address: string; size?: number }) {
  const id = useMemo(() => identity(address), [address]);
  const [field, metal] = id.tincture;
  const clip = `cl-${address.slice(2, 10)}`;
  return (
    <svg width={size} height={size * 1.1} viewBox="0 0 64 70" aria-hidden className="crest">
      <defs>
        <clipPath id={clip}>
          <path d={SHIELD} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <rect width="64" height="70" fill={field} />
        {id.division === 1 && <rect x="32" width="32" height="70" fill={metal} opacity="0.9" />}
        {id.division === 2 && <path d="M0 0 L64 70 L64 0 Z" fill={metal} opacity="0.85" transform={id.flip ? "scale(-1,1) translate(-64,0)" : undefined} />}
        {id.division === 3 && (
          <>
            <rect width="32" height="35" fill={metal} opacity="0.9" />
            <rect x="32" y="35" width="32" height="35" fill={metal} opacity="0.9" />
          </>
        )}
        {id.division === 4 && <path d="M0 52 L32 26 L64 52 L64 62 L32 36 L0 62 Z" fill={metal} />}
        <Charge kind={id.charge} color={id.division === 0 ? metal : field === "#2a2226" ? "#d9b25b" : "#f1e7cf"} />
      </g>
      <path d={SHIELD} fill="none" stroke="#e9dcbf" strokeOpacity="0.55" strokeWidth="2.5" />
    </svg>
  );
}

/** Name with crest; the raw address is a secondary, verifiable link. */
export function Player({ address, you, size = 22, showAddress = false }: { address: string; you?: boolean; size?: number; showAddress?: boolean }) {
  const id = identity(address);
  return (
    <span className="player" title={address}>
      <Crest address={address} size={size} />
      <span className="player-text">
        <span className="player-name">
          {id.title} {id.name}
          {you && <span className="you"> (you)</span>}
        </span>
        {showAddress && (
          <a className="player-addr mono" href={`${EXPLORER}/address/${address}`} target="_blank" rel="noreferrer">
            {address.slice(0, 6)}…{address.slice(-4)} ↗
          </a>
        )}
      </span>
    </span>
  );
}
