# Ativação da Fase 1

1. **Supabase:** crie um projeto novo, só para o LT Control, na região São Paulo.
2. **Banco:** em *SQL Editor*, cole o conteúdo de `supabase/scripts/instalar-banco.sql` e execute uma vez. O arquivo roda inteiro ou não altera nada.
3. **GitHub:** envie este repositório. Em *Settings > Secrets and variables > Actions > Variables*, crie:
   - `VITE_SUPABASE_URL`: endereço do projeto;
   - `VITE_SUPABASE_ANON_KEY`: chave pública (anon ou publishable). **Nunca** use a `service_role`.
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
