-- A migration 20261210130000_add_crm_unidade_triagem_fallback.sql criou uma unidade virtual
-- "Triagem (unidade a confirmar)" pra abrigar o lead automatico de fallback da triagem de
-- unidade do WhatsApp, e guardou o id dela em integracoes.integracoes.config.unidade_fallback_id
-- (chaves 'whatsapp_meta' e 'whatsapp_evolution'). Essa unidade virtual chegou a aparecer como
-- opcao real no menu de triagem mandado ao cliente (bug real, 2026-12-11, por falta de filtro
-- `ativo = true` em listUnidadesParaTriagem).
--
-- Revisitando o desenho: nao faz sentido ter essa unidade (nem escondida) -- e mais simples
-- travar a conversa esperando um humano (ja e' o comportamento legado: triagem_unidade_estado =
-- 'desistido', status = 'aguardando_humano') e notificar os admins por push com link direto pra
-- conversa, que abrem o botao "Criar lead a partir do contato" (ja existe em
-- ConversaPainelLateral.jsx) e escolhem a unidade real. O codigo do fallback (whatsapp-api)
-- parou de criar lead na unidade virtual e de ler unidade_fallback_id -- essa migration desfaz o
-- que a anterior criou em produção.
--
-- Protecao: so apaga a unidade se nenhum lead ja a referenciar (nunca deveria haver, ja que o
-- codigo que criaria lead nela nunca chegou a ser deployado em produção, mas confirma antes de
-- apagar em vez de assumir).

delete from public.unidades
where id = (
  select (config->>'unidade_fallback_id')::uuid
  from integracoes.integracoes
  where chave = 'whatsapp_meta'
)
and id not in (
  select distinct unidade_id from gestao_crm.leads where unidade_id is not null
);

update integracoes.integracoes
set config = config - 'unidade_fallback_id'
where chave in ('whatsapp_meta', 'whatsapp_evolution');
