import { expect, test, type Page } from '@playwright/test';
import { tiles } from './tiles';

// Fluxo completo com arquivos fictícios. O banco é o mesmo do fase1.spec.ts, que roda antes.
const sql = async (q: string) => { const r = await fetch('http://localhost:54321/sql', { method: 'POST', body: q }); const j = await r.json(); if (!r.ok) throw new Error(j.erro); return j; };
const shot = (page: Page, name: string) => page.screenshot({ path: `capturas/${name}.png` });
const F = 'tests/fixtures/';
test.describe.configure({ mode: 'serial' });
let errors: string[] = [];
test.beforeEach(async ({ page }) => { errors = []; page.on('pageerror', (e) => errors.push(e.message)); await tiles(page); await page.goto('/'); await page.getByLabel('E-mail').fill('admin@exemplo.test'); await page.getByLabel('Senha').fill('teste1234'); await page.getByRole('button', { name: 'Entrar', exact: true }).click(); await expect(page.getByLabel('Projeto aberto')).toBeVisible(); });
test.afterEach(() => expect(errors).toEqual([]));

test('importa a lista, confere e grava a revisão', async ({ page }) => {
  await page.goto('/#/projetos/lista'); await page.locator('input[type=file]').setInputFiles(F + 'lista-0A.xlsx');
  const d = page.getByRole('dialog'); await expect(d.getByText('4 torres')).toBeVisible(); await expect(d.getByLabel('Revisão', { exact: true })).toHaveValue('0A'); await expect(d.getByText('PORTICO')).toBeVisible();
  await d.getByRole('button', { name: 'Conferir ou trocar as colunas' }).click(); await expect(d.getByLabel('Perna C (m)').locator('option:checked')).toContainText('PERNAS');
  await d.getByRole('button', { name: 'Confirmar revisão' }).click(); await expect(page.getByText('Revisão 0A confirmada. 0 torres calculadas, 4 com pendência.')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(F + 'lista-0A.xlsx'); await page.getByRole('dialog').getByRole('button', { name: 'Confirmar revisão' }).click(); await expect(page.getByRole('alert')).toContainText('já foi importada');
});

test('importa matrizes em PDF, aprova e calcula a composição', async ({ page }) => {
  await page.goto('/#/projetos/matrizes'); await expect(page.getByText('Falta matriz para:')).toBeVisible();
  for (const [t, done] of [['XA1', 'Matriz XA1 aprovada. 2 torres calculadas, 2 com pendência.'], ['XE1', 'Matriz XE1 aprovada. 3 torres calculadas, 1 com pendência.']]) {
    await page.locator('input[type=file]').setInputFiles(`${F}matriz-${t}.pdf`); const d = page.getByRole('dialog', { name: `Conferir matriz ${t}` }); await expect(d.getByText('A soma das peças confere')).toBeVisible();
    if (t === 'XE1') { await expect(d.getByLabel('Altura do mastro sem extensão')).not.toHaveValue(''); await d.getByLabel('Altura do mastro sem extensão').fill('25,5'); } else await expect(d.getByLabel('Altura do mastro sem extensão')).toHaveCount(0);
    await d.getByRole('button', { name: 'Confirmar matriz' }).click(); await expect(page.getByText(done)).toBeVisible(); await expect(d).toBeHidden();
  }
  await page.goto('/#/composicao/regras'); await page.getByRole('row', { name: 'XE1' }).getByRole('button').click(); await expect(page.getByRole('row', { name: 'P/ MASTRO 2' })).toContainText('Aprovada');
  await page.goto('/#/composicao?filtro=pendencia'); await page.getByRole('button', { name: '2/2' }).click(); await expect(page.getByRole('dialog').getByText('Perna C de 75 m sem volume correspondente')).toBeVisible();
});

test('nova revisão mostra o que mudou e recalcula só o necessário', async ({ page }) => {
  await page.goto('/#/projetos/lista'); await page.locator('input[type=file]').setInputFiles(F + 'lista-0B.xlsx'); const d = page.getByRole('dialog');
  await expect(d.getByText('0 novas, 1 com mudança')).toBeVisible(); await expect(d.getByText('Alteradas: 2/2')).toBeVisible(); await d.getByRole('button', { name: 'Confirmar revisão' }).click(); await expect(page.getByText('4 torres calculadas.')).toBeVisible();
  await page.getByRole('button', { name: '1 alterada,' }).click(); await expect(page.getByRole('dialog')).toContainText('perna C: de 75 para 3');
  expect((await sql("select count(*)::int n from engineering_revisions"))[0].n).toBe(2);
});

test('pátio, recebimento, reserva, expedição e entrega', async ({ page }) => {
  await page.goto('/#/estoque/locais'); await page.getByRole('button', { name: 'Criar vários' }).click(); await page.getByLabel('Tipo').selectOption('Rua'); await page.getByLabel('Início do código').fill('R'); await page.getByLabel('Até').fill('3'); await page.getByRole('button', { name: 'Salvar' }).click(); await expect(page.getByText('3 locais criados.')).toBeVisible();
  await page.goto('/#/operacao/notas'); await page.getByRole('button', { name: 'Receber por etiqueta' }).click(); const d = page.getByRole('dialog', { name: 'Registrar recebimento' }); await d.getByLabel('Número da NF').fill('4567');
  const line = (n: number) => d.locator('fieldset').nth(n);
  const add = async (n: number, vol: string, copies: string) => { if (n) await d.getByRole('button', { name: 'Adicionar volume' }).click(); await line(n).getByLabel('Tipo').selectOption('XA1'); await line(n).getByLabel('Volume da matriz').selectOption(vol); await line(n).getByLabel('Volumes iguais').fill(copies); };
  await add(0, 'TORRE BASICA - XA1 · vol. 1/2', '1'); await line(0).getByLabel('Local no pátio').selectOption('R1'); await add(1, 'TORRE BASICA - XA1 · vol. 2/2', '1'); await add(2, 'EXT 6,0M - XA1 · vol. 1/1', '1'); await add(3, 'PERNA 3,0M - XA1 · vol. 1/1', '5');
  await d.getByRole('button', { name: 'Adicionar volume' }).click(); await line(4).getByLabel('Etiqueta (se houver)').fill('sem-dono-1'); await line(4).getByLabel('Etiqueta (se houver)').blur(); await line(4).getByLabel('Tipo').selectOption('');
  await shot(page, '20-recebimento'); await d.getByRole('button', { name: 'Confirmar recebimento' }).click(); await expect(page.getByRole('dialog', { name: 'Recebimento registrado' })).toContainText('9 volumes'); await page.getByRole('dialog').getByRole('button', { name: 'Fechar', exact: true }).last().click();
  await page.goto('/#/estoque?filtro=unidentified'); await page.getByRole('button', { name: 'SEM-DONO-1' }).click(); await page.getByRole('button', { name: 'Identificar' }).click(); await page.getByRole('dialog', { name: 'Identificar' }).getByLabel('Grupo de material').selectOption('Ferragens'); await page.getByLabel('Justificativa').fill('Etiqueta lida no pátio'); await page.getByRole('button', { name: 'Salvar identificação' }).click(); await expect(page.getByText('Volume identificado')).toBeVisible();
  await page.goto('/#/composicao/quadro'); await expect(page.getByRole('button', { name: 'Torre 1/1, XA1, Apta para montagem' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Torre 1/2, XA1, Com pendência: Falta TB, P 3,0' })).toBeVisible(); await expect(page.getByRole('row', { name: /^XA1/ })).toContainText('33%');
  await page.goto('/#/saida'); await page.getByRole('button', { name: 'Nova solicitação' }).click(); const f = page.getByRole('form', { name: 'Solicitação de material' }); await f.getByLabel('Torre', { exact: true }).fill('1/1'); await expect(f.getByRole('region', { name: 'Composição da torre 1/1' }).getByRole('row')).toHaveCount(5); await expect(f.getByRole('region', { name: 'Composição da torre 1/1' })).not.toContainText('XE1'); await f.getByRole('button', { name: 'Incluir volumes da torre (4)' }).click(); await expect(f.getByRole('row')).toHaveCount(5); await expect(f.getByLabel('Quantidade, item 4')).toHaveValue('4'); await f.getByLabel('Local de entrega').fill(''); await f.getByRole('button', { name: 'Salvar solicitação' }).click(); const sheet = page.getByRole('dialog', { name: 'Solicitação 1 · OE-0001' }); await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Confirmar saída' }).click(); await page.getByRole('dialog', { name: 'Confirmar a saída?' }).getByRole('button', { name: 'Confirmar saída' }).click(); await expect(page.getByRole('alert')).toContainText('destino e placa');
  await sheet.getByRole('button', { name: 'Editar' }).click(); await page.getByLabel('Local de entrega').fill('Praça da torre 1/1'); await page.getByLabel('Placa').fill('abc1d23'); await page.getByRole('button', { name: 'Salvar solicitação' }).click(); await expect(page.getByRole('heading', { name: 'Editar OE-0001' })).toBeHidden();
  await sheet.getByRole('button', { name: 'Confirmar saída' }).click(); await page.getByRole('dialog', { name: 'Confirmar a saída?' }).getByRole('button', { name: 'Confirmar saída' }).click(); await expect(page.getByText('Saída confirmada.')).toBeVisible();
  await page.getByRole('button', { name: 'Registrar chegada ao canteiro' }).click(); await page.getByRole('button', { name: 'Chegou tudo' }).click(); await expect(page.getByText('Chegada ao canteiro registrada.')).toBeVisible();
  expect((await sql("select state, count(*)::int n from volume_labels group by 1 order by 1"))).toEqual([{ state: 'delivered', n: 7 }, { state: 'stored', n: 2 }]);
});

test('montagem é separada da logística e o painel reflete a operação', async ({ page }) => {
  await page.goto('/#/montagem'); await expect(page.getByRole('row', { name: '1/1' })).toContainText('Não iniciada'); await page.getByRole('button', { name: '1/1' }).click();
  await expect(page.getByText('A torre está liberada automaticamente para montagem.')).toBeVisible(); await page.getByRole('button', { name: 'Programar', exact: true }).click(); await page.getByLabel('Data prevista de montagem').fill('2026-01-09'); await page.getByRole('button', { name: 'Salvar', exact: true }).click(); await expect(page.getByText('09/01/2026, em atraso')).toBeVisible();
  await page.getByRole('button', { name: 'Apontar montagem' }).click(); const d = page.getByRole('dialog', { name: 'Apontar montagem' }); await d.getByLabel('Situação').selectOption('Em montagem'); await d.getByLabel('Início da montagem').fill('2026-01-10'); await d.getByLabel('Avanço físico').fill('40'); await d.getByLabel('Equipe').fill('Equipe A'); await d.getByLabel('Foto ou documento').setInputFiles('public/icone.svg'); await d.getByRole('button', { name: 'Salvar apontamento' }).click(); await expect(page.getByText('Apontamento salvo.')).toBeVisible();
  await page.getByRole('tab', { name: 'Montagem' }).click(); await expect(page.getByRole('dialog')).toContainText('Equipe A'); await expect(page.getByRole('button', { name: 'icone.svg' })).toBeVisible();
  await page.goto('/#/dashboard'); await expect(page.getByText('Volumes recebidos')).toBeVisible(); await expect(page.locator('dl').first()).toContainText('Em montagem1');
  // Datas previstas coladas do Excel: linha errada impede a gravação e diz qual é.
  await page.goto('/#/montagem'); await page.getByRole('button', { name: 'Programar montagem' }).click(); const g = page.getByRole('dialog', { name: 'Programar montagem' }); await g.getByLabel('Torre e data prevista').fill('Torre\tData\n1/2\t15/01/2030\n9/9\t16/01/2030'); await expect(g.getByText('9/9 16/01/2030 (torre não encontrada)')).toBeVisible(); await expect(g.getByRole('button', { name: 'Salvar 2 datas' })).toBeDisabled(); await g.getByLabel('Torre e data prevista').fill('1/2\t15/01/2030'); await g.getByRole('button', { name: 'Salvar 1 data' }).click(); await expect(page.getByText('1 torre programada.')).toBeVisible(); await expect(page.getByRole('row', { name: /1\/2 XA1/ })).toContainText('15/01/2030');
});

test('telas cheias para conferência visual', async ({ page }) => {
  for (const [n, u] of [['30-dashboard', 'dashboard'], ['30-ambiente', 'ambiente'], ['31-lista', 'projetos/lista'], ['32-matrizes', 'projetos/matrizes'], ['33-composicao', 'composicao'], ['33-grade', 'composicao/quadro'], ['34-volumes', 'composicao/volumes'], ['35-regras', 'composicao/regras'], ['36-operacao', 'operacao'], ['37-estoque', 'estoque?filtro='], ['38-material', 'estoque'], ['39-locais', 'estoque/locais'], ['40-saida', 'saida'], ['40-expedicao', 'expedicao'], ['44-movimentos', 'estoque/movimentacoes'], ['45-recebimento', 'recebimento/novo'], ['41-montagem', 'montagem']]) {
    await page.goto('/#/' + u); await page.waitForTimeout(700); await shot(page, n);
  }
  await page.goto('/#/composicao/quadro'); await page.getByRole('button', { name: 'Torre 1/2,' }).click(); await page.waitForTimeout(500); await shot(page, '42-ficha');
  await page.goto('/#/composicao/regras'); await page.getByRole('row', { name: 'XE1' }).getByRole('button').click(); await page.waitForTimeout(500); await shot(page, '43-regras-tipo');
});
