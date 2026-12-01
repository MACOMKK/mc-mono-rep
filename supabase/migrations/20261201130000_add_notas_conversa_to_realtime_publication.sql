-- gestao_crm.notas_conversa foi criada em 20261105110000_add_crm_notas_conversa.sql e, desde
-- entao, apps/crm/src/hooks/useCrmRealtime.js ja a lista em REALTIME_TABLES, assinando-a no mesmo
-- canal unico ("crm-realtime") de todas as outras ~22 tabelas do CRM. Mas essa tabela nunca foi
-- adicionada a publicacao `supabase_realtime` -- a migration que a criou nao incluiu o
-- `alter publication ... add table`, diferente do padrao seguido pelas demais (ver
-- 20260624100000_enable_realtime_for_crm.sql e outras `enable_realtime_for_*`).
--
-- Investigado em 2026-12-01 (mensagens do WhatsApp demorando a aparecer no Atendimento do CRM,
-- mesmo com RLS liberada e o canal reportando "SUBSCRIBED"): quando um client assina, no MESMO
-- canal, uma tabela que nao esta na publicacao `supabase_realtime` junto com tabelas que estao
-- (ex.: gestao_crm.mensagens_atendimento), o servidor Realtime aceita o join do canal (Phoenix
-- reporta SUBSCRIBED normalmente, sem erro visivel ao client) mas falha silenciosamente em
-- registrar QUALQUER uma das bindings `postgres_changes` daquele canal em `realtime.subscription`
-- -- nao so a da tabela ausente, o lote inteiro. Confirmado isolando bindings uma a uma e em
-- pares contra o banco de produção (leitura via `supabase db query --linked`, sem nenhuma
-- escrita): sozinha, `gestao_crm.notas_conversa` falha a registrar; qualquer tabela colocada no
-- mesmo canal que ela tambem falha a registrar; removendo-a, as demais ~22 tabelas registram e
-- entregam evento normalmente. Era a UNICA das 23 entradas de REALTIME_TABLES fora da publicacao
-- (confirmado cruzando a lista inteira contra pg_publication_tables).
--
-- Resultado pratico: o canal `crm-realtime` nao entregava NENHUM evento Realtime pra NENHUM
-- usuario do CRM (Atendimento, Leads, Clientes, Estoque etc.), desde que notas_conversa entrou em
-- REALTIME_TABLES -- toda a tela rodava so no `refetchInterval` de 20s (rede de seguranca),
-- explicando o atraso variavel de ~3,5s a ~44,9s observado (puro efeito do ciclo de polling, nao
-- lentidao real do Realtime). Corrigir aqui restaura a entrega em tempo real pra TODO o modulo,
-- nao so pro Atendimento.

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'gestao_crm'
      and tablename = 'notas_conversa'
  ) then
    alter publication supabase_realtime add table gestao_crm.notas_conversa;
  end if;
end
$$;
