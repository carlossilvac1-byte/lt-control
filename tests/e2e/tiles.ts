import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const file = (n: string) => readFileSync(`tests/fixtures/${n}.png`); const send = (body: Buffer) => ({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body });
/** Satélite e relevo fictícios: os testes não dependem de serviço externo. */
export async function tiles(page: Page, seen: string[] = []) {
  await page.route(/arcgisonline\.com|elevation-tiles-prod/, (r) => { seen.push(r.request().url()); return r.fulfill(send(file(/World_Imagery/.test(r.request().url()) ? 'satelite' : /terrarium/.test(r.request().url()) ? 'relevo' : 'vazio'))); });
}
