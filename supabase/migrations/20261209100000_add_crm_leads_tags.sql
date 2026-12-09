-- Completa o padrão de tags já existente em gestao_crm.clientes_crm.tags
-- (20261104100000_add_crm_avaliacoes_cliente_e_tags.sql) e gestao_crm.conversas_atendimento.tags
-- (20261105100000_add_crm_conversas_tags.sql) -- faltava o lead. Campo independente dos outros
-- dois, de propósito (oportunidade em aberto, não relacionamento nem atendimento específico) --
-- decisão deliberada de não unificar, ver apps/crm/CLAUDE.md.

alter table gestao_crm.leads
  add column if not exists tags text[] not null default '{}';

notify pgrst, 'reload schema';
