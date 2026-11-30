-- Preferencia de Web Push por modulo no app servicos (Financeiro / Oficina). So controla o
-- envio de push -- o sino continua recebendo notificacao de todos os modulos sempre. Ausencia de
-- linha = push_ativo true (comportamento atual preservado, sem precisar de backfill).
create table gestao_servicos.preferencias_notificacao (
  colaborador_id uuid not null references public.colaboradores(id) on delete cascade,
  modulo text not null,
  push_ativo boolean not null default true,
  atualizado_em timestamptz not null default now(),
  primary key (colaborador_id, modulo),
  -- manter em sincronia com SERVICOS_MODULOS_CONFIG em supabase/functions/servicos-api/index.ts
  constraint chk_servicos_preferencias_notificacao_modulo check (modulo in ('financeiro', 'oficina'))
);

alter table gestao_servicos.preferencias_notificacao enable row level security;

create policy "servicos_preferencias_notificacao_self"
  on gestao_servicos.preferencias_notificacao
  for all
  using (colaborador_id = public.current_colaborador_id())
  with check (colaborador_id = public.current_colaborador_id());

grant select, insert, update, delete on gestao_servicos.preferencias_notificacao to authenticated, service_role;
