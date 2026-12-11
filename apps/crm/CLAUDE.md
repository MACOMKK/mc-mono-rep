# CRM — app-specific

> Este arquivo complementa o CLAUDE.md raiz do monorepo. Só documenta o que é específico deste app.

## Domínio

Gestão comercial automotiva: leads, clientes, atendimentos e distribuição para vendedores.

## Estrutura

- `src/api/` — clients de API (chama `crm-api`)
- `src/context/` — `AuthContext`, `EmpresaContext`
- `src/hooks/useCrmRealtime.js` — assinatura Supabase Realtime
- `src/components/leads/`, `src/components/eventos/` — componentes por domínio
- `src/pages/` — telas

## Backend

- Edge Function: `supabase/functions/crm-api/index.ts`
  - CRUD genérico (`get`/`list`/`create`/`update`/`delete`) sobre as entidades abaixo
  - Actions específicas: `me`, `list_responsaveis`, `get_distribution_config`, `save_distribution_config`, `clear_crm_test_data`, `save_lead_full`, `save_evento_full`, `save_veiculo_estoque_full`, `accept_proposta`, `close_venda`
- Schema: `gestao_crm` (migrations em `supabase/migrations/*gestao_crm*`)

### Entidades principais

| Tabela | Campos-chave |
|---|---|
| `clientes` | `status_relacionamento` (lead/cliente/pos_venda) |
| `leads` | `origem_id` referencia `origens_lead` (FK), `pipeline_id`/`etapa_id`/`etapa_tipo` (posição no pipeline — `leads.status` foi removida na fase 2.6), SLA, responsável, `tags` (`text[]`, `20261209100000_add_crm_leads_tags.sql` — ver nota de propósito em `clientes_crm.tags`/`conversas_atendimento.tags` abaixo) |
| `atendimentos` | `tipo` (venda/pos_venda/agendamento/retorno), `temperatura` (frio/morno/quente) |
| `historico_atendimentos` | auditoria de mudanças. Alterações do lead (responsável, status, dados comerciais) são gravadas **só** pelo trigger `register_lead_change_history` (`20261002130000`), que cobre todos os caminhos (tela, atividade, venda, cancelamento) — não gravar histórico de troca de status na `crm-api` nem em outra função |
| `veiculos_interesse` | veículos associados a um lead (1+ por lead, flag `principal`); `categoria_veiculo_id` (FK `categorias_veiculo`, **obrigatório**) define o segmento; `marca_id`/`modelo_id`/`versao_id` (FK `marcas_veiculo`/`modelos_veiculo`/`versoes_veiculo`) para catálogo estruturado, com `marca_outro`/`modelo_outro`/`versao_outro` como fallback quando o veículo ainda não está cadastrado (fallback é apenas interno — não há input de texto livre visível no `LeadForm.jsx`, só a opção "Não encontrei..." no select, decisão deliberada para não reintroduzir busca livre); `ano` é número livre, mas o `LeadForm.jsx` usa `ano_inicio`/`ano_fim` do modelo escolhido como `min`/`max` do input; `atributos` (jsonb) guarda os valores dos `campos_extra` do segmento (ex.: `{"cilindrada": 160}`) |
| `categorias_veiculo` | catálogo de **segmento** de veículo (`nome`, `ativo`) — cadastro livre via tela de configuração (admin/gestor); `campos_extra` (jsonb, lista de `{chave, label, tipo, opcoes?}`) define os atributos específicos daquele segmento (ex.: Moto → cilindrada; Carro → nº de portas, câmbio), editável na própria tela `CategoriasVeiculo.jsx` |
| `marcas_veiculo` | catálogo de marcas (`nome`, `ativo`) — independente de segmento (uma marca pode vender carro e moto) |
| `modelos_veiculo` | catálogo de modelos (`nome`, `ativo`, `marca_id` FK, `categoria_veiculo_id` FK, `ano_inicio`/`ano_fim` opcionais) — é o modelo que amarra marca a um segmento (ex.: Honda Civic = Carro, Honda CG = Moto); `ano_fim` nulo = ainda em produção. É uma faixa aproximada (não por versão) — deliberadamente mais simples que um catálogo estilo FIPE/Linx com código por versão+ano, adotado só se surgir necessidade real de integração de preço/seguro |
| `versoes_veiculo` | catálogo de versões (`nome`, `ativo`, `modelo_id` FK) — amarra a versão ao modelo (ex.: Civic LX, Civic Touring), mesmo padrão de cadastro livre dos demais catálogos |
| `origens_lead` | catálogo de origens de lead (`nome`, `ativo`) — mesmo padrão de `categorias_veiculo`; substituiu o antigo `leads.origem` (texto com `check` fixo) em `20260909110000_add_crm_origens_lead.sql` |
| `veiculos_estoque` | **extensão comercial** de um `public.veiculos` (ver abaixo) — não é dono do dado físico do carro. Campos próprios: `veiculo_id` (FK `public.veiculos`, unique — 1:1), `condicao` (novo/seminovo/usado), `status` (disponivel/reservado/vendido), `preco`, `observacoes`. Tela `Estoque.jsx` (rota `/estoque`, saiu do `comingSoon` do Navbar): leitura liberada para qualquer usuário com acesso ao CRM (`crm_has_access()`), criação/edição restrita a admin/gestor (`ensureCanConfigure`) — diferente dos catálogos de configuração, mas assim mesmo porque é dado operacional (inventário), não parametrização do sistema. Create/update passam pela action composta `save_veiculo_estoque_full` (`crm-api`, mesmo padrão de `save_lead_full`), que grava em `public.veiculos` e `gestao_crm.veiculos_estoque` na mesma transação; `list`/`get` fazem join (`row_to_json(v) as veiculo`) e o `crmDataClient` remonta os campos como um objeto plano. A baixa (`status='vendido'`) agora é automática ao fechar uma venda (ver `vendas` abaixo) — a edição manual do `status` continua disponível na tela para casos fora desse fluxo (ex.: reservar, tirar de circulação). **Situação e reserva** (`20261001140000`…`20261021110000`): `situacao` (estoque/transito/saida_demonstracao/imobilizado) é manual; só `imobilizado` bloqueia proposta e venda (`ensure_veiculo_estoque_disponivel()`), `transito` e `saida_demonstracao` são só informativas. Na tela, as colunas Situação e Status têm badge colorido (`SITUACAO_BADGE_CLASS`/`STATUS_BADGE_CLASS` em `Estoque.jsx`). `chk_veiculos_estoque_reserva_consistente` (`20261016160000`, simétrica) exige `vendedor_reserva_id`+`cliente_reserva_id` preenchidos se e somente se `status='reservado'` — a trigger `trg_crm_veiculos_estoque_clear_reserva` zera os dois campos automaticamente sempre que `status` sai de `'reservado'` (cobre `apply_venda_outcome()` e qualquer update manual). Só o vendedor da reserva pode criar/editar proposta (`prepare_proposta_business_state()`) ou ter venda registrada (trigger `BEFORE INSERT` `trg_crm_vendas_validate_veiculo_estoque`, cobre `accept_proposta` e `close_venda`). Na tela, o diálogo "Editar reserva" (`Estoque.jsx`, `handleSalvarReserva`) é quem decide o `status` — preencher vendedor+cliente manda `status='reservado'` junto, e limpar os dois campos devolve `status='disponivel'` (se já estava `reservado`); a combobox de Status sozinha não consegue setar `'reservado'` sem reserva preenchida (a constraint rejeita) |
| `propostas` | orçamento formal (veículo + valor + condições) vinculado a um `lead_id`, `cliente_id` sempre derivado do lead (nunca aceito do payload). `veiculo_estoque_id` (FK `veiculos_estoque`) ou `veiculo_descricao` (texto livre, veículo ainda fora do estoque) — um dos dois é obrigatório (`propostas_veiculo_check`). `status` rascunho/enviada/aceita/recusada; a transição para `aceita` só acontece via action `accept_proposta` (nunca via `update` genérico — bloqueado em `index.ts`), porque tem efeito colateral obrigatório: criar o registro de `vendas`. Tela `Propostas.jsx` (rota `/propostas`). Atalho "Nova proposta" a partir do detalhe do Lead (`LeadViewer.jsx`/`Leads.jsx`) navega para `/propostas?leadId=<id>`, pré-selecionando o lead. Botão "Editar" (`rascunho`/`enviada`) reabre o mesmo diálogo pré-preenchido e chama `update` via `PropostaRepository.update` — o lead vinculado não é trocável na edição (travado na UI; trocar mudaria `cliente_id` via trigger). Exportação via botão "Imprimir" → `PropostaDocumento.jsx` → `window.print()` (PDF pelo diálogo de impressão do navegador, não é geração server-side — suficiente pra necessidade atual, geração formal server-side segue como débito técnico se for priorizada depois, mesmo padrão do Termo de Posse do Central, `supabase/functions/enviar-termo-gmail` + `_shared/email.ts`). Duplicidade por `cliente_id`+veículo (mesmo `veiculo_estoque_id` ou mesmo `veiculo_descricao` normalizado) com proposta em `rascunho`/`enviada` é bloqueada por índice único parcial (`idx_crm_propostas_cliente_veiculo_estoque_ativa_unique`/`..._descricao_ativa_unique`, `20261021100000`) — propostas `aceita`/`recusada` não contam pro bloqueio, e veículos diferentes do mesmo cliente continuam permitidos |
| `vendas` | registro formal de venda: `lead_id`/`cliente_id`, `veiculo_estoque_id` (`unique` — um veículo só pode ser vendido uma vez), `vendedor_id`, `valor_final`, `forma_pagamento`, `motivo_status_id` (deve pertencer a `aplica_em` de ganho, mesmo catálogo `motivos_status` exigido por `prepare_lead_phase1()`). Só é criada via `accept_proposta` (a partir de uma proposta) ou `close_venda` (venda direta, sem proposta) — nunca via `create` genérico (bloqueado em `index.ts`), porque o `INSERT` dispara `trg_crm_vendas_outcome`: move o lead para a etapa de ganho do pipeline (`etapa_tipo='ganho'`), baixa o veículo do estoque e grava em `historico_atendimentos` (`tipo='venda_fechada'`), tudo na mesma transação. A sincronização `leads` em etapa de ganho (`etapa_tipo='ganho'`) → `clientes_crm.status_relacionamento='cliente'` é centralizada em `gestao_crm.sync_cliente_status_relacionamento()` (trigger em `leads`, `20260918120000_centralize_crm_cliente_status_sync.sql`) — não duplicar esse `UPDATE` em nenhuma função nova. **O lead só pode entrar na etapa de ganho através de `accept_proposta`/`close_venda` ou do resultado de atividade `venda_realizada`** (`20260918140000_require_venda_for_lead_convertido.sql`): `prepare_lead_phase1()` bloqueia qualquer outra tentativa (edição manual via Kanban/API) checando a GUC de transação `gestao_crm.allow_convertido`, setada só por `apply_venda_outcome()`; no frontend, a coluna "Convertido" do Kanban (`LeadsKanban.jsx`) tem `isDropDisabled`. **As 3 portas sempre criam uma `vendas` de verdade** (`20261202120000_crm_activity_venda_realizada_requires_venda.sql`): concluir uma atividade com resultado `venda_realizada` não move mais o lead direto — `apply_activity_outcome()` só faz `return new` nesse branch; a conversão passa a ser sempre consequência do `INSERT` em `vendas` (`apply_venda_outcome()`), que a action `save_evento_full` faz na mesma transação quando o payload traz `resultado: 'venda_realizada'` e um `vendaPayload` (veículo, valor, forma de pagamento, vendedor — mesma validação de `close_venda`, via `validateVendaPayload()`). Antes disso, esse caminho convertia o lead sem nenhum registro em `vendas` (sem baixa de estoque, sem valor/forma de pagamento, sem histórico `venda_fechada`) — buraco de integridade corrigido nessa migration; leads convertidos por esse caminho antes da correção não são ajustados retroativamente. Histórico de vendas de um cliente aparece na aba "Vendas" do detalhe do Cliente (`Clientes.jsx`, via `Venda.listPage({ filters: { cliente_id } })`). Cobertura de teste da lógica de cálculo/validação (`valor_final`, aceite sem veículo vinculado) em `apps/crm/src/test/proposta-venda.rules.test.js`. **Cancelamento/estorno de venda** (`20260923120000_add_crm_venda_cancelamento.sql`): soft cancel — a linha nunca é apagada, só ganha `status='cancelada'`, `motivo_cancelamento`, `cancelada_em`, `cancelada_por`; o índice único em `veiculo_estoque_id` virou parcial (`idx_crm_vendas_veiculo_estoque_ativo`, `where status='concluida'`), permitindo vender o mesmo veículo de novo. Única porta é a action `cancel_venda` (`update` genérico bloqueado quando o payload mexe em `status`, mesmo padrão do bloqueio de `propostas.status='aceita'`), restrita a admin/gestor (`ensureCanConfigure`) — botão "Cancelar venda" só aparece na aba "Vendas" do Cliente para esses papéis. Dentro da transação: devolve o veículo para `disponivel` sempre; só reabre o lead numa etapa `em_andamento` do pipeline (sem exigir nenhum dado extra no payload) se ele ainda estiver na etapa de ganho — se já saiu dela por outro motivo, não mexe. A proposta associada (quando houver) **não** é revertida, continua `'aceita'` como registro histórico do que foi ofertado/aceito. **Fora de escopo (débito técnico):** comissão de vendedor — ver comentário no cabeçalho de `20260918110000_add_crm_vendas.sql` |
| `avaliacoes_cliente` | satisfação (CSAT) do cliente: `cliente_id`, `nota` (1-5), `comentario` opcional. V1 é **registro manual** pelo vendedor/gestor (sem pesquisa automatizada por WhatsApp/e-mail) — form "Registrar avaliação" na aba "Resumo" do `Clientes.jsx`. Sem restrição de posse/unidade, mesma regra de `clientes_crm`. `clientes_crm.tags` (`text[]`, `20261104100000_add_crm_avaliacoes_cliente_e_tags.sql`) é tag livre editável no mesmo lugar — "Cliente recorrente" não é tag gravada, é computada (`total_vendas > 1`) pela action abaixo. Action `get_cliente_resumo_vendas` (`crm-api`, recebe `cliente_id`) agrega venda mais recente (veículo/placa/km via `veiculos_estoque`→`public.veiculos`, data da última compra), `avg(valor_final)` como ticket médio e `avg(nota)`/`count` de `avaliacoes_cliente` — consumida tanto pelo painel lateral do Atendimento (`ConversaPainelLateral.jsx`, só quando a conversa está vinculada a um **cliente**) quanto pela aba "Resumo" de `Clientes.jsx`. Não existe para lead (ainda sem venda) nem para conversa sem vínculo — esses dois continuam com dado mockado de exemplo (`MOCK_*` em `ConversaPainelLateral.jsx`). **Três campos `tags` independentes, por decisão deliberada (não unificar):** `clientes_crm.tags` (relacionamento, vale para sempre — ex. "Indicação"), `leads.tags` (esta oportunidade, vale enquanto o lead está aberto — ex. "Financiamento aprovado", "Troca", "Urgente", editável em `LeadViewer.jsx` e no painel do Atendimento quando a conversa está vinculada a um lead) e `conversas_atendimento.tags` (este atendimento, vale só para aquele chat — ex. "Aguardando retorno", editável via `TagsConversa` em `ConversaPainelLateral.jsx`). Unificar perderia a distinção de ciclo de vida (ex. uma tag de oportunidade "vazando" para uma recompra futura do mesmo cliente) — cada um fica no seu lugar, sem sincronização automática entre eles |

