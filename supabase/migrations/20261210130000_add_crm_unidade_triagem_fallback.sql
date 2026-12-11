-- Fecha o limbo da triagem de unidade do WhatsApp (whatsapp-api/index.ts): quando o cliente
-- esgota as tentativas de responder "qual unidade" (ou nao ha unidade pra perguntar), em vez de
-- so marcar triagem_unidade_estado = 'desistido' sem nunca criar lead (estado permanente, conversa
-- fica invisivel ate alguem notar manualmente -- ver caso real testado em 2026-12-10), cria o
-- lead mesmo assim numa unidade VIRTUAL "Triagem" (nao finge ser uma loja real -- nenhuma unidade
-- real e' "a principal" oficialmente) e notifica os admins pra confirmar a unidade certa depois.
--
-- public.unidades nao tem nenhuma linha de gestao_crm.configuracoes_distribuicao associada de
-- proposito: prepare_lead_phase1() so roda o rodizio/bloqueia por falta de vendedor quando existe
-- config ATIVA para aquela unidade_id -- sem essa linha, o lead so nasce sem responsavel_id, sem
-- nenhuma excecao nem GUC especial (ver comentario completo em apps/crm/CLAUDE.md).
--
-- A unidade fica associada a mesma empresa que tem a triagem configurada hoje (config->>'empresa_slug'
-- da integracao 'whatsapp_meta'). Sem essa config (outro ambiente, ou feature nunca configurada),
-- a migration nao cria nada -- fica pra configurar manualmente quando a triagem for ativada.

do $$
declare
  v_empresa_slug text;
  v_empresa_id uuid;
  v_unidade_id uuid;
begin
  select config->>'empresa_slug' into v_empresa_slug
  from integracoes.integracoes
  where chave = 'whatsapp_meta';

  if v_empresa_slug is not null then
    select id into v_empresa_id from public.empresas where slug = v_empresa_slug;
  end if;

  if v_empresa_id is not null then
    select id into v_unidade_id
    from public.unidades
    where nome = 'Triagem (unidade a confirmar)' and empresa_id = v_empresa_id;

    if v_unidade_id is null then
      insert into public.unidades (nome, ativo, empresa_id)
      values ('Triagem (unidade a confirmar)', true, v_empresa_id)
      returning id into v_unidade_id;
    end if;

    update integracoes.integracoes
    set config = config || jsonb_build_object('unidade_fallback_id', v_unidade_id::text)
    where chave in ('whatsapp_meta', 'whatsapp_evolution');
  end if;
end $$;

notify pgrst, 'reload schema';
