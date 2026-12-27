import * as THREE from 'three';
import type { Location, Tower } from '../lib/ops';
import type { Point, YardVolume } from '../lib/twin';
import { Viewer, label } from './viewer';
import { paint, towerBars, towerMesh, type Part } from './tower';

export function towerScene(el: HTMLElement) {
  const v = new Viewer(el); let mesh: THREE.InstancedMesh | null = null;
  return {
    dispose: () => v.dispose(),
    /** Devolve false quando a lista não traz as medidas necessárias para desenhar. */
    show(t: Tower, total: number | null | undefined, color: (p: Part) => string) {
      v.clear(); mesh = null; const built = towerBars(t, total); if (!built) { v.draw(); return false; }
      mesh = towerMesh(built.bars, color); const grid = new THREE.GridHelper(Math.max(60, Math.ceil(built.top / 10) * 20), 12, '#b7c1cb', '#d3dae1'); v.root.add(grid, mesh);
      const x = Math.max(16, built.arm.half + 5); const ruler = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, 0, 0), new THREE.Vector3(x, t.height ?? built.top, 0)]), new THREE.LineBasicMaterial({ color: '#1a1f2e' })); v.root.add(ruler);
      if (t.height) { const l = label(`${t.height.toLocaleString('pt-BR')} m`, 2.4); l.position.set(x + 4, t.height / 2, 0); v.root.add(l); }
      v.fit(new THREE.Box3(new THREE.Vector3(-x, 0, -8), new THREE.Vector3(x, built.top, 8)), new THREE.Vector3(0.55, 0.12, 1)); return true;
    },
    recolor(color: (p: Part) => string) { if (mesh) { paint(mesh, color); v.draw(); } },
  };
}

/** Trecho da linha em escala real: posição, cota e altura vêm da lista de construção. Não há terreno: só a cota de cada torre. */
export function stretchScene(el: HTMLElement, onPick: (id: string) => void) {
  const v = new Viewer(el); const meshes = new Map<string, THREE.InstancedMesh>();
  v.onPick = (o) => { if (o) onPick(o.userData.pick); };
  return {
    dispose: () => v.dispose(),
    show(items: { t: Tower; p: Point; color: string }[]) {
      v.clear(); meshes.clear(); if (!items.length) { v.draw(); return; }
      const ox = items[0].p.x!, oy = items[0].p.y!, oz = Math.min(...items.map((i) => i.p.z ?? 0));
      const at = items.map(({ p }) => new THREE.Vector3(p.x! - ox, (p.z ?? oz) - oz, -(p.y! - oy)));
      const arms: (THREE.Vector3[] | null)[] = items.map(({ t, p, color }, i) => {
        const a = at[Math.max(0, i - 1)], b = at[Math.min(at.length - 1, i + 1)], angle = Math.atan2(b.x - a.x, b.z - a.z); const built = towerBars(t, p.total); const g = new THREE.Group(); g.position.copy(at[i]); g.rotation.y = angle; v.root.add(g);
        const n = label(t.number, 9); n.position.set(0, (built?.top ?? 20) + 9, 0); g.add(n); if (!built) return null;
        const m = towerMesh(built.bars, () => color); m.userData.pick = t.id; meshes.set(t.id, m); g.add(m); g.updateMatrixWorld(true);
        return [-1, 0, 1].map((k) => g.localToWorld(new THREE.Vector3(k * built.arm.half * 0.85, built.arm.y - 5, 0)));
      });
      const wire = new THREE.LineBasicMaterial({ color: '#64748b' }), pts: THREE.Vector3[] = [];
      for (let i = 1; i < items.length; i++) { const A = arms[i - 1], B = arms[i]; if (!A || !B) continue; for (let k = 0; k < 3; k++) { const span = A[k].distanceTo(B[k]), sag = span * 0.025; let last = A[k]; for (let s = 1; s <= 16; s++) { const f = s / 16, q = A[k].clone().lerp(B[k], f); q.y -= 4 * sag * f * (1 - f); pts.push(last, q); last = q; } } }
      if (pts.length) v.root.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), wire));
      v.root.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(at), new THREE.LineDashedMaterial({ color: '#8b7355' })));
      const near = new THREE.Box3().setFromCenterAndSize(at[0].clone().add(new THREE.Vector3(0, 22, 0)), new THREE.Vector3(70, 50, 70)); const d = at.length > 1 ? at[0].clone().sub(at[1]).setY(0).normalize() : new THREE.Vector3(1, 0, 0);
      v.fit(near, new THREE.Vector3(d.x - d.z * 0.45, 0.22, d.z + d.x * 0.45));
    },
    recolor(color: (id: string) => string) { meshes.forEach((m, id) => paint(m, () => color(id))); v.draw(); },
  };
}

