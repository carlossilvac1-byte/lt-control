import { expect, test, type Page } from '@playwright/test';
import { tiles } from './tiles';
import { readFileSync } from 'node:fs';
import { openWorkbook } from '../../src/importers/xlsx.ts';

// Usa o projeto fictício já carregado e movimentado pelos testes anteriores.
const shot = (page: Page, name: string) => page.screenshot({ path: `capturas/${name}.png` });
test.describe.configure({ mode: 'serial', timeout: 120_000 }); test.use({ contextOptions: { reducedMotion: 'reduce' } }); // o 3D roda sem placa de vídeo no teste
const slow = { timeout: 25_000 };
let errors: string[] = []; const seen: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await tiles(page, seen); seen.length = 0;
  await page.goto('/'); await page.getByLabel('E-mail').fill('admin@exemplo.test'); await page.getByLabel('Senha').fill('teste1234'); await page.getByRole('button', { name: 'Entrar', exact: true }).click(); await expect(page.getByLabel('Projeto aberto')).toBeVisible();
});
test.afterEach(() => expect(errors).toEqual([]));

test('sem datum a linha aparece só em escala; com datum, sobre o satélite e o relevo', async ({ page }) => {
  await page.goto('/#/projetos'); await expect(page.getByRole('row', { name: 'EXEMPLO-01' })).toBeVisible(); const set = (v: string) => fetch('http://localhost:54321/sql', { method: 'POST', body: `update public.projects set crs_epsg=${v}, crs_confirmed_by=null, crs_confirmed_at=${v === 'null' ? 'null' : 'now()'} where code='EXEMPLO-01'` });
  // O projeto do primeiro teste já tem sistema de referência; retira para conferir o bloqueio.
  await set('null'); await page.goto('about:blank'); seen.length = 0; await page.goto('/#/ambiente'); await expect(page.getByText('Linha sem o terreno.')).toBeVisible(); await expect(page.locator('canvas')).toBeVisible(); await page.waitForTimeout(800); expect(seen).toEqual([]); await shot(page, '50-sem-datum');
  await set('31983'); await page.reload(); const map = page.getByRole('img', { name: 'Linha de transmissão em 3D sobre o terreno' }); await expect(map).toBeVisible(); await expect.poll(() => seen.filter((u) => /World_Imagery/.test(u)).length).toBeGreaterThan(0); await expect.poll(() => seen.filter((u) => /terrarium/.test(u)).length).toBeGreaterThan(0); await expect(page.getByRole('region', { name: 'Como ler' }).getByRole('button', { name: /Material parcial/ })).toBeVisible(); await page.waitForTimeout(2500); await shot(page, '51-terreno'); await page.getByRole('button', { name: 'Camadas' }).click(); await page.getByLabel('Números das torres').uncheck(); await expect(page.locator('.tower-names button')).toHaveCount(0); await page.getByLabel('Números das torres').check(); await page.getByRole('button', { name: 'Camadas' }).click();
  await page.getByLabel('Localizar torre').fill('2/1'); const dock = page.getByRole('complementary', { name: 'Torre 2/1' }); await expect(dock).toContainText('Lat./long.', slow); await expect(page.locator('.tower-names button', { hasText: '2/1' })).toBeVisible(slow); await page.waitForTimeout(2500); await shot(page, '51-torre');
  // Trocar o sistema de referência mostra o resultado antes de salvar.
  await page.getByRole('button', { name: 'Camadas' }).click(); await page.getByRole('button', { name: 'Posição da linha' }).click(); const pos = page.getByRole('region', { name: 'Posição da linha' }); const before = await pos.locator('dd').first().innerText(); await pos.getByLabel('Sistema de referência').selectOption('31982'); await expect(pos.locator('dd').first()).not.toHaveText(before); await pos.getByRole('button', { name: 'Cancelar' }).click(); await expect(pos).toHaveCount(0);
});