`public.veiculos` (schema **`public`**, fora de `gestao_crm` — decisão deliberada) é o veículo
físico central: `chassi` (unique, obrigatório), `placa`, `cor`, `km`, `modelo_id`/`versao_id` (FK
`gestao_crm.modelos_veiculo`/`versoes_veiculo`, ambos obrigatórios via select — **sem** fallback de
texto livre tipo `modelo_outro`/`versao_outro`; diferente de `veiculos_interesse`, aqui o veículo
sempre precisa existir no catálogo). Para não travar o cadastro quando o modelo/versão ainda não
existe, `Estoque.jsx` tem um botão "+" ao lado de cada select que abre um dialog e cria a linha em
`modelos_veiculo`/`versoes_veiculo` na hora (mesmos campos/mutations de `ModelosVeiculo.jsx`/
`VersoesVeiculo.jsx`), selecionando o novo registro automaticamente — sem sair da tela de Estoque.
Sem coluna própria de `ano`: já vem do `modelo_id` escolhido (`ano_inicio`/`ano_fim` de
`modelos_veiculo`). Motivo de ficar em `public` (mesmo espírito de `public.colaboradores`, entidade
global usada por todos os apps): chassi/placa/cor/km descrevem a unidade física, não um conceito
exclusivo de venda — o módulo Oficina do app `servicos` (ainda não implementado) vai precisar
identificar o mesmo carro (abrir OS, registrar km em revisão), e duplicar esses campos por app
faria km/cor divergirem e impediria cruzar histórico do mesmo veículo entre CRM e Oficina. O
catálogo de Marca/Modelo/Versão (`marcas_veiculo`, `modelos_veiculo`, `versoes_veiculo`,
`categorias_veiculo`, `cores_veiculo`) está em **`public`**, não em `gestao_crm` (`20260914130000`)
— foi movido para junto de `public.veiculos` por ser referenciado por FK de lá; se `servicos`
precisar dele no futuro, resolve-se via API ou FK direta, sem alastrar escopo. **Trade-off aceito conscientemente:** compartilhar
`public.veiculos` acopla `crm` a qualquer app que também vier a escrever nele — se o `crm` for
desacoplado do monorepo algum dia, essa tabela deixa de ser "só copiar o schema `gestao_crm`" e
exige decidir quem fica dono dela e como o outro app sincroniza; aceitável hoje porque não há
separação no horizonte.

