import * as THREE from 'three';
import type { Tower } from '../lib/ops';

/** Medidas do desenho da fábrica por tipo, em metros. Autoportante: abertura na base, largura na mísula e envergadura. Estaiada: distância entre bases, entre topos e do eixo ao estai. */
export type Shape = { base_m?: number; waist_m?: number; arm_m?: number; guy_m?: number };
export const SHAPE_FIELDS = { self_supporting: [['base_m', 'Abertura entre os pés (m)'], ['waist_m', 'Largura do corpo na mísula (m)'], ['arm_m', 'Envergadura entre as pontas (m)']], guyed: [['base_m', 'Distância entre as bases dos mastros (m)'], ['arm_m', 'Distância entre os topos (m)'], ['guy_m', 'Distância do eixo ao estai (m)']] } as const;
/** Só deixa de ser ilustrativa quando todas as medidas do tipo foram informadas. */
export const measured = (family: string, s: Shape | null | undefined) => Boolean(s && (SHAPE_FIELDS[family === 'guyed' ? 'guyed' : 'self_supporting'] as readonly (readonly [keyof Shape, string])[]).every(([k]) => s[k]));

/**
 * REPRESENTAÇÃO SIMPLIFICADA. Só vêm do projeto: altura útil, altura total, extensão, pernas e altura dos mastros.
 * Largura, mísulas, vão entre mastros e estais vêm das medidas do tipo, quando informadas; sem elas são ilustrativos. A treliça é sempre ilustrativa.
 */
export type Part = 'Torre básica' | 'Extensão' | 'Perna' | 'Mastro' | 'Cabo';
export type Bar = { a: THREE.Vector3; b: THREE.Vector3; r: number; part: Part };
/* Seções da torre que faltam viram contorno. Na estaiada, o mastro só acende com todas as partes dele. "*" é a torre sem nada disponível. */
const STAGE: Record<Part, string[]> = { 'Torre básica': ['base'], 'Extensão': ['extension'], Perna: ['leg'], Mastro: ['base', 'extension', 'mast', 'pin'], Cabo: [] };
export const missingParts = (ghost: string) => { const lost = ghost.split(','); return (p: Part) => ghost === '*' || STAGE[p].some((s) => lost.includes(s)); };
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const CORNERS = [[-1, 1], [1, 1], [1, -1], [-1, -1]];

export function towerBars(t: Pick<Tower, 'family' | 'height' | 'ext' | 'legs' | 'masts'>, total?: number | null, shape?: Shape | null): { bars: Bar[]; arm: { y: number; half: number }; top: number } | null {
  const bars: Bar[] = []; const bar = (a: THREE.Vector3, b: THREE.Vector3, r: number, part: Part) => bars.push({ a, b, r, part });
  if (t.family === 'guyed') {
    const [e, f] = [t.masts?.[0], t.masts?.[1]]; if (!e || !f) return null;
    const tops: THREE.Vector3[] = [];
    [[-1, e], [1, f]].forEach(([side, h]) => {
      const x0 = (shape?.base_m ?? 14) / 2, dx = shape?.arm_m ? Math.min(Math.abs(shape.arm_m / 2 - x0), h * 0.8) * Math.sign(shape.arm_m / 2 - x0) : h * Math.sin(0.2); const foot = V(side * x0, 0, 0); const top = V(side * (x0 + dx), Math.sqrt(h * h - dx * dx), 0); tops.push(top);
      const n = Math.max(6, Math.round(h / 3)); const at = (k: number, i: number) => { const s = Math.min(1, k * 6, (1 - k) * 6) * 0.65; return foot.clone().lerp(top, k).add(V(CORNERS[i][0] * s, 0, CORNERS[i][1] * s)); };
      for (let k = 0; k < n; k++) for (let i = 0; i < 4; i++) { bar(at(k / n, i), at((k + 1) / n, i), 0.09, 'Mastro'); bar(at(k / n, i), at((k + 1) / n, (i + 1) % 4), 0.05, 'Mastro'); }
      for (const z of [-1, 1]) bar(top, V(side * (shape?.guy_m ?? 10 + h * 0.35), 0, z * h * 0.5), 0.05, 'Cabo');
    });
    const sag = (k: number) => tops[0].clone().lerp(tops[1], k).add(V(0, -4 * 3 * k * (1 - k), 0));
    for (let k = 0; k < 12; k++) bar(sag(k / 12), sag((k + 1) / 12), 0.06, 'Cabo');
    const y = sag(0.5).y; return { bars, arm: { y, half: 7 }, top: Math.max(tops[0].y, tops[1].y) };
  }
  const useful = t.height; const legs = t.legs?.map((l) => l ?? 0); if (!useful || !legs) return null;
  const legTop = Math.max(...legs), extTop = legTop + (t.ext ?? 0); if (extTop > (total ?? useful + 30)) return null;
  /* Em alguns tipos a altura útil termina no topo da extensão: a mísula fica nesse nível e a torre básica é o que vem acima. */
  const H = Math.max(useful, extTop);
  const waist = (shape?.waist_m ?? 2.2) / 2, slope = shape?.base_m ? Math.max(0, shape.base_m / 2 - waist) / H : 0.085; const half = (y: number) => waist + (H - y) * slope;
  const c = (y: number, i: number) => V(CORNERS[i][0] * half(y), y, CORNERS[i][1] * half(y));
  const body = (from: number, to: number, part: Part) => {
    if (to - from < 0.01) return; const n = Math.max(1, Math.round((to - from) / 4.5));
    for (let k = 0; k < n; k++) { const y0 = from + ((to - from) * k) / n, y1 = from + ((to - from) * (k + 1)) / n;
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; bar(c(y0, i), c(y1, i), 0.14, part); bar(c(y0, i), c(y1, j), 0.07, part); bar(c(y0, j), c(y1, i), 0.07, part); bar(c(y1, i), c(y1, j), 0.07, part); } }
  };
  legs.forEach((leg, i) => { const foot = legTop - leg; if (leg > 0) { bar(c(foot, i), c(legTop, i), 0.18, 'Perna'); for (const j of [(i + 1) % 4, (i + 3) % 4]) bar(c(foot, i), c(legTop, i).lerp(c(legTop, j), 0.5), 0.08, 'Perna'); } });
  for (let i = 0; i < 4; i++) bar(c(legTop, i), c(legTop, (i + 1) % 4), 0.08, 'Torre básica');
  body(legTop, extTop, 'Extensão'); body(extTop, H, 'Torre básica');
  const top = total && total > H ? total : H + 5, arm = Math.max(waist + 2, (shape?.arm_m ?? 22) / 2), step = (arm - waist) / 5;
  for (let i = 0; i < 4; i++) bar(c(H, i), V(CORNERS[i][0] * 0.3, top, 0), 0.1, 'Torre básica');
  for (const s of [-1, 1]) { const tip = V(s * arm, H, 0); for (const z of [-1.1, 1.1]) { bar(V(s * waist, H, z), tip, 0.11, 'Torre básica'); bar(V(s * waist * 0.65, H + 2.6, z * 0.5), tip, 0.08, 'Torre básica'); } for (let k = 1; k < 5; k++) bar(V(s * (waist + k * step), H, 0), V(s * (waist + k * step), H + 2.6 * (1 - k / 5), 0), 0.05, 'Torre básica'); }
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
