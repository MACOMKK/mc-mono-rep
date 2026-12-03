-- Excluir uma atividade encerrada (concluida/cancelada) apaga o unico registro que explica um
-- efeito que ja aconteceu (ex.: resultado venda_realizada/lead_perdido ja moveu o lead de etapa
-- via apply_activity_outcome, com convertido_em/perdido_em setados) sem desfazer esse efeito --
-- fica um estado inconsistente (lead convertido/perdido sem a atividade que explica por que). Bloqueia
-- o DELETE a nivel de banco, mesmo padrao do guard de UPDATE em prepare_activity_business_state()
-- (20261202100000).

create or replace function gestao_crm.prevent_delete_closed_activity()
returns trigger
language plpgsql
security definer
set search_path = gestao_crm, public
as $$
begin
  if old.status in ('concluida', 'cancelada') then
    raise exception using
      errcode = '23514',
      message = 'Atividade encerrada nao pode ser excluida.';
  end if;

  return old;
end;
$$;

comment on function gestao_crm.prevent_delete_closed_activity() is
  'Bloqueia DELETE em gestao_crm.atendimentos quando a atividade ja esta concluida/cancelada -- '
  'apagar destruiria o registro de um efeito (mudanca de etapa, historico) que ja aconteceu e nao '
  'seria desfeito. Mantenha em sincronia com gestao_crm.prepare_activity_business_state() e '
  'apps/crm/src/components/eventos/EventoForm.jsx.';

create trigger trg_crm_activity_prevent_delete_closed
before delete on gestao_crm.atendimentos
for each row execute function gestao_crm.prevent_delete_closed_activity();

notify pgrst, 'reload schema';