Todos os catálogos acima (`categorias_veiculo`, `marcas_veiculo`, `modelos_veiculo`, `versoes_veiculo`,
`origens_lead`) são **globais** hoje (sem `empresa_id`) — decisão consciente enquanto o app roda para
uma única empresa. Se o produto virar multiempresa, todos precisam ganhar `empresa_id` juntos (FK + RLS
por empresa + `unique (empresa_id, nome)` no lugar de `unique (nome)`/`unique (modelo_id, nome)`).
`veiculos_estoque`/`public.veiculos` entram na mesma decisão se isso acontecer.
| `configuracoes_distribuicao` / `vendedores_distribuicao` | regras de distribuição automática de leads |
| `conversas_atendimento` / `mensagens_atendimento` | chat de atendimento via WhatsApp (módulo "Atendimento") |
| `pipelines` / `etapas_pipeline` | funis configuráveis (tela `/configuracoes/pipelines`). **Migração para etapas concluída** (`PLANO_LEADS_PIPELINE.local.md`, raiz). Fases 2.0/2.1 (`20261002140000_link_crm_leads_etapas_pipeline.sql`): `leads` ganhou `pipeline_id`, `etapa_id` (FK `on delete restrict`) e `etapa_tipo` (cópia de `etapas_pipeline.tipo` para índice parcial), e `etapas_pipeline` ganhou `tipo` (`em_andamento`/`ganho`/`perdido`). `etapas_pipeline.chave_sistema` (nullable) marca etapas de sistema, protegidas por `gestao_crm.protect_crm_pipeline_sistema()`: nome/cor editáveis, mas não dá para excluir, trocar de pipeline, remover a chave, trocar o `tipo`, inativar nem inverter a ordem relativa entre elas (novo < tentativa_contato < em_contato < qualificado < negociacao < convertido/perdido; etapas livres ficam em qualquer posição). Etapa com leads não pode ser excluída, inativada, nem trocar de `tipo` ou pipeline (`validate_etapa_pipeline_leads()`). O pipeline `padrao = true` (seed "Comercial") não pode ser excluído. **Fase 2.2** (`20261002150000`…`20261002220000`): as regras de negócio passaram a ler a etapa — motivo exigido por `chave_sistema='qualificado'` ou `tipo in (ganho, perdido)` (validado contra `motivos_status.aplica_em`, só quando etapa/motivo mudam), trava de ganho por `tipo='ganho'`, atividades movem o lead por `chave_sistema` com elegibilidade por `ordem`, cliente vira 'cliente' ao entrar em etapa de ganho, histórico grava a troca de etapa, índices parciais sobre `etapa_tipo` ("1 lead ativo por cliente **e pipeline**"). **Fases 2.4/2.5**: `crm-api` aceita `etapa_id`/`pipeline_id`, distribuição e `cancel_venda` por etapa; o front posiciona o lead por `etapa_id` (`hooks/usePipelineEtapas.js` + seletores em `lib/leadStatus.js`), Kanban com colunas = etapas ativas. **Fase 2.6 — corte do legado** (`20261015120000_crm_corte_leads_status.sql`): `leads.status` e `motivos_status.status` foram **removidos** (coluna dropada, não só descontinuada) — `sync_lead_etapa_status()` passou a resolver só `pipeline_id`/`etapa_id`/`etapa_tipo`, sem nenhuma leitura/escrita de `status`; `motivos_status` passou a usar só `aplica_em` (`unique (aplica_em, nome)`). `chave_sistema`/`tipo` continuam sendo a única fonte de verdade lida por todas as regras |

