import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { converter } from '../lib/geo';
import type { Point } from '../lib/twin';

export type MapTower = Point & { number: string; lot: string; color: string; status: string; type: string; hidden?: boolean; front?: boolean };
/**
 * Com o datum confirmado, as torres aparecem sobre mapa ou satélite. Sem ele, a tela mostra a planta em UTM, sem converter nada.
 */
export default function LineMap({ towers, crs, base, onPick, focus, range }: { towers: MapTower[]; crs: number | null; base: 'map' | 'satellite'; onPick: (id: string) => void; focus?: string | null; /** Torres que devem caber na tela; vazio mostra a linha inteira. */ range?: string[] }) {
  const el = useRef<HTMLDivElement>(null); const map = useRef<L.Map>(null); const marks = useRef(new Map<string, L.CircleMarker>()); const padding = useRef<L.FitBoundsOptions>({}); const pick = useRef(onPick); pick.current = onPick;
  const placed = towers.filter((t) => t.x != null && t.y != null); const key = placed.map((t) => t.id).join();
  const toLL = converter(crs); const ll = (t: Point): L.LatLngTuple => (toLL ? toLL(t.x!, t.y!) : [t.y!, t.x!]);
  useEffect(() => {
    const m = L.map(el.current!, { crs: crs ? L.CRS.EPSG3857 : L.CRS.Simple, preferCanvas: true, minZoom: crs ? 4 : -12, maxZoom: crs ? 18 : 2, zoomSnap: 0.5, zoomControl: false }); map.current = m; L.control.zoom({ position: 'bottomright', zoomInTitle: 'Aproximar', zoomOutTitle: 'Afastar' }).addTo(m); const pad: L.FitBoundsOptions = { paddingTopLeft: [el.current!.clientWidth > 640 ? 270 : 24, 24], paddingBottomRight: [24, 24] }; padding.current = pad; marks.current.clear();
    m.attributionControl.setPrefix(false); L.control.scale({ imperial: false }).addTo(m);
    const numbers = L.layerGroup();
    for (const lot of new Set(placed.map((t) => t.lot))) L.polyline(placed.filter((t) => t.lot === lot).map(ll), { color: '#475569', weight: 1.5, interactive: false }).addTo(m);
    for (const t of placed) {
      const at = ll(t);
      marks.current.set(t.id, L.circleMarker(at, { radius: 5, weight: 1, color: '#fff', fillOpacity: 1 }).on('click', () => pick.current(t.id)).addTo(m));
    }
    /* Número da torre só quando há espaço para ler, e só do que está na tela. */
    const refresh = () => { numbers.clearLayers(); const near = placed.filter((t) => m.getBounds().contains(ll(t))); if (near.length > 40) return; near.forEach((t) => L.marker(ll(t), { interactive: false, icon: L.divIcon({ className: 'tower-number', html: '', iconSize: [0, 0] }) }).bindTooltip(document.createTextNode(t.number) as unknown as HTMLElement, { permanent: true, direction: 'top', offset: [0, -5], className: 'tower-tip' }).addTo(numbers)); };
    /* De longe, ponto pequeno e sem borda: a cor da situação precisa aparecer. */
    const size = () => { const near = m.getZoom() >= (crs ? 11 : -7); marks.current.forEach((k) => { k.setRadius(near ? 7 : 4); k.setStyle({ weight: near ? 1.5 : 0 }); }); };
    numbers.addTo(m); if (placed.length) m.fitBounds(L.latLngBounds(placed.map(ll)), pad); else m.setView([0, 0], 0);
    m.on('moveend', refresh); m.on('zoomend', size); refresh(); size();
    const ro = new ResizeObserver(() => m.invalidateSize()); ro.observe(el.current!);
    /* Sair durante uma animação de zoom deixaria o Leaflet mexendo em um mapa já removido. */
    return () => { ro.disconnect(); m.off(); (m as unknown as { _animatingZoom: boolean })._animatingZoom = false; m.remove(); map.current = null; };
  }, [key, crs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!crs || !map.current) return;
    const layer = base === 'map' ? L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© colaboradores do OpenStreetMap' })
      : L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, attribution: 'Imagens © Esri, Maxar, Earthstar Geographics' });
    layer.addTo(map.current); return () => { layer.remove(); };
  }, [base, crs, key]);
  useEffect(() => {
    for (const t of placed) { const k = marks.current.get(t.id); if (!k) continue; if (t.front) k.bringToFront(); k.options.interactive = !t.hidden; k.setStyle({ fillColor: t.color, fillOpacity: t.hidden ? 0 : 1, opacity: t.hidden ? 0 : 1 }); k.unbindTooltip(); if (!t.hidden) { const d = document.createElement('div'); d.textContent = `Torre ${t.number} · ${t.type} · ${t.status}`; k.bindTooltip(d); } }
  });
  const wanted = (range ?? []).join(); const shown = useRef(''); useEffect(() => { if (shown.current === wanted) return; shown.current = wanted; const l = range?.length ? placed.filter((t) => range.includes(t.id)) : placed; if (map.current && l.length) map.current.fitBounds(L.latLngBounds(l.map(ll)), { ...padding.current, maxZoom: crs ? 16 : 0 }); }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = focus && placed.find((x) => x.id === focus); if (t && map.current) map.current.setView(ll(t), crs ? 15 : -3); }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={el} role="application" aria-label={crs ? 'Mapa da linha de transmissão' : 'Planta da linha em UTM'} className="absolute inset-0 bg-[#eef2f5] z-0" />;
}
