import { expect, test, type Page } from '@playwright/test';
import { tiles } from './tiles';

const sql = async (q: string) => { const r = await fetch('http://localhost:54321/sql', { method: 'POST', body: q }); const j = await r.json(); if (!r.ok) throw new Error(j.erro); return j; };
const shot = (page: Page, name: string) => page.screenshot({ path: `capturas/${name}.png` });
const PASS = 'teste1234';
async function signup(page: Page, name: string, email: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Solicitar acesso' }).click();
  await page.getByLabel('Nome completo').fill(name); await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill('curta'); await page.getByRole('button', { name: 'Solicitar acesso' }).click();
  await expect(page.getByRole('alert')).toContainText('8 caracteres');
  await page.getByLabel('Senha').fill(PASS); await page.getByRole('button', { name: 'Solicitar acesso' }).click();
  await expect(page.getByRole('status')).toContainText('Confirme o e-mail');
}
async function login(page: Page, email: string) {
  await page.goto('/'); await page.getByLabel('E-mail').fill(email); await page.getByLabel('Senha').fill(PASS); await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}
test.describe.configure({ mode: 'serial' });
let errors: string[] = [];
test.beforeEach(async ({ page }) => { errors = []; page.on('pageerror', (e) => errors.push(e.message)); await tiles(page); });
test.afterEach(() => expect(errors).toEqual([]));

test('cadastro fica pendente até o administrador liberar', async ({ page }) => {
  await signup(page, 'Administrador Teste', 'admin@exemplo.test');
  await signup(page, 'Operador Teste', 'operador@exemplo.test');
  await shot(page, '01-solicitar');
  await login(page, 'operador@exemplo.test');
  await expect(page.getByRole('heading', { name: 'Aguardando liberação' })).toBeVisible();
  await page.getByRole('button', { name: 'Sair' }).click();
  await page.getByLabel('E-mail').fill('operador@exemplo.test'); await page.getByLabel('Senha').fill('errada123'); await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('incorretos');
  await shot(page, '02-entrar');
  await sql("update public.users_profiles set status='active', is_admin=true where email='admin@exemplo.test'");
});

test('administrador cadastra projeto com lotes, empresas e responsável', async ({ page }) => {
  await login(page, 'admin@exemplo.test');
  await page.getByRole('link', { name: 'Cadastrar o primeiro projeto' }).click();
  await page.getByLabel('Código', { exact: true }).fill('EXEMPLO-01'); await page.getByLabel('Nome do projeto').fill('Projeto de exemplo para teste');
  await page.getByLabel('Identificação da LT').fill('LT de exemplo'); await page.getByLabel('Origem').fill('Subestação A'); await page.getByLabel('Destino').fill('Subestação B');
  await page.getByLabel('Tensão (kV)').fill('500'); await page.getByLabel('Extensão (km)').fill('abc');
  await page.getByRole('button', { name: 'Nova construtora' }).click();
  const co = page.getByRole('dialog', { name: 'Nova empresa' });
  await co.getByLabel('Nome').fill('Construtora Exemplo'); await co.getByLabel('CNPJ').fill('123'); await co.getByRole('button', { name: 'Salvar empresa' }).click();
  await expect(co.getByRole('alert')).toContainText('14 números');
  await co.getByLabel('CNPJ').fill('12.345.678/0001-99'); await co.getByRole('button', { name: 'Salvar empresa' }).click();
  await expect(co).toBeHidden();
  await expect(page.getByLabel('Construtora', { exact: true }).locator('option:checked')).toHaveText('Construtora Exemplo');
  await page.getByRole('button', { name: 'Salvar projeto' }).click();
  await expect(page.getByRole('alert')).toContainText('Extensão inválida');
  await page.getByLabel('Extensão (km)').fill('1.258,4');
  await page.getByRole('button', { name: 'Salvar projeto' }).click();
  await expect(page.getByRole('alert')).toContainText('pelo menos um lote');
  await page.getByLabel('Código do trecho 1').fill('Lote 1');
  await page.getByRole('button', { name: 'Adicionar trecho' }).click(); await page.getByLabel('Código do trecho 2').fill('Lote 2');
  await page.getByRole('button', { name: 'Adicionar responsável' }).click(); await page.getByLabel('Nome do responsável 1').fill('Responsável Exemplo');
  await page.getByLabel('Sistema de referência').selectOption({ label: 'SIRGAS 2000 / UTM 23S (EPSG:31983)' });
  await page.getByRole('button', { name: 'Salvar projeto' }).click();
  await expect(page.getByRole('alert')).toContainText('confirmação do sistema');
  await page.getByLabel('Confirmo que este sistema').check();
  await shot(page, '03-formulario');
  await page.getByRole('button', { name: 'Salvar projeto' }).click();
  await expect(page.getByText('Projeto cadastrado.', { exact: true })).toBeVisible();
  const [p] = await sql("select length_km, voltage_kv, crs_epsg, crs_confirmed_at is not null c, (select count(*)::int from lots) lots from projects");
  expect(p).toEqual({ length_km: '1258.400', voltage_kv: '500.00', crs_epsg: 31983, c: true, lots: 2 });
  await page.getByRole('button', { name: 'EXEMPLO-01' }).click();
  await expect(page.getByRole('dialog')).toContainText('1.258,4 km'); await page.waitForTimeout(250); await shot(page, '04-detalhe');
  await page.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('link', { name: 'Dashboard' }).click(); await expect(page.getByText('Importar a lista de construção')).toBeVisible(); await shot(page, '05-dashboard');
});

