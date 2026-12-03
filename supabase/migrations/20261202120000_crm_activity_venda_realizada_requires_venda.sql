-- Concluir uma atividade (gestao_crm.atendimentos) com resultado 'venda_realizada' movia o lead
-- direto pra etapa 'ganho' (via gestao_crm.allow_convertido) sem nunca criar um registro em
-- gestao_crm.vendas: nenhum veiculo baixado do estoque, nenhum valor/forma de pagamento
-- registrado, sem historico 'venda_fechada'. Diferente de accept_proposta/close_venda, que sempre
-- criam a venda (20260918140000_require_venda_for_lead_convertido.sql foi desenhado justamente pra
-- exigir isso, mas esse caminho escapava da regra).
--
-- Essa funcao para de mover o lead no branch 'venda_realizada' -- a conversao passa a ser sempre
-- consequencia de inserir em gestao_crm.vendas (trg_crm_vendas_outcome / apply_venda_outcome()),
-- inserido na mesma transacao por save_evento_full quando o payload traz resultado =
-- 'venda_realizada' (ver supabase/functions/crm-api/index.ts, action save_evento_full). O branch
-- 'lead_perdido' nao muda -- perder um lead nunca envolveu venda.

create or replace function gestao_crm.apply_activity_outcome()
returns trigger
language plpgsql
security definer
set search_path = gestao_crm, public
as $$
declare
  lead_pipeline_id uuid;
  etapa_atual_ordem numeric;
  etapa_atual_tipo text;
  alvo record;
begin
  if new.status <> 'concluida' then
    return new;
  end if;

  update gestao_crm.leads
  set primeiro_contato_em = case
    when new.resultado <> 'sem_resposta' then coalesce(primeiro_contato_em, now())
    else primeiro_contato_em
  end
  where id = new.lead_id;

  select l.pipeline_id, e.ordem, e.tipo
  into lead_pipeline_id, etapa_atual_ordem, etapa_atual_tipo
  from gestao_crm.leads l
  join gestao_crm.etapas_pipeline e on e.id = l.etapa_id
  where l.id = new.lead_id;

  if lead_pipeline_id is null then
    return new;
  end if;

  if new.resultado = 'venda_realizada' then
    -- Nao move o lead aqui: quem converte agora e sempre o INSERT em gestao_crm.vendas
    -- (save_evento_full manda vendaPayload junto quando o resultado e este).
    return new;
  end if;

  if new.resultado = 'lead_perdido' then
    select e.id, e.ordem
    into alvo
    from gestao_crm.etapas_pipeline e
    where e.pipeline_id = lead_pipeline_id
      and e.chave_sistema = 'perdido';

    if not found then
      select e.id, e.ordem
      into alvo
      from gestao_crm.etapas_pipeline e
      where e.pipeline_id = lead_pipeline_id
        and e.tipo = 'perdido'
        and e.ativo
      order by e.ordem
      limit 1;

      if not found then
        raise exception using
          errcode = '23514',
          message = 'O pipeline do lead nao possui etapa do tipo perdido.';
      end if;
    end if;

    update gestao_crm.leads
    set etapa_id = alvo.id, motivo_status_id = new.motivo_status_id, motivo_perda = new.motivo_resultado, perdido_em = coalesce(perdido_em, now())
    where id = new.lead_id;

    return new;
  end if;

  -- Demais resultados: alvo configuravel por pipeline_automacoes (fase 2.7).
  select e.id, e.ordem
  into alvo
  from gestao_crm.pipeline_automacoes pa
  join gestao_crm.etapas_pipeline e on e.id = pa.etapa_destino_id
  where pa.pipeline_id = lead_pipeline_id and pa.resultado = new.resultado;

  if not found then
    return new;
  end if;

  if etapa_atual_tipo = 'em_andamento' and etapa_atual_ordem <= alvo.ordem then
    if new.resultado in ('visita_agendada', 'test_drive') then
      update gestao_crm.leads
      set etapa_id = alvo.id, motivo_status_id = new.motivo_status_id
      where id = new.lead_id;
    else
      update gestao_crm.leads
      set etapa_id = alvo.id
      where id = new.lead_id;
    end if;
  end if;

  return new;
end;
$$;

comment on function gestao_crm.apply_activity_outcome() is
  'Propaga a conclusao de uma atividade para gestao_crm.leads movendo etapa_id. venda_realizada NAO move '
  'mais o lead aqui -- a conversao e sempre consequencia do INSERT em gestao_crm.vendas (apply_venda_outcome(), '
  'inserido por save_evento_full na mesma transacao quando o payload traz esse resultado), pra garantir que '
  'todo "ganho" tenha um registro de venda real (veiculo baixado, valor, forma de pagamento, historico '
  'venda_fechada). lead_perdido vale de qualquer etapa, por chave_sistema/tipo perdido (nao configuravel) -- '
  'nao muda, perder um lead nunca envolveu venda. Os demais resultados buscam o alvo em '
  'gestao_crm.pipeline_automacoes (pipeline_id, resultado); sem automacao cadastrada, nao faz nada. Quando ha '
  'automacao, so move com a etapa atual tipo em_andamento e ordem <= ordem do alvo. NAO atualiza '
  'clientes_crm.status_relacionamento -- isso e do trigger sync_cliente_status_relacionamento(). Mantenha em '
  'sincronia com prepare_activity_business_state(), gestao_crm.apply_venda_outcome(), '
  'supabase/functions/crm-api/index.ts (action save_evento_full) e apps/crm/src/lib/leadStatus.js '
  '(resolveEtapaAlvoResultado).';

notify pgrst, 'reload schema';
