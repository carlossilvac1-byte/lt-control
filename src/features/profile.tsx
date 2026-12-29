import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import { num } from '../lib/format';
import type { Line } from '../lib/logistics';
import type { Tower } from '../lib/ops';
import type { Point, Snapshot } from '../lib/twin';
import { missingParts, towerBars, type Part, type Shape } from '../three/tower';

type Props = { towers: Tower[]; geo: Point[]; line: Line; at: (t: Tower) => Snapshot | undefined; glow: (t: Tower) => string; hidden: (t: Tower) => boolean; open: string | null; range: string[] | null; onPick: (id: string) => void; again: number; text: (t: Tower) => { state: string; pct: string; miss: string }; tip: (t: { id: string; x: number; y: number } | null) => ReactNode };
/** Vista de frente de uma torre: um traço por barra, agrupado por parte, em metros. */
type Front = { parts: Map<Part, Path2D>; d: Map<Part, string>; half: number; top: number; arm: number; reach: number };
type Item = { t: Tower; z: number | null; total: number | null; front: Front | null; span: number | null };
const cache = new Map<string, Front | null>();
function front(t: Tower, total: number | null, shape: Shape | null | undefined): Front | null {
  const key = JSON.stringify([t.family, t.height, t.ext, t.legs, t.masts, total, shape]); const old = cache.get(key); if (old !== undefined) return old;
  const built = towerBars(t, total, shape); if (!built) { cache.set(key, null); return null; }
  /* Faces da frente e de trás coincidem na vista: cada traço entra uma vez só. */
  const d = new Map<Part, string>(), seen = new Set<string>(); let half = 1; for (const { a, b, part } of built.bars) { const p = [a, b].map((v) => `${v.x.toFixed(2)},${v.y.toFixed(2)}`).sort().join(); if (seen.has(part + p)) continue; seen.add(part + p); d.set(part, `${d.get(part) ?? ''}M${a.x.toFixed(2)} ${a.y.toFixed(2)}L${b.x.toFixed(2)} ${b.y.toFixed(2)}`); half = Math.max(half, Math.abs(a.x), Math.abs(b.x)); }
  const f = { d, parts: new Map([...d].map(([k, v]) => [k, new Path2D(v)])), half, top: built.top, arm: built.arm.y, reach: built.arm.half }; cache.set(key, f); return f;
}
const MAX = 420, STRIP = 52, ORDER: Part[] = ['Cabo', 'Mastro', 'Perna', 'Extensão', 'Torre básica'];

function useItems(towers: Tower[], geo: Point[], line: Line) { return useMemo<Item[]>(() => { const pos = new Map(geo.map((g) => [g.id, g])), shapes = new Map(line.types.map((t) => [t.type, t.shape])); return towers.map((t, i) => { const g = pos.get(t.id), next = towers[i + 1], h = next && next.lot === t.lot ? pos.get(next.id) : undefined; const total = g?.total == null ? null : Number(g.total); return { t, z: g?.z == null ? null : Number(g.z), total, front: front(t, total, shapes.get(t.type)), span: g?.x != null && g.y != null && h?.x != null && h.y != null ? Math.hypot(Number(g.x) - Number(h.x), Number(g.y) - Number(h.y)) : null }; }); }, [towers, geo, line.types]); }
/** Cores do desenho em fundo claro: escuro é o que está disponível, cinza é o que falta. */
const INK = '#3a4150', FAINT = '#b3bac6', WIRE = '#d3d8e0';
let last: 'linhas' | 'continuo' = 'linhas';

