// Matriz em Excel no modelo do sistema: para outros fabricantes, stubs ou PDFs sem texto. Uma linha por peça.
import { checkMatrix, classify } from './matrixPdf.ts';
import { normalize, openWorkbook, toNumber, type Cell } from './xlsx.ts';
import type { MatrixVolume, PackagingMatrix } from './types.ts';

export const MATRIX_COLUMNS = ['Tipo de torre', 'Configuração', 'Volume', 'Total de volumes', 'Código da peça', 'Descrição', 'Comprimento (mm)', 'Quantidade', 'Peso unitário (kg)', 'Peso total (kg)'] as const;

export function readMatrixExcel(data: Uint8Array): PackagingMatrix {
  const wb = openWorkbook(data);
  const out: PackagingMatrix = { towerType: '', family: '', issuedAt: '', totalWeight: null, volumes: [], issues: [] };
  const want = MATRIX_COLUMNS.map(normalize);
  for (const name of wb.sheets) {
    const sheet = wb.read(name);
    let head = 0; let cols: number[] = [];
    for (let r = 1; r <= Math.min(20, sheet.maxRow) && !head; r++) {
      const row = [...(sheet.rows.get(r) ?? [])];
      const found = want.map((w) => row.find(([, v]) => normalize(v) === w)?.[0] ?? 0);
      if (found.every(Boolean)) { head = r; cols = found; }
    }
    if (!head) continue;
    const volumes = new Map<string, MatrixVolume>();
    const types = new Set<string>();
    for (let r = head + 1; r <= sheet.maxRow; r++) {
      const row = sheet.rows.get(r);
      if (!row) continue;
      const get = (i: number): Cell => row.get(cols[i]) ?? null;
      const where = `Aba ${name}, linha ${r}`;
      const configuration = String(get(1) ?? '').trim();
      if (!configuration && !get(4)) continue;
      types.add(String(get(0) ?? '').trim().toUpperCase());
      try {
        const [index, total, length, quantity, unit, weight] = [2, 3, 6, 7, 8, 9].map((i) => toNumber(get(i)));
        if (!configuration || !index || !total || !get(4) || !quantity || weight === null) { out.issues.push({ level: 'error', where, text: 'Preencha configuração, volume, total de volumes, código, quantidade e peso total.' }); continue; }
        const key = `${configuration}|${index}`;
        let v = volumes.get(key);
        if (!v) volumes.set(key, (v = { label: `EMB ${[...types][0]} (${configuration}) (VOL.${index}/${total})`, configuration, ...classify(configuration), index, total, weight: null, blackWeight: null, pieces: null, items: [] }));
        const u = unit ?? weight / quantity;
        if (Math.abs(quantity * u - weight) > 0.05 + quantity * 0.0006) out.issues.push({ level: 'warning', where, text: 'Quantidade × peso unitário difere do peso total.' });
        v.items.push({ code: String(get(4)).trim(), description: String(get(5) ?? '').trim(), lengthMm: length, quantity, unitWeight: u, totalWeight: weight, page: r });
      } catch (e) { out.issues.push({ level: 'error', where, text: (e as Error).message }); }
    }
    types.delete('');
    if (types.size > 1) out.issues.push({ level: 'error', where: `Aba ${name}`, text: `A planilha mistura tipos de torre (${[...types].join(', ')}). Envie uma matriz por tipo.` });
    out.towerType = [...types][0] ?? '';
    out.volumes = [...volumes.values()];
    checkMatrix(out);
    return out;
  }
  out.issues.push({ level: 'error', where: 'Arquivo', text: `Cabeçalho não encontrado. Use o modelo do sistema, com as colunas: ${MATRIX_COLUMNS.join(', ')}.` });
  return out;
}
