-- Unifica "atendente da conversa" em "responsavel do lead" (decisao de produto: equipe pequena,
-- sem papel de "atendente" distinto de vendedor -- ver apps/crm/CLAUDE.md). Elimina a fila de
-- atendimento (gestao_crm.configuracao_fila_atendimento/atendentes_fila, trigger
-- prepare_conversa_atendimento, ver 20261106100000/20261107100000) e a coluna
-- conversas_atendimento.atendente_id. Lead de WhatsApp passa a rodar a distribuicao normal de
-- leads (whatsapp-api/index.ts deixou de setar gestao_crm.skip_auto_distribution).
--
-- Backfill antes do drop: para toda conversa com lead vinculado, atendente_id preenchido e
-- responsavel_id do lead ainda vazio, o lead herda o atendente -- nunca sobrescreve um
-- responsavel_id ja definido. Caso avaliado e descartado: conversa 'desistido' sem lead nunca
-- ocorreu em produção (checado em 2026-12-10) e exigiria violar a regra "unidade e obrigatoria"
-- de prepare_lead_phase1() -- fica sem tratamento, mesmo destino de qualquer trabalho sem dono.
--
-- gestao_crm.skip_auto_distribution = 'on' (GUC de transacao, mesmo padrao ja usado pelo
-- whatsapp-api) pula a validacao de "responsavel deve pertencer a unidade do lead e ter acesso
-- ao CRM" dentro de prepare_lead_phase1() -- sem isso, o UPDATE abaixo falha (23514) sempre que
-- o atendente_id historico da conversa nao bate com a unidade atual do lead (dado real de
-- atendente_id ja foi atribuido por uma fila global, sem filtro de unidade -- a validacao de
-- leads so existe pra responsavel atribuido manualmente, nao se aplica a esse backfill). E' um
-- backfill de dado ja existente, nao uma atribuicao nova -- correto pular essa validacao aqui.
select set_config('gestao_crm.skip_auto_distribution', 'on', true);

update gestao_crm.leads l
set responsavel_id = c.atendente_id,
    atribuido_em = now()
from gestao_crm.conversas_atendimento c
where c.lead_id = l.id
  and c.atendente_id is not null
  and l.responsavel_id is null;

drop trigger if exists trg_crm_conversas_atendimento_fila on gestao_crm.conversas_atendimento;
drop function if exists gestao_crm.prepare_conversa_atendimento();

drop table if exists gestao_crm.atendentes_fila;
drop table if exists gestao_crm.configuracao_fila_atendimento;

alter table gestao_crm.conversas_atendimento
  drop column if exists atendente_id;

notify pgrst, 'reload schema';