## Agenda de Atividades

`atendimentos` é a **única** fonte da Agenda de Atividades — não existe tabela `eventos`. A
entidade lógica `Atividade` usada no frontend (`crmDataClient.entities.Atividade`) é apenas um
alias do mesmo repositório de `Evento` (que opera sobre `atendimentos`). O modelo é
intencionalmente unificado: cada linha representa tanto a atividade **planejada** (`status`,
`proximo_contato`) quanto o **registro da interação/resultado** (`resultado`,
`motivo_resultado`, `concluido_em`) — não separar isso em duas entidades. `tipo_atendimento`
aceita `ligacao, whatsapp, email, visita, test_drive, tarefa` (simplificado em
`20260909140000_add_crm_veiculo_interesse_catalogo.sql`, removendo 4 valores legados nunca
usados na UI).

**Lembrete de ligação agendada** (`20261021120000`/`20261021130000`): `horario_proximo_contato`
(`time`, opcional) complementa `proximo_contato` só para `tipo_atendimento = 'ligacao'` — a
coluna em si continua `date` (não virou `timestamptz` para não tocar nos vários lugares que já
tratam `proximo_contato` como dia puro: `EventoCard.jsx`, `Clientes.jsx`, `normalizeDateOnly`).
Cron `crm-atividades-lembrete-ligacao` (a cada 15 min) notifica (`notificar()`,
`sistema: 'crm'`) o `leads.responsavel_id` quando `proximo_contato + horario_proximo_contato`
cai nos próximos 30 min; dedupe por `lembrete_ligacao_enviado_em`, zerado automaticamente
(trigger `reset_lembrete_ligacao_on_reschedule`) se a atividade for remarcada. O CRM ganhou aqui
seu primeiro consumidor de sino in-app (`NotificationBell` em `Navbar.jsx`, via
`useNotificacoes` de `@macom/notifications`) — sem Web Push por enquanto.

