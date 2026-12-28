import * as THREE from 'three';
import type { Location, Tower } from '../lib/ops';
import type { Point, YardVolume } from '../lib/twin';
import { Viewer, label } from './viewer';
import { paint, towerBars, towerMesh, type Part, type Shape } from './tower';

export function towerScene(el: HTMLElement) {
  const v = new Viewer(el); let mesh: THREE.InstancedMesh | null = null;
  return {
    dispose: () => v.dispose(),
    /** Devolve false quando a lista não traz as medidas necessárias para desenhar. */
    show(t: Tower, total: number | null | undefined, color: (p: Part) => string, shape?: Shape | null) {
      v.clear(); mesh = null; const built = towerBars(t, total, shape); if (!built) { v.draw(); return false; }
      mesh = towerMesh(built.bars, color); const grid = new THREE.GridHelper(Math.max(60, Math.ceil(built.top / 10) * 20), 12, '#b7c1cb', '#d3dae1'); v.root.add(grid, mesh);
      const x = Math.max(16, built.arm.half + 5); const ruler = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, 0, 0), new THREE.Vector3(x, t.height ?? built.top, 0)]), new THREE.LineBasicMaterial({ color: '#1a1f2e' })); v.root.add(ruler);
      if (t.height) { const l = label(`${t.height.toLocaleString('pt-BR')} m`, 2.4); l.position.set(x + 4, t.height / 2, 0); v.root.add(l); }
      v.fit(new THREE.Box3(new THREE.Vector3(-x, 0, -8), new THREE.Vector3(x, built.top, 8)), new THREE.Vector3(0.55, 0.12, 1)); return true;
    },
    recolor(color: (p: Part) => string) { if (mesh) { paint(mesh, color); v.draw(); } },
  };
}

export type LineItem = { t: Tower; p: Point; shape?: Shape | null; color: string; hidden: boolean };
const dot = () => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d')!; x.beginPath(); x.arc(32, 32, 30, 0, 7); x.fillStyle = '#fff'; x.fill(); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
/**
 * Linha inteira em escala real. Posição, cota e altura vêm da lista de construção; o terreno é só a faixa que liga as cotas das torres.
 * De longe, cada torre é um marcador na cor da situação. De perto, entra o modelo com as medidas dela, e só das torres próximas.
 */
