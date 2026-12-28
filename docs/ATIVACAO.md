# Ativação

1. **Supabase:** crie um projeto novo, só para o LT Control, na região São Paulo.
2. **Banco:** em *SQL Editor*, cole o conteúdo de `supabase/scripts/instalar-banco.sql` e execute uma vez. O arquivo roda inteiro ou não altera nada.
3. **GitHub:** informe em `.env.production` o endereço do projeto e a chave **pública** (publishable). **Nunca** use a chave secreta.
4. **Publicação:** em *Settings > Pages*, escolha *GitHub Actions* como origem e rode o workflow *Testar e publicar*.
5. **Autenticação:** no Supabase, em *Authentication > URL Configuration*, informe o endereço publicado em *Site URL* e em *Redirect URLs*. Mantenha a confirmação de e-mail ligada e o mínimo de 8 caracteres na senha.
6. **E-mails:** o envio padrão do Supabase serve só para teste. Configure um SMTP próprio em *Authentication* antes de liberar a equipe.
7. **Primeiro administrador:** abra o sistema, use *Solicitar acesso*, confirme o e-mail e execute `supabase/scripts/primeiro-administrador.sql` com o seu e-mail. Os próximos usuários são liberados em *Administração > Usuários*.

## Backup

Com o PostgreSQL client instalado: `pg_dump "<connection string>" --schema=public --schema=private -Fc -f lt-control.dump`.
Os arquivos do Storage precisam de cópia própria. Nunca guarde o backup no repositório. Veja no documento de arquitetura a recomendação de plano.

## Validação da Fase 1

- [ ] Cadastro novo aparece como *Aguardando liberação* e não vê nenhum dado.
- [ ] Projeto real cadastrado com lotes, empresas, prazos e responsáveis.
- [ ] Usuário de outro perfil vê somente os projetos em que foi vinculado.
- [ ] Alterar uma permissão em *Perfis e permissões* muda o que o usuário consegue fazer.
- [ ] Situação criada em *Situações e listas* aparece no cadastro do projeto.
- [ ] Auditoria mostra quem alterou, quando e o valor anterior.

## Atualização da Fase 1 para as Fases 2 a 4

Em banco que já tem a Fase 1, execute `supabase/scripts/atualizar-fases-2-a-4.sql` uma vez no *SQL Editor*. Instalação nova usa só o `instalar-banco.sql`.

## Primeira carga de um projeto

1. *Projetos e Engenharia > Lista de construção*: envie o Excel, escolha a aba vigente, confira os avisos e confirme.
2. *Matrizes de embalagem*: envie uma matriz por tipo de torre (PDF com texto ou o modelo em Excel) e aprove.
3. *Composição de Torres > Regras por tipo*: nas estaiadas, informe a altura do mastro sem extensão. Revise e aprove as regras.
4. *Estoque e Pátio > Locais do pátio*: cadastre ruas, quadras e posições.
5. *Operação Logística*: registre os recebimentos.

## Atualização para as Fases 5 e 6

Execute `supabase/migrations/20261227220000_fase5_6_consultas.sql` uma vez no *SQL Editor*. São apenas consultas novas: nenhuma tabela muda.

- **Mapa:** confirme o sistema de referência em *Projetos e Engenharia > editar projeto*. Sem isso, a linha aparece só em planta UTM.
- **Pátio 3D:** informe posição e dimensões em *Estoque e Pátio > Locais do pátio*.

## Atualização: lançamentos por categoria e romaneio

Execute `supabase/migrations/20261228100000_lancamentos_romaneio.sql` uma vez no *SQL Editor*.

- **Entrada:** *Operação Logística > Lançamentos*, com uma tabela por categoria. *Importar planilha* reconhece as abas pelo cabeçalho e não duplica linhas já importadas. Aprove antes as matrizes de embalagem.
- **Saída:** *Expedição e Transporte > Nova solicitação*. *Gerar romaneio* emite o PDF; título, logotipo e assinaturas ficam em *Modelo do romaneio*.

## Atualização: torres montáveis

Execute `supabase/migrations/20261228110000_torres_montaveis.sql` uma vez no *SQL Editor*. A visão fica em *Composição de Torres > Torres montáveis*.

## Atualização: regras por torre e ambiente único

Execute `supabase/migrations/20261231100000_regras_por_torre.sql` uma vez no *SQL Editor*.

## Atualização: evolução do ambiente integrado

Execute `supabase/migrations/20261230100000_motor_aptidao.sql` uma vez no *SQL Editor*. Regras e diagnóstico em `docs/EVOLUCAO.md`.

## Atualização: mapa de montagem automático

Execute `supabase/migrations/20261229100000_mapa_montagem.sql` uma vez no *SQL Editor*.

- **Composição de Torres > Mapa de montagem:** todas as torres na ordem da linha, com Necessário, Aptas e Falta por tipo. A conta é refeita sozinha a cada lançamento ou saída.
- **Regra:** percorre as torres na ordem da linha. A torre que fecha consome o saldo; a que não fecha não consome e mostra o que falta (TB, PINO, EXT, P). O pino entra na conta das estaiadas quando a posição está cadastrada em stubs.
- **Status por torre:** tabela com o necessário por medida, a resposta "Montagem?" e exportação.
- **Matriz nova:** *Confirmar matriz* aprova matriz e regras em um passo, para quem tem a permissão. Nas estaiadas, confirme a altura do mastro sem extensão. As linhas da planilha que esperavam essa matriz entram no estoque sozinhas.

## Atualização: documento de recebimento

Execute `supabase/migrations/20270101100000_documento_recebimento.sql` uma vez no *SQL Editor*, antes de publicar a interface nova. Os recebimentos existentes ganham número pela ordem de registro; nenhum outro dado muda.

## Atualização: operação simplificada

Execute `supabase/migrations/20270102100000_operacao_simplificada.sql` uma vez no *SQL Editor*, antes de publicar a interface nova. Cria o cadastro de materiais, o registro de cópias, a situação "Cancelada" e as funções de saída direta, cancelamento e histórico. Não altera dados existentes.