test('fuso errado é percebido pelo relevo e corrigido com um clique', async ({ page }) => {
  // Relevo fictício: só as posições do fuso 23S têm as cotas da lista.
  await page.route(/elevation-tiles-prod\/terrarium\/11\//, (r) => { const x = Number(r.request().url().split('/').at(-2)); const lon = (x / 2048) * 360 - 180; return lon > -48.5 && lon < -42 ? r.fallback() : r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: readFileSync('tests/fixtures/satelite.png') }); });
  const sql = (q: string) => fetch('http://localhost:54321/sql', { method: 'POST', body: q });
  await sql("update public.tower_revisions set ground_elevation_m = 203 where true"); await sql("update public.projects set crs_epsg=31981 where code='EXEMPLO-01'"); await page.goto('/#/ambiente'); await page.reload(); await expect(page.getByRole('alert')).toContainText('fuso errado', slow); await page.getByRole('button', { name: 'Usar SIRGAS 2000 / UTM 23S' }).click(); await expect(page.getByText('Linha reposicionada em SIRGAS 2000 / UTM 23S')).toBeVisible(); await expect(page.getByRole('alert').filter({ hasText: 'fuso errado' })).toHaveCount(0);
});

test('telas de situação não caem quando as listas chegam por último', async ({ page }) => {
  await page.route(/config_options/, async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
  for (const u of ['ambiente', 'composicao/quadro', 'montagem', 'composicao', 'dashboard', '', 'saida', 'expedicao', 'operacao', 'relatorios', 'estoque']) { await page.goto('/#/' + u); await page.reload(); await page.waitForTimeout(1100); await expect(page.getByText('Esta tela encontrou um erro.')).toHaveCount(0); }
});

test('linha do tempo 4D percorre só os registros reais, na mesma tela', async ({ page }) => {
  await page.goto('/#/ambiente'); await page.getByRole('button', { name: 'Linha do tempo', exact: true }).click(); const bar = page.getByRole('region', { name: 'Linha do tempo 4D' }); await expect(bar.getByText('Neste dia:')).toBeVisible(); await expect(bar).toContainText('itens recebidos'); await expect(bar).toContainText('para fundação');
  const box = page.getByRole('region', { name: 'Como ler' }); const now = await box.getByRole('button', { name: /Material parcial/ }).innerText(); await shot(page, '52-evolucao');
  // Antes do primeiro registro nada está disponível.
  await bar.getByRole('textbox', { name: 'De' }).fill('2020-01-01'); await bar.getByLabel('Data na linha do tempo').fill('0'); await expect(box.getByRole('button', { name: /Pendente de material/ })).toContainText('4'); await expect(page.getByText('Situação em 01/01/2020')).toBeVisible(); await expect(bar).toContainText('nenhum registro');
  // A reprodução vai de registro em registro, sem passar por dias vazios.
  await bar.getByRole('button', { name: 'Reproduzir' }).click(); await expect(box.getByRole('button', { name: /Material parcial/ })).toHaveText(now, { timeout: 15000, useInnerText: true }); await page.getByRole('button', { name: 'Linha do tempo', exact: true }).click(); await expect(page.getByText(/^Situação de hoje/)).toBeVisible();
});

test('leitura de fundação e de montagem, sobrevoo e ajustes da vista', async ({ page }) => {
  test.setTimeout(150000); await page.goto('/#/ambiente'); const key = page.getByRole('region', { name: 'Como ler' }), cards = page.getByRole('region', { name: 'Indicadores da linha' }); await expect(key.getByRole('button', { name: /Material parcial/ })).toBeVisible(); await page.getByRole('button', { name: 'Fundação', exact: true }).click(); await expect(key.getByRole('button', { name: /Apta para fundação/ })).toBeVisible(); await expect(cards.getByRole('button', { name: /^Aptas fundação/ })).toBeVisible();
  await cards.getByRole('button', { name: /^Aptas montagem/ }).click(); await expect(key.getByRole('button', { name: /Apta para montagem/ })).toBeVisible(); await expect(key.getByRole('button', { name: /Material parcial/ })).toHaveAttribute('aria-pressed', 'false'); await expect(key.getByRole('button', { name: /Em montagem|concluída/ })).toHaveCount(0); await cards.getByRole('button', { name: /^Torres/ }).click(); await expect(key.getByRole('button', { name: /Pendente de material/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Camadas' }).click(); await page.getByLabel('Exagero do relevo').fill('2'); await expect(page.getByText('Relevo 2×')).toBeVisible(); await page.getByLabel('Tamanho das torres').selectOption('Ampliado 3×'); await page.getByRole('button', { name: 'Camadas' }).click();
  await page.getByRole('button', { name: 'Sobrevoar' }).click(); const fly = page.getByRole('region', { name: 'Sobrevoo' }); await expect(fly).toContainText('Sobrevoando', slow); await shot(page, '56-sobrevoo'); await expect(fly).toHaveCount(0, { timeout: 90000 }); await expect(page.getByRole('button', { name: 'Sobrevoar' })).toBeVisible();
});

test('perfil longitudinal e grade usam os mesmos dados e a mesma torre do mapa', async ({ page }) => {
  await page.goto('/#/ambiente/perfil'); const rows = page.getByRole('region', { name: 'Perfil longitudinal' }); await expect(rows.getByRole('button')).toHaveCount(4); await shot(page, '57-perfil-fileiras'); await rows.getByRole('button', { name: /^Torre 1\/2, XA1, Material parcial, \d+%/ }).click(); await expect(page.getByRole('complementary', { name: 'Torre 1/2' })).toBeVisible(); await expect(rows.getByRole('button', { name: /^Torre 1\/2/ })).toHaveAttribute('aria-pressed', 'true'); await page.getByRole('complementary', { name: 'Torre 1/2' }).getByRole('button', { name: /Fechar/ }).click(); await page.getByRole('button', { name: 'Contínuo' }).click();
  const nav = page.getByRole('navigation', { name: 'Visualização' }), profile = page.getByRole('img', { name: /^Perfil longitudinal/ }); await expect(profile).toHaveAccessibleName(/torres 1\/1 a 2\/2 de 4/); await expect(page.locator('.maplibregl-canvas')).toBeHidden(); await shot(page, '57-perfil');
  const box = (await profile.boundingBox())!; const sheet = page.getByRole('complementary', { name: 'Torre 1/2' }); await page.mouse.move(box.x + box.width / 2 - 62, box.y + box.height / 2); await expect(page.getByRole('tooltip')).toContainText('1/2'); await page.mouse.click(box.x + box.width / 2 - 62, box.y + box.height / 2); await expect(sheet).toBeVisible(); await expect(sheet).toContainText('No pátio');
  await nav.getByRole('button', { name: 'Grade de Estruturas' }).click(); await expect(page).toHaveURL(/ambiente\/grade\?torre=/); const grid = page.getByRole('region', { name: 'Grade de estruturas' }); await expect(grid.getByRole('button')).toHaveCount(4); await expect(grid.getByRole('button', { name: /^Torre 1\/2, XA1, Material parcial, \d+%/ })).toHaveAttribute('aria-pressed', 'true'); await shot(page, '58-grade');
  await grid.getByRole('button', { name: /^Torre 2\/1/ }).click(); await page.getByRole('region', { name: 'Como ler' }).getByRole('button', { name: /Material expedido/ }).click(); await expect(grid.getByRole('button')).toHaveCount(3); await nav.getByRole('button', { name: '3D Geográfico' }).click(); await expect(page.getByRole('complementary', { name: 'Torre 2/1' })).toBeVisible(); await expect(page.locator('.tower-names button.on')).toHaveText('2/1', slow);
  await nav.getByRole('button', { name: 'Perfil Longitudinal' }).click(); await profile.focus(); await page.keyboard.press('-'); await page.getByRole('button', { name: 'Aproximar o perfil' }).click(); await page.getByRole('button', { name: 'Linha do tempo', exact: true }).click(); await expect(page.getByRole('region', { name: 'Linha do tempo 4D' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Sobrevoar' })).toHaveCount(0);
});

test('ambiente único: cores seguem os lançamentos, a torre abre ao lado e segue as medidas da lista', async ({ page }) => {
  await page.goto('/#/ambiente/3d'); await expect(page).toHaveURL(/#\/ambiente$/); await expect(page.getByText('Torre simplificada:')).toBeVisible(); await expect(page.locator('canvas')).toBeVisible(); await page.waitForTimeout(1500); await shot(page, '53-linha-3d');
  await page.getByLabel('Localizar torre').fill('1/1'); const dock = page.getByRole('complementary', { name: /^Torre/ }); await expect(dock).toContainText('XA1', slow); await expect(dock).toContainText('itens disponíveis', slow); await expect(dock).toContainText('no canteiro', slow); await page.waitForTimeout(2500); await shot(page, '54-torre');
  const tag = page.locator('.tower-names button', { hasText: '1/1' }); await expect(tag).toHaveCSS('border-top-color', 'rgb(56, 189, 248)', slow);
  await page.getByRole('button', { name: 'Próxima torre' }).click(); await expect(dock.getByRole('heading', { name: 'Torre 1/2' })).toBeVisible(slow); await page.getByLabel('Localizar torre').fill('2/1'); await expect(dock).toContainText('XE1', slow); await dock.getByRole('tab', { name: '3D' }).click(); await expect(dock.getByText('até a engenharia informar as medidas do tipo XE1')).toBeVisible(); await page.waitForTimeout(1200); await shot(page, '55-estaiada');
  await page.goto('/#/composicao/regras'); await page.getByRole('row', { name: 'XE1' }).getByRole('button').click(); const d = page.getByRole('dialog'); await d.getByLabel('Distância entre as bases').fill('16'); await d.getByLabel('Distância entre os topos').fill('30'); await d.getByLabel('Distância do eixo ao estai').fill('24'); await d.getByRole('button', { name: 'Salvar medidas' }).click(); await expect(page.getByText('Medidas do desenho salvas.')).toBeVisible();
});

test('pesquisa rápida acha torre e material; endereços antigos continuam valendo', async ({ page }) => {
  await page.keyboard.press('Control+k'); await page.getByLabel('Pesquisar torre, material').fill('1/2'); await page.getByRole('button', { name: /^Torre 1\/2/ }).click(); await expect(page.getByRole('complementary', { name: 'Torre 1/2' })).toBeVisible();
  await page.goto('/#/composicao/matrizes'); await expect(page).toHaveURL(/administracao\/matrizes/); await page.goto('/#/projetos'); await expect(page).toHaveURL(/#\/administracao/); await page.goto('/#/montagem'); await expect(page).toHaveURL(/estoque\/torres$/); await page.goto('/#/expedicao'); await expect(page).toHaveURL(/#\/saida/); await page.goto('/#/operacao/stubs'); await expect(page).toHaveURL(/recebimento\/stubs/); await page.goto('/#/estoque/volumes?q=sem-dono-1'); await expect(page.getByRole('button', { name: 'SEM-DONO-1' })).toBeVisible();
  await page.goto('/#/estoque'); await page.getByRole('row', { name: /TORRE BASICA - XA1.*1\/2/ }).click(); await expect(page.getByRole('dialog').getByRole('row').nth(1)).toBeVisible(); await page.waitForTimeout(300); await shot(page, '58-material');
});

test('pátio 3D usa o local e as medidas do cadastro', async ({ page }) => {
  await page.goto('/#/estoque/patio'); await expect(page.getByText('Nenhum local tem posição e dimensões.')).toBeVisible(); await expect(page.getByText('2 volumes fora do desenho')).toBeVisible();
  await page.goto('/#/estoque/locais'); await page.getByRole('button', { name: 'Criar vários' }).click(); const d = page.getByRole('dialog'); await d.getByLabel('Tipo').selectOption('Quadra'); await d.getByLabel('Início do código').fill('Q'); await d.getByLabel('Até').fill('4'); for (const [k, v] of [['Posição X do primeiro', '0'], ['Posição Y do primeiro', '12'], ['Comprimento (m)', '30'], ['Largura (m)', '8'], ['Espaço entre eles', '2,5']]) await d.getByLabel(k).fill(v); await d.getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('4 locais criados.')).toBeVisible();
  const r = await (await fetch('http://localhost:54321/sql', { method: 'POST', body: "select code, pos_y_m::float y from public.inventory_locations where code like 'Q%' order by code" })).json(); expect(r).toEqual([{ code: 'Q1', y: 12 }, { code: 'Q2', y: 22.5 }, { code: 'Q3', y: 33 }, { code: 'Q4', y: 43.5 }]);
  await page.getByRole('button', { name: 'R1' }).click(); for (const [k, v] of [['Posição X (m)', '0'], ['Posição Y (m)', '0'], ['Comprimento (m)', '30'], ['Largura (m)', '8']]) await d.getByLabel(k).fill(v); await d.getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('Local salvo.')).toBeVisible();
  await page.goto('/#/estoque/patio'); await expect(page.getByRole('img', { name: 'Pátio em 3D com 5 locais e 2 volumes' })).toBeVisible(); await page.getByLabel('Localizar volume').fill('sem-dono-1'); await expect(page.locator('aside').getByText('SEM-DONO-1')).toBeVisible(); await page.waitForTimeout(1500); await shot(page, '56-patio');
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
