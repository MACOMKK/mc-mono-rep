import { crmApi } from '@macom/api-client/crmApi';

// Camada de dados do módulo "Atendimento" (chat WhatsApp + IA).
// Quem grava as conversas/mensagens é a Edge Function whatsapp-api (desacoplada, sem JWT de
// usuário -- ver supabase/functions/whatsapp-api/README.md), mas a leitura/escrita do frontend
// passa pelo crm-api, igual a todas as outras entidades de gestao_crm (crmDataClient.js):
// gestao_crm nunca foi exposto no PostgREST de produção, então .schema('gestao_crm') direto no
// Supabase client não funciona (erro 406) -- crm-api já resolve isso com conexão direta Postgres.

function mapConversaRow(row = {}) {
  return {
    id: row.id,
    cliente_id: row.cliente_id || '',
    lead_id: row.lead_id || '',
    telefone_normalizado: row.telefone_normalizado || '',
    canal: row.canal || 'whatsapp',
    status: row.status || 'aberta',
    ultima_mensagem_em: row.ultima_mensagem_em || null,
    ultima_mensagem_preview: row.ultima_mensagem_preview || '',
    nao_lida: Boolean(row.nao_lida),
    mensagens_nao_lidas_count: Number(row.mensagens_nao_lidas_count) || 0,
    tags: row.tags || [],
    // Prioridade: nome do cliente/lead vinculado (cadastro nosso) > nome que o proprio
    // WhatsApp mandou (contato_nome, so' existe quando ainda nao ha vinculo) > nenhum (cai
    // pro telefone na tela, ver ConversaListItem.jsx/Atendimento.jsx).
    cliente_nome: row.cliente?.nome || row.lead?.nome || row.contato_nome || '',
    responsavel_id: row.lead?.responsavel_id || '',
    responsavel_nome: row.responsavel_nome || '',
    created_date: row.criado_em || null,
    updated_date: row.atualizado_em || null,
  };
}

function mapMensagemRow(row = {}) {
  return {
    id: row.id,
    conversa_id: row.conversa_id,
    direcao: row.direcao,
    autor: row.autor,
    colaborador_id: row.colaborador_id || '',
    conteudo: row.conteudo || '',
    status: row.status || 'enviado',
    metadados: row.metadados || {},
    // Mensagem que esta sendo respondida (botao "Responder" na bolha, MensagemBubble.jsx) --
    // gravado pelo crm-api em metadados.responde_a, ver send_atendimento_mensagem.
    responde_a: row.metadados?.responde_a || null,
    tipo_conteudo: row.tipo_conteudo || 'texto',
    midia_url: row.midia_url || '',
    midia_mime_type: row.midia_mime_type || '',
    midia_nome_arquivo: row.midia_nome_arquivo || '',
    created_date: row.criado_em || null,
  };
}

async function listConversas({ status } = {}) {
  const rows = await crmApi.conversas_atendimento.list({
    filters: status ? { status } : {},
    orderBy: 'ultima_mensagem_em',
    ascending: false,
    limit: 200,
  });

  return rows.map(mapConversaRow);
}

async function listMensagens(conversaId) {
  if (!conversaId) return [];

  const rows = await crmApi.mensagens_atendimento.list({
    filters: { conversa_id: conversaId },
    orderBy: 'criado_em',
    ascending: true,
    limit: 500,
  });

  return rows.map(mapMensagemRow);
}

async function assumirConversa(conversaId) {
  await crmApi.conversas_atendimento.update(conversaId, { status: 'aguardando_humano' });
}

async function encerrarConversa(conversaId) {
  await crmApi.conversas_atendimento.update(conversaId, { status: 'encerrada' });
}

async function marcarConversaLida(conversaId) {
  if (!conversaId) return;
  await crmApi.conversas_atendimento.update(conversaId, { nao_lida: false });
}

async function vincularLead(conversaId, leadId) {
  if (!conversaId || !leadId) return;
  // Reseta a triagem de unidade pra 'resolvido' ao vincular um lead manualmente -- sem isso, uma
  // conversa que tinha ficado 'desistido' (triagem sem resposta valida, ver whatsapp-api) fica
  // travada nesse estado pra sempre, mesmo depois de um humano resolver o caso na mao: o gate da
  // triagem (`estado == null || estado === 'resolvido'`) nunca mais reavalia, e o cliente nao
  // recebe a pergunta de unidade de novo se esse lead depois fechar (perdido) e ele voltar a
  // falar no WhatsApp.
  await crmApi.conversas_atendimento.update(conversaId, { lead_id: leadId, triagem_unidade_estado: 'resolvido' });
}

async function updateTags(conversaId, tags) {
  const row = await crmApi.conversas_atendimento.update(conversaId, { tags });
  return mapConversaRow(row);
}

// Troca o responsavel do lead vinculado a conversa (acao transferir_atendimento em
// crm-api/index.ts -- "atendente da conversa" e "responsavel do lead" sao a mesma coisa).
// atendenteId vazio remove o responsavel. So funciona se a conversa tiver lead vinculado.
async function transferirConversa(conversaId, atendenteId) {
  if (!conversaId) return null;
  const row = await crmApi.conversas_atendimento.transferir({ conversaId, atendenteId: atendenteId || '' });
  return row ? mapConversaRow(row) : null;
}

// Inicia (ou reabre) a conversa pelo CRM -- action iniciar_conversa_atendimento em
// crm-api/index.ts. Um dos tres: telefone digitado, leadId ou clienteId.
async function iniciarConversa({ telefone, leadId, clienteId } = {}) {
  if (!telefone && !leadId && !clienteId) {
    throw new Error('Informe um telefone, lead ou cliente.');
  }
  const { row, created } = await crmApi.conversas_atendimento.iniciar({
    telefone: telefone || undefined,
    leadId: leadId || undefined,
    clienteId: clienteId || undefined,
  });
  return { conversa: row ? mapConversaRow(row) : null, created };
}