## Atendimento (WhatsApp)

Módulo completo em produção (rótulo "Atendimento" no Navbar, rota `/atendimento` — `/atendimentos`
plural é redirect pra `/atividades`, não confundir). Página `apps/crm/src/pages/Atendimento.jsx` +
`components/atendimento/*` (lista de conversas com filtros rápidos — Todas/Não lidas/Minhas/Sem
responsável — e chat), client dedicado `apps/crm/src/api/atendimentoApi.js`.

A leitura/escrita do frontend passa pelo `crm-api`, igual às demais entidades de `gestao_crm`
(incluindo a action `send_atendimento_mensagem`, que envia a mensagem de fato via WhatsApp antes
de gravar). A escrita das mensagens **recebidas** é diferente: quem grava é a Edge Function
desacoplada `supabase/functions/whatsapp-api/index.ts` (nome genérico, não `crm-whatsapp-api`,
para permitir desvincular do CRM no futuro). Ela não exige JWT de usuário — autentica pelo secret
do próprio canal (verify token da Meta + assinatura HMAC), usa `SUPABASE_SERVICE_ROLE_KEY` e
bypassa RLS na escrita (mesmo padrão de `processa-fila-email`/`enviar-termo-gmail`, não o do
`crm-api`). Ver `supabase/functions/whatsapp-api/README.md` para configuração de secrets.
Modo Meta (API oficial) validado em produção (2026-11-25), recebendo e respondendo mensagens
reais de clientes; modo Evolution API segue sem chamada real confirmada.

`conversas_atendimento` vincula a `clientes`/`leads` via `telefone_normalizado`. **Formatos
diferentes**: a conversa guarda com DDI (13 dígitos, vem do WhatsApp) e `leads`/`public.clientes`
guardam sem DDI (10/11 dígitos) — o vínculo compara via `telefoneNacionalCandidatos` de
`supabase/functions/_shared/phone.ts` (até 2026-11-12 o webhook comparava direto e nunca vinculava).
Conversa sem vínculo (número desconhecido) fica visível pra qualquer um com acesso ao CRM. A RLS
de leitura de `conversas_atendimento`/`mensagens_atendimento` usa `crm_has_access()` desde
`20261130110000_crm_atendimento_rls_sem_restricao_posse.sql`
— qualquer usuário com acesso ao CRM (admin/gestor/usuario) recebe o Realtime dela, não só admin
(comportamento anterior, já corrigido). O `refetchInterval` de 20s da lista continua como rede de
segurança para o caso de o Realtime não entregar por outro motivo (ver seção "Realtime" abaixo).