export function lineScene(el: HTMLElement, cb: { pick: (id: string) => void; hover: (id: string | null, x: number, y: number) => void }) {
  const v = new Viewer(el, true); v.inset = () => (innerWidth >= 640 && el.clientWidth > 480 ? 262 : 0); v.controls.zoomToCursor = true; v.controls.maxDistance = 9e5; v.controls.minDistance = 25;
  let items: LineItem[] = [], at: THREE.Vector3[] = [], top: THREE.Vector3[] = []; let pins: THREE.Points | null = null, pinned: number[] = []; let index = new Map<string, number>();
  const near = new Map<number, { g: THREE.Group; mesh: THREE.InstancedMesh | null; arms: THREE.Vector3[] | null }>(); const ground = new THREE.Group(), models = new THREE.Group(), wires = new THREE.Group(); const tex = dot(); let timer = 0;
  const drop = (g: THREE.Object3D) => { g.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); for (const x of [m.material].flat()) { (x as THREE.SpriteMaterial | undefined)?.map?.dispose(); x?.dispose(); } }); g.removeFromParent(); };
  const heading = (i: number) => { const a = at[Math.max(0, i - 1)], b = at[Math.min(at.length - 1, i + 1)]; return new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize(); };
  const joined = (i: number) => i > 0 && items[i].t.lot === items[i - 1].t.lot;
  function model(i: number) {
    const { t, p, shape, color } = items[i], d = heading(i), g = new THREE.Group(); g.position.copy(at[i]); g.rotation.y = Math.atan2(d.x, d.z); models.add(g); const built = towerBars(t, p.total, shape); const n = label(t.number, 7); n.position.set(0, (built?.top ?? 20) + 8, 0); g.add(n);
    if (!built) return { g, mesh: null, arms: null }; const mesh = towerMesh(built.bars, () => color); mesh.userData.pick = t.id; g.add(mesh); g.updateMatrixWorld(true);
    return { g, mesh, arms: [-1, 0, 1].map((k) => g.localToWorld(new THREE.Vector3(k * built.arm.half * 0.85, built.arm.y - 5, 0))) };
  }
  /** Mantém modelos só ao redor do ponto observado. */
  function detail() {
    timer = 0; const c = v.controls.target, far = v.camera.position.distanceTo(c); const want = new Set(far > 7000 ? [] : at.map((p, i) => [i, p.distanceTo(c)] as const).filter(([i, d]) => !items[i].hidden && d < Math.max(1500, far * 1.8)).sort((a, b) => a[1] - b[1]).slice(0, 26).map(([i]) => i));
    let changed = false; near.forEach((x, i) => { if (!want.has(i)) { drop(x.g); near.delete(i); changed = true; } }); want.forEach((i) => { if (!near.has(i)) { near.set(i, model(i)); changed = true; } });
    if (!changed) return; [...wires.children].forEach(drop); const pts: THREE.Vector3[] = [];
    near.forEach((B, i) => { const A = joined(i) ? near.get(i - 1) : null; if (!A?.arms || !B.arms) return; for (let k = 0; k < 3; k++) { const sag = A.arms[k].distanceTo(B.arms[k]) * 0.025; let last = A.arms[k]; for (let s = 1; s <= 16; s++) { const f = s / 16, q = A.arms[k].clone().lerp(B.arms[k], f); q.y -= 4 * sag * f * (1 - f); pts.push(last, q); last = q; } } });
    if (pts.length) wires.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#64748b' }))); v.draw();
  }
  const later = () => { if (!timer) timer = window.setTimeout(detail, 140); }; v.controls.addEventListener('change', later);
  const closest = (x: number, y: number) => { let best = 13, id = -1; for (const i of pinned) { const s = v.screen(top[i]); if (!s) continue; const d = Math.hypot(s[0] - x, s[1] - y); if (d < best) { best = d; id = i; } } return id; };
  v.pickAt = (x, y) => { const i = closest(x, y); if (i >= 0) cb.pick(items[i].t.id); return i >= 0; }; v.onPick = (o) => { if (o) cb.pick(o.userData.pick); }; v.onHover = (x, y) => { const i = closest(x, y); cb.hover(i >= 0 ? items[i].t.id : null, x, y); };
  function markers() {
    if (pins) drop(pins); pinned = items.flatMap((x, i) => (x.hidden ? [] : [i])); const c = new THREE.Color(); const g = new THREE.BufferGeometry().setFromPoints(pinned.map((i) => top[i])); g.setAttribute('color', new THREE.Float32BufferAttribute(pinned.flatMap((i) => c.set(items[i].color).toArray()), 3));
    pins = new THREE.Points(g, new THREE.PointsMaterial({ size: 11, sizeAttenuation: false, map: tex.clone(), alphaTest: 0.05, transparent: true, vertexColors: true, depthTest: false, depthWrite: false })); pins.renderOrder = 4; pins.frustumCulled = false; v.root.add(pins);
  }
  function terrain() {
    [...ground.children].forEach(drop); const off = [-1500, -900, -450, 0, 450, 900, 1500], pos: number[] = [], col: number[] = [], idx: number[] = [], line: THREE.Vector3[] = [], axis: THREE.Vector3[] = []; const lo = Math.min(...at.map((p) => p.y)), hi = Math.max(...at.map((p) => p.y)), A = new THREE.Color('#c9d6bd'), B = new THREE.Color('#e6dcc2'), c = new THREE.Color();
    at.forEach((p, i) => { const d = heading(i); off.forEach((o, k) => { const q = new THREE.Vector3(p.x - d.z * o, p.y - 0.3, p.z + d.x * o); pos.push(q.x, q.y, q.z); c.copy(A).lerp(B, hi > lo ? (p.y - lo) / (hi - lo) : 0); col.push(c.r, c.g, c.b); if (joined(i) && k < 6) { const a = (i - 1) * 7 + k, b = i * 7 + k; idx.push(a, b, a + 1, b, b + 1, a + 1); } if (k === 0 || k === 6) line.push(q); }); if (joined(i)) axis.push(at[i - 1].clone().setY(at[i - 1].y + 0.4), p.clone().setY(p.y + 0.4)); });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
    ground.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })), new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(line), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55 })), new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(axis), new THREE.LineBasicMaterial({ color: '#475569' })));
  }
  const box = (ids: number[]) => { const b = new THREE.Box3(); ids.forEach((i) => b.expandByPoint(at[i])); b.max.y += 60; return b; };
  return {
    dispose: () => { clearTimeout(timer); tex.dispose(); v.dispose(); },
    show(list: LineItem[]) {
      near.forEach((x) => drop(x.g)); near.clear(); [...wires.children].forEach(drop); items = list; index = new Map(list.map((x, i) => [x.t.id, i])); if (!list.length) { v.draw(); return; }
      const ox = (Math.min(...list.map((x) => x.p.x!)) + Math.max(...list.map((x) => x.p.x!))) / 2, oy = (Math.min(...list.map((x) => x.p.y!)) + Math.max(...list.map((x) => x.p.y!))) / 2; const known = list.map((x) => x.p.z).filter((z): z is number => z != null), oz = known.length ? Math.min(...known) : 0; let last = known[0] ?? 0;
      at = list.map(({ p }) => { last = p.z ?? last; return new THREE.Vector3(p.x! - ox, last - oz, -(p.y! - oy)); }); top = list.map((x, i) => at[i].clone().setY(at[i].y + (x.p.total ?? x.t.height ?? 30) + 14));
      v.root.add(ground, models, wires); terrain(); markers(); this.overview();
    },
    recolor(color: (id: string) => { color: string; hidden: boolean }) {
      let moved = false; items.forEach((x, i) => { const c = color(x.t.id); if (c.hidden !== x.hidden) moved = true; x.color = c.color; x.hidden = c.hidden; const m = near.get(i)?.mesh; if (m) paint(m, () => c.color); }); if (items.length) markers(); if (moved) detail(); v.draw();
    },
    overview() { if (at.length) v.fit(box(at.map((_, i) => i)), new THREE.Vector3(0.12, 1, 0.75)); },
    range(ids: string[]) { const l = ids.flatMap((x) => index.get(x) ?? []); if (l.length) v.fit(box(l), new THREE.Vector3(0.25, 0.6, 1)); },
    go(id: string) { const i = index.get(id); if (i === undefined) return; const d = heading(i); v.fit(new THREE.Box3().setFromCenterAndSize(at[i].clone().setY(at[i].y + 26), new THREE.Vector3(90, 60, 90)), new THREE.Vector3(d.z * 0.9 - d.x * 0.5, 0.3, -d.x * 0.9 - d.z * 0.5)); },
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
