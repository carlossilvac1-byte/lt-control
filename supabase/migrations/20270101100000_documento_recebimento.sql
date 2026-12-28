-- LT Control · Recebimento como documento único: número próprio, várias categorias na mesma gravação e dados de transporte.
-- Nada é apagado: entram duas colunas, e os recebimentos existentes ganham número na ordem em que foram registrados.

alter table public.inventory_receipts add column number integer check (number > 0), add column delivered_on date;
with n as (select id, row_number() over (partition by project_id order by confirmed_at nulls last, received_on, id) i from public.inventory_receipts)
update public.inventory_receipts r set number = n.i from n where n.id = r.id;
alter table public.inventory_receipts add constraint receipts_number_uq unique (project_id, number);
create function private.number_receipt() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.number is null then
    perform pg_advisory_xact_lock(hashtext('receipt-number' || new.project_id::text));
    new.number := (select coalesce(max(number), 0) + 1 from public.inventory_receipts where project_id = new.project_id);
  end if;
  return new;
end $$;
create trigger number_receipt before insert on public.inventory_receipts for each row execute function private.number_receipt();

-- Um documento, várias categorias, uma transação: ou entra tudo, ou não entra nada. Cada categoria passa pelas mesmas regras do lançamento.
create function public.register_document(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_project uuid := (p->>'project_id')::uuid; v_id uuid := (p->>'id')::uuid; k text; r jsonb; v_rec uuid; v_lines integer := 0; v_labels integer := 0; v_first boolean := true; v_del date := nullif(p->>'delivered_on','')::date;
begin
  perform private.require(v_project, 'receipt.create');
  if exists (select 1 from public.inventory_receipts where id = v_id) then return jsonb_build_object('id', v_id, 'number', (select number from public.inventory_receipts where id = v_id), 'repeated', true, 'lines', 0, 'labels', 0); end if;
  if jsonb_array_length(coalesce(p->'lines','[]')) = 0 then raise exception 'Inclua pelo menos um item.' using errcode = 'P0001'; end if;
  if v_del > (now() at time zone 'America/Sao_Paulo')::date then raise exception 'A data da entrega não pode ser futura.' using errcode = 'P0001'; end if;
  if nullif(p->>'carrier_id','') is not null and not exists (select 1 from public.companies where id = (p->>'carrier_id')::uuid) then raise exception 'Transportadora não encontrada.' using errcode = 'P0001'; end if;
  for k in select x->>'kind' from jsonb_array_elements(p->'lines') with ordinality o(x, i) group by 1 order by min(i) loop
    r := public.register_entries((p - 'lines') || jsonb_build_object('id', case when v_first then v_id else gen_random_uuid() end, 'kind', k, 'lines', (select jsonb_agg(x order by i) from jsonb_array_elements(p->'lines') with ordinality o(x, i) where x->>'kind' is not distinct from k)));
    v_first := false; v_rec := coalesce(v_rec, (r->>'id')::uuid); v_lines := v_lines + (r->>'lines')::integer; v_labels := v_labels + (r->>'labels')::integer;
  end loop;
  -- A mesma NF pode ter entrado antes: o que já estava preenchido permanece.
  update public.inventory_receipts set carrier_id = coalesce(carrier_id, nullif(p->>'carrier_id','')::uuid), vehicle_plate = coalesce(nullif(vehicle_plate,''), upper(btrim(coalesce(p->>'plate','')))), delivered_on = coalesce(delivered_on, v_del),
         notes = case when id = v_id or coalesce(btrim(p->>'notes'),'') in ('', notes) then notes else concat_ws(E'\n', nullif(notes,''), btrim(p->>'notes')) end where id = v_rec;
  return jsonb_build_object('id', v_rec, 'number', (select number from public.inventory_receipts where id = v_rec), 'joined', v_rec <> v_id, 'lines', v_lines, 'labels', v_labels);
end $$;

-- Edição controlada: só dados complementares. NF, datas e materiais seguem as regras de ajuste e cancelamento. A auditoria guarda o antes e o depois.
create function public.update_receipt(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare v_project uuid; v_del date := nullif(p->>'delivered_on','')::date;
begin
  select project_id into v_project from public.inventory_receipts where id = p_id;
  if v_project is null then raise exception 'Recebimento não encontrado.' using errcode = 'P0001'; end if;
  perform private.require(v_project, 'receipt.create');
  if v_del > (now() at time zone 'America/Sao_Paulo')::date then raise exception 'A data da entrega não pode ser futura.' using errcode = 'P0001'; end if;
  update public.inventory_receipts set carrier_id = nullif(p->>'carrier_id','')::uuid, vehicle_plate = upper(btrim(coalesce(p->>'plate',''))), delivered_on = v_del, purchase_order = btrim(coalesce(p->>'order','')), notes = coalesce(p->>'notes','') where id = p_id;
end $$;

do $$ declare d text; begin
  select pg_get_functiondef('public.receipts_overview(uuid)'::regprocedure) into d;
  d := replace(d, 'select r.id, r.received_on,', 'select r.id, r.number, r.delivered_on, r.carrier_id, r.received_on,');
  if d not like '%r.number, r.delivered_on%' then raise exception 'A consulta de recebimentos não foi atualizada.'; end if; execute d;
  select pg_get_functiondef('public.entries_overview(uuid)'::regprocedure) into d;
  d := replace(d, '''invoice'', r.invoice_number,', '''invoice'', r.invoice_number, ''number'', r.number,');
  if d not like '%''number'', r.number%' then raise exception 'A consulta de lançamentos não foi atualizada.'; end if; execute d;
end $$;

revoke all on function private.number_receipt() from public, anon, authenticated;
revoke all on function public.register_document(jsonb), public.update_receipt(uuid, jsonb) from public, anon;
grant execute on function public.register_document(jsonb), public.update_receipt(uuid, jsonb) to authenticated;