**Iniciar conversa pelo CRM** (action `iniciar_conversa_atendimento`, `{ telefone | leadId |
clienteId }`): botão "Nova conversa" no Atendimento (`NovaConversaDialog.jsx`) e botão "WhatsApp"
na ficha do lead (`LeadViewer.jsx`) e do cliente (`Clientes.jsx`), que navegam para
`/atendimento?lead=<id>` / `?cliente=<id>` (também aceita `?telefone=`). Uma conversa por
telefone: se já existe, reaproveita (reabre se `encerrada`); senão cria com vínculo lead > cliente,
`status = 'aguardando_humano'` (fora do escopo da triagem automática), mais nota de sistema
registrando quem iniciou.
A 1ª mensagem sai pelo `send_atendimento_mensagem` normal. Com a **Meta** (API oficial), texto
livre só vale até 24h após a última mensagem do cliente: o `send_atendimento_mensagem` barra fora
da janela com erro claro — envio de template aprovado ainda não é suportado (backlog). Na
Evolution não há essa restrição. `mensagens_atendimento.autor` distingue `cliente`/`ia`/`humano`
(`ia` hoje só é usado pelas mensagens da triagem de unidade abaixo — não há resposta automática
de propósito geral); conversa com `status = 'aguardando_humano'` fica fora do escopo da triagem.

`notas_conversa` (`conversa_id`, `colaborador_id`, `conteudo`, `criado_em`,
`20261105110000_add_crm_notas_conversa.sql`) é o histórico de notas internas **da conversa**,
distinto de `Lead.observacoes` (nota do lead, `NotaInternaLead` em `ConversaPainelLateral.jsx`):
disponível mesmo sem lead/cliente vinculado, cumulativo (nunca editado/apagado — `update`/`delete`
bloqueados em `crm-api/index.ts`), escopo de acesso idêntico ao de `mensagens_atendimento`
(via conversa → lead → unidade/posse, `access-scope.ts`). Coluna `tipo` (`'usuario'` default |
`'sistema'`, `20261106100000_add_crm_atendente_conversa.sql`) distingue nota manual de registro
automático — hoje só gerado pela transferência de atendimento abaixo; cliente nunca grava `tipo`
diretamente (fora de `allowedFields`).

**"Atendente da conversa" = "responsável do lead"** (decisão de produto, `20261210120000_unificar_atendente_lead.sql`):
equipe pequena, sem papel de atendente distinto de vendedor — não existe mais `atendente_id`
próprio de `conversas_atendimento`, nem fila de atendimento separada. Quem está tocando a conversa
agora é sempre `leads.responsavel_id` do lead vinculado (`null` se a conversa não tiver lead ainda
ou se o lead não tiver responsável). Troca via action `transferir_atendimento` (não pelo `update`
genérico de conversa): exige que a conversa tenha `lead_id`, valida que o novo responsável é um
colaborador ativo, grava `leads.responsavel_id` e insere automaticamente uma `notas_conversa` com
`tipo = 'sistema'` registrando a transferência. Seletor no painel lateral (`TransferirAtendente` em
`ConversaPainelLateral.jsx`, só aparece com lead vinculado) reaproveita `list_responsaveis`/
`Responsavel.list()`, mesma fonte do campo "Responsável" do `LeadForm`. Lead criado via WhatsApp
(triagem de unidade, ver abaixo) passa a rodar a mesma distribuição automática de leads manuais —
não existe mais a GUC `gestao_crm.skip_auto_distribution` setada por esse fluxo, nem a tabela
`gestao_crm.configuracao_fila_atendimento`/`gestao_crm.atendentes_fila` (removidas). Caso de borda
avaliado e descartado: conversa que escala pra humano sem nunca ter tido lead (triagem
`desistido` sem nenhuma unidade descoberta) fica sem responsável até alguém abrir manualmente e
resolver — nunca ocorreu em produção, e criar lead nesse caso violaria a regra "unidade é
obrigatória" de `prepare_lead_phase1()`.

**Status de entrega/leitura** (card "Status de entrega/leitura (✓✓)", Fase 2,
`20261108100000_add_crm_mensagem_status.sql`) adiciona `mensagens_atendimento.status`
(`enviado`/`entregue`/`lido`/`falha`, default `enviado`) e `status_atualizado_em`, relevante só
para mensagens de saída. Toda mensagem de saída (resposta da IA em `whatsapp-api/index.ts`, envio
manual do atendente na action `send_atendimento_mensagem` do `crm-api`) agora guarda
`metadados.whatsapp_message_id` do retorno do envio (`extractWhatsappMessageId` em
`_shared/whatsapp.ts`) — antes só mensagens de **entrada** guardavam isso, para dedupe. O webhook
da Meta manda os eventos de status em `value.statuses[]` (hoje totalmente ignorado, só
`value.messages` era lido); `extractStatusUpdatesMeta` + o `update` que segue na função
`serve()` casam pelo `whatsapp_message_id` e só avançam o status (nunca regridem, exceto
`falha`, que sempre vence) — importante porque a Meta pode reenviar eventos fora de ordem.
**Evolution também é tratada**, formato validado em 2026-11-06 com payload real via ngrok
(evoapicloud/evolution-api, não é o enum numérico do Baileys como se assumiu inicialmente):
evento `messages.update`, `data` é um objeto achatado (não array, não aninha em `key`/`update`)
com `keyId` (id do protocolo WhatsApp — o que casa com `metadados.whatsapp_message_id`),
`fromMe` e `status` como string (`SERVER_ACK`/`DELIVERY_ACK`/`READ`/`PLAYED`/`ERROR` — mapeados
em `EVOLUTION_STATUS_MAP`). **Cuidado**: o mesmo payload também tem um `messageId` (formato
cuid, id interno da Evolution) que parece com o que precisamos mas não é — usar sempre `keyId`.
Exige o evento `MESSAGES_UPDATE` habilitado no webhook da instância (além de `MESSAGES_UPSERT`),
ver `GUIA_TESTE_WHATSAPP_EVOLUTION_LOCAL.md`. UI: `MensagemBubble.jsx` mostra ✓ (enviado) ou ✓✓
(entregue, cinza; lido, azul) ao lado do horário, só em mensagens de saída — chega via Realtime
(UPDATE em `mensagens_atendimento`, já tratado pelo merge direto no cache descrito abaixo).

