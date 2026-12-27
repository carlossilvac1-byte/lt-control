import { expect, test, type Page } from '@playwright/test';

// Lançamentos por categoria, importação da planilha, stubs, solicitação com quantidade parcial e romaneio.
const sql = async (q: string) => { const r = await fetch('http://localhost:54321/sql', { method: 'POST', body: q }); const j = await r.json(); if (!r.ok) throw new Error(j.erro); return j; };
const shot = (page: Page, name: string) => page.screenshot({ path: `capturas/${name}.png` });
test.describe.configure({ mode: 'serial' }); let errors: string[] = [];
test.beforeEach(async ({ page }) => { errors = []; page.on('pageerror', (e) => errors.push(e.message)); await page.goto('/'); await page.getByLabel('E-mail').fill('admin@exemplo.test'); await page.getByLabel('Senha').fill('teste1234'); await page.getByRole('button', { name: 'Entrar', exact: true }).click(); await expect(page.getByLabel('Projeto aberto')).toBeVisible(); });
test.afterEach(() => expect(errors).toEqual([]));

test('importa a planilha com prévia, separa o que não pode entrar e não duplica', async ({ page }) => {
  await page.goto('/#/operacao'); await page.getByRole('button', { name: 'Importar planilha' }).click(); const d = page.getByRole('dialog', { name: 'Importar planilha' }); await d.locator('input[type=file]').setInputFiles('tests/fixtures/lancamentos.xlsx');
  await expect(d.getByRole('row', { name: /Cabos/ })).toContainText('2'); await expect(d.getByText('Carretel T1/0002 repetido')).toBeVisible(); await expect(d.getByText('ZZ9 (1 linha)')).toBeVisible(); await expect(d.getByText('volume não encontrado na matriz XA1')).toBeVisible(); await expect(d.getByText('peso unitário 46 kg, e a matriz diz 45 kg')).toBeVisible(); await expect(d.getByText('3 posições de stubs e pinos')).toBeVisible(); await shot(page, '60-importar');
  await d.getByRole('checkbox').check(); await d.getByRole('button', { name: 'Importar 15 lançamentos' }).click(); await expect(page.getByText('18 lançamentos importados.')).toBeVisible();
  await expect(page.getByRole('row', { name: /TORRE BASICA - XE1/ })).toContainText('4001'.slice(0, 1)); await shot(page, '61-ferragem'); await page.getByRole('tab', { name: /Fixadores/ }).click(); await expect(page.getByRole('row', { name: /3001 .*PARAF SEXT M16 X 50/ })).toContainText('30.629'); await shot(page, '62-fixadores'); await page.getByRole('tab', { name: /Cabos/ }).click(); await expect(page.getByRole('row', { name: /T1\/0002/ })).toContainText('2.450');
  await page.getByRole('button', { name: 'Importar planilha' }).click(); await d.locator('input[type=file]').setInputFiles('tests/fixtures/lancamentos.xlsx'); await expect(d.getByRole('button', { name: 'Guardar 1 linha em espera' })).toBeVisible(); await expect(d.getByRole('checkbox')).toHaveCount(0);
});

test('linha em espera entra com um clique quando a matriz é aprovada', async ({ page }) => {
  await page.goto('/#/operacao'); await expect(page.getByText('Aguardando matriz: ZZ9 (1 linha).')).toBeVisible();
  await sql("update public.pending_entries set type='XA1', data = data || '{\"type\":\"XA1\",\"description\":\"EXT 6,0M - XA1 (VOL.1/1)\"}' where type='ZZ9'"); await page.reload(); await page.getByRole('button', { name: 'Lançar 1 linha' }).click(); await expect(page.getByText('1 lançamento incluído no estoque.')).toBeVisible(); await expect(page.getByRole('row', { name: /4002 46080 .*EXT 6,0M - XA1/ })).toContainText('4'); await expect(page.getByText('Aguardando matriz')).toHaveCount(0);
});