test('edição simultânea não sobrescreve a de outra pessoa', async ({ page }) => {
  await login(page, 'admin@exemplo.test'); await page.getByRole('link', { name: 'Administração' }).click();
  await page.getByRole('button', { name: 'EXEMPLO-01' }).click(); await page.getByRole('button', { name: 'Editar' }).click();
  await sql("update public.projects set notes='alterado por outra pessoa' where true");
  await page.getByLabel('Nome do projeto').fill('Nome conflitante'); await page.getByRole('button', { name: 'Salvar projeto' }).click();
  await expect(page.getByRole('alert')).toContainText('alterado por outra pessoa');
  await page.getByRole('button', { name: 'Cancelar' }).click(); await page.getByRole('button', { name: 'Descartar' }).click();
  await page.reload(); await page.getByRole('button', { name: 'EXEMPLO-01' }).click(); await page.getByRole('button', { name: 'Editar' }).click();
  await page.getByLabel('Remover trecho Lote 2').click(); await page.getByRole('button', { name: 'Salvar projeto' }).click();
  await expect(page.getByText('Projeto atualizado.')).toBeVisible();
  expect((await sql('select name, notes, (select count(*)::int from lots) l from projects'))[0]).toEqual({ name: 'Projeto de exemplo para teste', notes: 'alterado por outra pessoa', l: 1 });
});

