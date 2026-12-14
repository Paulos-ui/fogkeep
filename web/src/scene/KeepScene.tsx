import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { GATES } from "../config";
import type { ScenePhase } from "./webgl";
import { groundTexture, rng, softDot, stoneTextures } from "./textures";
/** Shared additive halo sprite: cheap, reliable glow for flames and windows. */
let haloTex: THREE.Texture | null = null;
const halo = () => (haloTex ??= softDot([[0, "rgba(255,200,120,0.9)"], [0.25, "rgba(255,160,70,0.35)"], [1, "rgba(255,120,40,0)"]]));

function Glow({ position, scale = 1.2, color = "#ffb45a", opacity = 0.7 }: { position: [number, number, number]; scale?: number; color?: string; opacity?: number }) {
  return (
    <sprite position={position} scale={[scale, scale, scale]}>
      <spriteMaterial map={halo()} color={color} transparent opacity={opacity} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </sprite>
  );
}

export type SceneProps = {
  /** Planned or committed attack split; soldiers muster in front of each gate. */
  allocation: number[];
  phase: ScenePhase;
  /** Per-gate cipher fog 0..1. 1 = encrypted/unknown, 0 = revealed. */
  fog: number[];
  /** Gate currently focused in the UI. */
  focusGate: number | null;
  /** Per-gate result when known (Chronicle replay). */
  gateFalls?: boolean[] | null;
  reducedMotion: boolean;
  /** Freeze rendering while the FHE engine works, so the CPU goes to encryption. */
  paused?: boolean;
  /** Click a gate to send 5 soldiers there (+5), right-click to pull 5 back (-5). */
  onGateCommand?: (gate: number, delta: number) => void;
  onGateHover?: (gate: number | null) => void;
};

const C = {
  ground: new THREE.Color("#2a3426"),
  rock: new THREE.Color("#5b5852"),
  stone: new THREE.Color("#b8b0a2"),
  stoneDark: new THREE.Color("#8d867b"),
  roof: new THREE.Color("#2e3640"),
  lantern: new THREE.Color("#ffb45a"),
  ember: new THREE.Color("#ff6a3a"),
  parchment: new THREE.Color("#e9dcbf"),
  steel: new THREE.Color("#9aa3ad"),
  cipher: new THREE.Color("#8fa3b8"),
  pine: new THREE.Color("#1f3326"),
};

const GATE_R = 6.2;
const MUSTER_R = 13;
const gateAngle = (i: number) => (i / GATES) * Math.PI * 2 - Math.PI / 2;
const polar = (r: number, a: number, y = 0) => new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);

/* ------------------------------------------------------------------ materials */

function useMaterials() {
  return useMemo(() => {
    const st = stoneTextures();
    const stone = new THREE.MeshStandardMaterial({ map: st.map, bumpMap: st.bump, bumpScale: 2.2, color: C.stone, roughness: 0.92 });
    const stoneDark = stone.clone();
    stoneDark.color = C.stoneDark;
    const rockMap = st.map.clone();
    rockMap.repeat.set(4, 1);
    rockMap.needsUpdate = true;
    const rock = new THREE.MeshStandardMaterial({ map: rockMap, bumpMap: st.bump, bumpScale: 3, color: C.rock, roughness: 1, flatShading: true });
    const roof = new THREE.MeshStandardMaterial({ color: C.roof, roughness: 0.7, metalness: 0.1, flatShading: true });
    const ground = new THREE.MeshStandardMaterial({ map: groundTexture(), color: C.ground, roughness: 1 });
    const wood = new THREE.MeshStandardMaterial({ color: "#3a281b", roughness: 0.9 });
    return { stone, stoneDark, rock, roof, ground, wood };
  }, []);
}
type Mats = ReturnType<typeof useMaterials>;

/* ------------------------------------------------------------------ sky */