/** O retângulo de cada local vem do cadastro. Volumes de um mesmo local são distribuídos lado a lado e empilhados para caber. */
export function yardScene(el: HTMLElement, onPick: (id: string | null) => void) {
  const v = new Viewer(el); let ids: string[] = []; let mesh: THREE.InstancedMesh | null = null; const spots: THREE.Vector3[] = []; const mark = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: '#1a1f2e', depthTest: false })); const sizes: THREE.Vector3[] = []; let framed = '';
  v.onPick = (o, i) => onPick(o && i != null ? ids[i] : null);
  return {
    dispose: () => v.dispose(),
    show(places: { l: Location; name: string; depth: number }[], volumes: (YardVolume & { place: string })[], color: (x: YardVolume) => string) {
      v.root.remove(mark); v.clear(); ids = []; spots.length = 0; sizes.length = 0; mesh = null; const box = new THREE.Box3();
      const area = (l: Location) => ({ x: l.pos_x_m!, y: l.pos_y_m!, len: l.length_m!, wid: l.width_m! });
      for (const { l, depth, name } of places) {
        const a = area(l); const y = 0.04 * depth; const g = new THREE.Mesh(new THREE.PlaneGeometry(a.len, a.wid), new THREE.MeshStandardMaterial({ color: ['#cfd8e0', '#dfe6ec', '#f1f5f8'][Math.min(depth, 2)], roughness: 1 })); g.rotation.x = -Math.PI / 2; g.position.set(a.x + a.len / 2, y, -(a.y + a.wid / 2)); v.root.add(g);
        const e = new THREE.LineSegments(new THREE.EdgesGeometry(g.geometry), new THREE.LineBasicMaterial({ color: '#64748b' })); e.rotation.copy(g.rotation); e.position.copy(g.position).y += 0.02; v.root.add(e);
        const n = label(name, Math.max(1, Math.min(3, Math.min(a.len, a.wid) / 3))); n.position.set(a.x + a.len / 2, 0.8, -a.y + 1.2); v.root.add(n); box.expandByObject(g);
      }
      if (volumes.length) {
        mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.75 }), volumes.length); mesh.userData.pick = 'volume'; const m = new THREE.Matrix4(), c = new THREE.Color(); let i = 0;
        for (const { l, depth } of places) {
          const list = volumes.filter((x) => x.place === l.id); if (!list.length) continue; const a = area(l), long = a.len >= a.wid, L = long ? a.len : a.wid, W = long ? a.wid : a.len; const h = 0.6;
          const size = Math.min(Math.max(...list.map((x) => (x.length ?? 3000) / 1000)), L - 0.2 > 0.5 ? L - 0.2 : L); const cols = Math.max(1, Math.floor(L / (size + 0.3))), wide = Math.min(0.8, W * 0.9), rows = Math.max(1, Math.floor(W / (wide + 0.3)));
          list.forEach((x, k) => {
            const layer = Math.floor(k / (cols * rows)), r = k % (cols * rows), col = r % cols, row = Math.floor(r / cols); const own = Math.min((x.length ?? 3000) / 1000, size); const u = ((col + 0.5) * L) / cols, w = ((row + 0.5) * W) / rows;
            const p = new THREE.Vector3(a.x + (long ? u : w), 0.04 * depth + 0.05 + h / 2 + layer * (h + 0.06), -(a.y + (long ? w : u))); const s = new THREE.Vector3(long ? own : wide, h, long ? wide : own);
            m.compose(p, new THREE.Quaternion(), s); mesh!.setMatrixAt(i, m); mesh!.setColorAt(i, c.set(color(x))); ids.push(x.id); spots.push(p); sizes.push(s); i++;
          });
        }
        mesh.count = i; mesh.computeBoundingSphere(); v.root.add(mesh);
      }
      const key = places.map((p) => p.l.id).join(); if (key !== framed && !box.isEmpty()) { framed = key; box.max.y += 2; v.fit(box, new THREE.Vector3(0.35, 0.75, 1)); } v.draw();
    },
    select(id: string | null, go: boolean) {
      v.root.remove(mark); const i = id ? ids.indexOf(id) : -1; if (i >= 0) { mark.position.copy(spots[i]); mark.scale.copy(sizes[i]).addScalar(0.12); mark.renderOrder = 6; v.root.add(mark); if (go) v.fit(new THREE.Box3().setFromCenterAndSize(spots[i], new THREE.Vector3(24, 3, 24)), new THREE.Vector3(0.35, 0.75, 1)); } v.draw();
    },
  };
}