**Contador de não lidas** (`conversas_atendimento.mensagens_nao_lidas_count`,
`20261209110000_add_crm_conversas_atendimento_mensagens_nao_lidas_count.sql`): contagem real de
mensagens não vistas, mostrada no badge vermelho de `ConversaListItem.jsx`. Antes dessa migration
o badge era um `"1"` fixo no JSX — só refletia `nao_lida` (boolean), então uma conversa com várias
mensagens acumuladas continuava mostrando "1". `nao_lida` continua existindo (filtro "Não lidas" e
estilo do preview) e os dois campos são sempre atualizados juntos: `whatsapp-api/index.ts`
incrementa a cada mensagem de entrada (cliente) e de saída da IA; `crm-api` zera os dois ao enviar
mensagem manual (`send_atendimento_mensagem`) e ao marcar como lida (`update` genérico com
`nao_lida: false` força `mensagens_nao_lidas_count = 0` junto, único jeito de zerar o contador pelo
`update` genérico já que ele não está em `allowedFields`).

**Triagem de unidade no primeiro contato** (`20261119120000_add_crm_triagem_unidade_whatsapp.sql`,
`20261119130000_crm_prepare_lead_phase1_skip_auto_distribution.sql`): como só existe 1 número de
WhatsApp pra empresa inteira (não um por unidade), todo telefone sem lead **ativo** (nunca teve
lead, ou o único que teve já fechou) recebe uma lista numerada de unidades em texto puro antes de
qualquer resposta da IA; a resposta válida cria o lead automaticamente na unidade escolhida e já
roda a distribuição automática normal de leads (`prepare_lead_phase1`, mesmo rodízio/menor-carga
por unidade de um lead manual — ver nota de unificação atendente/responsável acima).
Pergunta sai de novo sempre que não houver lead ativo pra aquele telefone — `estado = 'resolvido'`
não é permanente, é reavaliado a cada mensagem (lead fechou ganho/perdido, ou foi excluído como
teste, conta como "sem lead ativo" de novo). **A lista só mostra unidades da empresa dona do
número** (hoje Macom Mitsubishi) — exige `empresa_slug` no config da integração ativa (um
`public.empresas.slug`); sem isso configurado, nunca lista todas as unidades sem filtro (cai no
fallback de "sem lead automático"). Desligável via `triagem_unidade_ativa` no config da integração
ativa (Console > Integrações). Ver `supabase/functions/whatsapp-api/README.md` para o fluxo
completo.

**Fallback quando a unidade não é descoberta** (teste real 2026-12-10 revelou o buraco): o
cliente tem até `TRIAGEM_MAX_TENTATIVAS` (3) respostas erradas antes de desistir (era 1 — curto
demais, caía direto no limbo). Ao esgotar (ou quando não há nenhuma unidade pra perguntar),
`resolverSemUnidadeDescoberta()` marca `estado = 'desistido'`/`status = 'aguardando_humano'` (sem
criar lead) e dispara notificação push no sino do CRM (`notificar()`, `_shared/notificacoes.ts`,
destinatários = todo `nivel_acesso = 'admin'` do sistema `crm`), com `link` abrindo direto a
conversa no Atendimento (`/atendimento?telefone=...`, mesmo deep-link que a tela já resolve). O
admin abre a conversa pelo link e usa o botão "Criar lead a partir do contato" já existente
(`ConversaPainelLateral.jsx`) pra criar o lead escolhendo a unidade real — distribuição automática
normal acontece nessa hora. Chegou a existir uma versão que criava o lead automaticamente numa
unidade virtual "Triagem (unidade a confirmar)" — descartada: além de ter causado um bug real (a
unidade apareceu como opção no menu de triagem do cliente, por `listUnidadesParaTriagem` não
filtrar `ativo`), é complexidade desnecessária quando travar a conversa e notificar já resolve
sem deixar unidade fantasma nem lead pra mover depois (ver
`20261211140000_crm_remover_unidade_triagem_fallback.sql`, que desfez a unidade virtual já criada
em produção pela migration anterior).