// Busca de contato para o dialogo "Nova conversa": leads (escopo do usuario) + clientes.
async function buscarContatos(termo) {
  const busca = String(termo || '').trim();
  if (busca.length < 2) return [];
  const [leads, clientes] = await Promise.all([
    crmApi.leads.list({ search: busca, limit: 6 }).catch(() => []),
    crmApi.clientes.buscar(busca).catch(() => []),
  ]);
  return [
    ...leads.map((row) => ({
      tipo: 'lead',
      id: row.id,
      nome: row.nome || row.cliente?.nome || 'Lead sem nome',
      telefone: row.telefone || row.telefone_normalizado || '',
    })),
    ...clientes.slice(0, 6).map((row) => ({
      tipo: 'cliente',
      id: row.id,
      nome: row.nome || 'Cliente sem nome',
      telefone: row.telefone || '',
    })),
  ];
}

function mapNotaConversaRow(row = {}) {
  return {
    id: row.id,
    conversa_id: row.conversa_id,
    colaborador_id: row.colaborador_id || '',
    colaborador_nome: row.colaborador_nome || '',
    conteudo: row.conteudo || '',
    tipo: row.tipo || 'usuario',
    criado_em: row.criado_em || null,
  };
}

async function listNotasConversa(conversaId) {
  if (!conversaId) return [];

  const rows = await crmApi.notas_conversa.list({
    filters: { conversa_id: conversaId },
    orderBy: 'criado_em',
    ascending: true,
  });

  return rows.map(mapNotaConversaRow);
}

async function adicionarNotaConversa({ conversaId, conteudo }) {
  if (!conversaId || !conteudo?.trim()) {
    throw new Error('Conversa e conteudo da nota sao obrigatorios.');
  }

  const row = await crmApi.notas_conversa.create({ conversa_id: conversaId, conteudo: conteudo.trim() });
  return mapNotaConversaRow(row);
}

// Envia de fato pelo WhatsApp (Meta ou Evolution API, conforme integracao ativa -- ver
// send_atendimento_mensagem em crm-api/index.ts) e so grava a mensagem/atualiza a conversa
// depois do envio ter sucesso.
// midia (opcional): { base64, mimeType, nomeArquivo, tipo } -- tipo ('imagem'/'audio'/'documento')
// e' usado so no otimismo da UI (bolha antes da confirmacao), o crm-api reclassifica pelo mimeType.
// template (opcional): { name, language, components, previewTexto } -- montado por
// EnviarTemplateDialog.jsx a partir de list_whatsapp_templates; usado pra enviar fora da janela
// de 24h da API oficial (ver gate em send_atendimento_mensagem no crm-api).
// location (opcional): { latitude, longitude, nome, endereco } -- envia a localizacao de fato
// (coordenadas reais), suportada pelos dois provedores.
// locationRequest (opcional): { texto } -- pede pro CLIENTE compartilhar a localizacao dele
// (mensagem interativa), so' suportada na Meta (ver guard em send_atendimento_mensagem).
// responderMensagemId (opcional): id local (mensagens_atendimento.id) da mensagem que o
// atendente clicou em "Responder" (botao na bolha, MensagemBubble.jsx) -- o crm-api resolve o
// conteudo/autor pra gravar a citacao e, se a mensagem original tiver whatsapp_message_id,
// manda como reply nativo pra Meta (ver send_atendimento_mensagem).
async function enviarMensagemManual({ conversaId, texto, midia, template, location, locationRequest, responderMensagemId }) {
  const textoTrim = texto?.trim() || '';
  if (!conversaId || (!textoTrim && !midia && !template && !location && !locationRequest)) {
    throw new Error('Conversa e texto, midia, localização ou template da mensagem sao obrigatorios.');
  }

  const row = await crmApi.conversas_atendimento.sendMensagem({
    conversaId,
    texto: textoTrim,
    ...(midia ? { midia: { base64: midia.base64, mimeType: midia.mimeType, nomeArquivo: midia.nomeArquivo || null } } : {}),
    ...(template ? { template } : {}),
    ...(location ? { location } : {}),
    ...(locationRequest ? { locationRequest } : {}),
    ...(responderMensagemId ? { responderMensagemId } : {}),
  });

  return mapMensagemRow(row);
}

async function listTemplatesWhatsapp() {
  return crmApi.conversas_atendimento.listTemplatesWhatsapp();
}

// Qual canal esta ativo (Meta API oficial ou Evolution) -- usado pra mostrar um selo no cabecalho
// do Atendimento deixando visivel qual integracao esta conectada hoje.
async function getProviderWhatsapp() {
  return crmApi.conversas_atendimento.getProviderWhatsapp();
}

// Pipeline configurado na integracao de WhatsApp ativa (Console > Integracoes, campo
// "pipeline_destino_nome") -- usado pra pre-selecionar o kanban certo ao criar lead a partir de
// um contato do Atendimento, em vez de sempre cair no pipeline padrao.
async function getPipelineDestinoWhatsapp() {
  return crmApi.conversas_atendimento.getPipelineDestinoWhatsapp();
}

export const atendimentoApi = {
  listConversas,
  iniciarConversa,
  buscarContatos,
  listMensagens,
  assumirConversa,
  encerrarConversa,
  enviarMensagemManual,
  listTemplatesWhatsapp,
  getProviderWhatsapp,
  getPipelineDestinoWhatsapp,
  marcarConversaLida,
  vincularLead,
  updateTags,
  transferirConversa,
  listNotasConversa,
  adicionarNotaConversa,
  mapMensagemRow,
};
