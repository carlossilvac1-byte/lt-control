import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openWorkbook } from '../../src/importers/xlsx.ts';

// Usa o projeto fictício já carregado e movimentado pelos testes anteriores.
const shot = (page: Page, name: string) => page.screenshot({ path: `capturas/${name}.png` });
test.describe.configure({ mode: 'serial' });
let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/tile\.openstreetmap\.org|arcgisonline\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#dfe8dc" stroke="#c3d0be"/></svg>' }));
  await page.goto('/'); await page.getByLabel('E-mail').fill('admin@exemplo.test'); await page.getByLabel('Senha').fill('teste1234'); await page.getByRole('button', { name: 'Entrar', exact: true }).click(); await expect(page.getByLabel('Projeto aberto')).toBeVisible();
});
test.afterEach(() => expect(errors).toEqual([]));

test('sem datum a linha aparece só em UTM; com datum confirmado, sobre o mapa', async ({ page }) => {
  const tiles: string[] = []; page.on('request', (r) => { if (/openstreetmap|arcgis/.test(r.url())) tiles.push(r.url()); });
  await page.goto('/#/'); await page.goto('/#/projetos'); const row = page.getByRole('row', { name: 'EXEMPLO-01' }); await expect(row).toBeVisible();
  // O projeto do primeiro teste já tem sistema de referência; retira para conferir o bloqueio.
  await fetch('http://localhost:54321/sql', { method: 'POST', body: "update public.projects set crs_epsg=null, crs_confirmed_at=null, crs_confirmed_by=null where code='EXEMPLO-01'" });
  await page.reload(); await page.goto('/#/ambiente-3d'); await expect(page.getByText('Planta em UTM, sem conversão.')).toBeVisible(); await expect(page.getByLabel('Planta da linha em UTM')).toBeVisible(); await expect(page.getByText('1/1', { exact: true })).toBeVisible(); expect(tiles).toEqual([]); await shot(page, '50-planta');
  await fetch('http://localhost:54321/sql', { method: 'POST', body: "update public.projects set crs_epsg=31983, crs_confirmed_at=now() where code='EXEMPLO-01'" });
  await page.reload(); await expect(page.getByLabel('Mapa da linha de transmissão')).toBeVisible(); await expect.poll(() => tiles.length).toBeGreaterThan(0); await expect(page.getByRole('button', { name: /Em montagem/ })).toContainText('1'); await page.waitForTimeout(500); await shot(page, '51-mapa');
  await page.getByLabel('Localizar torre').fill('2/1'); await page.waitForTimeout(700); const box = (await page.getByLabel('Mapa da linha de transmissão').boundingBox())!; await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await expect(page.getByRole('dialog', { name: 'Torre 2/1' })).toBeVisible();
});

