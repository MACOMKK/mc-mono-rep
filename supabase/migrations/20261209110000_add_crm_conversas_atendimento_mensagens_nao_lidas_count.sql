-- Contagem real de mensagens nao lidas em gestao_crm.conversas_atendimento. Ate aqui o badge
-- vermelho de ConversaListItem.jsx mostrava um "1" fixo sempre que nao_lida=true (boolean) --
-- nunca contava de fato quantas mensagens chegaram sem o atendente ver, entao uma conversa com
-- varias mensagens acumuladas continuava mostrando "1". nao_lida continua existindo (usado no
-- filtro "Nao lidas" e no estilo do preview) e passa a ser derivado de
-- mensagens_nao_lidas_count > 0, atualizado junto em todo lugar que hoje mexe em nao_lida
-- (whatsapp-api ao gravar mensagem de entrada/resposta da IA, crm-api ao enviar/marcar como lida).

alter table gestao_crm.conversas_atendimento
  add column if not exists mensagens_nao_lidas_count integer not null default 0;
