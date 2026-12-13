import * as THREE from "three";

/** Deterministic PRNG so the world looks the same on every visit. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(size: number) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  return [c, c.getContext("2d")!] as const;
}

function finish(c: HTMLCanvasElement, repeat: number, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Weathered ashlar blocks: staggered courses, mortar, per-stone tint and grit. */
export function stoneTextures(seed = 7) {
  const r = rng(seed);
  const S = 512;
  const [c, g] = canvas(S);
  const [b, gb] = canvas(S);
  g.fillStyle = "#3d3a35";
  g.fillRect(0, 0, S, S);
  gb.fillStyle = "#000";
  gb.fillRect(0, 0, S, S);
  const rowH = S / 8;
  for (let row = 0; row < 8; row++) {
    const w = S / 4;
    const off = row % 2 ? w / 2 : 0;
    for (let k = -1; k < 5; k++) {
      const x = k * w + off + (r() - 0.5) * 8;
      const shade = 88 + r() * 40;
      const warm = r() * 10;
      g.fillStyle = `rgb(${shade + warm},${shade + warm * 0.6},${shade - 4})`;
      g.fillRect(x + 3, row * rowH + 3, w - 6, rowH - 6);
      gb.fillStyle = `rgb(${150 + r() * 60},${150 + r() * 60},${150 + r() * 60})`;
      gb.fillRect(x + 3, row * rowH + 3, w - 6, rowH - 6);
    }
  }
  // Grit, moss and soot.
  for (let i = 0; i < 9000; i++) {
    const x = r() * S;
    const y = r() * S;
    const a = r() * 0.18;
    g.fillStyle = r() < 0.12 ? `rgba(70,90,50,${a * 1.6})` : r() < 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,240,220,${a * 0.5})`;
    g.fillRect(x, y, 1 + r() * 2, 1 + r() * 2);
    gb.fillStyle = `rgba(${r() < 0.5 ? 0 : 255},${r() < 0.5 ? 0 : 255},${r() < 0.5 ? 0 : 255},${a})`;
    gb.fillRect(x, y, 2, 2);
  }
  const grad = g.createLinearGradient(0, 0, 0, S);
  grad.addColorStop(0, "rgba(0,0,0,0)");
  grad.addColorStop(1, "rgba(20,30,15,0.25)");
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  return { map: finish(c, 1), bump: finish(b, 1, false) };
}

/** Dark heath: grass, earth patches and pale stones. */
export function groundTexture(seed = 11) {
  const r = rng(seed);
  const S = 512;
  const [c, g] = canvas(S);
  g.fillStyle = "#1f271d";
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 260; i++) {
    const x = r() * S;
    const y = r() * S;
    const rad = 10 + r() * 50;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    const earth = r() < 0.35;
    grd.addColorStop(0, earth ? "rgba(60,48,34,0.45)" : "rgba(48,64,40,0.5)");
    grd.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  for (let i = 0; i < 14000; i++) {
    const v = 30 + r() * 50;
    g.fillStyle = `rgba(${v},${v + 18},${v - 6},${0.35 * r()})`;
    g.fillRect(r() * S, r() * S, 1, 2 + r() * 3);
  }
  return finish(c, 14);
}

/** Soft radial sprite for mist, embers and stars. */
export function softDot(stops: [number, string][] = [[0, "rgba(255,255,255,0.42)"], [0.35, "rgba(255,255,255,0.2)"], [0.7, "rgba(255,255,255,0.06)"], [1, "rgba(255,255,255,0)"]]) {
  const [c, g] = canvas(64);
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [o, col] of stops) grd.addColorStop(o, col);
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
