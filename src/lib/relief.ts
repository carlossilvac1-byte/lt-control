import { converter } from './geo';
import type { Point } from './twin';

const Z = 11;
/** Cota do relevo público (Terrain Tiles) em cada posição. Baixa cada quadro uma vez. */
async function elevations(at: [number, number][]): Promise<(number | null)[]> {
  const tiles = new Map<string, Promise<ImageData | null>>(); const load = (x: number, y: number) => { const k = `${x}/${y}`; if (!tiles.has(k)) tiles.set(k, (async () => { const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${k}.png`); if (!r.ok) return null; const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(b, 0, 0); return g.getImageData(0, 0, 256, 256); })().catch(() => null)); return tiles.get(k)!; };
  return Promise.all(at.map(async ([lat, lon]) => { const n = 2 ** Z * 256, px = Math.floor(((lon + 180) / 360) * n), py = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n); const d = await load(px >> 8, py >> 8); if (!d) return null; const i = ((py & 255) * 256 + (px & 255)) * 4; return d.data[i] * 256 + d.data[i + 1] + d.data[i + 2] / 256 - 32768; }));
}
export type Relief = { epsg: number; error: number };
/**
 * Compara as cotas da lista de construção com o relevo em cada fuso. Só o fuso certo faz as cotas coincidirem.
 * O relevo não distingue o datum (SIRGAS 2000 e SAD 69 diferem poucas dezenas de metros): ele continua vindo da documentação da engenharia.
 */
export async function checkRelief(points: Point[], codes: number[]): Promise<Relief[]> {
  const known = points.filter((p) => p.x != null && p.y != null && p.z != null); if (known.length < 4) return [];
  const pick = Array.from({ length: Math.min(12, known.length) }, (_, i) => known[Math.floor((i * known.length) / Math.min(12, known.length))]);
  const out = await Promise.all([...new Set(codes)].map(async (epsg) => { const to = converter(epsg); if (!to) return null; const h = await elevations(pick.map((p) => to(Number(p.x), Number(p.y)))); const d = h.flatMap((v, i) => (v == null ? [] : [Math.abs(v - Number(pick[i].z))])).sort((a, b) => a - b); return d.length < 4 ? null : { epsg, error: d[Math.floor(d.length / 2)] }; }));
  return out.filter((x): x is Relief => Boolean(x)).sort((a, b) => a.error - b.error);
}
export const zoneOf = (epsg: number) => (epsg >= 31978 && epsg <= 31985 ? epsg - 31960 : epsg >= 29191 && epsg <= 29195 ? epsg - 29170 : epsg - 32700);