test('telas de situação não caem quando as listas chegam por último', async ({ page }) => {
  await page.route(/config_options/, async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
  for (const u of ['ambiente-3d', 'ambiente-3d/evolucao', 'ambiente-3d/torres', 'montagem', 'composicao', '', 'expedicao', 'operacao', 'relatorios', 'estoque']) { await page.goto('/#/' + u); await page.reload(); await page.waitForTimeout(1100); await expect(page.getByText('Esta tela encontrou um erro.')).toHaveCount(0); }
});

test('evolução 4D percorre só os registros reais', async ({ page }) => {
  await page.goto('/#/ambiente-3d/evolucao'); await expect(page.getByLabel('Linha do tempo')).toBeVisible(); await expect(page.getByRole('button', { name: /Em montagem/ })).toContainText('1'); await expect(page.getByText(/Torre 1\/1: em montagem, 40%/)).toBeVisible();
  await page.getByLabel('Colorir por').selectOption('logistic'); await expect(page.getByRole('button', { name: /Entregue/ })).toContainText('1'); await shot(page, '52-evolucao');
  await page.getByLabel('Visualização').selectOption('stretch'); await expect(page.locator('canvas').first()).toBeVisible(); await expect(page.getByText('Representação simplificada.')).toBeVisible(); await page.waitForTimeout(1500); await shot(page, '53-trecho');
  await page.getByRole('button', { name: 'Reproduzir' }).click(); await page.getByRole('button', { name: 'Ir ao início' }).click();
});

test('torre 3D segue as medidas da lista e avisa que é simplificada', async ({ page }) => {
  await page.goto('/#/ambiente-3d/torres'); await expect(page.getByText('Representação simplificada.')).toBeVisible(); await expect(page.locator('canvas')).toBeVisible(); await expect(page.getByText('Torre básica')).toBeVisible(); await page.waitForTimeout(1200); await shot(page, '54-torre');
  await page.getByLabel('Torre', { exact: true }).fill('2/1'); await expect(page.getByText('Torre 2/1 · XE1')).toBeVisible(); await page.waitForTimeout(1200); await shot(page, '55-estaiada');
});

test('pátio 3D usa o local e as medidas do cadastro', async ({ page }) => {
  await page.goto('/#/ambiente-3d/patio'); await expect(page.getByText('Nenhum local tem posição e dimensões.')).toBeVisible(); await expect(page.getByText('2 volumes fora do desenho')).toBeVisible();
  await page.goto('/#/estoque/locais'); await page.getByRole('button', { name: 'Criar vários' }).click(); const d = page.getByRole('dialog'); await d.getByLabel('Tipo').selectOption('Quadra'); await d.getByLabel('Início do código').fill('Q'); await d.getByLabel('Até').fill('4'); for (const [k, v] of [['Posição X do primeiro', '0'], ['Posição Y do primeiro', '12'], ['Comprimento (m)', '30'], ['Largura (m)', '8'], ['Espaço entre eles', '2,5']]) await d.getByLabel(k).fill(v); await d.getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('4 locais criados.')).toBeVisible();
  const r = await (await fetch('http://localhost:54321/sql', { method: 'POST', body: "select code, pos_y_m::float y from public.inventory_locations where code like 'Q%' order by code" })).json(); expect(r).toEqual([{ code: 'Q1', y: 12 }, { code: 'Q2', y: 22.5 }, { code: 'Q3', y: 33 }, { code: 'Q4', y: 43.5 }]);
  await page.getByRole('button', { name: 'R1' }).click(); for (const [k, v] of [['Posição X (m)', '0'], ['Posição Y (m)', '0'], ['Comprimento (m)', '30'], ['Largura (m)', '8']]) await d.getByLabel(k).fill(v); await d.getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('Local salvo.')).toBeVisible();
  await page.goto('/#/ambiente-3d/patio'); await expect(page.getByRole('img', { name: 'Pátio em 3D com 5 locais e 2 volumes' })).toBeVisible(); await page.getByLabel('Localizar volume').fill('sem-dono-1'); await expect(page.locator('aside').getByText('SEM-DONO-1')).toBeVisible(); await page.waitForTimeout(1500); await shot(page, '56-patio');
});

test('os onze relatórios abrem e saem em Excel e PDF', async ({ page }) => {
  test.setTimeout(120000); await page.goto('/#/relatorios'); const list = page.getByRole('navigation', { name: 'Relatórios' }).getByRole('button'); await expect(list).toHaveCount(11);
  for (let i = 0; i < 11; i++) {
    const title = await list.nth(i).innerText(); await list.nth(i).click(); if (i === 1) await page.getByLabel('Torre', { exact: true }).fill('1/1');
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Excel' }), title).toBeEnabled(); await expect(page.locator('section [aria-busy=true]')).toHaveCount(0); await page.waitForTimeout(250); await expect(page.getByRole('button', { name: 'Excel' }), title).toBeEnabled();
    const [x] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel' }).click()]); await x.saveAs(`capturas/rel-${i}.xlsx`);
    const book = openWorkbook(new Uint8Array(readFileSync(`capturas/rel-${i}.xlsx`))); const cells = JSON.stringify(book.read(book.sheets[0]), (_k, v) => (v instanceof Map ? [...v] : v)); expect(cells).toContain(title); expect(cells).toContain('EXEMPLO-01');
    const [y] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF' }).click()]); await y.saveAs(`capturas/rel-${i}.pdf`); expect(readFileSync(`capturas/rel-${i}.pdf`).subarray(0, 5).toString()).toBe('%PDF-'); if (!i) await shot(page, '57-relatorio');
  }
});