function Sky() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {},
        vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `varying vec3 vP;
          void main(){
            float h = vP.y;
            vec3 horizon = vec3(0.32, 0.22, 0.18);
            vec3 low = vec3(0.10, 0.12, 0.17);
            vec3 top = vec3(0.025, 0.035, 0.06);
            vec3 c = mix(horizon, low, smoothstep(-0.05, 0.18, h));
            c = mix(c, top, smoothstep(0.18, 0.75, h));
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    [],
  );
  const stars = useMemo(() => {
    const r = rng(3);
    const n = 700;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = r() * Math.PI * 2;
      const v = 0.12 + r() * 0.85;
      const rad = 90;
      pos[i * 3] = Math.cos(u) * Math.sqrt(1 - v * v) * rad;
      pos[i * 3 + 1] = v * rad;
      pos[i * 3 + 2] = Math.sin(u) * Math.sqrt(1 - v * v) * rad;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    return g;
  }, []);
  const dot = useMemo(() => softDot([[0, "rgba(255,255,255,1)"], [0.3, "rgba(255,255,255,0.5)"], [1, "rgba(255,255,255,0)"]]), []);
  return (
    <group>
      <mesh material={mat}>
        <sphereGeometry args={[100, 32, 16]} />
      </mesh>
      <points geometry={stars}>
        <pointsMaterial map={dot} size={0.9} sizeAttenuation color="#cfd8e6" transparent opacity={0.8} depthWrite={false} fog={false} />
      </points>
      {/* Moon */}
      <mesh position={[-48, 46, -52]}>
        <sphereGeometry args={[3.2, 24, 16]} />
        <meshBasicMaterial color="#e8e4d6" fog={false} toneMapped={false} />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------ terrain */

function Terrain({ m }: { m: Mats }) {
  const plateau = useMemo(() => {
    const g = new THREE.CylinderGeometry(9.6, 11.8, 2.4, 40, 4, false);
    const r = rng(19);
    const p = g.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    const seen = new Map<string, number>();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
      let k = seen.get(key);
      if (k === undefined) {
        k = r();
        seen.set(key, k);
      }
      if (v.y < 1.15) {
        const s = 1 + (k - 0.5) * 0.16;
        v.x *= s;
        v.z *= s;
        v.y += (k - 0.5) * 0.35;
      }
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    return g;
  }, []);
  const ground = useMemo(() => {
    const g = new THREE.CircleGeometry(80, 64, 0, Math.PI * 2);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      const d = Math.hypot(x, z);
      const hills = d > 20 ? Math.sin(x * 0.11) * Math.cos(z * 0.09) * 2.2 * Math.min(1, (d - 20) / 20) : 0;
      p.setY(i, hills);
    }
    g.computeVertexNormals();
    return g;
  }, []);
  return (
    <group>
      <mesh geometry={plateau} material={m.rock} position={[0, -1.2, 0]} receiveShadow castShadow />
      <mesh position={[0, -0.005, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[9.7, 40]} />
        <meshStandardMaterial color="#3b4334" roughness={1} />
      </mesh>
      <mesh geometry={ground} material={m.ground} position={[0, -2.4, 0]} receiveShadow />
    </group>
  );
}

function Forest() {
  const { trunks, crowns, count } = useMemo(() => {
    const r = rng(23);
    const mats: THREE.Matrix4[] = [];
    const d = new THREE.Object3D();
    let tries = 0;
    while (mats.length < 150 && tries++ < 3000) {
      const a = r() * Math.PI * 2;
      // Two belts: low pines at the cliff foot, and a far forest beyond the camera orbit.
      const rad = r() < 0.35 ? 13.5 + r() * 4.5 : 33 + r() * 22;
      // Keep the muster roads in front of each gate clear.
      const nearRoad = Array.from({ length: GATES }, (_, i) => Math.abs(Math.atan2(Math.sin(a - gateAngle(i)), Math.cos(a - gateAngle(i))))).some((x) => x < 0.17 && rad < 26);
      if (nearRoad) continue;
      const s = rad < 20 ? 0.55 + r() * 0.35 : 1 + r() * 1.1;
      d.position.set(Math.cos(a) * rad, -2.4, Math.sin(a) * rad);
      d.rotation.set(0, r() * Math.PI, 0);
      d.scale.set(s, s * (0.9 + r() * 0.5), s);
      d.updateMatrix();
      mats.push(d.matrix.clone());
    }
    return { trunks: mats, crowns: mats, count: mats.length };
  }, []);
  const crownGeo = useMemo(() => {
    const a = new THREE.ConeGeometry(1.2, 2.4, 7);
    a.translate(0, 2.2, 0);
    const b = new THREE.ConeGeometry(0.9, 2, 7);
    b.translate(0, 3.4, 0);
    const c = new THREE.ConeGeometry(0.55, 1.4, 7);
    c.translate(0, 4.4, 0);
    return mergeGeometries([a, b, c])!;
  }, []);
  const tRef = useRef<THREE.InstancedMesh>(null);
  const cRef = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    trunks.forEach((mtx, i) => tRef.current?.setMatrixAt(i, mtx));
    crowns.forEach((mtx, i) => cRef.current?.setMatrixAt(i, mtx));
    if (tRef.current) tRef.current.instanceMatrix.needsUpdate = true;
    if (cRef.current) cRef.current.instanceMatrix.needsUpdate = true;
  }, [trunks, crowns]);
  return (
    <group>
      <instancedMesh ref={tRef} args={[undefined, undefined, count]} castShadow>
        <cylinderGeometry args={[0.12, 0.18, 1.4, 5]} />
        <meshStandardMaterial color="#2f2219" roughness={1} />
      </instancedMesh>
      <instancedMesh ref={cRef} args={[crownGeo, undefined, count]} castShadow>
        <meshStandardMaterial color={C.pine} roughness={0.95} flatShading />
      </instancedMesh>
    </group>
  );
}

/* ------------------------------------------------------------------ architecture */

function Block({ m, args, ...rest }: { m: THREE.Material; args: [number, number, number] } & { position?: [number, number, number]; rotation?: [number, number, number] }) {
  return (
    <mesh castShadow receiveShadow material={m} {...rest}>
      <boxGeometry args={args} />
    </mesh>
  );
}

function Merlons({ m, w, d, y }: { m: THREE.Material; w: number; d: number; y: number }) {
  const n = Math.max(3, Math.round(w / 0.55));
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = -w / 2 + (i + 0.5) * (w / n);
    out.push(<Block key={`a${i}`} m={m} args={[0.3, 0.36, 0.3]} position={[t, y, d / 2 - 0.12]} />);
    out.push(<Block key={`b${i}`} m={m} args={[0.3, 0.36, 0.3]} position={[t, y, -d / 2 + 0.12]} />);
    out.push(<Block key={`c${i}`} m={m} args={[0.3, 0.36, 0.3]} position={[d / 2 - 0.12, y, t]} />);
    out.push(<Block key={`d${i}`} m={m} args={[0.3, 0.36, 0.3]} position={[-d / 2 + 0.12, y, t]} />);
  }
  return <>{out}</>;
}

function Flame({ position, intensity = 5, color = C.lantern, reducedMotion }: { position: [number, number, number]; intensity?: number; color?: THREE.Color; reducedMotion: boolean }) {
  const light = useRef<THREE.PointLight>(null);
  const flame = useRef<THREE.Mesh>(null);
  const seed = useMemo(() => Math.random() * 100, []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime + seed;
    const f = reducedMotion ? 1 : 0.82 + Math.sin(t * 9.1) * 0.08 + Math.sin(t * 23.7) * 0.06 + Math.sin(t * 3.3) * 0.05;
    if (light.current) light.current.intensity = intensity * f;
    if (flame.current) flame.current.scale.set(1, f * 1.1, 1);
  });
  return (
    <group position={position}>
      <mesh ref={flame} position={[0, 0.12, 0]}>
        <coneGeometry args={[0.09, 0.3, 6]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
      <mesh position={[0, -0.08, 0]} material-color="#2a1d14">
        <cylinderGeometry args={[0.05, 0.03, 0.25, 5]} />
      </mesh>
      <pointLight ref={light} color={color} intensity={intensity} distance={7} decay={1.8} />
      <Glow position={[0, 0.12, 0]} scale={0.9} color={color === C.ember ? "#ff6a3a" : "#ffb45a"} />
    </group>
  );
}

function Keep({ m, reducedMotion }: { m: Mats; reducedMotion: boolean }) {
  return (
    <group>
      <Block m={m.stone} args={[2.8, 5.4, 2.8]} position={[0, 2.7, 0]} />
      <Block m={m.stone} args={[3.1, 0.3, 3.1]} position={[0, 5.45, 0]} />
      <Merlons m={m.stone} w={3.1} d={3.1} y={5.78} />
      <mesh castShadow position={[0, 6.9, 0]} rotation={[0, Math.PI / 4, 0]} material={m.roof}>
        <coneGeometry args={[1.75, 2.2, 4]} />
      </mesh>
      {/* Spire banner */}
      <mesh position={[0, 8.4, 0]} material={m.wood}>
        <cylinderGeometry args={[0.03, 0.03, 1.4, 4]} />
      </mesh>
      <mesh position={[0.32, 8.75, 0]}>
        <planeGeometry args={[0.6, 0.38]} />
        <meshStandardMaterial color="#6e1f16" side={THREE.DoubleSide} emissive="#3a0e08" />
      </mesh>
      {/* Lit windows */}
      {[
        [0, 3.6, 1.41, 0],
        [0, 2.2, 1.41, 0],
        [1.41, 3.0, 0, Math.PI / 2],
        [-1.41, 4.2, 0, -Math.PI / 2],
      ].map(([x, y, z, ry], i) => (
        <group key={i}>
          <mesh position={[x, y, z]} rotation={[0, ry, 0]}>
            <planeGeometry args={[0.32, 0.6]} />
            <meshBasicMaterial color={C.lantern} toneMapped={false} />
          </mesh>
          <Glow position={[x * 1.05, y, z * 1.05]} scale={1.3} opacity={0.45} />
        </group>
      ))}
      <pointLight position={[0, 3.4, 2.4]} color={C.lantern} intensity={7} distance={10} decay={1.8} />
      <Block m={m.stoneDark} args={[1.8, 2.8, 1.7]} position={[-2.1, 1.4, 0.7]} />
      <mesh castShadow position={[-2.1, 3.25, 0.7]} material={m.roof}>
        <coneGeometry args={[1.35, 1.1, 4]} />
      </mesh>
      <Block m={m.stoneDark} args={[1.5, 2.3, 1.5]} position={[2, 1.15, -0.9]} />
      <mesh castShadow position={[2, 2.75, -0.9]} material={m.roof}>
        <coneGeometry args={[1.15, 0.9, 4]} />
      </mesh>
      <Flame position={[1.45, 2.1, 1.45]} reducedMotion={reducedMotion} intensity={3} />
    </group>
  );
}

function Walls({ m }: { m: Mats }) {
  const segs = useMemo(() => {
    const out: { pos: THREE.Vector3; len: number; rot: number }[] = [];
    for (let i = 0; i < GATES; i++) {
      const p0 = polar(GATE_R, gateAngle(i) + 0.2);
      const p1 = polar(GATE_R, gateAngle(i + 1) - 0.2);
      out.push({ pos: p0.clone().add(p1).multiplyScalar(0.5), len: p0.distanceTo(p1), rot: -Math.atan2(p1.z - p0.z, p1.x - p0.x) });
    }
    return out;
  }, []);
  return (
    <group>
      {segs.map((s, i) => (
        <group key={i} position={[s.pos.x, 1, s.pos.z]} rotation={[0, s.rot, 0]}>
          <Block m={m.stoneDark} args={[s.len, 2, 0.6]} />
          <Block m={m.stone} args={[s.len, 0.18, 0.75]} position={[0, 1.02, 0]} />
          {Array.from({ length: Math.floor(s.len / 0.62) }, (_, k) => (
            <Block key={k} m={m.stone} args={[0.32, 0.34, 0.66]} position={[-s.len / 2 + 0.33 + k * 0.62, 1.28, 0]} />
          ))}
        </group>
      ))}
    </group>
  );
}

function Gate({
  i,
  m,
  focus,
  fell,
  reducedMotion,
  onCommand,
  onHover,
}: {
  i: number;
  m: Mats;
  focus: boolean;
  fell: boolean | null;
  reducedMotion: boolean;
  onCommand?: (gate: number, delta: number) => void;
  onHover?: (gate: number | null) => void;
}) {
  const a = gateAngle(i);
  const p = polar(GATE_R, a);
  const banner = useRef<THREE.MeshStandardMaterial>(null);
  const ring = useRef<THREE.MeshBasicMaterial>(null);
  const [hot, setHot] = useState(false);
  const lit = focus || hot;
  useFrame(({ clock }, dt) => {
    const target = fell === true ? 3 : lit ? 1.8 : 0.25;
    if (banner.current) banner.current.emissiveIntensity += (target - banner.current.emissiveIntensity) * Math.min(1, dt * 3);
    if (ring.current) {
      const want = lit ? 0.55 + Math.sin(clock.elapsedTime * 3) * 0.15 : fell ? 0.5 : 0;
      ring.current.opacity += (want - ring.current.opacity) * Math.min(1, dt * 4);
    }
  });
  const color = fell === true ? C.ember : C.lantern;
  return (
    <group position={[p.x, 0, p.z]} rotation={[0, -a + Math.PI / 2, 0]}>
      {/* Invisible command target covering the gatehouse and its approach. */}
      {onCommand && (
        <mesh
          position={[0, 1.6, 1.4]}
          onClick={(e) => {
            e.stopPropagation();
            onCommand(i, 5);
          }}
          onContextMenu={(e) => {
            e.stopPropagation();
            e.nativeEvent.preventDefault();
            onCommand(i, -5);
          }}
          onPointerOver={(e) => {
            e.stopPropagation();
            document.body.style.cursor = "pointer";
            setHot(true);
            onHover?.(i);
          }}
          onPointerOut={() => {
            document.body.style.cursor = "";
            setHot(false);
            onHover?.(null);
          }}
        >
          <boxGeometry args={[3.2, 3.6, 3.4]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
      {[-1, 1].map((x) => (
        <group key={x} position={[x, 0, 0]}>
          <mesh castShadow receiveShadow position={[0, 1.65, 0]} material={m.stone}>
            <cylinderGeometry args={[0.52, 0.62, 3.3, 10]} />
          </mesh>
          <mesh castShadow position={[0, 3.6, 0]} material={m.roof}>
            <coneGeometry args={[0.7, 1.1, 10]} />
          </mesh>
          <Flame position={[x * 0.1, 2.4, 0.72]} reducedMotion={reducedMotion} intensity={focus ? 6 : 3.5} color={fell === true ? C.ember : C.lantern} />
        </group>
      ))}
      <Block m={m.stone} args={[1.6, 0.55, 0.8]} position={[0, 2.5, 0]} />
      <Merlons m={m.stone} w={1.6} d={0.8} y={2.95} />
      {/* Portcullis */}
      <mesh position={[0, 1.05, 0.32]}>
        <planeGeometry args={[1.2, 2.1]} />
        <meshStandardMaterial color={fell ? "#0d0907" : "#241910"} roughness={1} />
      </mesh>
      {Array.from({ length: 5 }, (_, k) => (
        <mesh key={k} position={[-0.48 + k * 0.24, fell ? 2.0 : 1.05, 0.36]}>
          <boxGeometry args={[0.04, 2.1, 0.04]} />
          <meshStandardMaterial color="#1a1a1c" metalness={0.6} roughness={0.5} />
        </mesh>
      ))}
      {/* Banner */}
      <mesh position={[0, 2.05, 0.44]}>
        <planeGeometry args={[0.55, 0.85]} />
        <meshStandardMaterial ref={banner} color={fell === true ? "#7b2516" : "#6e4a1c"} emissive={color} emissiveIntensity={0.25} side={THREE.DoubleSide} />
      </mesh>
      {/* Focus ring on the ground */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 2.2]}>
        <ringGeometry args={[1.1, 1.3, 40]} />
        <meshBasicMaterial ref={ring} color={fell ? C.ember : C.lantern} transparent opacity={0} toneMapped={false} />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------ atmosphere */

function CipherFog({ fog, reducedMotion }: { fog: number[]; reducedMotion: boolean }) {
  const tex = useMemo(() => softDot(), []);
  const PER = 70;
  const groups = useMemo(() => {
    const r = rng(5);
    return Array.from({ length: GATES }, (_, g) => {
      const a = gateAngle(g);
      const base = new Float32Array(PER * 3);
      const seed = new Float32Array(PER);
      for (let k = 0; k < PER; k++) {
        const rad = GATE_R - 0.5 + r() * 4.5;
        const aa = a + (r() - 0.5) * 1.1;
        base[k * 3] = Math.cos(aa) * rad;
        base[k * 3 + 1] = 0.2 + r() * 2.2;
        base[k * 3 + 2] = Math.sin(aa) * rad;
        seed[k] = r() * 100;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(base.slice(), 3));
      return { geo, base, seed };
    });
  }, []);
  const mats = useRef<(THREE.PointsMaterial | null)[]>([]);
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    groups.forEach((g, gi) => {
      const mm = mats.current[gi];
      if (mm) mm.opacity += (0.03 + 0.42 * (fog[gi] ?? 1) - mm.opacity) * Math.min(1, dt * 1.5);
      if (reducedMotion) return;
      const pos = g.geo.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < PER; k++) {
        const s = g.seed[k];
        pos.setXYZ(k, g.base[k * 3] + Math.sin(t * 0.15 + s) * 0.6, g.base[k * 3 + 1] + Math.sin(t * 0.3 + s * 2) * 0.15, g.base[k * 3 + 2] + Math.cos(t * 0.12 + s) * 0.6);
      }
      pos.needsUpdate = true;
    });
  });
  return (
    <>
      {groups.map((g, gi) => (
        <points key={gi} geometry={g.geo}>
          <pointsMaterial
            ref={(mm) => {
              mats.current[gi] = mm;
            }}
            map={tex}
            color={C.cipher}
            size={7}
            sizeAttenuation
            transparent
            opacity={0.45}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </points>
      ))}
    </>
  );
}

/** Rising embers around the keep; they swarm when a keep falls. */
function Embers({ phase, reducedMotion }: { phase: ScenePhase; reducedMotion: boolean }) {
  const N = 160;
  const tex = useMemo(() => softDot([[0, "rgba(255,220,160,1)"], [0.4, "rgba(255,140,60,0.5)"], [1, "rgba(255,80,20,0)"]]), []);
  const { geo, seeds } = useMemo(() => {
    const r = rng(41);
    const pos = new Float32Array(N * 3);
    const seeds = Array.from({ length: N }, () => ({ a: r() * Math.PI * 2, rad: 1 + r() * 9, sp: 0.3 + r() * 0.8, off: r() * 10 }));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    return { geo: g, seeds };
  }, []);
  const mat = useRef<THREE.PointsMaterial>(null);
  useFrame(({ clock }, dt) => {
    if (mat.current) mat.current.opacity += ((phase === "fell" ? 1 : 0.35) - mat.current.opacity) * Math.min(1, dt * 2);
    if (reducedMotion) return;
    const t = clock.elapsedTime;
    const p = geo.attributes.position as THREE.BufferAttribute;
    const boost = phase === "fell" ? 2.2 : 1;
    seeds.forEach((s, i) => {
      const life = (t * s.sp * boost + s.off) % 8;
      p.setXYZ(i, Math.cos(s.a + life * 0.2) * s.rad, 0.5 + life * 1.1, Math.sin(s.a + life * 0.2) * s.rad);
    });
    p.needsUpdate = true;
  });
  return (
    <points geometry={geo}>
      <pointsMaterial ref={mat} map={tex} size={0.35} sizeAttenuation transparent opacity={0.35} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </points>
  );
}

/* ------------------------------------------------------------------ army */

function soldierGeometry() {
  const body = new THREE.CylinderGeometry(0.09, 0.12, 0.34, 6);
  body.translate(0, 0.25, 0);
  const head = new THREE.SphereGeometry(0.075, 6, 5);
  head.translate(0, 0.49, 0);
  const helm = new THREE.ConeGeometry(0.085, 0.09, 6);
  helm.translate(0, 0.57, 0);
  const legs = new THREE.BoxGeometry(0.16, 0.12, 0.08);
  legs.translate(0, 0.06, 0);
  const shield = new THREE.BoxGeometry(0.2, 0.26, 0.03);
  shield.translate(-0.11, 0.27, 0.08);
  const spear = new THREE.CylinderGeometry(0.012, 0.012, 0.9, 4);
  spear.translate(0.12, 0.45, 0);
  const tip = new THREE.ConeGeometry(0.028, 0.09, 4);
  tip.translate(0.12, 0.94, 0);
  return mergeGeometries([body, head, helm, legs, shield, spear, tip])!;
}

function Army({ allocation, phase, gateFalls, reducedMotion }: Pick<SceneProps, "allocation" | "phase" | "gateFalls" | "reducedMotion">) {
  const MAX = 100;
  const mesh = useRef<THREE.InstancedMesh>(null);
  const progress = useRef(0);
  // Time-based tween: from where the army stands to where the phase sends it.
  const tween = useRef({ from: 0, to: 0, start: 0, dur: 1 });
  const lastPhase = useRef<ScenePhase | null>(null);
  const geo = useMemo(soldierGeometry, []);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const color = useMemo(() => new THREE.Color(), []);

  useFrame(({ clock }) => {
    const m = mesh.current;
    if (!m) return;
    const now = clock.elapsedTime;
    if (lastPhase.current !== phase) {
      lastPhase.current = phase;
      // March: ~3 s from muster to the gates. Fell: storm inside. Held: fall back.
      const to = phase === "marching" ? 1 : phase === "fell" ? 1.3 : phase === "held" ? 0.2 : 0;
      const dur = phase === "marching" ? 3 : phase === "fell" ? 1.6 : phase === "held" ? 1.8 : 1.2;
      tween.current = { from: progress.current, to, start: now, dur };
    }
    const tw = tween.current;
    const kt = reducedMotion ? 1 : Math.min(1, (now - tw.start) / tw.dur);
    const ease = kt < 0.5 ? 2 * kt * kt : 1 - Math.pow(-2 * kt + 2, 2) / 2;
    progress.current = tw.from + (tw.to - tw.from) * ease;
    // Once at the walls the assault surges back and forth until the verdict lands.
    const assault = phase === "marching" && kt >= 1 && !reducedMotion ? Math.sin(now * 3) * 0.04 : 0;

    let n = 0;
    for (let g = 0; g < GATES && n < MAX; g++) {
      const count = Math.min(allocation[g] ?? 0, MAX - n);
      const a = gateAngle(g);
      const won = gateFalls?.[g];
      const tangent = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
      for (let k = 0; k < count; k++, n++) {
        const row = Math.floor(k / 5);
        const col = (k % 5) - 2;
        let pr = progress.current + assault * (1 + (k % 3) * 0.3);
        if (phase === "fell" && won === false) pr = Math.min(pr, 0.9);
        const front = THREE.MathUtils.lerp(MUSTER_R, GATE_R + 1.3, Math.min(pr, 1)) - (pr > 1 ? (pr - 1) * 16 : 0);
        const radial = Math.max(front + row * 0.38, 1.6);
        const base = polar(radial, a, 0);
        const jitter = ((k * 37) % 7) / 40;
        const pos = base.addScaledVector(tangent, col * 0.32 + jitter);
        const ground = radial > 10.8 ? -2.4 + Math.max(0, 12.5 - radial) * 0.05 : 0;
        const marching = !reducedMotion && phase !== "idle";
        const bob = marching ? Math.abs(Math.sin(now * 8 + k * 0.7)) * 0.07 : 0;
        dummy.position.set(pos.x, ground + bob, pos.z);
        // Retreating soldiers turn their backs on the keep.
        const facing = phase === "held" && tw.to < tw.from && kt < 1 ? Math.PI : 0;
        dummy.rotation.set(0, -a - Math.PI / 2 + facing, marching ? Math.sin(now * 8 + k) * 0.06 : 0);
        dummy.scale.setScalar(1.6);
        dummy.updateMatrix();
        m.setMatrixAt(n, dummy.matrix);
        color.copy(phase === "fell" && won !== false ? C.ember : g % 2 ? C.parchment : C.steel);
        m.setColorAt(n, color);
      }
    }
    for (; n < MAX; n++) {
      dummy.position.set(0, -50, 0);
      dummy.updateMatrix();
      m.setMatrixAt(n, dummy.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh ref={mesh} args={[geo, undefined, MAX]} castShadow>
      <meshStandardMaterial roughness={0.6} metalness={0.25} />
    </instancedMesh>
  );
}

/* ------------------------------------------------------------------ camera */

function Rig({ reducedMotion, focusGate, phase }: { reducedMotion: boolean; focusGate: number | null; phase: ScenePhase }) {
  const { camera, size } = useThree();
  const angle = useRef(-Math.PI / 2 + 0.5);
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    if (size.width > 900) {
      const panel = Math.min(520, size.width * 0.4);
      cam.setViewOffset(size.width, size.height, panel / 2, 0, size.width, size.height);
    } else cam.clearViewOffset();
    cam.updateProjectionMatrix();
  }, [camera, size.width, size.height]);
  useFrame((_, dt) => {
    if (!reducedMotion) angle.current += dt * 0.025;
    const target = focusGate !== null ? gateAngle(focusGate) : angle.current;
    const cur = Math.atan2(camera.position.z, camera.position.x);
    const diff = Math.atan2(Math.sin(target - cur), Math.cos(target - cur));
    const a = reducedMotion ? target : cur + diff * Math.min(1, dt * (focusGate !== null ? 1.2 : 0.6));
    if (focusGate === null && !reducedMotion) angle.current = a;
    // Push in during battle so the march reads clearly; ease back out when calm.
    const battle = phase !== "idle";
    // Battle view: a touch closer and higher, so the whole approach from the muster
    // fields to the gates stays in frame.
    const wantR = focusGate !== null ? 22 : battle ? 25 : 28;
    const wantY = focusGate !== null ? 9.5 : battle ? 15 : 12.5;
    const curR = Math.hypot(camera.position.x, camera.position.z);
    const s = reducedMotion ? 1 : Math.min(1, dt * 1.4);
    const r = curR + (wantR - curR) * s;
    const y = camera.position.y + (wantY - camera.position.y) * s;
    camera.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
    camera.lookAt(0, 1.4, 0);
  });
  return null;
}

/* ------------------------------------------------------------------ scene */

function Scene(props: SceneProps) {
  const { scene } = useThree();
  const m = useMaterials();
  useEffect(() => {
    scene.fog = new THREE.FogExp2("#141a22", 0.016);
    scene.background = new THREE.Color("#0b0e13");
  }, [scene]);
  const fellOverall = props.phase === "fell";
  return (
    <>
      <Sky />
      <hemisphereLight args={["#8aa0c0", "#1c2018", 0.9]} />
      <directionalLight position={[-24, 30, -26]} intensity={2.1} color="#b9c8e0" castShadow shadow-mapSize={[2048, 2048]} shadow-camera-left={-16} shadow-camera-right={16} shadow-camera-top={16} shadow-camera-bottom={-16} shadow-bias={-0.0004} />
      <directionalLight position={[18, 5, 14]} intensity={0.55} color="#ff9a5a" />
      <Terrain m={m} />
      <Forest />
      <Keep m={m} reducedMotion={props.reducedMotion} />
      <Walls m={m} />
      {Array.from({ length: GATES }, (_, i) => (
        <Gate
          key={i}
          i={i}
          m={m}
          focus={props.focusGate === i}
          fell={props.gateFalls ? props.gateFalls[i] : fellOverall ? true : null}
          reducedMotion={props.reducedMotion}
          onCommand={props.onGateCommand}
          onHover={props.onGateHover}
        />
      ))}
      <Army allocation={props.allocation} phase={props.phase} gateFalls={props.gateFalls} reducedMotion={props.reducedMotion} />
      <CipherFog fog={props.fog} reducedMotion={props.reducedMotion} />
      <Embers phase={props.phase} reducedMotion={props.reducedMotion} />
      <Rig reducedMotion={props.reducedMotion} focusGate={props.focusGate} phase={props.phase} />
    </>
  );
}

export default function KeepScene(props: SceneProps) {
  return (
    <Canvas frameloop={props.paused ? "never" : "always"} shadows dpr={[1, 1.5]} camera={{ fov: 38, near: 0.1, far: 220, position: [0, 12, 28] }} gl={{ antialias: true, powerPreference: "high-performance" }}>
      <Scene {...props} />
    </Canvas>
  );
}
