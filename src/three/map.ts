import { Map as MapGL, NavigationControl, ScaleControl, AttributionControl, MercatorCoordinate, LngLatBounds, setWorkerUrl, type CustomLayerInterface, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import worker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as THREE from 'three';
import type { Tower } from '../lib/ops';
import { paint, towerBars, towerMesh, type Shape } from './tower';

setWorkerUrl(new URL(worker, document.baseURI).href);
export type MapItem = { t: Tower; lng: number; lat: number; total: number | null; shape?: Shape | null; color: string; hidden: boolean; rank: number };
export type MapEvents = { pick: (id: string) => void; hover: (id: string | null, x: number, y: number) => void; imagery: (ok: boolean) => void };

/** Fundo único: imagem de satélite sobre o relevo real, com nomes de cidades e rios. */
const STYLE: StyleSpecification = {
  version: 8,
  sources: {
    sat: { type: 'raster', tileSize: 256, maxzoom: 17, tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], attribution: 'Imagens © Esri, Maxar, Earthstar Geographics' },
    names: { type: 'raster', tileSize: 256, maxzoom: 15, tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'] },
    dem: { type: 'raster-dem', encoding: 'terrarium', tileSize: 256, maxzoom: 13, tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], attribution: 'Relevo: Terrain Tiles (Mapzen, SRTM)' },
    line: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }, towers: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
  layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#c9d3bd' } }, { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-saturation': -0.15, 'raster-fade-duration': 150 } }, { id: 'names', type: 'raster', source: 'names', paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.9, 14, 0] } },
    { id: 'line-edge', type: 'line', source: 'line', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 5, 12, 7, 15, 4], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0.85, 15, 0.35] } },
    { id: 'line-core', type: 'line', source: 'line', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0f172a', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.5, 12, 2.5, 15, 1.5], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0.9, 15, 0.45] } },
    { id: 'chosen', type: 'circle', source: 'towers', filter: ['==', ['get', 'id'], ''], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 14, 17.5, 34], 'circle-color': 'transparent', 'circle-stroke-color': '#facc15', 'circle-stroke-width': 3.5, 'circle-pitch-alignment': 'map' } },
    { id: 'towers', type: 'circle', source: 'towers', layout: { 'circle-sort-key': ['get', 'rank'] }, paint: { 'circle-color': ['get', 'color'], 'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 4, 10, 5.5, 13, 7, 15.5, 5, 17, 2.5], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 7.5, 0, 10, 1.5] } }],
  terrain: { source: 'dem', exaggeration: 1 },
  sky: { 'sky-color': '#7fb0dc', 'horizon-color': '#dfeaf2', 'fog-color': '#dfe8ec', 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85 },
};
const NEAR_ZOOM = 12.4, MAX_MODELS = 60;

/**
 * Linha inteira em um só ambiente. De longe, cada torre é um ponto na cor da situação sobre o relevo; ao aproximar, entra o modelo com as medidas dela, na posição e na cota reais do terreno.
 */
export function mapScene(el: HTMLElement, list: MapItem[], cb: MapEvents) {
  const items = list.map((x) => ({ ...x })), index = new Map(items.map((x, i) => [x.t.id, i])); const bounds = new LngLatBounds(); items.forEach((x) => bounds.extend([x.lng, x.lat]));
  const inset = () => (innerWidth >= 640 && el.clientWidth > 480 ? { left: 290, right: 40, top: 50, bottom: 50 } : { left: 24, right: 24, top: 170, bottom: 60 });
  const map = new MapGL({ container: el, style: STYLE, bounds, fitBoundsOptions: { padding: inset(), pitch: 40 }, maxPitch: 78, pixelRatio: Math.min(devicePixelRatio, 1.5), minZoom: 3.5, maxZoom: 18.5, attributionControl: false, canvasContextAttributes: { antialias: true, preserveDrawingBuffer: true }, locale: { 'NavigationControl.ZoomIn': 'Aproximar', 'NavigationControl.ZoomOut': 'Afastar', 'NavigationControl.ResetBearing': 'Arraste para girar e inclinar; clique para voltar ao norte' } });
  map.addControl(new NavigationControl({ visualizePitch: true }), 'bottom-right'); map.addControl(new ScaleControl({ maxWidth: 90 }), 'bottom-left'); map.addControl(new AttributionControl({ compact: true }), 'bottom-left'); /* O crédito das imagens começa recolhido no botão de informação. */ const fold = () => { const a = el.querySelector('.maplibregl-ctrl-attrib'); a?.classList.remove('maplibregl-compact-show'); a?.removeAttribute('open'); }; map.once('load', fold); map.once('idle', fold);
  const names = document.createElement('div'); names.className = 'tower-names'; el.append(names);

  // -------------------------------------------------- modelos próximos
  type Near = { g: THREE.Group; mesh: THREE.InstancedMesh | null; arm: { y: number; half: number } | null; top: number; base: THREE.Vector3; tag: HTMLButtonElement };
  const scene = new THREE.Scene(), camera = new THREE.Camera(), wires = new THREE.Group(), near = new Map<number, Near>(); const sun = new THREE.DirectionalLight('#ffffff', 2.4); sun.position.set(-60, 120, 80); scene.add(new THREE.HemisphereLight('#ffffff', '#7d8a72', 2.1), sun, wires);
  let renderer: THREE.WebGLRenderer | null = null, origin: MercatorCoordinate | null = null, unit = 1, home = -1, scale = 1, matrix: THREE.Matrix4 | null = null, gone = false, chosen: string | null = null;
  const free = (o: THREE.Object3D) => { o.traverse((x) => { const m = x as THREE.Mesh; m.geometry?.dispose(); for (const y of [m.material].flat()) y?.dispose(); }); o.removeFromParent(); };
  const spot = (i: number) => { const m = MercatorCoordinate.fromLngLat([items[i].lng, items[i].lat]); return new THREE.Vector3((m.x - origin!.x) / unit, map.queryTerrainElevation([items[i].lng, items[i].lat]) ?? 0, (m.y - origin!.y) / unit); };
  const flat = (i: number) => { const m = MercatorCoordinate.fromLngLat([items[i].lng, items[i].lat]); return new THREE.Vector2(m.x, m.y); };
  const joined = (i: number) => i > 0 && i < items.length && items[i].t.lot === items[i - 1].t.lot;
  const heading = (i: number) => { const a = flat(joined(i) ? i - 1 : i), b = flat(joined(i + 1) ? i + 1 : i); return Math.atan2(b.x - a.x, b.y - a.y); };
  function detail() {
    if (gone || !items.length) return; const zoom = map.getZoom(), c = map.getCenter(), cm = MercatorCoordinate.fromLngLat(c), u = cm.meterInMercatorCoordinateUnits(); let want: number[] = [];
    if (zoom >= NEAR_ZOOM) { const reach = Math.max(2500, 9000 * 2 ** (13 - zoom)); want = items.map((_, i) => { const p = flat(i); return [i, Math.hypot(p.x - cm.x, p.y - cm.y) / u] as const; }).filter(([i, d]) => !items[i].hidden && d < reach).sort((a, b) => a[1] - b[1]).slice(0, MAX_MODELS).map(([i]) => i); }
    /* A origem local acompanha a câmera: mantém a precisão em uma linha de centenas de quilômetros. */
    if (want.length && (home < 0 || !want.includes(home))) { near.forEach((x) => { free(x.g); x.tag.remove(); }); near.clear(); home = want[0]; origin = MercatorCoordinate.fromLngLat([items[home].lng, items[home].lat]); unit = origin.meterInMercatorCoordinateUnits(); }
    const keep = new Set(want); near.forEach((x, i) => { if (!keep.has(i)) { free(x.g); x.tag.remove(); near.delete(i); } }); scale = Math.min(3.2, Math.max(1, 2 ** (14.9 - zoom)));
    for (const i of want) {
      const { t, shape, total, color } = items[i]; let x = near.get(i);
      if (!x) {
        const g = new THREE.Group(), built = towerBars(t, total, shape); let mesh: THREE.InstancedMesh | null = null; if (built) { mesh = towerMesh(built.bars.map((b) => ({ ...b, r: b.r * 1.7 })), () => color); g.add(mesh); } g.rotation.y = heading(i); scene.add(g);
        const tag = document.createElement('button'); tag.type = 'button'; tag.tabIndex = -1; tag.textContent = t.number; tag.style.borderColor = color; tag.addEventListener('click', () => cb.pick(t.id)); names.append(tag); x = { g, mesh, arm: built?.arm ?? null, top: built?.top ?? 12, base: new THREE.Vector3(), tag }; near.set(i, x);
      }
      x.base = spot(i); x.g.position.copy(x.base); x.g.scale.setScalar(scale); x.g.updateMatrixWorld(true);
    }
    [...wires.children].forEach(free); const pts: THREE.Vector3[] = []; const arms = (x: Near) => [-1, 0, 1].map((k) => x.g.localToWorld(new THREE.Vector3(k * x.arm!.half * 0.85, x.arm!.y - 5, 0)));
    near.forEach((B, i) => { const A = joined(i) ? near.get(i - 1) : null; if (!A?.arm || !B.arm) return; const a = arms(A), b = arms(B); for (let k = 0; k < 3; k++) { const sag = a[k].distanceTo(b[k]) * 0.025; let last = a[k]; for (let s = 1; s <= 16; s++) { const f = s / 16, q = a[k].clone().lerp(b[k], f); q.y -= 4 * sag * f * (1 - f); pts.push(last, q); last = q; } } });
    if (pts.length) wires.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#f8fafc' }))); map.triggerRepaint();
  }
  const screen = (p: THREE.Vector3): [number, number, number] | null => { if (!matrix) return null; const v = new THREE.Vector4(p.x, p.y, p.z, 1).applyMatrix4(matrix); return v.w <= 0 ? null : [((v.x / v.w + 1) / 2) * el.clientWidth, ((1 - v.y / v.w) / 2) * el.clientHeight, v.w]; };
  const head = (x: Near) => x.base.clone().setY(x.base.y + x.top * scale);
  /* Número acima da torre, sem sobrepor: as mais próximas da câmera têm preferência. */
  function tags() {
    const used: [number, number][] = []; const l = [...near.values()].map((x) => ({ x, s: screen(head(x)) })).sort((a, b) => (a.s?.[2] ?? 1e9) - (b.s?.[2] ?? 1e9));
    for (const { x, s } of l) { const show = s && s[0] > 0 && s[0] < el.clientWidth && s[1] > 14 && s[1] < el.clientHeight && !used.some(([a, b]) => Math.abs(a - s[0]) < 48 && Math.abs(b - s[1]) < 24); x.tag.hidden = !show; if (show) { used.push([s[0], s[1]]); x.tag.style.transform = `translate(${Math.round(s[0])}px, ${Math.round(s[1] - 6)}px) translate(-50%, -100%)`; } }
  }
  const layer: CustomLayerInterface = {
    id: 'models', type: 'custom', renderingMode: '3d',
    onAdd: (m, gl) => { renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true }); renderer.autoClear = false; },
    render: (_gl, a) => { if (!origin || !near.size || !renderer) { if (!near.size) matrix = null; return; } const local = new THREE.Matrix4().set(unit, 0, 0, origin.x, 0, 0, unit, origin.y, 0, unit, 0, 0, 0, 0, 0, 1); matrix = new THREE.Matrix4().fromArray(a.defaultProjectionData.mainMatrix as unknown as number[]).multiply(local); camera.projectionMatrix.copy(matrix); camera.projectionMatrixInverse.copy(matrix).invert(); renderer.resetState(); renderer.render(scene, camera); renderer.resetState(); },
  };

  // -------------------------------------------------- dados e eventos
  const points = () => ({ type: 'FeatureCollection' as const, features: items.filter((x) => !x.hidden).map((x) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [x.lng, x.lat] }, properties: { id: x.t.id, color: x.color, rank: x.rank } })) });
  const runs = () => { const out: [number, number][][] = []; items.forEach((x, i) => { if (!joined(i)) out.push([]); out.at(-1)!.push([x.lng, x.lat]); }); return { type: 'FeatureCollection' as const, features: out.filter((l) => l.length > 1).map((l) => ({ type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates: l }, properties: {} })) }; };
  const source = (id: string) => map.getSource(id) as GeoJSONSource | undefined; let ready = false; const queue: (() => void)[] = []; const when = (f: () => void) => { if (ready) f(); else queue.push(f); };
  map.once('style.load', () => { if (gone) return; ready = true; source('line')!.setData(runs()); source('towers')!.setData(points()); map.addLayer(layer); queue.splice(0).forEach((f) => f()); });
  map.on('moveend', detail); map.on('zoom', () => { if (map.getZoom() < NEAR_ZOOM && near.size) detail(); }); map.on('render', tags);
  /* A cota do terreno chega aos poucos: ao terminar de carregar, as torres são assentadas de novo. */
  map.on('idle', () => { if ([...near].some(([i, x]) => Math.abs(spot(i).y - x.base.y) > 0.4) || (!near.size && map.getZoom() >= NEAR_ZOOM)) detail(); });
  let good = 0, bad = 0; map.on('data', (e) => { const d = e as unknown as { sourceId?: string; tile?: unknown }; if (d.sourceId === 'sat' && d.tile && !good++) cb.imagery(true); }); map.on('error', (e) => { if ((e as unknown as { sourceId?: string }).sourceId === 'sat' && ++bad === 4 && !good) cb.imagery(false); });
  const at = (x: number, y: number) => {
    let best = 14, id: string | null = null; near.forEach((n, i) => { const a = screen(n.base), b = screen(head(n)); if (!a || !b || items[i].hidden) return; const dx = b[0] - a[0], dy = b[1] - a[1], f = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); const d = Math.hypot(a[0] + f * dx - x, a[1] + f * dy - y); if (d < best) { best = d; id = items[i].t.id; } });
    if (id || !ready) return id; for (const f of map.queryRenderedFeatures([[x - 9, y - 9], [x + 9, y + 9]], { layers: ['towers'] })) { const p = map.project((f.geometry as unknown as { coordinates: [number, number] }).coordinates); const d = Math.hypot(p.x - x, p.y - y); if (d < best) { best = d; id = f.properties.id as string; } } return id;
  };
  map.on('click', (e) => { const id = at(e.point.x, e.point.y); if (id) cb.pick(id); }); let hot = 0; map.on('mousemove', (e) => { const { x, y } = e.point; cancelAnimationFrame(hot); hot = requestAnimationFrame(() => { if (gone || map.isMoving()) return; const id = at(x, y); map.getCanvas().style.cursor = id ? 'pointer' : ''; cb.hover(id, x, y); }); }); map.on('movestart', () => cb.hover(null, 0, 0));
  const ro = new ResizeObserver(() => map.resize()); ro.observe(el);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches; const fit = (b: LngLatBounds, pitch: number, maxZoom = 13.2) => map.fitBounds(b, { padding: inset(), pitch, bearing: 0, maxZoom, duration: calm ? 0 : 1200 });
  return {
    map,
    dispose() { gone = true; cancelAnimationFrame(hot); ro.disconnect(); near.forEach((x) => free(x.g)); free(wires); renderer?.dispose(); names.remove(); map.remove(); },
    recolor(color: (id: string) => { color: string; hidden: boolean; rank: number }) { let moved = false; items.forEach((x, i) => { const c = color(x.t.id); moved ||= c.hidden !== x.hidden; Object.assign(x, c); const n = near.get(i); if (n) { n.tag.style.borderColor = c.color; if (n.mesh) paint(n.mesh, () => c.color); } }); when(() => source('towers')?.setData(points())); if (moved) detail(); map.triggerRepaint(); },
    overview() { fit(bounds, 40); },
    range(ids: string[]) { const b = new LngLatBounds(); ids.forEach((id) => { const x = items[index.get(id) ?? -1]; if (x) b.extend([x.lng, x.lat]); }); if (!b.isEmpty()) fit(b, 55); },
    select(id: string | null) { chosen = id; when(() => map.setFilter('chosen', ['==', ['get', 'id'], chosen ?? ''])); },
    go(id: string) { const i = index.get(id); if (i === undefined) return; const x = items[i]; const o = { center: [x.lng, x.lat] as [number, number], zoom: Math.max(15.8, Math.min(17.8, 17.8 - Math.log2((x.total ?? x.t.height ?? 40) / 36))), pitch: 72, bearing: ((heading(i) * -180) / Math.PI + 180 + 28) % 360, padding: { left: innerWidth >= 640 && el.clientWidth > 480 ? 240 : 0, right: 0, top: innerWidth < 640 ? 260 : 170, bottom: 0 } }; const far = Math.hypot(map.getCenter().lng - x.lng, map.getCenter().lat - x.lat); if (calm || far > 0.6) map.jumpTo(o); else map.easeTo({ ...o, duration: 1400 }); detail(); },
  };
}
