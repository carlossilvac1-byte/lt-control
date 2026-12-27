-- Rodar UMA vez no SQL Editor do Supabase, depois de criar o seu acesso na tela do sistema e confirmar o e-mail.
-- Troque o endereço abaixo pelo e-mail usado no cadastro.
do $$
declare v_email text := 'SEU-EMAIL-AQUI';
begin
  update public.users_profiles set status = 'active', is_admin = true where lower(email) = lower(v_email);
  if not found then raise exception 'Nenhum cadastro com o e-mail %. Crie o acesso na tela do sistema primeiro.', v_email; end if;
end $$;