/** Perfil longitudinal: a linha inteira em fileiras, uma torre ao lado da outra, ou contínua na horizontal. */
export function Profile(props: Props) {
  const [mode, setMode] = useState(last); const items = useItems(props.towers, props.geo, props.line); const pick = (m: typeof last) => { last = m; setMode(m); };
  return <div className="absolute inset-0 flex flex-col text-[#1f2937]" style={{ colorScheme: 'light', background: '#fff' }}>
    <div className="shrink-0 flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 border-b border-[#e2e8f0] text-[12px] text-[#5b6577]"><div role="group" aria-label="Disposição do perfil" className="inline-flex rounded border border-[#cbd5e1] overflow-hidden text-[13px]">{([['linhas', 'Em fileiras'], ['continuo', 'Contínuo']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => pick(k)} className={`px-2.5 py-1 ${mode === k ? 'bg-[#0b6e66] text-white font-medium' : 'text-[#334155] hover:bg-[#f1f5f9]'}`}>{l}</button>)}</div>
      <span className="inline-flex items-center gap-1.5"><i className="w-3.5 h-1 rounded" style={{ background: INK }} />Parte completa</span><span className="inline-flex items-center gap-1.5"><i className="w-3.5 h-1 rounded" style={{ background: FAINT }} />Parte com falta</span><span className="max-md:hidden">{mode === 'linhas' ? 'Esquemático, sem escala de distância.' : 'Esquemático, sem escala de distância e de relevo. Arraste para andar; na faixa abaixo, arraste para escolher um trecho.'}</span></div>
    <div className="relative grow min-h-0">{mode === 'linhas' ? <Rows {...props} items={items} /> : <Strip {...props} items={items} />}</div></div>;
}
const ZOOM = 'w-8 h-8 grid place-items-center rounded border border-[#cbd5e1] bg-[#ffffff] text-[#334155] shadow-sm hover:bg-[#f1f5f9]';

