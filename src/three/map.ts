import { Map as MapGL, NavigationControl, ScaleControl, AttributionControl, MercatorCoordinate, LngLatBounds, setWorkerUrl, type CustomLayerInterface, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import worker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as THREE from 'three';
import type { Tower } from '../lib/ops';
import { towerBars, towerMesh, type Part, type Shape } from './tower';

setWorkerUrl(new URL(worker, document.baseURI).href);
export type MapItem = { t: Tower; lng: number; lat: number; z: number | null; total: number | null; shape?: Shape | null } & Look;
/** pct: material disponível, de 0 a 1. ghost: etapas que ainda faltam, desenhadas como contorno. */
export type Look = { color: string; hidden: boolean; rank: number; pct: number; ghost: string };
export type Layers = { pillars: boolean; wires: boolean; names: boolean; light: boolean; /** Exagero do relevo, de 1 a 3. */ relief: number; /** Tamanho das torres: 0 é automático pela distância. */ size: number };
export type TourStep = { id: string; done: number } | null;
export type MapEvents = { pick: (id: string) => void; hover: (id: string | null, x: number, y: number) => void; imagery: (ok: boolean) => void; tour: (s: TourStep) => void };

/** Fundo único: imagem de satélite sobre o relevo real, com nomes de cidades e rios. */
const STYLE: StyleSpecification = {
  version: 8,
  sources: {
    sat: { type: 'raster', tileSize: 256, maxzoom: 17, tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], attribution: 'Imagens © Esri, Maxar, Earthstar Geographics' },
    names: { type: 'raster', tileSize: 256, maxzoom: 15, tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'] },
    dem: { type: 'raster-dem', encoding: 'terrarium', tileSize: 256, maxzoom: 13, tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], attribution: 'Relevo: Terrain Tiles (Mapzen, SRTM)' },
    line: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }, towers: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
  layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#1c2433' } }, { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-saturation': -0.12, 'raster-brightness-max': 0.62, 'raster-contrast': 0.08, 'raster-fade-duration': 150 } }, { id: 'names', type: 'raster', source: 'names', paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.9, 14, 0] } },
    { id: 'line-edge', type: 'line', source: 'line', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#7dd3fc', 'line-blur': 3, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 5, 12, 8, 15, 4], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.35, 13, 0.3, 15, 0] } },
    { id: 'line-core', type: 'line', source: 'line', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#e0f2fe', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.2, 12, 1.8, 15, 1], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0.85, 15, 0.2] } },
    { id: 'chosen', type: 'circle', source: 'towers', filter: ['==', ['get', 'id'], ''], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 14, 17.5, 34], 'circle-color': 'transparent', 'circle-stroke-color': '#fde68a', 'circle-stroke-width': 3.5, 'circle-pitch-alignment': 'map' } },
    { id: 'towers', type: 'circle', source: 'towers', layout: { 'circle-sort-key': ['get', 'rank'] }, paint: { 'circle-color': ['get', 'color'], 'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 1.6, 10, 3, 13, 5, 15, 3, 16, 0], 'circle-stroke-color': '#0b1020', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 0, 11, 1], 'circle-pitch-alignment': 'map' } }],
  terrain: { source: 'dem', exaggeration: 1 },
  sky: { 'sky-color': '#0a1022', 'horizon-color': '#2b3350', 'fog-color': '#151b2c', 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75 },
};
const NEAR_ZOOM = 12.4, MAX_MODELS = 60;

/**
 * Linha inteira em um só ambiente. De longe, cada torre é um pilar na cor da situação, com a altura proporcional ao material disponível;
 * ao aproximar, entra o modelo com as medidas dela, na posição e na cota reais do terreno, com as seções que faltam em contorno.
 */
export function mapScene(el: HTMLElement, list: MapItem[], cb: MapEvents) {
  const items = list.map((x) => ({ ...x })), index = new Map(items.map((x, i) => [x.t.id, i])); const bounds = new LngLatBounds(); items.forEach((x) => bounds.extend([x.lng, x.lat]));
  const inset = () => (innerWidth >= 640 && el.clientWidth > 480 ? { left: el.clientWidth > 900 ? 260 : 50, right: 60, top: 150, bottom: 130 } : { left: 20, right: 20, top: 190, bottom: 130 });
  const map = new MapGL({ container: el, style: STYLE, bounds, fitBoundsOptions: { padding: inset(), pitch: 55 }, maxPitch: 78, pixelRatio: Math.min(devicePixelRatio, 1.5), minZoom: 3.5, maxZoom: 18.5, attributionControl: false, canvasContextAttributes: { antialias: true, powerPreference: 'high-performance' }, locale: { 'NavigationControl.ZoomIn': 'Aproximar', 'NavigationControl.ZoomOut': 'Afastar', 'NavigationControl.ResetBearing': 'Arraste para girar e inclinar; clique para voltar ao norte' } });
  map.addControl(new NavigationControl({ visualizePitch: true }), 'bottom-right'); map.addControl(new ScaleControl({ maxWidth: 90 }), 'bottom-left'); map.addControl(new AttributionControl({ compact: true }), 'bottom-left'); /* O crédito das imagens começa recolhido no botão de informação. */ const fold = () => { const a = el.querySelector('.maplibregl-ctrl-attrib'); a?.classList.remove('maplibregl-compact-show'); a?.removeAttribute('open'); }; map.once('load', fold); map.once('idle', fold);
  const names = document.createElement('div'); names.className = 'tower-names'; el.append(names);

  // -------------------------------------------------- modelos próximos
  type Near = { g: THREE.Group; skin: string; arm: { y: number; half: number } | null; top: number; base: THREE.Vector3 };
  const scene = new THREE.Scene(), camera = new THREE.Camera(), wires = new THREE.Group(), near = new Map<number, Near>(); const sun = new THREE.DirectionalLight('#ffffff', 2.4); sun.position.set(-60, 120, 80); scene.add(new THREE.HemisphereLight('#ffffff', '#7d8a72', 2.1), sun, wires);
  const show: Layers = { pillars: true, wires: true, names: true, light: false, relief: 1, size: 0 }; let renderer: THREE.WebGLRenderer | null = null, origin: MercatorCoordinate | null = null, unit = 1, home = -1, scale = 1, matrix: THREE.Matrix4 | null = null, gone = false, chosen: string | null = null;
  const free = (o: THREE.Object3D) => { o.traverse((x) => { const m = x as THREE.Mesh; m.geometry?.dispose(); for (const y of [m.material].flat()) y?.dispose(); }); o.removeFromParent(); };
  const spot = (i: number) => { const m = MercatorCoordinate.fromLngLat([items[i].lng, items[i].lat]); return new THREE.Vector3((m.x - origin!.x) / unit, map.queryTerrainElevation([items[i].lng, items[i].lat]) ?? (items[i].z ?? 0) * show.relief, (m.y - origin!.y) / unit); };
  const flat = (i: number) => { const m = MercatorCoordinate.fromLngLat([items[i].lng, items[i].lat]); return new THREE.Vector2(m.x, m.y); };
  const joined = (i: number) => i > 0 && i < items.length && items[i].t.lot === items[i - 1].t.lot;
  const heading = (i: number) => { const a = flat(joined(i) ? i - 1 : i), b = flat(joined(i + 1) ? i + 1 : i); return Math.atan2(b.x - a.x, b.y - a.y); };
  // -------------------------------------------------- pilares de disponibilidade: uma chamada de desenho para a linha inteira
  const mid = MercatorCoordinate.fromLngLat(items.length ? bounds.getCenter() : [0, 0]), midUnit = mid.meterInMercatorCoordinateUnits(); const spots = items.map((x) => { const m = MercatorCoordinate.fromLngLat([x.lng, x.lat]); return { x: (m.x - mid.x) / midUnit, z: (m.y - mid.y) / midUnit, y: x.z ?? 0 }; }); const tops = new Float32Array(items.length);
  const beam = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0); { const p = beam.attributes.position, c = new Float32Array(p.count * 4); for (let i = 0; i < p.count; i++) c.set([1, 1, 1, p.getY(i) > 0.5 ? 0.45 : 1], i * 4); beam.setAttribute('color', new THREE.BufferAttribute(c, 4)); }
  const pillars = new THREE.InstancedMesh(beam, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }), Math.max(1, items.length)); pillars.frustumCulled = false;
  /* Halo em volta do pilar: mesma instância, mais larga e bem mais fraca. Somar a luz dá o brilho sobre o fundo escuro. */
  const halo = new THREE.InstancedMesh(beam, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), Math.max(1, items.length)); halo.frustumCulled = false; const far = new THREE.Scene(); far.add(halo, pillars); let farMatrix: THREE.Matrix4 | null = null;
  const settle = () => items.forEach((x, i) => { spots[i].y = map.queryTerrainElevation([x.lng, x.lat]) ?? (x.z ?? 0) * show.relief; });
  function raise() {
    const z = map.getZoom(), mpp = (40075016.7 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / (512 * 2 ** z), wide = Math.max(9, Math.min(330, mpp * 2.6)), tall = Math.max(110, mpp * 78); const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    items.forEach((x, i) => { const h = x.hidden ? 0 : tall * Math.max(0.07, x.pct), w = x.hidden ? 0 : wide * (x.t.id === chosen ? 2 : 1), s = spots[i]; tops[i] = h; pillars.setMatrixAt(i, m.compose(new THREE.Vector3(s.x, s.y, s.z), q, new THREE.Vector3(w, h, w))); pillars.setColorAt(i, c.set(x.color)); halo.setMatrixAt(i, m.compose(new THREE.Vector3(s.x, s.y, s.z), q, new THREE.Vector3(w * 2.6, h * 1.02, w * 2.6))); halo.setColorAt(i, c); });
    pillars.instanceMatrix.needsUpdate = true; if (pillars.instanceColor) pillars.instanceColor.needsUpdate = true; halo.instanceMatrix.needsUpdate = true; if (halo.instanceColor) halo.instanceColor.needsUpdate = true; pillars.visible = show.pillars; halo.visible = show.pillars && !show.light;
    const core = pillars.material as THREE.MeshBasicMaterial; core.blending = show.light ? THREE.NormalBlending : THREE.AdditiveBlending; core.opacity = z > 15 ? 0.22 : z > 13 ? 0.45 : 0.72; (halo.material as THREE.MeshBasicMaterial).opacity = z > 15 ? 0.06 : z > 13 ? 0.12 : 0.2;
  }
  /* Seções da torre que faltam viram contorno. Na estaiada, o mastro só acende com todas as partes dele. */
  const STAGE: Record<Part, string[]> = { 'Torre básica': ['base'], 'Extensão': ['extension'], Perna: ['leg'], Mastro: ['base', 'extension', 'mast', 'pin'], Cabo: [] };
  function body(x: MapItem) {
    const g = new THREE.Group(), built = towerBars(x.t, x.total, x.shape), lost = x.ghost.split(','); if (built) { const bars = built.bars.map((b) => ({ ...b, r: b.r * 1.7 })), off = (p: Part) => x.ghost === '*' || STAGE[p].some((s) => lost.includes(s)); const on = bars.filter((b) => !off(b.part)), out = bars.filter((b) => off(b.part)); if (on.length) g.add(towerMesh(on, (p) => (p === 'Cabo' ? '#a9b8d0' : '#f3f6fb'))); if (out.length) { const m = towerMesh(out.map((b) => ({ ...b, r: b.r * 0.8 })), () => '#8f9bff'); const mat = m.material as THREE.MeshStandardMaterial; mat.transparent = true; mat.opacity = 0.42; mat.depthWrite = false; mat.emissive.set('#3a46b0'); g.add(m); } }
    const ring = new THREE.Mesh(new THREE.RingGeometry(12, 15, 40).rotateX(-Math.PI / 2).translate(0, 1.2, 0), new THREE.MeshBasicMaterial({ color: x.color, transparent: true, opacity: 0.9, depthTest: false, side: THREE.DoubleSide })); ring.renderOrder = -1; g.add(ring); return { g, built };
  }
  const skin = (x: MapItem) => `${x.color}|${x.ghost}`;
  function detail() {
    if (gone || !items.length) return; const zoom = map.getZoom(), c = map.getCenter(), cm = MercatorCoordinate.fromLngLat(c), u = cm.meterInMercatorCoordinateUnits(); let want: number[] = [];
    if (zoom >= NEAR_ZOOM - (show.size > 3 ? 1 : 0)) { const reach = Math.max(2500, 9000 * 2 ** (13 - zoom)); want = items.map((_, i) => { const p = flat(i); return [i, Math.hypot(p.x - cm.x, p.y - cm.y) / u] as const; }).filter(([i, d]) => !items[i].hidden && d < reach).sort((a, b) => a[1] - b[1]).slice(0, MAX_MODELS).map(([i]) => i); }
    /* A origem local acompanha a câmera: mantém a precisão em uma linha de centenas de quilômetros. */
    if (want.length && (home < 0 || !want.includes(home))) { near.forEach((x) => free(x.g)); near.clear(); home = want[0]; origin = MercatorCoordinate.fromLngLat([items[home].lng, items[home].lat]); unit = origin.meterInMercatorCoordinateUnits(); }
    const keep = new Set(want); near.forEach((x, i) => { if (!keep.has(i) || x.skin !== skin(items[i])) { free(x.g); near.delete(i); } }); scale = show.size || Math.min(3.2, Math.max(1, 2 ** (14.9 - zoom)));
    for (const i of want) {
      let x = near.get(i); if (!x) { const { g, built } = body(items[i]); g.rotation.y = heading(i); scene.add(g); x = { g, skin: skin(items[i]), arm: built?.arm ?? null, top: built?.top ?? 12, base: new THREE.Vector3() }; near.set(i, x); }
      x.base = spot(i); x.g.position.copy(x.base); x.g.scale.setScalar(scale); x.g.updateMatrixWorld(true);
    }
    [...wires.children].forEach(free); const pts: THREE.Vector3[] = []; const arms = (x: Near) => [-1, 0, 1].map((k) => x.g.localToWorld(new THREE.Vector3(k * x.arm!.half * 0.85, x.arm!.y - 5, 0)));
    if (show.wires) near.forEach((B, i) => { const A = joined(i) ? near.get(i - 1) : null; if (!A?.arm || !B.arm) return; const a = arms(A), b = arms(B); for (let k = 0; k < 3; k++) { const sag = a[k].distanceTo(b[k]) * 0.025; let last = a[k]; for (let s = 1; s <= 16; s++) { const f = s / 16, q = a[k].clone().lerp(b[k], f); q.y -= 4 * sag * f * (1 - f); pts.push(last, q); last = q; } } });
    if (pts.length) wires.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#bcd3f5', transparent: true, opacity: 0.75 }))); map.triggerRepaint();
  }
  const screen = (p: THREE.Vector3, by = matrix): [number, number, number] | null => { if (!by) return null; const v = new THREE.Vector4(p.x, p.y, p.z, 1).applyMatrix4(by); return v.w <= 0 ? null : [((v.x / v.w + 1) / 2) * el.clientWidth, ((1 - v.y / v.w) / 2) * el.clientHeight, v.w]; };
  const head = (x: Near) => x.base.clone().setY(x.base.y + x.top * scale); const pole = new THREE.Vector3(); const crown = (i: number, k: number) => screen(pole.set(spots[i].x, spots[i].y + tops[i] * k, spots[i].z), farMatrix);
  /* Número acima da torre em qualquer distância, sem sobrepor. De perto, as mais próximas da câmera têm preferência; de longe, a escolhida, as pontas e a ordem da linha. */
  const labels = new Map<number, HTMLButtonElement>();
  function tags() {
    const W = el.clientWidth, H = el.clientHeight, used: [number, number][] = [], keep = new Set<number>(); const free = (s: number[], dx: number, dy: number) => s[0] > 20 && s[0] < W - 20 && s[1] > 20 && s[1] < H && !used.some(([a, b]) => Math.abs(a - s[0]) < dx && Math.abs(b - s[1]) < dy);
    const put = (i: number, s: number[], dx: number, dy: number) => { if (!free(s, dx, dy)) return; used.push([s[0], s[1]]); keep.add(i); let b = labels.get(i); if (!b) { b = document.createElement('button'); b.type = 'button'; b.tabIndex = -1; b.textContent = items[i].t.number; b.addEventListener('click', () => cb.pick(items[i].t.id)); names.append(b); labels.set(i, b); } b.style.borderColor = items[i].color; b.classList.toggle('on', items[i].t.id === chosen); b.style.transform = `translate(${Math.round(s[0])}px, ${Math.round(s[1] - 6)}px) translate(-50%, -100%)`; };
    if (show.names) { if (near.size) [...near].map(([i, x]) => ({ i, s: screen(head(x)) })).sort((a, b) => (a.s?.[2] ?? 1e9) - (b.s?.[2] ?? 1e9)).forEach(({ i, s }) => { if (s) put(i, s, 48, 24); });
      else { const pick = index.get(chosen ?? '') ?? -1; for (const i of [pick, 0, items.length - 1, ...items.keys()]) { if (i < 0 || keep.has(i) || items[i]?.hidden !== false) continue; const s = crown(i, 1); if (s) put(i, s, 62, 30); } } }
    labels.forEach((b, i) => { if (!keep.has(i)) { b.remove(); labels.delete(i); } });
  }
  const layer: CustomLayerInterface = {
    id: 'models', type: 'custom', renderingMode: '3d',
    onAdd: (m, gl) => { renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true }); renderer.autoClear = false; },
    render: (_gl, a) => {
      if (!renderer || !items.length) return; const main = new THREE.Matrix4().fromArray(a.defaultProjectionData.mainMatrix as unknown as number[]); const from = (o: MercatorCoordinate, u: number) => main.clone().multiply(new THREE.Matrix4().set(u, 0, 0, o.x, 0, 0, u, o.y, 0, u, 0, 0, 0, 0, 0, 1)); const draw = (what: THREE.Scene, by: THREE.Matrix4) => { camera.projectionMatrix.copy(by); camera.projectionMatrixInverse.copy(by).invert(); renderer!.render(what, camera); };
      renderer.resetState(); farMatrix = from(mid, midUnit); if (origin && near.size) { matrix = from(origin, unit); draw(scene, matrix); } else matrix = null; if (show.pillars) draw(far, farMatrix); renderer.resetState();
    },
  };

  // -------------------------------------------------- dados e eventos
  const points = () => ({ type: 'FeatureCollection' as const, features: items.filter((x) => !x.hidden).map((x) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [x.lng, x.lat] }, properties: { id: x.t.id, color: x.color, rank: x.rank } })) });
  const runs = () => { const out: [number, number][][] = []; items.forEach((x, i) => { if (!joined(i)) out.push([]); out.at(-1)!.push([x.lng, x.lat]); }); return { type: 'FeatureCollection' as const, features: out.filter((l) => l.length > 1).map((l) => ({ type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates: l }, properties: {} })) }; };
  const source = (id: string) => map.getSource(id) as GeoJSONSource | undefined; let ready = false; const queue: (() => void)[] = []; const when = (f: () => void) => { if (ready) f(); else queue.push(f); };
  map.once('style.load', () => { if (gone) return; ready = true; source('line')!.setData(runs()); source('towers')!.setData(points()); map.addLayer(layer); raise(); queue.splice(0).forEach((f) => f()); });
  let lift = 0; map.on('moveend', () => { if (!tour) detail(); }); for (const e of ['mousedown', 'touchstart', 'wheel'] as const) map.on(e, () => halt()); map.on('zoom', () => { cancelAnimationFrame(lift); lift = requestAnimationFrame(() => { if (!gone) raise(); }); if (map.getZoom() < NEAR_ZOOM && near.size) detail(); }); map.on('render', tags);
  /* A cota do terreno chega aos poucos: ao terminar de carregar, as torres são assentadas de novo. */
  map.on('idle', () => { const old = spots.map((x) => x.y); settle(); if (old.some((y, i) => Math.abs(y - spots[i].y) > 0.5)) { raise(); map.triggerRepaint(); } if ([...near].some(([i, x]) => Math.abs(spot(i).y - x.base.y) > 0.4) || (!near.size && map.getZoom() >= NEAR_ZOOM)) detail(); });
  let good = 0, bad = 0; map.on('data', (e) => { const d = e as unknown as { sourceId?: string; tile?: unknown }; if (d.sourceId === 'sat' && d.tile && !good++) cb.imagery(true); }); map.on('error', (e) => { if ((e as unknown as { sourceId?: string }).sourceId === 'sat' && ++bad === 4 && !good) cb.imagery(false); });
  const at = (x: number, y: number) => {
    let best = 14, id: string | null = null; near.forEach((n, i) => { const a = screen(n.base), b = screen(head(n)); if (!a || !b || items[i].hidden) return; const dx = b[0] - a[0], dy = b[1] - a[1], f = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); const d = Math.hypot(a[0] + f * dx - x, a[1] + f * dy - y); if (d < best) { best = d; id = items[i].t.id; } });
    if (id || !ready) return id; if (show.pillars) items.forEach((n, i) => { if (n.hidden) return; const a = crown(i, 0), b = crown(i, 1); if (!a || !b || Math.abs(a[0] - x) > 40) return; const dx = b[0] - a[0], dy = b[1] - a[1], f = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(a[0] + f * dx - x, a[1] + f * dy - y); if (d < Math.min(best, 8)) { best = d; id = n.t.id; } }); if (id) return id; for (const f of map.queryRenderedFeatures([[x - 9, y - 9], [x + 9, y + 9]], { layers: ['towers'] })) { const p = map.project((f.geometry as unknown as { coordinates: [number, number] }).coordinates); const d = Math.hypot(p.x - x, p.y - y); if (d < best) { best = d; id = f.properties.id as string; } } return id;
  };
  map.on('click', (e) => { const id = at(e.point.x, e.point.y); if (id) cb.pick(id); }); let hot = 0; map.on('mousemove', (e) => { const { x, y } = e.point; cancelAnimationFrame(hot); hot = requestAnimationFrame(() => { if (gone || map.isMoving()) return; const id = at(x, y); map.getCanvas().style.cursor = id ? 'pointer' : ''; cb.hover(id, x, y); }); }); map.on('movestart', () => cb.hover(null, 0, 0));
  const ro = new ResizeObserver(() => map.resize()); ro.observe(el);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches; const fit = (b: LngLatBounds, pitch: number, maxZoom = 13.2) => map.fitBounds(b, { padding: inset(), pitch, bearing: 0, maxZoom, duration: calm ? 0 : 1200 });
  // -------------------------------------------------- sobrevoo: a câmera segue a ordem da linha, de torre em torre
  let tour: { run: number; at: number; last: number; built: number; bearing: number; list: number[]; speed: number; seen: number } | null = null;
  function halt() { if (!tour) return; cancelAnimationFrame(tour.run); tour = null; detail(); cb.tour(null); }
  function fly(time: number) {
    if (!tour || gone) return; const t = tour, n = t.list.length; t.at = Math.min(n - 1, t.at + (Math.max(0, Math.min(100, time - t.last)) / 1000) * t.speed); t.last = time;
    const i = Math.floor(t.at), f = t.at - i, a = items[t.list[i]], b = items[t.list[Math.min(n - 1, i + 1)]]; const lng = a.lng + (b.lng - a.lng) * f, lat = a.lat + (b.lat - a.lat) * f; const from = flat(t.list[Math.max(0, Math.min(i, n - 5))]), to = flat(t.list[Math.min(n - 1, i + 4)]); const goal = (Math.atan2(to.x - from.x, from.y - to.y) * 180) / Math.PI + 20; const turn = ((((goal - t.bearing) % 360) + 540) % 360) - 180; t.bearing += t.built ? turn * 0.03 : turn;
    map.jumpTo({ center: [lng, lat], zoom: 15, pitch: 68, bearing: t.bearing, padding: { left: 0, right: 0, top: 160, bottom: 0 } }); if (time - t.built > 350) { t.built = time; detail(); }
    const now = Math.round(t.at); if (now !== t.seen) { t.seen = now; cb.tour({ id: items[t.list[now]].t.id, done: n > 1 ? now / (n - 1) : 1 }); } if (t.at >= n - 1) { halt(); return; } t.run = requestAnimationFrame(fly);
  }
  return {
    map,
    tour(speed: number) { if (tour) { tour.speed = speed; return; } const list = items.flatMap((x, i) => (x.hidden ? [] : [i])); if (list.length < 2) return; map.stop(); cb.hover(null, 0, 0); tour = { run: 0, at: 0, last: performance.now(), built: 0, bearing: 0, list, speed, seen: -1 }; tour.run = requestAnimationFrame(fly); },
    halt,
    dispose() { gone = true; cancelAnimationFrame(hot); if (tour) cancelAnimationFrame(tour.run); tour = null; ro.disconnect(); near.forEach((x) => free(x.g)); free(wires); free(pillars); free(halo); renderer?.dispose(); names.remove(); map.remove(); },
    recolor(look: (id: string) => Look) { const alone = tour && items.some((x) => look(x.t.id).hidden !== x.hidden); if (alone) halt(); items.forEach((x) => Object.assign(x, look(x.t.id))); when(() => source('towers')?.setData(points())); raise(); detail(); map.triggerRepaint(); },
    layers(l: Layers) { const light = l.light !== show.light, relief = l.relief !== show.relief; Object.assign(show, l); if (relief) when(() => { map.setTerrain({ source: 'dem', exaggeration: l.relief }); settle(); }); when(() => { if (light) { map.setPaintProperty('sat', 'raster-brightness-max', l.light ? 1 : 0.62); map.setSky(l.light ? { 'sky-color': '#7fb0dc', 'horizon-color': '#dfeaf2', 'fog-color': '#dfe8ec', 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85 } : STYLE.sky!); } }); raise(); detail(); map.triggerRepaint(); },
    overview() { halt(); fit(bounds, 55); },
    range(ids: string[]) { halt(); const b = new LngLatBounds(); ids.forEach((id) => { const x = items[index.get(id) ?? -1]; if (x) b.extend([x.lng, x.lat]); }); if (!b.isEmpty()) fit(b, 62); },
    select(id: string | null) { chosen = id; raise(); when(() => map.setFilter('chosen', ['==', ['get', 'id'], chosen ?? ''])); },
    go(id: string) { halt(); const i = index.get(id); if (i === undefined) return; const x = items[i]; const o = { center: [x.lng, x.lat] as [number, number], zoom: Math.max(15.8, Math.min(17.8, 17.8 - Math.log2((x.total ?? x.t.height ?? 40) / 36))), pitch: 72, bearing: ((heading(i) * -180) / Math.PI + 180 + 28) % 360, padding: { left: 0, right: 0, top: innerWidth < 640 ? 200 : 210, bottom: innerWidth < 640 ? 60 : 0 } }; const far = Math.hypot(map.getCenter().lng - x.lng, map.getCenter().lat - x.lat); if (calm || far > 0.6) map.jumpTo(o); else map.easeTo({ ...o, duration: 1400 }); detail(); },
  };
}