`mensagens_rapidas` (`20261117100000_add_crm_mensagens_rapidas.sql`) é o cadastro de respostas
prontas do composer (botão de raio) — catálogo global de equipe, sem `unidade_id`/posse e sem
vínculo com quem criou (`criado_por` é só informativo): qualquer atendente pode criar, editar ou
excluir qualquer mensagem rápida. Antes disso era uma lista fixa hardcoded em
`MensagemComposer.jsx` (4 itens, preservados na migration como seed). Tela de gestão é o dialog
`GerenciarMensagensRapidasDialog.jsx`, aberto pelo próprio dropdown do composer — não ganhou rota
de configuração dedicada.

**Enviar/solicitar localização** (`20261117110000_add_crm_mensagem_localizacao.sql`): botões no
composer (`EnviarLocalizacaoDialog.jsx`/`SolicitarLocalizacaoDialog.jsx`). "Enviar localização"
manda coordenadas reais (lat/long, com botão "usar minha localização atual" via
`navigator.geolocation`) e funciona nos dois provedores (`sendWhatsappLocationMeta`/
`sendWhatsappLocationEvolution`, `_shared/whatsapp.ts`). "Solicitar localização" manda a
mensagem interativa `location_request_message` pedindo que o CLIENTE compartilhe a dele — só
existe na Meta Cloud API (Baileys/Evolution não tem esse tipo de mensagem), por isso o botão só
aparece com `providerWhatsapp === 'meta'` e o backend (`send_atendimento_mensagem`) rejeita se a
Evolution estiver ativa. `mensagens_atendimento.tipo_conteudo = 'localizacao'` guarda
lat/long/nome/endereço em `metadados.location` (jsonb livre, sem colunas próprias) — tanto para
o envio quanto para o recebimento (cliente compartilhando, voluntário ou em resposta ao pedido),
tratado em `whatsapp-api/index.ts` (`extractIncomingMessagesMeta`/`Evolution`, mesmo caminho de
mídia recebida, sem gerar nenhuma resposta automática).

## Realtime

`useCrmRealtime.js` escuta INSERT/UPDATE/DELETE em `gestao_crm` (leads, clientes, atendimentos,
historico_atendimentos, veiculos_interesse, categorias_veiculo, origens_lead, marcas_veiculo,
modelos_veiculo, versoes_veiculo, veiculos_estoque, configuracoes_distribuicao, vendedores_distribuicao,
conversas_atendimento, mensagens_atendimento, pipelines, etapas_pipeline, motivos_status) **e também em `public.veiculos`** — `REALTIME_TABLES`
guarda `{schema, table}` por entrada (não só o nome) justamente por causa disso — e sincroniza o
cache do React Query. Estados possíveis: `connecting`, `active`, `syncing`, `error`, `disabled`.
Ao adicionar uma nova tabela (`gestao_crm` ou outro schema) que precise refletir em tempo real na
UI, lembrar de registrá-la aqui também.

**Cuidado crítico (incidente 2026-12-01):** toda tabela listada em `REALTIME_TABLES` precisa
**também** estar na publicação `supabase_realtime` (migration `ALTER PUBLICATION supabase_realtime
ADD TABLE ...`, padrão `enable_realtime_for_*`/`add_*_to_realtime_publication`). Se faltar — como
aconteceu com `gestao_crm.notas_conversa` (criada em `20261105110000_add_crm_notas_conversa.sql`
sem esse `ALTER PUBLICATION`) — o Supabase Realtime aceita o join do canal único `crm-realtime`
normalmente (client reporta `SUBSCRIBED`, sem erro nenhum) mas **descarta silenciosamente TODOS os
bindings `postgres_changes` daquele canal**, não só o da tabela faltante. Como o hook assina as
~23 tabelas num canal só, isso zera o Realtime do CRM inteiro (Atendimento, Leads, Clientes,
Estoque etc.), ficando 100% dependente dos `refetchInterval` de 20s — sintoma observado foi
"mensagem do WhatsApp demora de 3,5s a 44,9s pra aparecer", quando na real o atraso real era
ilimitado (zero entrega) e só parecia um valor assim por causa do timing do polling. Diagnosticado
comparando `REALTIME_TABLES` contra `pg_publication_tables` e isolando bindings um a um/em pares
direto no banco (sem nenhuma tabela/código novo — só leitura). Corrigido em
`20261201130000_add_notas_conversa_to_realtime_publication.sql`. Ao adicionar uma tabela nova
aqui, sempre confirmar com uma query tipo `select * from pg_publication_tables where
pubname='supabase_realtime' and tablename='<tabela>'` que ela está publicada — nunca assumir.

## Stripe

Não há integração Stripe implementada neste app hoje — a dependência chegou a ser declarada no
scaffold inicial (`@stripe/react-stripe-js`/`@stripe/stripe-js`), sem nenhum uso no código, e foi
removida do `package.json` (auditoria 2026-10-20, Nível 2). Se a integração for adicionada no
futuro, reinstalar a dependência e documentar aqui o fluxo (webhooks, edge function envolvida, etc).

## Convenções

- Toda entidade nova deve passar pelo padrão CRUD genérico da `crm-api`, evitando endpoints ad-hoc.
- Alterações de schema em `gestao_crm` devem considerar o impacto no Realtime (ver seção acima).