test('administração: acesso, permissões, listas e auditoria', async ({ page }) => {
  await sql(`insert into public.projects(code,name,status_id) select 'OUTRO-02','Outro projeto',id from public.config_options where domain='project_status' and code='planned'`);
  await login(page, 'admin@exemplo.test'); await page.getByRole('link', { name: 'Configurações' }).click(); await expect(page.getByRole('heading', { name: 'Administração' })).toBeVisible();
  await page.getByRole('link', { name: 'Usuários' }).click(); await shot(page, '06-usuarios');
  await page.getByRole('button', { name: 'Liberar acesso' }).click(); await page.getByRole('button', { name: 'Salvar acesso' }).click();
  await expect(page.getByRole('alert')).toContainText('pelo menos um projeto');
  await page.getByLabel('EXEMPLO-01').selectOption('Logística'); await page.getByRole('button', { name: 'Salvar acesso' }).click();
  await expect(page.getByText('Acesso atualizado.')).toBeVisible();
  await page.getByRole('row', { name: 'admin@exemplo.test' }).getByRole('button').click(); await page.getByRole('checkbox', { name: 'Administrador' }).uncheck();
  await page.getByLabel('EXEMPLO-01').selectOption('Gestão'); await page.getByRole('button', { name: 'Salvar acesso' }).click();
  await expect(page.getByRole('alert')).toContainText('pelo menos um administrador'); await page.getByRole('button', { name: 'Cancelar' }).click();
  await page.getByRole('link', { name: 'Perfis e permissões' }).click();
  await page.getByLabel('Logística: Alterar o cadastro do projeto').click(); await expect(page.getByLabel('Logística: Alterar o cadastro do projeto')).toBeChecked(); await shot(page, '07-perfis');
  await page.getByRole('link', { name: 'Situações e listas' }).click(); await page.getByRole('button', { name: 'Novo item' }).click();
  await page.getByLabel('Nome').fill('Em mobilização'); await page.getByLabel('O sistema trata como').selectOption('Planejado'); await page.getByRole('button', { name: 'Salvar item' }).click();
  await expect(page.getByRole('row', { name: 'Em mobilização' })).toBeVisible();
  await page.getByRole('button', { name: 'Subir Em mobilização' }).click(); await expect(page.locator('tbody tr').nth(3)).toContainText('Em mobilização'); await shot(page, '08-listas');
  await page.getByRole('button', { name: 'Excluir Em mobilização' }).click(); await page.getByRole('button', { name: 'Excluir', exact: true }).click(); await expect(page.getByRole('row', { name: 'Em mobilização' })).toBeHidden();
  await page.getByRole('link', { name: 'Empresas' }).click(); await expect(page.getByText('12.345.678/0001-99')).toBeVisible();
  await page.getByRole('link', { name: 'Auditoria' }).click(); await page.getByRole('button', { name: 'administrador, situação' }).or(page.getByRole('button', { name: 'situação' })).first().click(); await expect(page.getByText('de aguardando liberação para ativo')).toBeVisible(); await shot(page, '09-auditoria');
});