test('torres montáveis distribuem o saldo sem repetir volume e reservam kits completos', async ({ page }) => {
  await page.goto('/#/composicao/montaveis'); const row = page.getByRole('row', { name: /^XA1/ }); await expect(row).toContainText('3'); await shot(page, '67-montaveis');
  await expect(page.getByRole('row', { name: /^XE1/ })).toContainText('volumes em falta'); await row.getByRole('button', { name: 'Detalhar' }).click(); const d = page.getByRole('dialog', { name: 'Torres montáveis XA1' }); await expect(d.getByText('3 torres montáveis')).toBeVisible(); await expect(d.getByRole('button', { name: '1/2' })).toBeVisible(); await page.waitForTimeout(400); await shot(page, '68-montaveis-tipo'); await d.getByRole('button', { name: 'Fechar' }).click();
  await page.goto('/#/composicao'); await expect(page.getByRole('row', { name: /2\/2/ })).toContainText('Montável'); await page.goto('/#/'); await expect(page.locator('dl').first()).toContainText('1 reservada, 2 com saldo livre');
});

test('novo lançamento em grade, com colagem do Excel e cancelamento', async ({ page }) => {
  await page.goto('/#/operacao'); await page.getByRole('tab', { name: /Fixadores/ }).click(); await page.getByRole('button', { name: 'Novo lançamento' }).click(); const d = page.getByRole('dialog', { name: 'Lançamento de fixadores' }); await d.getByLabel('Nota fiscal').fill('3003'); await d.getByLabel('Fornecedor').fill('FAB TESTE');
  await d.getByLabel('Romaneio, linha 1').evaluate((el) => { const t = new DataTransfer(); t.setData('text', '77\tARRUELA LISA M16\tARRUELA\t1.000\t0,013\t13\n77\tPALNUT M16\tPALNUT\t500\t0,004\t2'); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true, cancelable: true })); });
  await expect(d.getByLabel('Descrição, linha 2')).toHaveValue('PALNUT M16'); await shot(page, '63-grade'); await d.getByRole('button', { name: 'Salvar lançamento' }).click(); await expect(page.getByText('2 linhas lançadas.')).toBeVisible();
  await page.getByRole('row', { name: /ARRUELA LISA M16/ }).getByRole('button').click(); await page.getByLabel('Motivo do cancelamento').fill('Teste'); await page.getByRole('button', { name: 'Cancelar lançamento' }).click(); await expect(page.getByText('Lançamento cancelado.')).toBeVisible();
  expect((await sql("select count(*)::int n from volume_labels where info->>'category' in ('ARRUELA','PALNUT') and state <> 'written_off'"))[0].n).toBe(1);
  await page.getByRole('tab', { name: /Ferragem/ }).click(); await page.getByRole('button', { name: 'Novo lançamento' }).click(); const g = page.getByRole('dialog', { name: 'Lançamento de ferragem' }); await g.getByLabel('Descrição, linha 1').fill('EXT 6,0M - XA1 (VOL.1/1)'); await expect(g.getByLabel('Torre, linha 1')).toHaveValue('XA1'); await expect(g.getByLabel('Peso unit. (kg), linha 1')).toHaveValue('32'); await g.getByLabel('Descrição, linha 1').fill('EXT 9,0M - XA1 (VOL.1/1)'); await expect(g.getByText('indica um volume que não está')).toBeVisible(); await expect(g.getByRole('button', { name: 'Salvar lançamento' })).toBeDisabled();
});

test('controle de stubs calcula pela posição que limita', async ({ page }) => {
  await page.goto('/#/operacao/stubs'); const row = page.getByRole('row', { name: /^XA1/ }); await expect(row).toContainText('12'); await expect(row).toContainText('6'); await row.getByRole('button').click(); await expect(page.getByRole('dialog').getByRole('row', { name: /801DG/ })).toContainText('Limita'); await shot(page, '64-stubs');
});

