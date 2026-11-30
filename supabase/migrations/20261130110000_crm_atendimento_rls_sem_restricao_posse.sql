-- gestao_crm.conversas_atendimento/mensagens_atendimento foram criadas em
-- 20260811100000_add_gestao_crm_whatsapp_atendimento.sql com RLS restrita por posse do
-- lead/cliente (crm_can_access_lead/crm_can_access_cliente) -- mesmo padrao usado em leads.
-- Mas apps/crm/src/api/access-scope.ts (buildAccessScope) decidiu, de proposito, NAO restringir
-- essas entidades por unidade/atendente ("Sem regra de separacao do Atendimento definida ainda --
-- todo nivel enxerga todas as conversas/mensagens/notas"): crm-api acessa o banco via DATABASE_URL
-- direto (bypassa RLS), entao esse backend sempre devolveu todas as conversas pra qualquer usuario
-- com acesso ao CRM. A RLS antiga nunca foi atualizada para acompanhar essa decisao.
--
-- O unico consumidor que de fato respeita essa RLS e o Supabase Realtime (autentica com o JWT do
-- usuario, nao com a conexao direta) -- resultado: um vendedor que nao e responsavel/criador do
-- lead vinculado a uma conversa (ou gestor de outra unidade) nunca recebia o evento de Realtime
-- daquela conversa/mensagem, mesmo vendo ela normalmente na lista (carregada sem RLS via
-- crm-api). A tela so atualizava pelo refetchInterval de 20s (rede de seguranca do Realtime em
-- Atendimento.jsx), dando a impressao de mensagem "demorada" ou "que nao chega".
--
-- Mesmo padrao de correcao ja aplicado para gestao_crm.notas_conversa em
-- 20261111120000_security_fixes_invoke_secret_and_crm_notas_rls.sql: troca a condicao de posse
-- por crm_has_access() (qualquer usuario com acesso liberado ao CRM), igualando a RLS ao que o
-- backend ja decidiu.

drop policy if exists "crm_conversas_atendimento_select" on gestao_crm.conversas_atendimento;
create policy "crm_conversas_atendimento_select"
  on gestao_crm.conversas_atendimento
  for select
  to authenticated
  using (public.crm_has_access());

drop policy if exists "crm_conversas_atendimento_manage" on gestao_crm.conversas_atendimento;
create policy "crm_conversas_atendimento_manage"
  on gestao_crm.conversas_atendimento
  for all
  to authenticated
  using (public.crm_has_access())
  with check (public.crm_has_access());

drop policy if exists "crm_mensagens_atendimento_select" on gestao_crm.mensagens_atendimento;
create policy "crm_mensagens_atendimento_select"
  on gestao_crm.mensagens_atendimento
  for select
  to authenticated
  using (public.crm_has_access());

drop policy if exists "crm_mensagens_atendimento_manage" on gestao_crm.mensagens_atendimento;
create policy "crm_mensagens_atendimento_manage"
  on gestao_crm.mensagens_atendimento
  for all
  to authenticated
  using (public.crm_has_access())
  with check (public.crm_has_access());

notify pgrst, 'reload schema';
