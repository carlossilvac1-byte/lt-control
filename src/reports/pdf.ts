import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { cellText, type Report, totals } from './types';

/** A4 com cabeçalho repetido, zebra leve, total e "Página x de y". Paisagem quando há muitas colunas. */
export function toPdf(r: Report): ArrayBuffer {
  const wide = r.cols.reduce((a, c) => a + c.width, 0) > 100; const doc = new jsPDF({ orientation: wide ? 'landscape' : 'portrait', unit: 'mm', format: 'a4', compress: true }); const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(); const M = 12;
  doc.setProperties({ title: r.title, creator: 'LT Control' }); doc.setFont('helvetica', 'bold').setFontSize(14).setTextColor(26, 31, 46).text(r.title, M, 16);
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(75, 85, 99); let y = 21.5; for (const t of [r.project, r.filters, `Emitido em ${r.at} por ${r.by}`].filter(Boolean)) { const l = doc.splitTextToSize(t, W - 2 * M) as string[]; doc.text(l, M, y); y += l.length * 4.2; }
  const sum = totals(r), share = (W - 2 * M) / r.cols.reduce((a, c) => a + c.width, 0);
  autoTable(doc, {
    startY: y + 1, margin: { left: M, right: M, top: 18, bottom: 14 }, head: [r.cols.map((c) => c.label)], body: r.rows.length ? r.rows.map((x) => r.cols.map((c) => cellText(c, x[c.key]))) : [[{ content: 'Nenhum registro para este filtro.', colSpan: r.cols.length, styles: { halign: 'center' } }]],
    foot: r.rows.length && Object.keys(sum).length ? [r.cols.map((c, i) => (c.total ? cellText(c, sum[c.key]) : i === 0 ? 'Total' : ''))] : undefined, showFoot: 'lastPage', rowPageBreak: 'avoid', theme: 'plain',
    styles: { font: 'helvetica', fontSize: wide ? 7.5 : 8, cellPadding: 1.3, textColor: [26, 31, 46], lineColor: [220, 226, 232], lineWidth: { bottom: 0.1 }, overflow: 'linebreak' }, headStyles: { fillColor: [18, 55, 61], textColor: 255, fontStyle: 'bold', valign: 'middle' }, footStyles: { fontStyle: 'bold', lineColor: [18, 55, 61], lineWidth: { top: 0.4 } }, alternateRowStyles: { fillColor: [247, 249, 251] },
    columnStyles: Object.fromEntries(r.cols.map((c, i) => [i, { cellWidth: c.width * share, halign: c.kind === 'num' ? 'right' as const : 'left' as const }])),
    didParseCell: (d) => { if (d.section !== 'body' && r.cols[d.column.index]?.kind === 'num') d.cell.styles.halign = 'right'; },
    didDrawPage: (d) => { if (d.pageNumber > 1) doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(75, 85, 99).text(`${r.title} · ${r.project}`, M, 12); },
  });
  let end = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6; doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(75, 85, 99);
  for (const n of r.notes) { const l = doc.splitTextToSize(n, W - 2 * M) as string[]; if (end + l.length * 3.6 > H - 14) { doc.addPage(); end = 18; } doc.text(l, M, end); end += l.length * 3.6 + 1; }
  const pages = doc.getNumberOfPages(); for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(75, 85, 99).text('LT Control', M, H - 7).text(`Página ${i} de ${pages}`, W - M, H - 7, { align: 'right' }); }
  return doc.output('arraybuffer');
}