test('solicitação com torre e fixadores parciais gera o romaneio no padrão', async ({ page }) => {
  await page.goto('/#/expedicao'); await page.getByRole('button', { name: 'Modelo do romaneio' }).click(); const m = page.getByRole('dialog', { name: 'Modelo do romaneio' }); await m.getByLabel('Título', { exact: true }).fill('SOLICITAÇÃO DE MATERIAL P/ HUB TESTE'); await m.getByLabel('Preço por kg').fill('9,35'); await m.getByRole('button', { name: 'Salvar modelo' }).click(); await expect(page.getByText('Modelo salvo.')).toBeVisible();
  await page.getByRole('button', { name: 'Nova solicitação' }).click(); const d = page.getByRole('dialog', { name: 'Solicitação de material' }); await d.getByLabel('Nº solicitação').fill('237'); for (const [k, v] of [['Trecho', 'CIDADE - UF'], ['Solicitante', 'PESSOA DE TESTE'], ['Cargo/função', 'SUPERVISOR'], ['Frente de serviço', 'PRÉ-MONTAGEM'], ['Motorista', 'MOTORISTA DE TESTE'], ['Tipo de veículo', 'Truck'], ['Placa', 'aaa0a00'], ['Detalhes', 'Tipo XA1: 1/2']]) await d.getByLabel(k).fill(v);
  await d.getByLabel('Torre', { exact: true }).fill('1/2'); await d.getByRole('button', { name: 'Incluir volumes da torre' }).click(); await expect(d.getByLabel('Quantidade, item 3')).toHaveValue('4');
  const add = d.getByLabel('Incluir material do estoque'); await add.fill('PARAF SEXT M16 X 50'); await add.press('Enter'); await d.getByLabel('Quantidade, item 4').fill('99.999'); await expect(d.getByRole('button', { name: 'Salvar solicitação' })).toBeDisabled(); await d.getByLabel('Quantidade, item 4').fill('30.700'); await d.getByLabel('Código SAP, item 4').fill('38009951'); await add.fill('PORCA SEXT P/ M16 M'); await add.press('Enter'); await d.getByLabel('Quantidade, item 5').fill('645'); await shot(page, '65-solicitacao');
  await d.getByRole('button', { name: 'Salvar solicitação' }).click(); const s = page.getByRole('dialog', { name: /Solicitação 237/ }); await expect(s.getByRole('row', { name: /PARAF SEXT M16 X 50/ })).toContainText('30.700 UN'); await shot(page, '66-ficha');
  const [x] = await Promise.all([page.waitForEvent('download'), s.getByRole('button', { name: 'Gerar romaneio' }).click()]); expect(x.suggestedFilename()).toBe('Romaneio 237 - torre 1-2.pdf'); await x.saveAs('capturas/romaneio.pdf');
  await s.getByRole('button', { name: 'Confirmar saída' }).click(); await page.getByRole('dialog', { name: 'Confirmar a saída?' }).getByRole('button', { name: 'Confirmar saída' }).click(); await expect(page.getByText('Saída confirmada.')).toBeVisible();
  await page.goto('/#/operacao'); await page.getByRole('tab', { name: /Fixadores/ }).click(); await expect(page.getByRole('row', { name: /3002 .*PARAF SEXT/ })).toContainText('929'); await expect(page.getByRole('row', { name: /3001 .*PARAF SEXT/ })).toContainText('30.629');
  await page.goto('/#/expedicao'); await page.getByRole('button', { name: 'Nova solicitação' }).click(); await expect(d.getByLabel('Nº solicitação')).toHaveValue('238'); await d.getByLabel('Copiar fixadores e avulsos de').selectOption({ index: 1 }); await expect(page.getByText(/materia(l|is) copiado/)).toBeVisible(); await expect(d.getByLabel('Código SAP, item 1')).toHaveValue('38009951');
});
