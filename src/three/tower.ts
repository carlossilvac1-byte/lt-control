import * as THREE from 'three';
import type { Tower } from '../lib/ops';

/**
 * REPRESENTAÇÃO SIMPLIFICADA. Só vêm do projeto: altura útil, altura total, extensão, pernas e altura dos mastros.
 * Largura, treliça, mísulas, vão entre mastros e estais são ilustrativos e não servem como referência técnica.
 */
export type Part = 'Torre básica' | 'Extensão' | 'Perna' | 'Mastro' | 'Cabo';
export type Bar = { a: THREE.Vector3; b: THREE.Vector3; r: number; part: Part };
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const CORNERS = [[-1, 1], [1, 1], [1, -1], [-1, -1]];

export function towerBars(t: Pick<Tower, 'family' | 'height' | 'ext' | 'legs' | 'masts'>, total?: number | null): { bars: Bar[]; arm: { y: number; half: number }; top: number } | null {
  const bars: Bar[] = []; const bar = (a: THREE.Vector3, b: THREE.Vector3, r: number, part: Part) => bars.push({ a, b, r, part });
  if (t.family === 'guyed') {
    const [e, f] = [t.masts?.[0], t.masts?.[1]]; if (!e || !f) return null;
    const tops: THREE.Vector3[] = [];
    [[-1, e], [1, f]].forEach(([side, h]) => {
      const foot = V(side * 7, 0, 0), lean = 0.2; const top = V(side * (7 + h * Math.sin(lean)), h * Math.cos(lean), 0); tops.push(top);
      const n = Math.max(6, Math.round(h / 3)); const at = (k: number, i: number) => { const s = Math.min(1, k * 6, (1 - k) * 6) * 0.65; return foot.clone().lerp(top, k).add(V(CORNERS[i][0] * s, 0, CORNERS[i][1] * s)); };
      for (let k = 0; k < n; k++) for (let i = 0; i < 4; i++) { bar(at(k / n, i), at((k + 1) / n, i), 0.09, 'Mastro'); bar(at(k / n, i), at((k + 1) / n, (i + 1) % 4), 0.05, 'Mastro'); }
      for (const z of [-1, 1]) bar(top, V(side * (10 + h * 0.35), 0, z * h * 0.5), 0.05, 'Cabo');
    });
    const sag = (k: number) => tops[0].clone().lerp(tops[1], k).add(V(0, -4 * 3 * k * (1 - k), 0));
    for (let k = 0; k < 12; k++) bar(sag(k / 12), sag((k + 1) / 12), 0.06, 'Cabo');
    const y = sag(0.5).y; return { bars, arm: { y, half: 7 }, top: Math.max(tops[0].y, tops[1].y) };
  }
  const H = t.height; const legs = t.legs?.map((l) => l ?? 0); if (!H || !legs) return null;
  const legTop = Math.max(...legs), extTop = legTop + (t.ext ?? 0); if (extTop >= H) return null;
  const half = (y: number) => 1.1 + (H - y) * 0.085;
  const c = (y: number, i: number) => V(CORNERS[i][0] * half(y), y, CORNERS[i][1] * half(y));
  const body = (from: number, to: number, part: Part) => {
    if (to - from < 0.01) return; const n = Math.max(1, Math.round((to - from) / 4.5));
    for (let k = 0; k < n; k++) { const y0 = from + ((to - from) * k) / n, y1 = from + ((to - from) * (k + 1)) / n;
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; bar(c(y0, i), c(y1, i), 0.14, part); bar(c(y0, i), c(y1, j), 0.07, part); bar(c(y0, j), c(y1, i), 0.07, part); bar(c(y1, i), c(y1, j), 0.07, part); } }
  };
  legs.forEach((leg, i) => { const foot = legTop - leg; if (leg > 0) { bar(c(foot, i), c(legTop, i), 0.18, 'Perna'); for (const j of [(i + 1) % 4, (i + 3) % 4]) bar(c(foot, i), c(legTop, i).lerp(c(legTop, j), 0.5), 0.08, 'Perna'); } });
  for (let i = 0; i < 4; i++) bar(c(legTop, i), c(legTop, (i + 1) % 4), 0.08, 'Torre básica');
  body(legTop, extTop, 'Extensão'); body(extTop, H, 'Torre básica');
  const top = total && total > H ? total : H + 5, arm = 11;
  for (let i = 0; i < 4; i++) bar(c(H, i), V(CORNERS[i][0] * 0.3, top, 0), 0.1, 'Torre básica');
  for (const s of [-1, 1]) { const tip = V(s * arm, H, 0); for (const z of [-1.1, 1.1]) { bar(V(s * 1.1, H, z), tip, 0.11, 'Torre básica'); bar(V(s * 0.7, H + 2.6, z * 0.5), tip, 0.08, 'Torre básica'); } for (let k = 1; k < 5; k++) bar(V(s * (1.1 + k * 2), H, 0), V(s * (1.1 + k * 2), H + 2.6 * (1 - k / 5), 0), 0.05, 'Torre básica'); }
  return { bars, arm: { y: H, half: arm }, top };
}

const UP = V(0, 1, 0);
/** Um só objeto por torre: cada barra é uma instância com a cor da sua parte. */
export function towerMesh(bars: Bar[], color: (p: Part) => string) {
  const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1), new THREE.MeshStandardMaterial({ roughness: 0.65, metalness: 0.2 }), bars.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  bars.forEach(({ a, b, r, part }, i) => { const d = b.clone().sub(a), len = d.length() || 0.001; q.setFromUnitVectors(UP, d.divideScalar(len)); m.compose(a.clone().add(b).multiplyScalar(0.5), q, V(r, len, r)); mesh.setMatrixAt(i, m); mesh.setColorAt(i, col.set(color(part))); });
  mesh.userData.parts = bars.map((b) => b.part); mesh.computeBoundingSphere(); return mesh;
}
export function paint(mesh: THREE.InstancedMesh, color: (p: Part) => string) { const c = new THREE.Color(); (mesh.userData.parts as Part[]).forEach((p, i) => mesh.setColorAt(i, c.set(color(p)))); mesh.instanceColor!.needsUpdate = true; }