test('operador vê só o seu projeto e só o que o perfil permite', async ({ page }) => {
  await login(page, 'operador@exemplo.test');
  await expect(page.getByLabel('Projeto aberto').locator('option')).toHaveCount(1);
  await page.goto('/#/administracao'); await expect(page.getByRole('heading', { name: 'Administração' })).toBeVisible(); for (const l of ['Usuários', 'Auditoria', 'Cópia de segurança']) await expect(page.getByRole('link', { name: l })).toHaveCount(0); await page.goto('/#/administracao/usuarios'); await expect(page).toHaveURL(/#\/administracao$/);
  await page.getByRole('link', { name: 'Administração' }).click(); await expect(page.getByRole('button', { name: 'Novo projeto' })).toHaveCount(0);
  await page.getByRole('button', { name: 'EXEMPLO-01' }).click(); await expect(page.getByRole('button', { name: 'Editar' })).toBeVisible(); // permissão concedida no teste anterior
  await page.getByRole('button', { name: 'Fechar' }).click();
  await page.keyboard.press('Control+k'); await page.getByLabel('Pesquisar torre, material').fill('relat'); await shot(page, '10-pesquisa'); await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Relatórios' })).toBeVisible();
  await sql("update public.users_profiles set status='blocked' where email='operador@exemplo.test'"); await page.reload();
  await expect(page.getByRole('heading', { name: 'Acesso bloqueado' })).toBeVisible();
});

test('celular e tablet: menu recolhido e sem rolagem lateral da página', async ({ page }) => {
  for (const [w, h] of [[390, 844], [820, 1180]]) {
    await page.setViewportSize({ width: w, height: h }); await page.context().clearCookies(); await page.goto('/'); await page.evaluate(() => localStorage.clear()); await page.reload();
    await login(page, 'admin@exemplo.test'); await expect(page.getByRole('heading', { name: 'Ambiente 3D/4D' })).toBeVisible();
    for (const r of ['', 'projetos', 'projetos?novo=1', 'administracao', 'administracao/perfis', 'administracao/materiais', 'administracao/copia', 'estoque/estrutura', 'administracao/auditoria', 'projetos/lista', 'projetos/matrizes', 'composicao', 'composicao/regras', 'dashboard', 'operacao', 'operacao/notas', 'operacao/stubs', 'estoque', 'estoque/locais', 'saida', 'saida/nova', 'expedicao', 'recebimento/novo', 'estoque/movimentacoes', 'montagem', 'composicao/quadro', 'estoque/patio', 'estoque/volumes', 'relatorios']) {
      await page.goto(`/#/${r}`); await page.waitForTimeout(300);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${r} em ${w}px`).toBe(true);
      if (w === 390 && r === 'projetos?novo=1') { await shot(page, '11-celular-form'); await page.getByRole('button', { name: 'Cancelar' }).click(); }
    }
    await page.goto('/#/'); await page.getByRole('button', { name: 'Abrir menu' }).click(); await page.waitForTimeout(250); if (w === 390) await shot(page, '12-celular-menu');
    await expect(page.getByRole('navigation', { name: 'Módulos' }).getByRole('link')).toHaveText(['Dashboard', 'Ambiente 3D/4D', 'Recebimento', 'Saída de Materiais', 'Estoque e Pátio', 'Relatórios', 'Administração']); await page.getByRole('link', { name: 'Estoque e Pátio' }).click(); await expect(page.getByRole('heading', { name: 'Estoque e Pátio' })).toBeVisible();
  }
});

test('menu recolhido, projeto mantido e tabela com filtros, seleção e exportação', async ({ page }) => {
  await sql("update public.users_profiles set status='active' where email='operador@exemplo.test'"); await login(page, 'admin@exemplo.test'); await page.getByLabel('Projeto aberto').selectOption({ label: 'OUTRO-02 · Outro projeto' }); await page.getByRole('button', { name: 'Recolher menu' }).click(); await page.getByRole('link', { name: 'Recebimento' }).click(); await expect(page.getByLabel('Projeto aberto').locator('option:checked')).toContainText('OUTRO-02'); await page.reload(); await expect(page.getByRole('button', { name: 'Expandir menu' })).toBeVisible(); await expect(page.getByLabel('Projeto aberto').locator('option:checked')).toContainText('OUTRO-02');
  await page.getByRole('button', { name: 'Expandir menu' }).click(); await page.getByRole('button', { name: /^Notificações/ }).click(); await expect(page.getByText('projeto sem sistema de referência confirmado')).toBeVisible(); await page.keyboard.press('Escape'); await page.getByRole('link', { name: 'Administração' }).click(); await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.getByRole('button', { name: 'Filtrar colunas' }).click(); await page.getByLabel('Filtrar Tensão (kV)').fill('>300'); await expect(page.locator('tbody tr')).toHaveCount(1); await expect(page.getByText('1 com os filtros de coluna')).toBeVisible(); await page.getByLabel('Filtrar Tensão (kV)').fill(''); await page.getByLabel('Filtrar Projeto', { exact: true }).selectOption('Outro projeto'); await expect(page.locator('tbody tr')).toHaveCount(1); await page.getByRole('button', { name: 'Tirar filtros' }).click();
  await page.getByRole('row', { name: /EXEMPLO-01/ }).getByRole('checkbox').check(); await expect(page.getByText('1 selecionada')).toBeVisible(); for (const k of ['Excel', 'PDF']) { const [x] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: k, exact: true }).click()]); expect(x.suggestedFilename()).toContain(k === 'PDF' ? '.pdf' : '.xlsx'); await x.saveAs(`capturas/tabela.${k.toLowerCase()}`); }
  await page.getByRole('button', { name: 'Usuário conectado' }).click(); await page.getByRole('button', { name: 'Sair' }).click(); await expect(page.getByLabel('E-mail')).toBeVisible();
});