/** Fileiras com quantas torres couberem na largura. O navegador só pinta as que estão à vista. */
function Rows({ items, at, glow, hidden, open, range, onPick, again, text }: Props & { items: Item[] }) {
  const box = useRef<HTMLDivElement>(null); const [w, setW] = useState(0), [cell, setCell] = useState(86); const list = useMemo(() => { if (!range) return items; const set = new Set(range); return items.filter((x) => set.has(x.t.id)); }, [items, range]);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth - 64)); ro.observe(el); return () => ro.disconnect(); }, []);
  const cols = Math.max(1, Math.floor(w / cell)), wide = w / cols, tallest = useMemo(() => Math.max(30, ...items.map((x) => x.front?.top ?? x.total ?? 0)), [items]); const ky = Math.min(300, wide * 1.75) / tallest, small = cell < 66;
  useEffect(() => { if (w) box.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' }); }, [open, w, cell]); const seen = useRef(again); useEffect(() => { if (seen.current === again) return; seen.current = again; setCell(86); box.current?.scrollTo({ top: 0 }); }, [again]);
  const rows: Item[][] = []; if (w > 0) for (const lot of new Set(list.map((x) => x.t.lot))) { const l = list.filter((x) => x.t.lot === lot); for (let i = 0; i < l.length; i += cols) rows.push(l.slice(i, i + cols)); } const many = new Set(items.map((x) => x.t.lot)).size > 1; const high = (x: Item) => (x.front?.top ?? x.total ?? 20) * ky; const zoom = (f: number) => setCell((c) => Math.max(52, Math.min(260, c * f)));
  return <><div ref={box} role="region" aria-label="Perfil longitudinal" className="absolute inset-0 overflow-y-auto pl-3 pr-13 pt-2 pb-4">{rows.map((row, r) => { /* Mesma escala em todas; a fileira só ocupa a altura da sua torre mais alta. */ const H = Math.round(Math.max(...row.map(high)) + 10), top = (x: Item) => H - high(x); const head = many && row[0].t.lot !== rows[r - 1]?.[0].t.lot; return <div key={row[0].t.id}>{head && <h2 className="mt-2 mb-3 text-[13px] font-semibold text-[#334155]">Trecho {row[0].t.lot}</h2>}<div className="relative mb-3" style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${H + 74}px` }}>
    <svg aria-hidden width={w} height={H + 2} className="absolute left-0 top-0 pointer-events-none" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d={`M0 ${H + 0.5}H${w}`} stroke="#cfd5de" />
      <path stroke={WIRE} strokeWidth={1.2} d={row.slice(1).map((b, i) => { const a = row[i]; if (a.t.lot !== b.t.lot) return ''; const x = (i + 0.5) * wide, y0 = top(a), y1 = top(b); return `M${x} ${y0}Q${x + wide / 2} ${Math.min(H - 6, Math.max(y0, y1) + H * 0.09)} ${x + wide} ${y1}`; }).join('')} />
      {row.map((x, i) => { const { t, front: f } = x, v = at(t), off = missingParts(!v?.need || !v.have ? '*' : [...new Set(v.lack ?? [])].join()), cx = (i + 0.5) * wide; if (!f) { const y = top(x), b = Math.min(16, wide * 0.2); return <g key={t.id} opacity={hidden(t) ? 0.15 : 1}><rect x={cx - b / 2} y={y} width={b} height={H - y} stroke={FAINT} strokeDasharray="3 3" /><text x={cx} y={(y + H) / 2 + 4} textAnchor="middle" fontSize="12" fill="#64748b">?</text></g>; }
        return <g key={t.id} opacity={hidden(t) ? 0.15 : 1} transform={`matrix(${Math.min(ky, (wide * 0.94) / (2 * f.half))} 0 0 ${-ky} ${cx} ${H})`}>{ORDER.map((p) => { const d = f.d.get(p); return d && <path key={p} d={d} vectorEffect="non-scaling-stroke" stroke={p === 'Cabo' ? WIRE : off(p) ? FAINT : INK} strokeWidth={p === 'Cabo' ? 0.8 : Math.min(1.6, wide / 95)} />; })}</g>; })}</svg>
    <div className="relative grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>{row.map((x) => { const { t } = x, i = text(t), c = glow(t), on = open === t.id, m = x.total ?? t.height; return <button key={t.id} type="button" disabled={hidden(t)} aria-pressed={on} aria-label={`Torre ${t.number}, ${t.type}, ${i.state}${i.pct && `, ${i.pct}`}`} title={[i.state, i.miss].filter(Boolean).join('. ')} onClick={() => onPick(t.id)} className={`min-w-0 rounded-md pb-1 text-center leading-tight outline-none focus-visible:ring-2 focus-visible:ring-[#0b6e66] ${on ? 'bg-[#0b6e6614] ring-2 ring-[#0b6e66]' : 'hover:bg-[#0f172a0a]'} ${hidden(t) ? 'opacity-20' : ''}`} style={{ paddingTop: H + 9 }}>
      <span className="block mx-auto h-1.5 w-[52%] rounded-full overflow-hidden" style={{ background: `color-mix(in srgb, ${c} 30%, white)` }}><span className="block h-full rounded-full" style={{ background: c, width: i.pct || 0 }} /></span><strong className="block mt-1.5 text-[13px] font-semibold tabular-nums">{t.short}</strong><span className="block truncate text-[12px] text-[#5b6577]"><b className="font-semibold text-[#1f2937]">{i.pct || 's/ inf.'}</b>{small ? '' : ` · ${t.type}`}</span><span className="block truncate text-[12px] text-[#5b6577]">{small ? t.type : m ? `${num(Number(m))} m` : 'sem altura'}</span></button>; })}</div></div></div>; })}{!list.length && <p className="p-4">Nenhuma torre neste trecho.</p>}</div>
    <div className="absolute right-4 bottom-3 flex flex-col gap-1"><button type="button" aria-label="Aproximar o perfil" className={ZOOM} onClick={() => zoom(1.35)}><Plus size={15} /></button><button type="button" aria-label="Afastar o perfil" className={ZOOM} onClick={() => zoom(1 / 1.35)}><Minus size={15} /></button></div></>;
}

/**
 * Vista contínua: todas as torres em sequência, com espaçamento igual e desenho próprio de cada uma.
 * Só é desenhado o que está na janela, então o custo não cresce com o tamanho da linha. A faixa de baixo mostra sempre a linha inteira.
 */
function Strip({ towers, items, at, glow, hidden, open, range, onPick, again, tip }: Props & { items: Item[] }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null); const [size, setSize] = useState({ w: 0, h: 0 }); const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null); const [view, setView] = useState({ x: 0, s: 0 }); const now = useRef(view); now.current = view; const run = useRef(0); const n = towers.length;
  const tallest = useMemo(() => Math.max(30, ...items.map((x) => x.front?.top ?? x.total ?? 0)), [items]); const low = useMemo(() => { const z = items.flatMap((x) => (x.z == null ? [] : [x.z])); return z.length ? { min: Math.min(...z), span: Math.max(1, Math.max(...z) - Math.min(...z)) } : null; }, [items]);
  const { w, h } = size; const least = Math.min(MAX, w / Math.max(1, n)); const clamp = (x: number, s: number) => { const z = Math.max(least, Math.min(MAX, s)), room = n - w / z; return { x: room <= 0 ? room / 2 : Math.max(0, Math.min(room, x)), s: z }; };
  /* Movimento curto até o destino; sem animação para quem pediu menos movimento. */
  function go(x: number, s: number) {
    cancelAnimationFrame(run.current); const to = clamp(x, s), from = now.current; if (!from.s || matchMedia('(prefers-reduced-motion: reduce)').matches) { setView(to); return; } const start = performance.now(), mid = (v: { x: number; s: number }) => v.x + w / v.s / 2;
    const tick = (time: number) => { const k = Math.max(0, Math.min(1, (time - start) / 380)), e = 1 - (1 - k) ** 3, z = from.s * (to.s / from.s) ** e, c = mid(from) + (mid(to) - mid(from)) * e; setView(k === 1 ? to : { x: c - w / z / 2, s: z }); if (k < 1) run.current = requestAnimationFrame(tick); }; run.current = requestAnimationFrame(tick);
  }
  const jump = (x: number, s: number) => { cancelAnimationFrame(run.current); setView(clamp(x, s)); }; const zoom = (f: number, px = w / 2) => { const v = now.current, i = v.x + px / v.s, z = clamp(0, v.s * f).s; jump(i - px / z, z); };
  /* Botões: aproximam em torno da torre escolhida quando ela está na janela; senão, do centro. */
  const scale = (f: number) => { const v = now.current, s = v.s * f, i = open ? towers.findIndex((t) => t.id === open) : -1; const c = i >= 0 && i + 0.5 > v.x && i + 0.5 < v.x + w / v.s ? i + 0.5 : v.x + w / v.s / 2; go(c - w / s / 2, s); };
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); return () => { ro.disconnect(); cancelAnimationFrame(run.current); }; }, []);
  const comfy = w < 640 ? 92 : 124; const zone = range?.join(); const placed = useRef({ zone: undefined as string | undefined, again, open: null as string | null });
  /* Enquadra o trecho escolhido, a linha inteira ou a torre selecionada, conforme o que mudou por último. */
  useEffect(() => {
    if (!w || !n) return; const p = placed.current, first = !now.current.s; const index = open ? towers.findIndex((t) => t.id === open) : -1;
    if (range && p.zone !== zone) { const a = towers.findIndex((t) => t.id === range[0]); go(a, w / range.length); } else if (p.again !== again || (!range && p.zone)) go(0, 0);
    else if (index >= 0 && (first || p.open !== open)) { const v = now.current, s = first ? comfy : Math.max(v.s, comfy); if (first || v.s < comfy || index < v.x + 0.5 || index + 1.5 > v.x + (w - 48) / v.s) go(index + 0.5 - w / s / 2, s); } else if (first) jump(0, comfy); else setView((v) => clamp(v.x, v.s));
    placed.current = { zone, again, open };
  }, [w, n, zone, again, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const first = Math.max(0, Math.floor(view.x)), last = Math.min(n - 1, Math.ceil(view.x + w / (view.s || 1))); const detail = view.s >= 17, text = view.s >= 78, labels = text ? 64 : 26, base = h - STRIP - 10 - labels, ground = 44, room = Math.max(40, base - ground - 34);
  useEffect(() => {
    const el = canvas.current, g = el?.getContext('2d'); if (!el || !g || !w || !view.s) return; const dpr = Math.min(2, devicePixelRatio || 1); if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(h * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); const { x: vx, s } = view; const X = (i: number) => (i + 0.5 - vx) * s, Y = (x: Item) => base - (low && x.z != null ? ((x.z - low.min) / low.span) * ground : 0); const pct = (t: Tower) => { const v = at(t); return v?.need ? v.have / v.need : null; };
    const font = (px: number, bold = false) => { g.font = `${bold ? 600 : 400} ${px}px ui-sans-serif, system-ui, sans-serif`; }; const write = (v: string, x: number, y: number, color: string) => { g.fillStyle = color; g.fillText(v, x, y); }; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    /* Altura em escala entre as torres. Afastado, a vertical é ampliada para a diferença continuar visível. */
    const tall = room / tallest, wide = (x: Item) => (s * 0.92) / (2 * Math.max(9, x.front?.half ?? 9)); const from = Math.max(0, first - 1), to = Math.min(n - 1, last + 1); const kx = Math.min(tall, (s * 0.92) / 44), ky = Math.min(tall, kx * (s > 150 ? 1 : Math.min(8, 1.9 + Math.max(0, 78 - s) / 10))); const tip = (x: Item) => Y(x) - (x.front?.top ?? x.total ?? 20) * (detail ? ky : tall), arm = (x: Item) => Y(x) - (x.front?.arm ?? (x.total ?? 20) * 0.8) * ky;
    // terreno
    g.beginPath(); for (let i = from; i <= to; i++) { if (i === from) g.moveTo(X(i) - s, Y(items[i])); g.lineTo(X(i), Y(items[i])); } g.lineTo(X(to) + s, Y(items[to])); g.lineTo(X(to) + s, base + 6); g.lineTo(X(from) - s, base + 6); g.closePath(); g.fillStyle = '#eef1f5'; g.fill(); g.strokeStyle = '#c3cad5'; g.lineWidth = 1; g.stroke();
    // torre escolhida
    const sel = towers.findIndex((t) => t.id === open); if (sel >= from && sel <= to) { g.fillStyle = '#0b6e6614'; const b = Math.max(6, s); g.fillRect(X(sel) - b / 2, 0, b, base + labels + 6); g.fillStyle = '#0b6e66'; g.fillRect(X(sel) - b / 2, 0, b, 3); }
    // cabos
    if (detail) { g.strokeStyle = '#a5afbe'; g.lineWidth = s > 78 ? 1.1 : 0.7; for (let i = from; i < to; i++) { const a = items[i], b = items[i + 1]; if (a.t.lot !== b.t.lot) continue; g.globalAlpha = hidden(a.t) || hidden(b.t) ? 0.2 : 1; const ra = (a.front?.reach ?? 6) * kx, rb = (b.front?.reach ?? 6) * kx, sag = Math.min(room * 0.16, s * 0.2); g.beginPath(); for (const [x0, y0, x1, y1, f] of [[X(i) + ra, arm(a), X(i + 1) - rb, arm(b), 1], [X(i), tip(a), X(i + 1), tip(b), 0.55]]) { g.moveTo(x0, y0); g.quadraticCurveTo((x0 + x1) / 2, Math.max(y0, y1) + sag * f, x1, y1); } g.stroke(); } g.globalAlpha = 1; }
    // torres
    let mark = -Infinity; for (let i = from; i <= to; i++) {
      const x = items[i], { t } = x, color = glow(t), dim = hidden(t), v = pct(t), cx = X(i), gy = Y(x); g.globalAlpha = dim ? 0.13 : 1;
      if (!detail) { const top = tip(x), bw = Math.max(1, s * 0.62); g.fillStyle = color; g.globalAlpha = dim ? 0.08 : 0.28; g.fillRect(cx - bw / 2, top, bw, gy - top); g.globalAlpha = dim ? 0.13 : 1; const fill = (gy - top) * Math.max(0.05, v ?? 0); g.fillRect(cx - bw / 2, gy - fill, bw, fill); }
      else {
        const f = x.front, off = missingParts(!v ? '*' : [...new Set(at(t)?.lack ?? [])].join()); g.strokeStyle = color; g.lineCap = 'round';
        if (f) { const m = new DOMMatrix([Math.min(kx, wide(x)), 0, 0, -ky, cx, gy]); for (const p of ORDER) { const path = f.parts.get(p); if (!path) continue; const q = new Path2D(); q.addPath(path, m); const gone = p !== 'Cabo' && off(p); g.strokeStyle = p === 'Cabo' ? WIRE : gone ? FAINT : INK; g.lineWidth = p === 'Cabo' ? 0.8 : Math.min(1.7, 0.5 + s / 160); g.stroke(q); } }
        else { const top = tip(x), b = Math.min(18, s * 0.3); g.setLineDash([3, 3]); g.lineWidth = 1; g.strokeRect(cx - b / 2, top, b, gy - top); g.setLineDash([]); if (s > 60) { font(13); write('?', cx, (top + gy) / 2, color); } }
        g.globalAlpha = dim ? 0.13 : 1; const bw = Math.min(s * 0.72, 70), bar = (len: number, a: number) => { if (len <= 0) return; g.globalAlpha = (dim ? 0.13 : 1) * a; g.fillStyle = color; g.beginPath(); g.roundRect(cx - bw / 2, base + 5, len, 5, 2.5); g.fill(); }; bar(bw, 0.3); bar(bw * (v ?? 0), 1); g.globalAlpha = dim ? 0.13 : 1;
      }
      const ly = base + 23; if (text) { font(14, true); write(t.short, cx, ly, '#1f2937'); font(12); write(`${v == null ? 's/ inf.' : `${Math.floor(v * 100)}%`} · ${t.type}`, cx, ly + 17, '#334155'); write(x.total ?? t.height ? `${num(Number(x.total ?? t.height))} m` : 'sem altura', cx, ly + 33, '#5b6577'); }
      else { font(12, i === sel); const lw = g.measureText(t.short).width + 12; if (cx - lw / 2 > mark && cx > lw / 2 && cx < w - lw / 2) { write(t.short, cx, ly, '#334155'); mark = cx + lw / 2; } }
      if (s >= 150 && x.span != null && i < to) { g.globalAlpha = 0.9; font(11); write(`vão ${num(Math.round(x.span))} m`, cx + s / 2, base - 2 - ground / 3, '#64748b'); }
    } g.globalAlpha = 1;
    // faixa com a linha inteira
    const y0 = h - STRIP, k = w / n; g.fillStyle = '#f4f6f9'; g.fillRect(0, y0, w, STRIP); for (let i = 0; i < n; i++) { const { t } = items[i], v = pct(t) ?? 0, bh = 6 + 26 * v; g.globalAlpha = hidden(t) ? 0.12 : 1; g.fillStyle = glow(t); g.fillRect(i * k, y0 + 35 - bh, Math.max(1, k * 0.82), bh); } g.globalAlpha = 1; font(11); let end = -Infinity; for (let i = 0; i < n; i++) { const lw = g.measureText(items[i].t.short).width, c = Math.max(lw / 2 + 2, Math.min(w - lw / 2 - 2, (i + 0.5) * k)); if (c - lw / 2 < end + 46 && i) continue; write(items[i].t.short, c, y0 + 44, '#5b6577'); end = c + lw / 2; }
    const a = Math.max(0, vx) * k, b = Math.min(n, vx + w / s) * k; g.fillStyle = '#0f172a14'; g.fillRect(a, y0, b - a, STRIP); g.strokeStyle = '#0f172a'; g.lineWidth = 1.5; g.strokeRect(a + 0.75, y0 + 0.75, Math.max(3, b - a - 1.5), STRIP - 1.5); if (sel >= 0) { g.fillStyle = '#0b6e66'; g.fillRect((sel + 0.5) * k - 1, y0, 2, 36); }
  });

  // -------------------------------------------------- mouse, toque e teclado
  const drag = useRef<{ kind: 'pan' | 'window' | 'brush'; x0: number; from: number; moved: boolean } | null>(null), touches = useRef(new Map<number, number>()), pinch = useRef(0); const spot = (e: { clientX: number; clientY: number }) => { const r = canvas.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }; const hit = (x: number) => { const i = Math.floor(view.x + x / view.s); return i >= 0 && i < n && !hidden(towers[i]) ? towers[i] : null; };
  useEffect(() => { const el = canvas.current; if (!el) return; const f = (e: WheelEvent) => { e.preventDefault(); const v = now.current; if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) jump(v.x + (e.deltaX || e.deltaY) / v.s, v.s); else zoom(Math.exp(-Math.max(-80, Math.min(80, e.deltaY)) * 0.0035), e.clientX - el.getBoundingClientRect().left); }; el.addEventListener('wheel', f, { passive: false }); return () => el.removeEventListener('wheel', f); });
  const down = (e: React.PointerEvent) => { const p = spot(e); cancelAnimationFrame(run.current); canvas.current!.setPointerCapture(e.pointerId); touches.current.set(e.pointerId, p.x); if (touches.current.size === 2) { const [a, b] = [...touches.current.values()]; pinch.current = Math.abs(a - b); drag.current = null; return; } const k = w / n; const strip = p.y > h - STRIP, inside = p.x >= view.x * k && p.x <= (view.x + w / view.s) * k; drag.current = { kind: strip ? (inside && w / view.s < n - 1 ? 'window' : 'brush') : 'pan', x0: p.x, from: view.x, moved: false }; };
  const move = (e: React.PointerEvent) => {
    const p = spot(e); if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, p.x); if (touches.current.size === 2) { const [a, b] = [...touches.current.values()], d = Math.abs(a - b); if (pinch.current > 10 && d > 10) zoom(d / pinch.current, (a + b) / 2); pinch.current = d; return; }
    const d = drag.current; if (!d) { const t = p.y < h - STRIP ? hit(p.x) : p.y >= h - STRIP ? towers[Math.min(n - 1, Math.max(0, Math.floor((p.x / w) * n)))] : null; setHover(t ? { id: t.id, x: p.x, y: Math.min(p.y, h - STRIP - 90) } : null); return; }
    if (Math.abs(p.x - d.x0) > 4) d.moved = true; if (!d.moved) return; setHover(null); if (d.kind === 'pan') jump(d.from - (p.x - d.x0) / view.s, view.s); else if (d.kind === 'window') jump(d.from + ((p.x - d.x0) / w) * n, view.s);
  };
  const up = (e: React.PointerEvent) => { const p = spot(e); touches.current.delete(e.pointerId); const d = drag.current; drag.current = null; if (!d) return; if (d.kind === 'pan') { if (!d.moved) { const t = hit(p.x); if (t) { setHover(null); onPick(t.id); } } return; } const a = (Math.min(d.x0, p.x) / w) * n, b = (Math.max(d.x0, p.x) / w) * n; if (d.kind === 'brush') { if (d.moved && b - a >= 2) go(a, w / (b - a)); else { const s = Math.max(view.s, comfy); go((p.x / w) * n - w / s / 2, s); } } };
  const keys = (e: React.KeyboardEvent) => { const step = Math.max(1, Math.round(w / view.s / 3)); const f = ({ ArrowRight: () => go(view.x + step, view.s), ArrowLeft: () => go(view.x - step, view.s), Home: () => go(0, view.s), End: () => go(n, view.s), '+': () => zoom(1.4), '=': () => zoom(1.4), '-': () => zoom(1 / 1.4), Enter: () => { const t = hit(w / 2); if (t) onPick(t.id); } } as Record<string, () => void>)[e.key]; if (f) { e.preventDefault(); f(); } };
  return <div ref={box} className="absolute inset-0"><canvas ref={canvas} tabIndex={0} role="img" aria-label={`Perfil longitudinal, torres ${towers[first]?.number} a ${towers[last]?.number} de ${num(n)}. Setas movem, mais e menos aproximam, Enter abre a torre do centro.`} className={`absolute inset-0 w-full h-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-brand ${hover ? 'cursor-pointer' : 'cursor-grab'}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={(e) => { touches.current.delete(e.pointerId); drag.current = null; }} onPointerLeave={() => setHover(null)} onKeyDown={keys} />
    <div className="absolute right-3 top-1 flex flex-col gap-1"><button type="button" aria-label="Aproximar o perfil" className={ZOOM} onClick={() => scale(1.6)}><Plus size={15} /></button><button type="button" aria-label="Afastar o perfil" className={ZOOM} onClick={() => scale(1 / 1.6)}><Minus size={15} /></button></div>{tip(hover)}</div>;
}
