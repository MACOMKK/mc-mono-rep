import { createSql, withTransaction } from '../_shared/db.ts';
import {
  CRM_SCHEMA,
  buildAccessScope,
  getAccessLevel,
  applyCreateScope,
  ensureCanManage,
  ensureCanConfigure,
} from './access-scope.ts';
import type { EntityName } from './access-scope.ts';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { CLEAR_MUST_CHANGE_PASSWORD_SQL, mapMustChangePassword } from '../_shared/auth.ts';
import { loadIntegracaoCredenciais } from '../_shared/integracoes.ts';
import {
  sendWhatsappMessageMeta,
  sendWhatsappMessageEvolution,
  sendWhatsappMediaMeta,
  sendWhatsappMediaEvolution,
  sendWhatsappTemplateMeta,
  sendWhatsappLocationMeta,
  sendWhatsappLocationEvolution,
  sendWhatsappLocationRequestMeta,
  listWhatsappTemplatesMeta,
  extractWhatsappMessageId,
  checkWhatsappConnectionMeta,
  checkWhatsappConnectionEvolution,
  type OutgoingMediaTipo,
  type WhatsappTemplateComponent,
} from '../_shared/whatsapp.ts';
import { uploadMedia, base64ToBytes, tipoFromMime } from '../_shared/whatsappMedia.ts';
import { remuxWebmOpusParaOggOpus } from '../_shared/webmToOggOpus.ts';
import { normalizeTelefoneDigitado, telefoneNacionalCandidatos } from '../_shared/phone.ts';

const CRM_SYSTEM_SLUG = 'crm';

const ENTITY_CONFIG = {
  clientes: {
    // Tabela fisica e a extensao comercial (gestao_crm.clientes_crm) -- a entidade
    // de API continua se chamando 'clientes' (identidade + extensao combinadas na
    // resposta). Ver 20260915120000_extract_public_clientes.sql.
    table: 'clientes_crm',
    orderBy: 'criado_em',
    orderDirection: 'desc',
    allowedFields: [
      'nome',
      'telefone',
      'telefone_normalizado',
      'email',
      'email_normalizado',
      'empresa',
      'unidade_id',
      'status_relacionamento',
      'observacoes',
      'endereco',
      'bairro',
      'municipio',
      'uf',
      'cep',
      'tags',
    ],
  },
  avaliacoes_cliente: {
    table: 'avaliacoes_cliente',
    orderBy: 'criado_em',
    orderDirection: 'desc',
    allowedFields: ['cliente_id', 'nota', 'comentario'],
  },
  leads: {
    table: 'leads',
    orderBy: 'criado_em',
    orderDirection: 'desc',
    allowedFields: [
      'cliente_id',
      'nome',
      'telefone',
      'telefone_normalizado',
      'email',
      'email_normalizado',
      'origem_id',
      'pipeline_id',
      'etapa_id',
      'modelo_interesse',
      'empresa',
      'convertido_em',
      'perdido_em',
      'motivo_perda',
      'motivo_status_id',
      'responsavel_id',
      'unidade_id',
      'primeiro_contato_em',
      'sla_primeiro_contato_em',
      'observacoes',
      'eh_teste',
      'tags',
    ],
  },
  atendimentos: {
    table: 'atendimentos',
    orderBy: 'criado_em',
    orderDirection: 'desc',
    allowedFields: [
      'lead_id',
      'cliente_id',
      'titulo',
      'status',
      'tipo_atendimento',
      'temperatura',
      'proximo_contato',
      'horario_proximo_contato',
      'observacoes',
      'resultado',
      'motivo_resultado',
      'motivo_status_id',
      'concluido_em',
    ],
  },
  historico_atendimentos: {
    table: 'historico_atendimentos',
    orderBy: 'criado_em',
    orderDirection: 'desc',
    allowedFields: [
      'cliente_id',
      'lead_id',
      'atendimento_id',
      'tipo',
      'descricao',
      'entidade',
      'entidade_id',
      'status',
      'metadados',
    ],
  },
  veiculos_interesse: {
    table: 'veiculos_interesse',
    orderBy: 'criado_em',
    orderDirection: 'desc',
    allowedFields: [
      'lead_id',
      'marca',
      'modelo',
      'marca_id',
      'modelo_id',
      'marca_outro',
      'modelo_outro',
      'versao_id',
      'versao_outro',
      'versao',
      'ano',
      'categoria_veiculo_id',
      'condicao',
      'faixa_preco_min',
      'faixa_preco_max',
      'cor_preferida',
      'combustivel',
      'cambio',
      'atributos',
      'principal',
      'observacoes',
    ],
  },
  categorias_veiculo: {
    table: 'categorias_veiculo',
    schema: 'public',
    orderBy: 'nome',
    orderDirection: 'asc',
    allowedFields: ['nome', 'ativo', 'campos_extra'],
  },
  origens_lead: {
    table: 'origens_lead',
    orderBy: 'nome',
    orderDirection: 'asc',
    allowedFields: ['nome', 'ativo'],
  },
  marcas_veiculo: {
    table: 'marcas_veiculo',
    schema: 'public',
    orderBy: 'nome',
    orderDirection: 'asc',
    allowedFields: ['nome', 'ativo'],
  },
  modelos_veiculo: {
    table: 'modelos_veiculo',
    schema: 'public',
    orderBy: 'nome',
    orderDirection: 'asc',
    allowedFields: ['marca_id', 'categoria_veiculo_id', 'nome', 'ativo', 'ano_inicio', 'ano_fim'],
  },
  versoes_veiculo: {
    table: 'versoes_veiculo',
    schema: 'public',
    orderBy: 'nome',
    orderDirection: 'asc',
    allowedFields: ['modelo_id', 'nome', 'ativo'],
  },
  cores_veiculo: {
    table: 'cores_veiculo',
    schema: 'public',
    orderBy: 'nome',
    orderDirection: 'asc',
    allowedFields: ['nome'],
  },
  veiculos_estoque: {
    table: 'veiculos_estoque',
    orderBy: 'criado_em',
    orderDirection: 'desc',
    allowedFields: [
      'condicao',
      'status',
      'preco',
      'observacoes',
      'situacao',
      'vendedor_reserva_id',
      'cliente_reserva_id',
    ],
  },
  // Somente leitura -- gravado so pela action veiculo_estoque_reserva e pela edge function de
  // expiracao por TTL (crm-veiculos-estoque-expira-reserva), nunca via create/update generico.
  veiculos_estoque_historico_reserva: {
    table: 'veiculos_estoque_historico_reserva',
    orderBy: 'alterado_em',
    orderDirection: 'desc',
    allowedFields: [],
  },
  pipelines: {
    table: 'pipelines',
    orderBy: 'nome',
    orderDirection: 'asc',
    allowedFields: ['nome', 'padrao', 'ativo', 'etapa_inicial_id', 'etapa_cancelamento_id'],
  },
  etapas_pipeline: {
    table: 'etapas_pipeline',
    orderBy: 'ordem',
    orderDirection: 'asc',
    allowedFields: ['pipeline_id', 'nome', 'cor', 'ordem', 'tipo', 'ativo', 'exige_motivo'],
  },
  pipeline_automacoes: {
    table: 'pipeline_automacoes',
    orderBy: 'resultado',
    orderDirection: 'asc',
    allowedFields: ['pipeline_id', 'resultado', 'etapa_destino_id'],
  },
  motivos_status: {
    table: 'motivos_status',
    orderBy: 'nome',
    orderDirection: 'asc',
    allowedFields: ['aplica_em', 'nome', 'ativo'],
  },
  propostas: {
    table: 'propostas',
    orderBy: 'criado_em',
    orderDirection: 'desc',
    allowedFields: [
      'lead_id',
      'veiculo_estoque_id',
      'veiculo_descricao',
      'valor_veiculo',
      'desconto_valor',
      'valor_final',
      'forma_pagamento',
      'valor_entrada',
      'status',
      'vendedor_id',
      'validade_ate',
      'observacoes',
      'eh_teste',
    ],
  },
  vendas: {
    table: 'vendas',
    orderBy: 'criado_em',
    orderDirection: 'desc',
    allowedFields: [
      'proposta_id',
      'lead_id',
      'veiculo_estoque_id',
      'vendedor_id',
      'valor_final',
      'forma_pagamento',
      'desconto_valor',
      'data_venda',
      'motivo_status_id',
      'observacoes',
    ],
  },
  conversas_atendimento: {
    table: 'conversas_atendimento',
    orderBy: 'ultima_mensagem_em',
    orderDirection: 'desc',
    allowedFields: ['lead_id', 'cliente_id', 'status', 'ultima_mensagem_em', 'nao_lida', 'tags'],
  },
  mensagens_atendimento: {
    table: 'mensagens_atendimento',
    orderBy: 'criado_em',
    orderDirection: 'asc',
    allowedFields: ['conversa_id', 'direcao', 'autor', 'colaborador_id', 'conteudo', 'metadados'],
  },
  notas_conversa: {
    table: 'notas_conversa',
    orderBy: 'criado_em',
    orderDirection: 'asc',
    allowedFields: ['conversa_id', 'conteudo'],
  },
  mensagens_rapidas: {
    table: 'mensagens_rapidas',
    orderBy: 'titulo',
    orderDirection: 'asc',
    allowedFields: ['titulo', 'texto', 'ativo'],
  },
} as const;


const ORDER_FIELD_MAP: Record<string, string> = {
  created_date: 'criado_em',
  updated_date: 'atualizado_em',
  tipo_evento: 'tipo_atendimento',
};

// CRM_DATABASE_URL (opcional) e um secret SO desta function, para testar o pooler em transaction
// mode (:6543) sem alterar o DATABASE_URL compartilhado pelas outras functions. Se nao existir,
// usa o DATABASE_URL de sempre -- remover o secret CRM_DATABASE_URL desfaz a mudanca.
const crmDatabaseUrl = Deno.env.get('CRM_DATABASE_URL');
const databaseUrl = crmDatabaseUrl || Deno.env.get('DATABASE_URL');
const supabaseUrl = Deno.env.get('SUPABASE_URL');
const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

// Diagnostico temporario: o painel do Supabase so mostra o hash do secret DATABASE_URL, entao
// nao da para saber se a function usa o pooler em session mode (:5432), transaction mode (:6543)
// ou conexao direta. Loga so host e porta (nunca usuario/senha) uma vez por boot da instancia.
// Remover depois de confirmado.
if (databaseUrl) {
  try {
    const parsed = new URL(databaseUrl);
    console.log(
      `[crm-api] banco via ${crmDatabaseUrl ? 'CRM_DATABASE_URL' : 'DATABASE_URL'} host=${parsed.hostname} port=${parsed.port || '5432'}`,
    );
  } catch {
    console.log('[crm-api] DATABASE_URL com formato nao reconhecido');
  }
}

const sql = databaseUrl
  ? // idle_timeout fica em 5s (fixo no createSql). Em 2026-11-10 tentamos 20s e listagens travaram
    // ate o timeout de 20s do front -- na epoca atribuido ao idle_timeout; o diagnostico de
    // 2026-11-13 mostrou que a causa era o pipelining do postgres.js no pooler (ver _shared/db.ts).
    createSql(databaseUrl, { max: 3 })
  : null;

function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
  });
}

function validationError(message: string) {
  const error = new Error(message) as Error & { status?: number };
  error.status = 400;
  return error;
}

function validateContactFields(entity: EntityName, payload: Record<string, unknown>) {
  if (entity !== 'clientes' && entity !== 'leads') return;

  if (typeof payload.nome === 'string') {
    const parts = payload.nome.trim().replace(/\s+/g, ' ').split(' ').filter((part) => part.length >= 2);
    if (parts.length < 2) {
      throw validationError('Nome deve ter nome e sobrenome.');
    }
  }

  if (typeof payload.telefone === 'string') {
    const digits = payload.telefone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 11) {
      throw validationError('Telefone invalido. Informe DDD + numero (10 ou 11 digitos).');
    }
    payload.telefone = digits;
    payload.telefone_normalizado = digits;
  }

  if (typeof payload.email === 'string' && payload.email.trim()) {
    const email = payload.email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw validationError('E-mail invalido. Informe um e-mail no formato nome@dominio.com.');
    }
    payload.email = email;
    payload.email_normalizado = email.toLowerCase();
  }

  if (typeof payload.cpf_cnpj === 'string' && payload.cpf_cnpj.trim()) {
    const cpfCnpj = payload.cpf_cnpj.trim();
    payload.cpf_cnpj = cpfCnpj;
    payload.cpf_cnpj_normalizado = cpfCnpj.replace(/\D/g, '');
  }
}

function mapDatabaseError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || '');

  if (message.includes('idx_crm_leads_cliente_ativo_unique')) {
    return 'Ja existe um lead ativo para este cliente.';
  }

  if (message.includes('idx_crm_atendimentos_lead_aberto_unique')) {
    return 'Este lead ja possui uma atividade planejada.';
  }

  if (message.includes('idx_crm_atendimentos_lead_planejada_unique')) {
    return 'Este lead ja possui uma atividade planejada.';
  }

  if (message.includes('idx_clientes_telefone_unique')) {
    return 'Ja existe outro cliente com este telefone.';
  }

  if (message.includes('idx_clientes_email_unique')) {
    return 'Ja existe outro cliente com este e-mail.';
  }

  if (message.includes('idx_clientes_cpf_cnpj_unique')) {
    return 'Ja existe outro cliente com este CPF/CNPJ.';
  }

  if (message.includes('idx_clientes_telefones_adicionais_normalizado_unique')) {
    return 'Este telefone ja esta cadastrado (como principal ou contato adicional de outro cliente).';
  }

  if (message.includes('categorias_veiculo_nome_key')) {
    return 'Ja existe uma categoria com este nome.';
  }

  if (message.includes('origens_lead_nome_key')) {
    return 'Ja existe uma origem com este nome.';
  }

  if (message.includes('marcas_veiculo_nome_key')) {
    return 'Ja existe uma marca com este nome.';
  }

  if (message.includes('modelos_veiculo_marca_id_categoria_veiculo_id_nome_key')) {
    return 'Ja existe um modelo com este nome para esta marca e segmento.';
  }

  if (message.includes('modelos_veiculo_ano_check')) {
    return 'O ano final deve ser maior ou igual ao ano inicial.';
  }

  if (message.includes('versoes_veiculo_modelo_id_nome_key')) {
    return 'Ja existe uma versao com este nome para este modelo.';
  }

  if (message.includes('veiculos_chassi_key')) {
    return 'Ja existe um veiculo com este chassi.';
  }

  if (message.includes('veiculos_chassi_ou_placa_check')) {
    return 'Informe o chassi ou a placa do veiculo.';
  }

  if (message.includes('idx_veiculos_placa_unique')) {
    return 'Ja existe um veiculo com esta placa.';
  }

  if (message.includes('pipelines_nome_key')) {
    return 'Ja existe um pipeline com este nome.';
  }

  if (message.includes('etapas_pipeline_pipeline_id_ordem_key')) {
    return 'Ja existe uma etapa nesta posicao do pipeline.';
  }

  if (message.includes('etapas_pipeline_pipeline_id_chave_sistema_key')) {
    return 'Ja existe uma etapa de sistema com esta chave neste pipeline.';
  }

  if (message.includes('pipelines_etapa_inicial_id_fkey') || message.includes('pipelines_etapa_cancelamento_id_fkey')) {
    return 'Esta etapa esta configurada como etapa inicial ou de cancelamento de um pipeline. Troque a configuracao antes de excluir.';
  }

  if (message.includes('pipeline_automacoes_pipeline_id_resultado_key')) {
    return 'Ja existe uma automacao cadastrada para este resultado neste pipeline.';
  }

  if (message.includes('pipeline_automacoes_etapa_destino_id_fkey')) {
    return 'Esta etapa possui automacoes vinculadas. Remova-as antes de excluir.';
  }

  if (message.includes('nao pode ser excluido') || message.includes('nao podem ser excluidas') || message.includes('nao podem trocar de pipeline')) {
    return message;
  }

  if (message.includes('leads_etapa_id_fkey')) {
    return 'Esta etapa possui leads. Mova-os para outra etapa antes de excluir.';
  }

  if (message.includes('leads_pipeline_id_fkey')) {
    return 'Este pipeline possui leads. Mova-os para outro pipeline antes de excluir.';
  }

  if (message.includes('Etapas de sistema nao podem')
    || message.includes('Esta etapa possui leads')
    || message.includes('Esta etapa do pipeline esta inativa')
    || message.includes('Etapa do pipeline nao encontrada')
    || message.includes('O status e a etapa informados para o lead nao conferem')
    || message.includes('A etapa nao pertence ao pipeline do lead')
    || message.includes('O pipeline do lead nao possui etapa')
    || message.includes('etapa inicial ou de cancelamento')
    || message.includes('destino de uma automacao')
    || message.includes('precisa manter pelo menos uma etapa ativa')
    || message.includes('A etapa destino nao pertence a este pipeline')) {
    return message;
  }

  if (message.includes('null value in column "categoria_veiculo_id"')) {
    return 'Selecione o segmento (categoria) do veiculo.';
  }

  if (message.includes('null value in column "origem_id"')) {
    return 'Selecione a origem do lead.';
  }

  if (message.includes('Selecione um motivo para mover o lead')
    || message.includes('motivo selecionado nao e valido')
    || message.includes('Selecione um motivo para concluir esta atividade')) {
    return message;
  }

  if (message.includes('motivos_status_aplica_em_nome_key')) {
    return 'Ja existe um motivo com este nome para este tipo.';
  }

  if (message.includes('etapas_pipeline_tipo_check')) {
    return 'Tipo da etapa invalido. Use em andamento, ganho ou perdido.';
  }

  if (message.includes('Informe o resultado para concluir')) {
    return 'Informe o resultado para concluir a atividade.';
  }

  if (message.includes('Informe o motivo da perda para concluir')) {
    return 'Informe o motivo da perda para concluir a atividade.';
  }

  if (message.includes('Atividade encerrada nao pode ser reaberta')) {
    return 'Atividade encerrada nao pode ser reaberta.';
  }

  if (message.includes('Responsavel deve possuir acesso')) {
    return 'O vendedor selecionado nao pertence a unidade do lead ou nao possui acesso ao CRM.';
  }

  if (message.includes('Nenhum vendedor elegivel')) {
    return 'Nenhum vendedor desta unidade esta disponivel para receber o lead.';
  }

  if (message.includes('Todos os vendedores ativos desta unidade atingiram o limite')) {
    return 'Todos os vendedores ativos desta unidade ja atingiram o limite de leads ativos. Aumente o limite, adicione outro vendedor ou atribua o lead manualmente.';
  }

  if (message.includes('Nenhum vendedor ativo nesta unidade')) {
    return 'Nenhum vendedor esta ativo na distribuicao automatica desta unidade. Ative ao menos um vendedor na configuracao de distribuicao ou atribua o lead manualmente.';
  }

  if (message.includes('Unidade do lead e obrigatoria')) {
    return 'Selecione a unidade responsavel pelo lead.';
  }

  if (message.includes('vendas_veiculo_estoque_id_key') || message.includes('Este veiculo ja foi vendido')) {
    return 'Este veiculo ja foi vendido.';
  }

  if (message.includes('Este veiculo esta reservado para outro vendedor')) {
    return 'Este veiculo esta reservado para outro vendedor.';
  }

  if (message.includes('Este veiculo esta imobilizado')) {
    return 'Este veiculo esta imobilizado.';
  }

  if (message.includes('Este cliente ja possui um lead ativo em outra negociacao')) {
    return 'Este cliente ja possui um lead ativo em outra negociacao.';
  }

  if (message.includes('chk_veiculos_estoque_reserva_consistente')) {
    return 'Para marcar como reservado, selecione vendedor e cliente da reserva.';
  }

  if (message.includes('violates foreign key constraint') && message.includes('modelos_veiculo')) {
    return 'Nao e possivel excluir: existem veiculos ou versoes cadastrados neste modelo.';
  }

  if (
    message.includes('violates foreign key constraint')
    && message.includes('veiculos_estoque')
    && !message.includes('veiculos_estoque_historico_reserva')
  ) {
    return 'Nao e possivel excluir: este veiculo possui proposta ou venda vinculada.';
  }

  if (message.includes('violates foreign key constraint') && message.includes('cores_veiculo')) {
    return 'Nao e possivel excluir: existem veiculos cadastrados com esta cor.';
  }

  if (message.includes('violates foreign key constraint') && message.includes('propostas_lead_id_fkey')) {
    return 'Nao e possivel excluir: existe proposta vinculada a este lead.';
  }

  if (message.includes('violates foreign key constraint') && message.includes('propostas_cliente_id_fkey')) {
    return 'Nao e possivel excluir: existe proposta vinculada a este cliente.';
  }

  if (message.includes('violates foreign key constraint') && message.includes('vendas_lead_id_fkey')) {
    return 'Nao e possivel excluir: existe venda vinculada a este lead.';
  }

  if (message.includes('violates foreign key constraint') && message.includes('vendas_cliente_id_fkey')) {
    return 'Nao e possivel excluir: existe venda vinculada a este cliente.';
  }

  if (
    message.includes('violates foreign key constraint') &&
    (message.includes('checklist_avaliacoes_cliente_id_fkey') ||
      message.includes('veiculos_proprietarios_cliente_id_fkey') ||
      message.includes('veiculos_cliente_atual_id_fkey'))
  ) {
    return 'Nao e possivel excluir: este cliente tem registros no modulo Servicos/Oficina (checklist ou historico de veiculo).';
  }

  if (message.includes('propostas_veiculo_check')) {
    return 'Selecione um veiculo do estoque ou descreva o veiculo da proposta.';
  }

  if (message.includes('idx_crm_propostas_cliente_veiculo_estoque_ativa_unique')
    || message.includes('idx_crm_propostas_cliente_veiculo_descricao_ativa_unique')) {
    return 'Ja existe uma proposta em andamento (rascunho ou enviada) para este cliente e este veiculo.';
  }

  if (message.includes('Proposta aceita nao pode ter o status alterado')) {
    return 'Proposta aceita nao pode ter o status alterado diretamente.';
  }

  if (message.includes('Lead vinculado a proposta nao foi encontrado')
    || message.includes('Lead vinculado a venda nao foi encontrado')) {
    return 'Lead nao encontrado ou sem permissao.';
  }

  if (message.includes('Veiculo em estoque nao foi encontrado')) {
    return 'Veiculo em estoque nao encontrado.';
  }

  if (message.includes('Lead so pode ser convertido ao aceitar uma proposta ou fechar uma venda')) {
    return 'Lead so pode ser convertido ao aceitar uma proposta ou fechar uma venda.';
  }

  // Erro nao mapeado acima -- nunca repassar a mensagem crua do Postgres pro cliente (pode
  // vazar nome de tabela/coluna interna). Logar pra investigacao e devolver algo generico.
  if (message) {
    console.error('crm-api: erro de banco nao mapeado:', message);
  }
  return 'Nao foi possivel completar a operacao. Tente novamente ou contate o suporte.';
}

function getErrorStatus(error: unknown) {
  const status = Number((error as { status?: number })?.status);
  if (Number.isFinite(status) && status >= 400) return status;
  // Erros do postgresjs expoem o SQLSTATE em `.code` -- classe 23 (integrity_constraint_violation:
  // unique/check/fk/not_null) e sempre causada pelo payload do cliente, nunca falha interna.
  const code = String((error as { code?: string })?.code || '');
  if (code.startsWith('23')) return 400;
  return 500;
}

function sanitizePayload(entity: EntityName, payload: Record<string, unknown> = {}) {
  const allowedFields = ENTITY_CONFIG[entity].allowedFields;
  const sanitized: Record<string, unknown> = {};

  for (const field of allowedFields) {
    if (field in payload) {
      sanitized[field] = payload[field];
    }
  }

  return sanitized;
}

const VEICULO_ALLOWED_FIELDS = [
  'modelo_id',
  'versao_id',
  'chassi',
  'placa',
  'cor_id',
  'km',
] as const;

function sanitizeVeiculoPayload(payload: Record<string, unknown> = {}) {
  const sanitized: Record<string, unknown> = {};
  for (const field of VEICULO_ALLOWED_FIELDS) {
    if (field in payload) {
      sanitized[field] = payload[field];
    }
  }
  if (typeof sanitized.chassi === 'string') {
    sanitized.chassi = sanitized.chassi.trim().toUpperCase() || null;
  }
  if (typeof sanitized.placa === 'string') {
    sanitized.placa = sanitized.placa.trim().toUpperCase().replace(/\s+/g, '') || null;
  }
  return sanitized;
}

// Entidades cujo payload.lead_id precisa ser validado contra o escopo do usuario antes do
// insert/update (lead_id vem direto no payload, sem passar por ensureEntityAccess do proprio
// lead) -- a mesma checagem se aplica tanto em 'create' quanto em 'update'.
const LEAD_ID_SCOPED_ENTITIES: EntityName[] = ['atendimentos', 'veiculos_interesse', 'propostas'];

async function ensureLeadIdScope(
  entity: EntityName,
  payload: Record<string, unknown>,
  access: Record<string, unknown> | null,
  collaborator: Record<string, unknown> | null,
) {
  if (LEAD_ID_SCOPED_ENTITIES.includes(entity) && payload.lead_id) {
    await ensureLeadAccessLight(String(payload.lead_id), access, collaborator);
  }
}

// Validacao comum de accept_proposta/close_venda -- unicas portas para criar gestao_crm.vendas.
// veiculo_estoque_id fica de fora porque cada chamador resolve/valida esse campo com uma
// mensagem propria (accept_proposta cai no veiculo da proposta se o payload nao mandar um).
function validateVendaPayload(payload: Record<string, unknown>): string | null {
  if (!payload.valor_final) return 'Informe o valor final da venda.';
  if (!payload.forma_pagamento) return 'Informe a forma de pagamento da venda.';
  if (!payload.motivo_status_id) return 'Selecione o motivo de conversao do lead.';
  return null;
}

// cliente e dividido entre public.clientes (identidade, reaproveitavel por
// outros apps) e ${CRM_SCHEMA}.clientes_crm (extensao comercial do CRM) -- mesmo
// id nas duas tabelas. Ver 20260915120000_extract_public_clientes.sql.
const CLIENTE_IDENTITY_FIELDS = [
  'nome',
  'telefone',
  'telefone_normalizado',
  'email',
  'email_normalizado',
  'cpf_cnpj',
  'cpf_cnpj_normalizado',
  'endereco',
  'bairro',
  'municipio',
  'uf',
  'cep',
] as const;

const CLIENTE_EXTENSAO_FIELDS = [
  'empresa',
  'unidade_id',
  'status_relacionamento',
  'observacoes',
  'criado_por',
  'tags',
] as const;

function splitClientePayload(payload: Record<string, unknown>) {
  const identidade: Record<string, unknown> = {};
  const extensao: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(payload)) {
    if ((CLIENTE_IDENTITY_FIELDS as readonly string[]).includes(field)) {
      identidade[field] = value;
    } else if ((CLIENTE_EXTENSAO_FIELDS as readonly string[]).includes(field)) {
      extensao[field] = value;
    }
  }
  return { identidade, extensao };
}

function quoteIdentifier(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function buildSqlFilters(filters: Record<string, unknown> = {}, startIndex = 1, tableAlias?: string, extraReserved: string[] = []) {
  const clauses: string[] = [];
  const values: unknown[] = [];
  const prefix = tableAlias ? `${tableAlias}.` : '';
  const reservedFilters = new Set([
    'created_from',
    'created_to',
    'proximo_from',
    'proximo_to',
    'sla_status',
    ...extraReserved,
  ]);

  for (const [field, value] of Object.entries(filters)) {
    if (reservedFilters.has(field)) continue;
    if (value === undefined || value === null || value === '' || field.includes('.')) continue;
    if (value === '__NULL__') {
      clauses.push(`${prefix}${quoteIdentifier(field)} is null`);
      continue;
    }
    if (Array.isArray(value)) {
      if (!value.length) continue;
      const placeholders = value.map((_, index) => `$${startIndex + values.length + index}`).join(', ');
      clauses.push(`${prefix}${quoteIdentifier(field)} in (${placeholders})`);
      values.push(...value);
      continue;
    }
    clauses.push(`${prefix}${quoteIdentifier(field)} = $${startIndex + values.length}`);
    values.push(value);
  }

  return { clauses, values };
}

function parseOrFilter(orFilter: string | undefined, startIndex: number, tableAlias?: string) {
  if (!orFilter) return { clause: '', values: [] as unknown[] };

  const values: unknown[] = [];
  const prefix = tableAlias ? `${tableAlias}.` : '';
  const clauses = orFilter
    .split(',')
    .map((part) => {
      const match = part.match(/^([a-zA-Z0-9_]+)\.eq\.(.*)$/);
      if (!match) return null;
      values.push(match[2]);
      return `${prefix}${quoteIdentifier(match[1])} = $${startIndex + values.length - 1}`;
    })
    .filter(Boolean);

  return {
    clause: clauses.length ? `(${clauses.join(' or ')})` : '',
    values,
  };
}

function parseInteger(value: unknown, fallback: number, min: number, max: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(Math.trunc(parsed), max));
}

function appendDateRangeFilter(
  clauses: string[],
  values: unknown[],
  column: string,
  fromValue: unknown,
  toValue: unknown,
  startIndex = 1,
) {
  if (fromValue) {
    values.push(fromValue);
    clauses.push(`${column} >= $${startIndex + values.length - 1}`);
  }
  if (toValue) {
    values.push(toValue);
    clauses.push(`${column} <= $${startIndex + values.length - 1}`);
  }
}

function buildSearchFilter(entity: EntityName, search: string, startIndex: number) {
  const term = search.trim();
  if (!term) return { clause: '', values: [] as unknown[] };

  const normalizedTerm = `%${term.toLowerCase()}%`;
  const digits = term.replace(/\D/g, '');
  const values: unknown[] = [];
  const parts: string[] = [];
  const pushText = (expression: string) => {
    values.push(normalizedTerm);
    parts.push(`lower(coalesce(${expression}, '')) like $${startIndex + values.length - 1}`);
  };
  const pushPhone = (expression: string) => {
    if (!digits) return;
    values.push(`%${digits}%`);
    parts.push(`coalesce(${expression}, '') like $${startIndex + values.length - 1}`);
  };

  if (entity === 'leads') {
    pushText('l.nome');
    pushText('l.email');
    pushText('l.modelo_interesse');
    pushText('o.nome');
    pushText('r.nome');
    values.push(normalizedTerm);
    parts.push(`exists (
      select 1
      from ${CRM_SCHEMA}.veiculos_interesse vi
      where vi.lead_id = l.id
        and (
          lower(coalesce(vi.marca, '')) like $${startIndex + values.length - 1}
          or lower(coalesce(vi.modelo, '')) like $${startIndex + values.length - 1}
          or lower(coalesce(vi.versao, '')) like $${startIndex + values.length - 1}
        )
    )`);
    pushPhone('l.telefone_normalizado');
  } else if (entity === 'clientes') {
    pushText('nome');
    pushText('email');
    pushText('empresa');
    pushPhone('telefone_normalizado');
    values.push(normalizedTerm);
    parts.push(`exists (
      select 1
      from ${CRM_SCHEMA}.leads l
      where l.cliente_id = clientes.id
        and lower(coalesce(l.modelo_interesse, '')) like $${startIndex + values.length - 1}
    )`);
  } else if (entity === 'atendimentos') {
    pushText('a.titulo');
    pushText('a.observacoes');
    pushText('l.nome');
    pushText('l.modelo_interesse');
    pushText('c.nome');
    pushPhone('l.telefone_normalizado');
    pushPhone('c.telefone_normalizado');
  } else if (entity === 'historico_atendimentos') {
    pushText('descricao');
    pushText('tipo');
    pushText('status');
  } else if (entity === 'veiculos_estoque') {
    pushText('v.chassi');
    pushText('v.placa');
    pushText('cv.nome');
    pushText('mv.nome');
    pushText('mk.nome');
  } else if (entity === 'modelos_veiculo') {
    pushText('nome');
  }

  return {
    clause: parts.length ? `(${parts.join(' or ')})` : '',
    values,
  };
}

function buildAdvancedFilters(entity: EntityName, filters: Record<string, unknown>, startIndex: number) {
  const clauses: string[] = [];
  const values: unknown[] = [];

  appendDateRangeFilter(
    clauses,
    values,
    scopedColumn(entity, 'criado_em'),
    filters.created_from,
    filters.created_to,
    startIndex,
  );

  if (entity === 'leads') {
    if (filters.sla_status === 'atrasado') {
      clauses.push(`l."primeiro_contato_em" is null and l."sla_primeiro_contato_em" < now()`);
    } else if (filters.sla_status === 'alerta') {
      clauses.push(`l."primeiro_contato_em" is null and l."sla_primeiro_contato_em" >= now() and l."sla_primeiro_contato_em" <= now() + (coalesce(cd."sla_alerta_minutos", 10) * interval '1 minute')`);
    } else if (filters.sla_status === 'no_prazo') {
      clauses.push(`l."primeiro_contato_em" is null and (l."sla_primeiro_contato_em" is null or l."sla_primeiro_contato_em" > now() + (coalesce(cd."sla_alerta_minutos", 10) * interval '1 minute'))`);
    } else if (filters.sla_status === 'concluido') {
      clauses.push(`l."primeiro_contato_em" is not null`);
    }
  }

  if (entity === 'atendimentos') {
    appendDateRangeFilter(clauses, values, 'a."proximo_contato"', filters.proximo_from, filters.proximo_to, startIndex);
    if (filters.empresa) {
      values.push(filters.empresa);
      clauses.push(`(l."empresa" = $${startIndex + values.length - 1} or c."empresa" = $${startIndex + values.length - 1})`);
    }
    if (filters.origem_id) {
      values.push(filters.origem_id);
      clauses.push(`l."origem_id" = $${startIndex + values.length - 1}`);
    }
    if (filters.responsavel_id) {
      values.push(filters.responsavel_id);
      clauses.push(`l."responsavel_id" = $${startIndex + values.length - 1}`);
    }
  }

  if (entity === 'veiculos_estoque') {
    const pushPartial = (expression: string, rawValue: unknown) => {
      const term = String(rawValue ?? '').trim();
      if (!term) return;
      values.push(`%${term.toLowerCase()}%`);
      clauses.push(`lower(coalesce(${expression}, '')) like $${startIndex + values.length - 1}`);
    };
    pushPartial('v.chassi', filters.chassi);
    pushPartial('v.placa', filters.placa);
    pushPartial('mk.nome', filters.marca);
    pushPartial('mv.nome', filters.modelo);
    pushPartial('cv.nome', filters.cor);

    const kmMax = Number(filters.km_max);
    if (Number.isFinite(kmMax) && filters.km_max !== '' && filters.km_max != null) {
      values.push(kmMax);
      clauses.push(`v."km" <= $${startIndex + values.length - 1}`);
    }
    const precoMax = Number(filters.preco_max);
    if (Number.isFinite(precoMax) && filters.preco_max !== '' && filters.preco_max != null) {
      values.push(precoMax);
      clauses.push(`ve."preco" <= $${startIndex + values.length - 1}`);
    }
  }

  return { clauses, values };
}

async function ensureEntityAccess(
  entity: EntityName,
  id: string,
  access: Record<string, unknown> | null,
  collaborator: Record<string, unknown> | null,
) {
  const scope = buildAccessScope(entity, access, collaborator, 2);
  const whereScope = scope.clause ? `and ${scope.clause}` : '';
  const rows = await sql.unsafe(
    `${buildListSelect(entity)} where ${scopedColumn(entity, 'id')} = $1 ${whereScope} limit 1;`,
    [id, ...scope.values],
  );

  if (!rows[0]) {
    throw Object.assign(new Error('Registro nao encontrado ou sem permissao.'), { status: 403 });
  }
  return rows[0];
}

// Checagem de autorizacao mais leve para escrita correlata (ex.: create/update de
// atendimentos/veiculos_interesse que precisam validar um lead_id) — evita rodar o
// select com todos os joins de buildListSelect('leads') so para autorizar, ja que
// esses joins so sao necessarios para exibicao em listagem.
async function ensureLeadAccessLight(
  id: string,
  access: Record<string, unknown> | null,
  collaborator: Record<string, unknown> | null,
) {
  const scope = buildAccessScope('leads', access, collaborator, 2);
  const whereScope = scope.clause ? `and ${scope.clause}` : '';
  const rows = await sql.unsafe(
    `select l.id, l.cliente_id, l.responsavel_id, l.unidade_id from ${CRM_SCHEMA}.leads l where l.id = $1 ${whereScope} limit 1;`,
    [id, ...scope.values],
  );

  if (!rows[0]) {
    throw Object.assign(new Error('Registro nao encontrado ou sem permissao.'), { status: 403 });
  }
  return rows[0];
}

// "metadados" e' sempre jsonb no schema (ver migrations) e chega aqui como string
// (JSON.stringify feito pelo chamador) -- sem o cast, o Postgres guarda a string crua dentro
// da coluna jsonb (um JSON *scalar* string, nao um objeto), e operadores como ->> nunca
// funcionam nela depois (ver status de entrega/leitura em mensagens_atendimento).
function placeholderFor(field: string, index: number) {
  return field === 'metadados' ? `$${index}::jsonb` : `$${index}`;
}

function buildInsertQuery(schema: string, table: string, payload: Record<string, unknown>) {
  const fields = Object.keys(payload);
  const columns = fields.map(quoteIdentifier).join(', ');
  const placeholders = fields.map((field, index) => placeholderFor(field, index + 1)).join(', ');
  return {
    text: `insert into ${schema}.${table} (${columns}) values (${placeholders}) returning *;`,
    values: fields.map((field) => payload[field]),
  };
}

function buildUpdateQuery(schema: string, table: string, id: string, payload: Record<string, unknown>) {
  const fields = Object.keys(payload);
  const assignments = fields
    .map((field, index) => `${quoteIdentifier(field)} = ${placeholderFor(field, index + 2)}`)
    .join(', ');
  return {
    text: `update ${schema}.${table} set ${assignments} where id = $1 returning *;`,
    values: [id, ...fields.map((field) => payload[field])],
  };
}

function buildListSelect(entity: EntityName) {
  if (entity === 'leads') {
    return `
      select
        l.*,
        coalesce(cd.sla_alerta_minutos, 10) as sla_alerta_minutos,
        coalesce(cd.sla_primeiro_contato_minutos, 30) as sla_primeiro_contato_minutos,
        case
          when r.id is null then null
        else json_build_object(
          'id', r.id,
          'nome', r.nome,
          'email', r.email,
          'unidade_id', r.unidade_id
        )
        end as responsavel,
        o.nome as origem_nome,
        vi_principal.veiculo_interesse
      from ${CRM_SCHEMA}.leads l
      left join public.colaboradores r on r.id = l.responsavel_id
      left join ${CRM_SCHEMA}.configuracoes_distribuicao cd on cd.unidade_id = l.unidade_id
      left join ${CRM_SCHEMA}.origens_lead o on o.id = l.origem_id
      left join lateral (
        select row_to_json(vi) as veiculo_interesse
        from ${CRM_SCHEMA}.veiculos_interesse vi
        where vi.lead_id = l.id
        order by vi.principal desc, vi.criado_em asc
        limit 1
      ) vi_principal on true
    `;
  }

  if (entity === 'veiculos_estoque') {
    return `
      select ve.*,
        (row_to_json(v)::jsonb || jsonb_build_object('cor', cv.nome))::json as veiculo,
        vr.nome as vendedor_reserva_nome,
        cr.nome as cliente_reserva_nome,
        (
          select count(*)::int
          from ${CRM_SCHEMA}.veiculos_interesse vi
          join ${CRM_SCHEMA}.leads l on l.id = vi.lead_id
          where vi.modelo_id = v.modelo_id
            and l.etapa_tipo = 'em_andamento'
        ) as leads_interessados_count
      from ${CRM_SCHEMA}.veiculos_estoque ve
      join public.veiculos v on v.id = ve.veiculo_id
      left join public.cores_veiculo cv on cv.id = v.cor_id
      left join public.colaboradores vr on vr.id = ve.vendedor_reserva_id
      left join ${CRM_SCHEMA}.clientes_crm crc on crc.id = ve.cliente_reserva_id
      left join public.clientes cr on cr.id = crc.id
      left join public.modelos_veiculo mv on mv.id = v.modelo_id
      left join public.marcas_veiculo mk on mk.id = mv.marca_id
    `;
  }

  if (entity === 'veiculos_estoque_historico_reserva') {
    return `
      select hr.*,
        va.nome as vendedor_anterior_nome,
        vn.nome as vendedor_novo_nome,
        ca.nome as cliente_anterior_nome,
        cn.nome as cliente_novo_nome,
        ab.nome as alterado_por_nome
      from ${CRM_SCHEMA}.veiculos_estoque_historico_reserva hr
      left join public.colaboradores va on va.id = hr.vendedor_anterior_id
      left join public.colaboradores vn on vn.id = hr.vendedor_novo_id
      left join public.colaboradores ab on ab.id = hr.alterado_por
      left join ${CRM_SCHEMA}.clientes_crm cca on cca.id = hr.cliente_anterior_id
      left join public.clientes ca on ca.id = cca.id
      left join ${CRM_SCHEMA}.clientes_crm ccn on ccn.id = hr.cliente_novo_id
      left join public.clientes cn on cn.id = ccn.id
    `;
  }

  if (entity === 'clientes') {
    // Tabela fisica e clientes_crm (extensao comercial); o FROM usa "as clientes"
    // para que access-scope.ts continue referenciando o nome logico "clientes"
    // sem qualificacao (buildAccessScope conta com esse nome de range-table).
    return `
      select clientes.*, p.nome, p.telefone, p.telefone_normalizado,
        p.email, p.email_normalizado, p.cpf_cnpj,
        p.endereco, p.bairro, p.municipio, p.uf, p.cep,
        (
          select coalesce(json_agg(json_build_object('id', t.id, 'telefone', t.telefone, 'tipo', t.tipo) order by t.criado_em), '[]'::json)
          from public.clientes_telefones_adicionais t
          where t.cliente_id = p.id
        ) as telefones_adicionais
      from ${CRM_SCHEMA}.clientes_crm as clientes
      join public.clientes p on p.id = clientes.id
    `;
  }

  if (entity === 'conversas_atendimento') {
    // cliente_id aponta pra clientes_crm (extensao), mas o nome mora em public.clientes
    // desde 20260915120000_extract_public_clientes.sql -- por isso o join extra pra cp.
    return `
      select conversas_atendimento.*,
        case when cli.id is null then null else json_build_object('id', cli.id, 'nome', cp.nome) end as cliente,
        case when ld.id is null then null else json_build_object('id', ld.id, 'nome', ld.nome, 'responsavel_id', ld.responsavel_id) end as lead,
        atd.nome as atendente_nome
      from ${CRM_SCHEMA}.conversas_atendimento
      left join ${CRM_SCHEMA}.clientes_crm cli on cli.id = conversas_atendimento.cliente_id
      left join public.clientes cp on cp.id = cli.id
      left join ${CRM_SCHEMA}.leads ld on ld.id = conversas_atendimento.lead_id
      left join public.colaboradores atd on atd.id = conversas_atendimento.atendente_id
    `;
  }

  if (entity === 'notas_conversa') {
    return `
      select notas_conversa.*, col.nome as colaborador_nome
      from ${CRM_SCHEMA}.notas_conversa
      left join public.colaboradores col on col.id = notas_conversa.colaborador_id
    `;
  }

  if (entity !== 'atendimentos') {
    const entitySchema = ENTITY_CONFIG[entity].schema ?? CRM_SCHEMA;
    return `select * from ${entitySchema}.${ENTITY_CONFIG[entity].table}`;
  }

  return `
    select
      a.*,
      row_to_json(l) as lead,
      case
        when c.id is null then null
        else (select row_to_json(cj) from (select c.*, cp.nome, cp.telefone, cp.telefone_normalizado,
          cp.email, cp.email_normalizado, cp.cpf_cnpj) cj)
      end as cliente,
      case
        when r.id is null then null
        else json_build_object(
          'id', r.id,
          'nome', r.nome,
          'email', r.email,
          'unidade_id', r.unidade_id
        )
      end as responsavel,
      lo.nome as lead_origem_nome
    from ${CRM_SCHEMA}.atendimentos a
    left join ${CRM_SCHEMA}.leads l on l.id = a.lead_id
    left join ${CRM_SCHEMA}.clientes_crm c on c.id = a.cliente_id
    left join public.clientes cp on cp.id = c.id
    left join public.colaboradores r on r.id = l.responsavel_id
    left join ${CRM_SCHEMA}.origens_lead lo on lo.id = l.origem_id
  `;
}

// Contagem separada do SELECT paginado: so os joins de fato referenciados pelo WHERE
// (buildSqlFilters/buildSearchFilter/buildAdvancedFilters/buildAccessScope), nunca os joins
// usados so para exibicao (lateral de veiculo em leads, nomes de vendedor/cliente de reserva
// em veiculos_estoque, etc.) -- essas sao o que tornava o count(*) over() caro.
// FROM/JOINs minimos para contar -- reaproveitado tanto pelo count(*) simples (buildCountFrom)
// quanto pelos agregados condicionais de list_atividades_contadores (count(*) filter (where ...)).
function buildCountFromClause(entity: EntityName) {
  if (entity === 'leads') {
    // o/r/cd: usados em buildSearchFilter (o.nome, r.nome) e buildAdvancedFilters (cd.* no
    // filtro sla_status). A lateral de veiculos_interesse nao entra aqui -- a busca por
    // marca/modelo/versao usa EXISTS proprio, sem depender de join.
    return `
      from ${CRM_SCHEMA}.leads l
      left join public.colaboradores r on r.id = l.responsavel_id
      left join ${CRM_SCHEMA}.configuracoes_distribuicao cd on cd.unidade_id = l.unidade_id
      left join ${CRM_SCHEMA}.origens_lead o on o.id = l.origem_id
    `;
  }

  if (entity === 'veiculos_estoque') {
    // v/cv/mv/mk: usados em buildSearchFilter (v.chassi, v.placa, cv.nome, mv.nome, mk.nome).
    // vr/cr (vendedor/cliente de reserva) so aparecem no SELECT de exibicao, nunca em filtro/busca.
    return `
      from ${CRM_SCHEMA}.veiculos_estoque ve
      join public.veiculos v on v.id = ve.veiculo_id
      left join public.cores_veiculo cv on cv.id = v.cor_id
      left join public.modelos_veiculo mv on mv.id = v.modelo_id
      left join public.marcas_veiculo mk on mk.id = mv.marca_id
    `;
  }

  if (entity === 'veiculos_estoque_historico_reserva') {
    // hr: filtro por veiculo_estoque_id (buildSqlFilters) usa o alias via baseAlias('hr') --
    // precisa existir aqui tambem, mesmo sem nenhum join de fato usado no WHERE.
    return `from ${CRM_SCHEMA}.veiculos_estoque_historico_reserva hr`;
  }

  if (entity === 'clientes') {
    // p: buildSearchFilter/buildAccessScope referenciam nome/email/telefone_normalizado sem
    // alias, que so existem em public.clientes -- join obrigatorio mesmo so pra contar.
    return `
      from ${CRM_SCHEMA}.clientes_crm as clientes
      join public.clientes p on p.id = clientes.id
    `;
  }

  if (entity === 'atendimentos') {
    // l: buildAccessScope (l.responsavel_id/criado_por) e buildSearchFilter/buildAdvancedFilters
    // (l.nome, l.modelo_interesse, l.telefone_normalizado, l.origem_id, l.empresa). c: busca por
    // cliente vinculado. cp/r/lo so aparecem no SELECT de exibicao.
    return `
      from ${CRM_SCHEMA}.atendimentos a
      left join ${CRM_SCHEMA}.leads l on l.id = a.lead_id
      left join ${CRM_SCHEMA}.clientes_crm c on c.id = a.cliente_id
    `;
  }

  // conversas_atendimento, historico_atendimentos e demais entidades: filtros/busca/escopo
  // usam so colunas da propria tabela ou EXISTS auto-contido -- nenhum join necessario.
  const entitySchema = ENTITY_CONFIG[entity].schema ?? CRM_SCHEMA;
  return `from ${entitySchema}.${ENTITY_CONFIG[entity].table}`;
}

function buildCountFrom(entity: EntityName) {
  return `select count(*) as crm_total_count ${buildCountFromClause(entity)}`;
}

function baseAlias(entity: EntityName) {
  if (entity === 'atendimentos') return 'a';
  if (entity === 'leads') return 'l';
  if (entity === 'veiculos_estoque') return 've';
  if (entity === 'veiculos_estoque_historico_reserva') return 'hr';
  // 'clientes' e nao 'c'/alias curto porque nao e um alias de verdade -- e o
  // proprio nome da tabela base no FROM (sem "as"). Necessario para desambiguar
  // colunas presentes nas duas tabelas do join (id/criado_em/atualizado_em) desde
  // que public.clientes entrou no join em buildListSelect.
  if (entity === 'clientes') return 'clientes';
  // Mesmo motivo de 'clientes': buildListSelect('conversas_atendimento') junta
  // clientes_crm/public.clientes/leads (todas com coluna 'id'), entao 'id' desqualificado
  // seria ambiguo sem isso.
  if (entity === 'conversas_atendimento') return 'conversas_atendimento';
  return '';
}

function scopedColumn(entity: EntityName, column: string) {
  const alias = baseAlias(entity);
  return alias ? `${alias}.${quoteIdentifier(column)}` : quoteIdentifier(column);
}

// Decodifica o payload do JWT localmente, sem chamar auth.getUser() (round-trip de rede ao
// GoTrue). A funcao e deployada com verify_jwt=true, entao o gateway do Supabase ja rejeitou
// qualquer token com assinatura/expiracao invalida antes desta funcao ser invocada -- revalidar
// via rede aqui era redundante e custava ~1 round-trip extra em toda requisicao.
function decodeJwtPayload(token: string): { sub?: string; email?: string } {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw Object.assign(new Error('Sessao expirada. Faca login novamente.'), { status: 401 });
  }

  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(atob(padded));
  } catch {
    throw Object.assign(new Error('Sessao expirada. Faca login novamente.'), { status: 401 });
  }
}

async function getAuthenticatedUser(request: Request) {
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.replace('Bearer ', '').trim();

  if (!token) {
    throw Object.assign(new Error('Sessao expirada. Faca login novamente.'), { status: 401 });
  }

  const payload = decodeJwtPayload(token);
  if (!payload.sub) {
    throw Object.assign(new Error('Sessao expirada. Faca login novamente.'), { status: 401 });
  }

  return { id: payload.sub, email: payload.email };
}

// Une a busca do colaborador e do acesso ao CRM numa unica query (antes eram 2 round-trips
// sequenciais ao Postgres, o segundo dependendo do id resolvido pelo primeiro).
async function getCollaboratorWithAccess(user: { id: string; email?: string }) {
  const rows = await sql!.unsafe(
    `
      with colaborador as (
        select *
        from public.colaboradores
        where id = $1
           or lower(email) = lower($2)
        order by case when id = $1 then 0 else 1 end
        limit 1
      )
      select
        colaborador.*,
        row_to_json(aus) as acesso_row,
        row_to_json(s) as sistema_row
      from colaborador
      left join public.sistemas s
        on s.slug = $3
        and s.ativo = true
      left join public.acessos_usuario_sistema aus
        on aus.colaborador_id = colaborador.id
        and aus.sistema_id = s.id
        and aus.ativo = true
      limit 1;
    `,
    [user.id, user.email || '', CRM_SYSTEM_SLUG],
  );

  const row = rows[0];
  if (!row) return { collaborator: null, access: null };

  // O acesso so vale se for do proprio CRM: a juncao parte do sistema (slug) e so entao busca o
  // acesso daquele sistema. Antes o filtro de slug ficava no left join de `sistemas`, entao um
  // acesso ativo de QUALQUER sistema (ex.: admin da intranet) era aceito como acesso ao CRM.
  const { acesso_row, sistema_row, ...collaborator } = row;
  const access = acesso_row && sistema_row ? { ...acesso_row, sistema: sistema_row } : null;
  return { collaborator, access };
}

Deno.serve(async (request) => {
  const corsHeaders = buildCorsHeaders(request);
  const json = (data: unknown, status = 200) => jsonResponse(data, status, corsHeaders);

  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    if (!sql) {
      return json({ error: 'DATABASE_URL nao configurada.' }, 500);
    }

    const user = await getAuthenticatedUser(request);
    const { collaborator, access } = await getCollaboratorWithAccess(user);

    if (!collaborator) {
      console.warn('[crm-api] acesso negado: usuario autenticado sem colaborador vinculado', {
        userId: user.id,
        email: user.email,
      });
    } else if (!access) {
      console.warn('[crm-api] acesso negado: colaborador sem acesso ativo ao CRM', {
        userId: user.id,
        colaboradorId: collaborator.id,
        email: user.email,
      });
    }

    ensureCanManage(access);

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || 'list');

    if (action === 'me') {
      return json({ row: collaborator, access, must_change_password: mapMustChangePassword(collaborator) });
    }

    if (action === 'clear_password_change_required') {
      if (!collaborator?.id) {
        return json({ error: 'Nao autenticado.', code: 'auth_required' }, 401);
      }
      await sql.unsafe(CLEAR_MUST_CHANGE_PASSWORD_SQL, [collaborator.id]);
      return json({ success: true });
    }

    // Lista os templates aprovados da conta Meta (WhatsApp Manager -> Modelos de mensagem) --
    // usado pela tela de Atendimento pra oferecer envio de template fora da janela de 24h, sem
    // precisar codificar nenhum template especifico aqui: nome/idioma/placeholders vem todos da
    // Meta, o front monta os campos de variavel a partir disso.
    if (action === 'list_whatsapp_templates') {
      if (!supabaseUrl || !supabaseServiceRoleKey) {
        return json({ error: 'Integracao de WhatsApp nao configurada (SUPABASE_SERVICE_ROLE_KEY ausente).' }, 500);
      }
      const metaCredenciais = await loadIntegracaoCredenciais('whatsapp_meta', {
        supabaseUrl,
        serviceRoleKey: supabaseServiceRoleKey,
      });
      const wabaId = typeof metaCredenciais?.business_account_id === 'string' ? metaCredenciais.business_account_id.trim() : '';
      const token = typeof metaCredenciais?.access_token === 'string' ? metaCredenciais.access_token.trim() : '';
      if (!wabaId || !token) {
        return json(
          {
            error:
              'Integracao whatsapp_meta sem business_account_id (WABA ID) ou access_token configurado -- adicione o campo business_account_id no Config da integracao.',
          },
          400,
        );
      }
      try {
        const templates = await listWhatsappTemplatesMeta(wabaId, token);
        const aprovados = templates
          .filter((template: Record<string, unknown>) => String(template.status).toUpperCase() === 'APPROVED')
          .map((template: Record<string, unknown>) => ({
            name: template.name,
            language: template.language,
            category: template.category,
            components: template.components || [],
          }));
        return json({ rows: aprovados });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return json({ error: message }, 502);
      }
    }

    // Qual canal esta ativo pro envio de WhatsApp agora -- mesma regra de prioridade usada em
    // send_atendimento_mensagem (evolution tem precedencia se configurada, senao meta). Usado
    // pela tela de Atendimento pra mostrar um selo (API oficial/Evolution) deixando visivel qual
    // canal esta conectado, sem expor nenhuma credencial.
    if (action === 'get_whatsapp_provider') {
      if (!supabaseUrl || !supabaseServiceRoleKey) {
        return json({ error: 'Integracao de WhatsApp nao configurada (SUPABASE_SERVICE_ROLE_KEY ausente).' }, 500);
      }
      const evolutionCredenciais = await loadIntegracaoCredenciais('whatsapp_evolution', {
        supabaseUrl,
        serviceRoleKey: supabaseServiceRoleKey,
      });
      const metaCredenciais = evolutionCredenciais
        ? null
        : await loadIntegracaoCredenciais('whatsapp_meta', { supabaseUrl, serviceRoleKey: supabaseServiceRoleKey });
      const provider = evolutionCredenciais ? 'evolution' : metaCredenciais ? 'meta' : null;

      // Checagem ativa (nao so' "tem credencial cadastrada") -- ver checkWhatsappConnection* em
      // _shared/whatsapp.ts. Reflete de fato se o canal esta respondendo agora.
      let connected = false;
      if (evolutionCredenciais) {
        connected = await checkWhatsappConnectionEvolution(
          String(evolutionCredenciais.instance_url || ''),
          String(evolutionCredenciais.instance_name || ''),
          String(evolutionCredenciais.api_key || ''),
        );
      } else if (metaCredenciais) {
        connected = await checkWhatsappConnectionMeta(
          typeof metaCredenciais.phone_number_id === 'string' ? metaCredenciais.phone_number_id.trim() : '',
          typeof metaCredenciais.access_token === 'string' ? metaCredenciais.access_token.trim() : '',
        );
      }

      return json({ provider, connected });
    }

    // Resposta manual do atendente na tela Atendimento -- diferente do create generico de
    // mensagens_atendimento (que so grava no banco), essa action manda de fato pelo WhatsApp
    // antes de gravar, reaproveitando a mesma logica de envio do whatsapp-api (resposta da IA).
    if (action === 'send_atendimento_mensagem') {
      const conversaId = typeof body.conversaId === 'string' ? body.conversaId : '';
      const texto = typeof body.texto === 'string' ? body.texto.trim() : '';
      const midiaPayload = body.midia as
        | { base64?: unknown; mimeType?: unknown; nomeArquivo?: unknown }
        | undefined;
      const midiaBase64 = typeof midiaPayload?.base64 === 'string' ? midiaPayload.base64 : '';
      const midiaMimeType = typeof midiaPayload?.mimeType === 'string' ? midiaPayload.mimeType : '';
      const midiaNomeArquivo =
        typeof midiaPayload?.nomeArquivo === 'string' && midiaPayload.nomeArquivo ? midiaPayload.nomeArquivo : null;
      const temMidia = Boolean(midiaBase64 && midiaMimeType);

      // Envio de template (fora da janela de 24h ou pra iniciar conversa) -- nome/idioma/
      // components vem prontos do front (montados a partir de list_whatsapp_templates + os
      // valores digitados pelo atendente), essa action so repassa pra Meta.
      const templatePayload = body.template as
        | { name?: unknown; language?: unknown; components?: unknown; previewTexto?: unknown }
        | undefined;
      const templateName = typeof templatePayload?.name === 'string' ? templatePayload.name : '';
      const templateLanguage = typeof templatePayload?.language === 'string' ? templatePayload.language : '';
      const templateComponents: WhatsappTemplateComponent[] = Array.isArray(templatePayload?.components)
        ? (templatePayload.components as WhatsappTemplateComponent[])
        : [];
      const templatePreviewTexto =
        typeof templatePayload?.previewTexto === 'string' ? templatePayload.previewTexto : '';
      const usandoTemplate = Boolean(templateName && templateLanguage);

      // Enviar localizacao (coordenadas reais, botao "Enviar localizacao" do composer) ou
      // solicitar que o cliente compartilhe a dele (interativa "location_request_message", so'
      // suportada pela Meta Cloud API -- Baileys/Evolution nao tem esse tipo de mensagem, ver
      // guard de provedor mais abaixo).
      const locationPayload = body.location as
        | { latitude?: unknown; longitude?: unknown; nome?: unknown; endereco?: unknown }
        | undefined;
      const locationLatitude = typeof locationPayload?.latitude === 'number' ? locationPayload.latitude : null;
      const locationLongitude = typeof locationPayload?.longitude === 'number' ? locationPayload.longitude : null;
      const locationNome = typeof locationPayload?.nome === 'string' ? locationPayload.nome.trim() : '';
      const locationEndereco = typeof locationPayload?.endereco === 'string' ? locationPayload.endereco.trim() : '';
      const temLocation = locationLatitude !== null && locationLongitude !== null;

      const locationRequestPayload = body.locationRequest as { texto?: unknown } | undefined;
      const locationRequestTexto =
        typeof locationRequestPayload?.texto === 'string' ? locationRequestPayload.texto.trim() : '';
      const usandoLocationRequest = Boolean(locationRequestTexto);

      const conteudoFinal =
        texto ||
        templatePreviewTexto ||
        (usandoLocationRequest ? locationRequestTexto : '') ||
        (temLocation ? locationEndereco || locationNome || 'Localização compartilhada' : '');

      if (!conversaId || (!texto && !temMidia && !usandoTemplate && !temLocation && !usandoLocationRequest)) {
        return json({ error: 'Conversa e texto, midia, localizacao ou template da mensagem sao obrigatorios.' }, 400);
      }

      const conversa = await ensureEntityAccess('conversas_atendimento', conversaId, access, collaborator);
      const toPhone = String(conversa.telefone_normalizado || '');
      if (!toPhone) {
        return json({ error: 'Conversa sem telefone associado.' }, 400);
      }

      if (!supabaseUrl || !supabaseServiceRoleKey) {
        return json({ error: 'Integracao de WhatsApp nao configurada (SUPABASE_SERVICE_ROLE_KEY ausente).' }, 500);
      }

      // "Responder" uma mensagem (botao na bolha do chat, MensagemBubble.jsx) -- so aceita id de
      // mensagem da MESMA conversa (escopo por conversaId, nao confia em nenhum outro dado do
      // payload) pra nunca deixar citar/expor conteudo de uma conversa que o atendente nao tem
      // acesso. "responde_a" (conteudo/autor) fica gravado sempre, pra tela mostrar a citacao
      // independente do provedor; "whatsapp_message_id" (wamid) so existe quando a mensagem
      // original foi recebida/enviada apos essa coluna existir, e so e' usado com a Meta (ver
      // sendWhatsapp*Meta em _shared/whatsapp.ts) -- a Evolution API nao tem um "quoted" simples
      // o bastante pra montar aqui sem o remoteJid/fromMe original, entao fica so' visual nessa
      // conversa (sem citacao nativa no WhatsApp do cliente).
      const responderMensagemId = typeof body.responderMensagemId === 'string' ? body.responderMensagemId : '';
      let respondeA: { id: string; conteudo: string; autor: string } | null = null;
      let contextMessageId: string | null = null;
      if (responderMensagemId) {
        const [mensagemOriginal] = await sql.unsafe(
          `select id, conteudo, autor, metadados->>'whatsapp_message_id' as whatsapp_message_id
           from ${CRM_SCHEMA}.mensagens_atendimento
           where id = $1 and conversa_id = $2
           limit 1;`,
          [responderMensagemId, conversaId],
        );
        if (mensagemOriginal) {
          respondeA = { id: mensagemOriginal.id, conteudo: mensagemOriginal.conteudo, autor: mensagemOriginal.autor };
          contextMessageId = mensagemOriginal.whatsapp_message_id || null;
        }
      }

      // Mídia de saida reaproveita o mesmo bucket/upload de quem recebe (uploadMedia, ver
      // whatsappMedia.ts) -- precisa da url publica *antes* de enviar porque os dois provedores
      // (Meta e Evolution, ver sendWhatsappMediaMeta/Evolution) buscam o anexo por url, nenhum
      // aceita o binario embutido nessa chamada.
      let uploadedMedia: { tipo: OutgoingMediaTipo; url: string; mimeType: string; nomeArquivo: string | null } | null =
        null;
      if (temMidia) {
        try {
          const tipo = tipoFromMime(midiaMimeType) as OutgoingMediaTipo;
          let bytes: Uint8Array<ArrayBufferLike> = base64ToBytes(midiaBase64);
          let mimeType = midiaMimeType;

          // WhatsApp (Meta e Evolution) so aceita audio em aac/mp4/mpeg/amr ou ogg+Opus -- o
          // MediaRecorder do navegador (gravacao de audio do composer) grava em webm, que a
          // Meta aceita no POST mas rejeita ao buscar a midia pela url, e a mensagem fica
          // travada em "enviado" (1 check) sem nunca chegar ao cliente. Remuxar pra Ogg aqui
          // resolve sem precisar reencodar o audio (ver webmToOggOpus.ts).
          if (tipo === 'audio' && mimeType.startsWith('audio/webm')) {
            try {
              bytes = remuxWebmOpusParaOggOpus(bytes);
              // "audio/ogg" puro (sem o parametro codecs) e' aceito no POST mas a Meta rejeita
              // silenciosamente ao buscar a midia pela url -- mesmo sintoma do webm (1 check,
              // nunca entregue). O Content-Type servido pelo Storage tem que ser exatamente
              // "audio/ogg; codecs=opus" pra Meta tratar como voice note valido.
              mimeType = 'audio/ogg; codecs=opus';
            } catch (remuxError) {
              const message = remuxError instanceof Error ? remuxError.message : String(remuxError);
              console.error(`crm-api: falha ao remuxar audio webm->ogg (conversa ${conversaId}):`, message);
              return json({ error: `Falha ao preparar audio para envio: ${message}` }, 500);
            }
          }

          uploadedMedia = await uploadMedia(supabaseUrl, supabaseServiceRoleKey, conversaId, {
            tipo,
            mimeType,
            nomeArquivo: midiaNomeArquivo,
            bytes,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return json({ error: `Falha ao preparar midia para envio: ${message}` }, 500);
        }
      }

      const evolutionCredenciais = await loadIntegracaoCredenciais('whatsapp_evolution', {
        supabaseUrl,
        serviceRoleKey: supabaseServiceRoleKey,
      });
      const metaCredenciais = evolutionCredenciais
        ? null
        : await loadIntegracaoCredenciais('whatsapp_meta', { supabaseUrl, serviceRoleKey: supabaseServiceRoleKey });
      const whatsappToken = typeof metaCredenciais?.access_token === 'string' ? metaCredenciais.access_token.trim() : null;
      const whatsappPhoneNumberId =
        typeof metaCredenciais?.phone_number_id === 'string' ? metaCredenciais.phone_number_id.trim() : null;

      // Log de tempo decorrido por envio -- pensado pra diagnosticar hangs da Evolution API local
      // (ver GUIA_TESTE_WHATSAPP_EVOLUTION_LOCAL.md): se o tempo aqui for alto mas o fetch em
      // _shared/whatsapp.ts nao deu timeout, o atraso e' anterior ao envio (fila do frontend); se
      // bater perto de WHATSAPP_SEND_TIMEOUT_MS, o provedor (ngrok/Evolution local) e' o gargalo.
      const provedor = evolutionCredenciais ? 'evolution' : 'meta';

      if (provedor === 'evolution' && usandoLocationRequest) {
        return json(
          { error: 'Solicitar localizacao so e suportado na API oficial do WhatsApp (Meta).' },
          400,
        );
      }

      // API oficial da Meta: texto livre so vale ate 24h depois da ultima mensagem do cliente;
      // fora disso (inclusive conversa iniciada pelo CRM, sem mensagem do cliente) exige template
      // aprovado (usandoTemplate) -- barra aqui com mensagem clara em vez do erro cru da Meta.
      if (provedor === 'meta' && !usandoTemplate) {
        const [janela] = await sql.unsafe(
          `select exists (
             select 1 from ${CRM_SCHEMA}.mensagens_atendimento
             where conversa_id = $1 and direcao = 'entrada' and criado_em > now() - interval '24 hours'
           ) as aberta;`,
          [conversaId],
        );
        if (!janela?.aberta) {
          return json(
            {
              error:
                'Na API oficial do WhatsApp (Meta), so e possivel enviar texto livre ate 24h apos a ultima mensagem do cliente. Para iniciar ou retomar a conversa, use o botao de template.',
            },
            400,
          );
        }
      }

      const inicioEnvio = Date.now();
      let sendResult: unknown = null;
      try {
        if (evolutionCredenciais) {
          sendResult = temLocation
            ? await sendWhatsappLocationEvolution(
                String(evolutionCredenciais.instance_url || ''),
                String(evolutionCredenciais.instance_name || ''),
                String(evolutionCredenciais.api_key || ''),
                toPhone,
                locationLatitude as number,
                locationLongitude as number,
                locationNome,
                locationEndereco,
              )
            : uploadedMedia
              ? await sendWhatsappMediaEvolution(
                  String(evolutionCredenciais.instance_url || ''),
                  String(evolutionCredenciais.instance_name || ''),
                  String(evolutionCredenciais.api_key || ''),
                  toPhone,
                  uploadedMedia.tipo,
                  uploadedMedia.url,
                  uploadedMedia.nomeArquivo,
                  texto,
                )
              : await sendWhatsappMessageEvolution(
                  String(evolutionCredenciais.instance_url || ''),
                  String(evolutionCredenciais.instance_name || ''),
                  String(evolutionCredenciais.api_key || ''),
                  toPhone,
                  texto,
                );
        } else if (usandoTemplate && whatsappToken && whatsappPhoneNumberId) {
          sendResult = await sendWhatsappTemplateMeta(
            whatsappPhoneNumberId,
            whatsappToken,
            toPhone,
            templateName,
            templateLanguage,
            templateComponents,
            contextMessageId,
          );
        } else if (usandoLocationRequest && whatsappToken && whatsappPhoneNumberId) {
          sendResult = await sendWhatsappLocationRequestMeta(
            whatsappPhoneNumberId,
            whatsappToken,
            toPhone,
            locationRequestTexto,
            contextMessageId,
          );
        } else if (temLocation && whatsappToken && whatsappPhoneNumberId) {
          sendResult = await sendWhatsappLocationMeta(
            whatsappPhoneNumberId,
            whatsappToken,
            toPhone,
            locationLatitude as number,
            locationLongitude as number,
            locationNome,
            locationEndereco,
            contextMessageId,
          );
        } else if (whatsappToken && whatsappPhoneNumberId) {
          sendResult = uploadedMedia
            ? await sendWhatsappMediaMeta(
                whatsappPhoneNumberId,
                whatsappToken,
                toPhone,
                uploadedMedia.tipo,
                uploadedMedia.url,
                uploadedMedia.nomeArquivo,
                texto,
                contextMessageId,
              )
            : await sendWhatsappMessageMeta(whatsappPhoneNumberId, whatsappToken, toPhone, texto, contextMessageId);
        } else {
          return json({ error: 'Nenhum provedor de WhatsApp configurado (Meta ou Evolution API).' }, 400);
        }
        console.log(`crm-api: envio WhatsApp ok (${provedor}, conversa ${conversaId}, ${Date.now() - inicioEnvio}ms)`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(
          `crm-api: falha no envio WhatsApp (${provedor}, conversa ${conversaId}, ${Date.now() - inicioEnvio}ms):`,
          message,
        );
        return json({ error: `Falha ao enviar mensagem pelo WhatsApp: ${message}` }, 502);
      }

      const sentMessageId = extractWhatsappMessageId(provedor, sendResult);
      const insertPayload = {
        conversa_id: conversaId,
        direcao: 'saida',
        autor: 'humano',
        colaborador_id: collaborator?.id ?? null,
        conteudo: conteudoFinal,
        // Nao usar JSON.stringify aqui: o driver (postgres.js) ja serializa objetos JS para o
        // "::jsonb" (ver placeholderFor) automaticamente -- stringificar a mao faz o Postgres
        // guardar um JSON *scalar* string (texto duplamente encodado) em vez de um objeto, e
        // ->>'...' nunca mais encontra a chave depois (bug real: status de entrega/leitura
        // nunca avancava para mensagens enviadas manualmente pelo chat).
        metadados: {
          ...(sentMessageId ? { whatsapp_message_id: sentMessageId } : {}),
          ...(usandoTemplate ? { whatsapp_template: templateName } : {}),
          ...(respondeA ? { responde_a: respondeA } : {}),
          ...(temLocation
            ? {
                location: {
                  latitude: locationLatitude,
                  longitude: locationLongitude,
                  nome: locationNome || null,
                  endereco: locationEndereco || null,
                },
              }
            : {}),
        },
        tipo_conteudo: temLocation ? 'localizacao' : (uploadedMedia?.tipo ?? 'texto'),
        midia_url: uploadedMedia?.url ?? null,
        midia_mime_type: uploadedMedia?.mimeType ?? null,
        midia_nome_arquivo: uploadedMedia?.nomeArquivo ?? null,
      };
      const insertQuery = buildInsertQuery(CRM_SCHEMA, 'mensagens_atendimento', insertPayload);
      const previewBase = temLocation
        ? `📍 Localização${locationEndereco ? ` — ${locationEndereco}` : locationNome ? ` — ${locationNome}` : ''}`
        : uploadedMedia
          ? `[${uploadedMedia.tipo === 'imagem' ? 'Imagem' : uploadedMedia.tipo === 'audio' ? 'Áudio' : 'Documento'}]${texto ? ` ${texto}` : ''}`
          : conteudoFinal;
      const preview = previewBase.length > 140 ? `${previewBase.slice(0, 139)}…` : previewBase;

      // A mensagem ja foi entregue pelo WhatsApp acima -- se o registro na conversa falhar, tenta
      // de novo uma vez antes de desistir. Nao pode propagar o erro daqui pra cima: isso faria o
      // frontend mostrar "erro ao enviar", o que seria falso (a mensagem realmente foi entregue).
      let rows: Record<string, unknown>[] = [];
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          rows = await sql.unsafe(insertQuery.text, insertQuery.values);
          await sql.unsafe(
            `update ${CRM_SCHEMA}.conversas_atendimento
             set ultima_mensagem_em = now(), ultima_mensagem_preview = $2, nao_lida = false,
                 mensagens_nao_lidas_count = 0
             where id = $1;`,
            [conversaId, preview],
          );
          break;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error(`crm-api: falha ao registrar mensagem enviada (tentativa ${attempt}/2):`, message);
          if (attempt === 2) {
            return json({
              row: null,
              warning: 'Mensagem enviada pelo WhatsApp, mas houve falha ao registra-la na conversa. Atualize a tela para conferir.',
            });
          }
        }
      }

      return json({ row: rows[0] || null });
    }

    // Atendente inicia a conversa pelo CRM (botao "Nova conversa" no Atendimento ou "WhatsApp" na
    // ficha do lead/cliente). Antes disso a conversa so nascia pelo webhook (whatsapp-api), quando
    // o cliente mandava a primeira mensagem. Aqui so cria/reabre a conversa -- a 1a mensagem sai
    // pelo send_atendimento_mensagem de sempre (composer da tela).
    // Regras espelham o webhook: uma conversa por telefone (reaproveita/reabre a existente) e
    // vinculo lead > cliente. Diferencas deliberadas: nasce 'aguardando_humano' (a IA nao responde
    // o cliente no lugar do atendente que puxou a conversa) e com atendente_id = quem iniciou
    // (o trigger da fila nao redistribui, e o escopo de acesso deixa o nao-admin ver a conversa
    // mesmo sem lead/cliente -- ver access-scope.ts).
    if (action === 'iniciar_conversa_atendimento') {
      const leadId = typeof body.leadId === 'string' ? body.leadId.trim() : '';
      const clienteId = typeof body.clienteId === 'string' ? body.clienteId.trim() : '';
      const telefoneInformado = typeof body.telefone === 'string' ? body.telefone : '';

      let telefoneOrigem = '';
      let vinculoLeadId: string | null = null;
      let vinculoClienteId: string | null = null;

      if (leadId) {
        await ensureLeadAccessLight(leadId, access, collaborator);
        const [leadRow] = await sql.unsafe(
          `select l.id, coalesce(nullif(l.telefone_normalizado, ''), pc.telefone_normalizado) as telefone
           from ${CRM_SCHEMA}.leads l
           left join public.clientes pc on pc.id = l.cliente_id
           where l.id = $1 limit 1;`,
          [leadId],
        );
        telefoneOrigem = String(leadRow?.telefone || '');
        vinculoLeadId = leadId;
      } else if (clienteId) {
        const [clienteRow] = await sql.unsafe(
          `select id, telefone_normalizado from public.clientes where id = $1 limit 1;`,
          [clienteId],
        );
        if (!clienteRow) {
          return json({ error: 'Cliente nao encontrado.' }, 404);
        }
        telefoneOrigem = String(clienteRow.telefone_normalizado || '');
        vinculoClienteId = clienteId;
      } else {
        telefoneOrigem = telefoneInformado;
      }

      const telefoneNormalizado = normalizeTelefoneDigitado(telefoneOrigem);
      if (telefoneNormalizado.length < 12 || telefoneNormalizado.length > 15) {
        return json(
          {
            error: leadId || clienteId
              ? 'O contato nao tem um telefone valido cadastrado.'
              : 'Telefone invalido. Informe DDD + numero (ou DDI + DDD + numero).',
          },
          400,
        );
      }

      // Sem vinculo explicito: procura pelo telefone, mesma prioridade do webhook (lead > cliente).
      // leads/clientes guardam o numero sem DDI -- ver _shared/phone.ts.
      if (!vinculoLeadId && !vinculoClienteId) {
        const candidatos = telefoneNacionalCandidatos(telefoneNormalizado);
        const [leadMatch] = await sql.unsafe(
          `select id from ${CRM_SCHEMA}.leads where telefone_normalizado = any(string_to_array($1, ',')) order by criado_em desc limit 1;`,
          [candidatos.join(',')],
        );
        if (leadMatch) {
          vinculoLeadId = String(leadMatch.id);
        } else {
          const [clienteMatch] = await sql.unsafe(
            `select id from public.clientes where telefone_normalizado = any(string_to_array($1, ',')) limit 1;`,
            [candidatos.join(',')],
          );
          vinculoClienteId = clienteMatch ? String(clienteMatch.id) : null;
        }
      }

      const [conversaExistente] = await sql.unsafe(
        `select id from ${CRM_SCHEMA}.conversas_atendimento
         where telefone_normalizado = $1
         order by criado_em desc
         limit 1;`,
        [telefoneNormalizado],
      );

      if (conversaExistente) {
        try {
          await ensureEntityAccess('conversas_atendimento', String(conversaExistente.id), access, collaborator);
        } catch {
          return json(
            { error: 'Ja existe uma conversa com este numero, atendida por outra unidade ou atendente.' },
            409,
          );
        }
        // Atendente iniciou a conversa: pausa a IA (qualquer status), vincula ao lead/cliente
        // se a conversa ainda nao tiver vinculo e assume se estiver sem atendente.
        const semVinculo = 'lead_id is null and cliente_id is null';
        await sql.unsafe(
          `update ${CRM_SCHEMA}.conversas_atendimento
           set status = 'aguardando_humano',
               lead_id = case when ${semVinculo} then $2::uuid else lead_id end,
               cliente_id = case when ${semVinculo} then $3::uuid else cliente_id end,
               atendente_id = coalesce(atendente_id, $4::uuid)
           where id = $1;`,
          [conversaExistente.id, vinculoLeadId, vinculoClienteId, collaborator?.id ?? null],
        );
        const row = await ensureEntityAccess('conversas_atendimento', String(conversaExistente.id), access, collaborator);
        return json({ row, created: false });
      }

      const [novaConversa] = await sql.unsafe(
        `insert into ${CRM_SCHEMA}.conversas_atendimento
           (telefone_normalizado, lead_id, cliente_id, status, atendente_id)
         values ($1, $2, $3, 'aguardando_humano', $4)
         returning id;`,
        [telefoneNormalizado, vinculoLeadId, vinculoClienteId, collaborator?.id ?? null],
      );

      const notaQuery = buildInsertQuery(CRM_SCHEMA, 'notas_conversa', {
        conversa_id: novaConversa.id,
        colaborador_id: collaborator?.id ?? null,
        conteudo: `Conversa iniciada por ${String(collaborator?.nome || 'um atendente')}.`,
        tipo: 'sistema',
      });
      await sql.unsafe(notaQuery.text, notaQuery.values);

      const row = await ensureEntityAccess('conversas_atendimento', String(novaConversa.id), access, collaborator);
      return json({ row, created: true });
    }

    // Transferencia de conversa entre atendentes (Fase 1, item 6 do roadmap de Atendimento):
    // atendente_id e' independente do responsavel_id do lead -- atualiza quem esta tocando a
    // conversa agora e deixa um registro automatico em notas_conversa (tipo='sistema'), igual
    // a um log de auditoria simples, visivel no mesmo historico das notas manuais.
    if (action === 'transferir_atendimento') {
      const conversaId = typeof body.conversaId === 'string' ? body.conversaId : '';
      const atendenteIdRaw = typeof body.atendenteId === 'string' ? body.atendenteId.trim() : '';
      if (!conversaId) {
        return json({ error: 'Conversa e obrigatoria.' }, 400);
      }

      await ensureEntityAccess('conversas_atendimento', conversaId, access, collaborator);

      let atendenteNome = '';
      if (atendenteIdRaw) {
        const [atendenteRow] = await sql.unsafe(
          `select id, nome from public.colaboradores where id = $1 and status <> 'inativo' limit 1;`,
          [atendenteIdRaw],
        );
        if (!atendenteRow) {
          return json({ error: 'Atendente nao encontrado ou inativo.' }, 400);
        }
        atendenteNome = String(atendenteRow.nome || '');
      }

      const [conversaAtualizada] = await sql.unsafe(
        `update ${CRM_SCHEMA}.conversas_atendimento set atendente_id = $2 where id = $1 returning *;`,
        [conversaId, atendenteIdRaw || null],
      );

      const notaConteudo = atendenteIdRaw
        ? `Conversa transferida para ${atendenteNome || 'outro atendente'}.`
        : 'Atendente removido da conversa.';
      const notaQuery = buildInsertQuery(CRM_SCHEMA, 'notas_conversa', {
        conversa_id: conversaId,
        colaborador_id: collaborator?.id ?? null,
        conteudo: notaConteudo,
        tipo: 'sistema',
      });
      await sql.unsafe(notaQuery.text, notaQuery.values);

      return json({
        row: conversaAtualizada ? { ...conversaAtualizada, atendente_nome: atendenteNome } : null,
      });
    }

    if (action === 'list_catalogos_leads') {
      // A tela de Leads disparava 6 roundtrips em paralelo (pipelines, etapas_pipeline,
      // pipeline_automacoes, origens_lead, motivos_status, responsaveis) so para montar o
      // Kanban -- com o pool desta function limitado a max:3 conexoes (de proposito, ver
      // comentario acima na criacao de `sql`), 5 dessas 6 ficavam na fila do pool e travavam
      // ate o timeout de 20s do front (2026-11-11). Aqui aplicamos o mesmo padrao de action
      // composta de list_atividades_contadores/dashboard_metricas: 1 unico round-trip via CTEs,
      // reservando 1 conexao do pool por um pouco mais de tempo em vez de 6 simultaneas. Mesmos
      // filtros/orderBy/limit que o front ja usava em cada entidade isolada.
      const level = getAccessLevel(access);
      const scopeUnitId = level === 'admin' ? null : (collaborator?.unidade_id || null);
      const scopeCollaboratorId = level === 'usuario' ? collaborator?.id : null;
      // Contagem de leads por pipeline (para o badge do dropdown em Leads.jsx) precisa do mesmo
      // escopo de unidade/posse que list/get de leads ja aplicam -- reaproveita buildAccessScope
      // em vez de duplicar a regra aqui.
      const leadsAccessPart = buildAccessScope('leads', access, collaborator, 4);

      const [row] = await sql.unsafe(
        `
          with pipelines_data as (
            select * from ${CRM_SCHEMA}.pipelines order by nome limit 100
          ),
          etapas_data as (
            select * from ${CRM_SCHEMA}.etapas_pipeline order by ordem limit 500
          ),
          automacoes_data as (
            select * from ${CRM_SCHEMA}.pipeline_automacoes order by criado_em desc limit 500
          ),
          origens_data as (
            select * from ${CRM_SCHEMA}.origens_lead order by nome limit 100
          ),
          motivos_data as (
            select * from ${CRM_SCHEMA}.motivos_status order by nome limit 100
          ),
          leads_contagem_data as (
            select l.pipeline_id, count(*) as total
            from ${CRM_SCHEMA}.leads l
            ${leadsAccessPart.clause ? `where ${leadsAccessPart.clause}` : ''}
            group by l.pipeline_id
          ),
          responsaveis_data as (
            select distinct
              c.id,
              c.nome,
              c.email,
              c.unidade_id,
              u.nome as unidade_nome,
              aus.nivel_acesso,
              coalesce(vd.ativo, true) as distribuicao_ativa
            from public.colaboradores c
            join public.acessos_usuario_sistema aus
              on aus.colaborador_id = c.id
              and aus.ativo = true
            join public.sistemas s
              on s.id = aus.sistema_id
              and s.slug = $1
              and s.ativo = true
            left join public.unidades u on u.id = c.unidade_id
            left join ${CRM_SCHEMA}.vendedores_distribuicao vd
              on vd.unidade_id = c.unidade_id and vd.colaborador_id = c.id
            where c.status <> 'inativo'
              and ($2::uuid is null or c.unidade_id = $2::uuid)
              and ($3::uuid is null or c.id = $3::uuid)
            order by c.nome
          )
          select
            coalesce((select jsonb_agg(to_jsonb(pipelines_data)) from pipelines_data), '[]'::jsonb) as pipelines,
            coalesce((select jsonb_agg(to_jsonb(etapas_data)) from etapas_data), '[]'::jsonb) as etapas_pipeline,
            coalesce((select jsonb_agg(to_jsonb(automacoes_data)) from automacoes_data), '[]'::jsonb) as pipeline_automacoes,
            coalesce((select jsonb_agg(to_jsonb(origens_data)) from origens_data), '[]'::jsonb) as origens_lead,
            coalesce((select jsonb_agg(to_jsonb(motivos_data)) from motivos_data), '[]'::jsonb) as motivos_status,
            coalesce((select jsonb_agg(to_jsonb(responsaveis_data)) from responsaveis_data), '[]'::jsonb) as responsaveis,
            coalesce((select jsonb_agg(to_jsonb(leads_contagem_data)) from leads_contagem_data), '[]'::jsonb) as leads_contagem
        `,
        [CRM_SYSTEM_SLUG, scopeUnitId, scopeCollaboratorId, ...leadsAccessPart.values],
      );

      return json({
        pipelines: row?.pipelines || [],
        etapasPipeline: row?.etapas_pipeline || [],
        pipelineAutomacoes: row?.pipeline_automacoes || [],
        origensLead: row?.origens_lead || [],
        motivosStatus: row?.motivos_status || [],
        responsaveis: row?.responsaveis || [],
        leadsContagem: row?.leads_contagem || [],
      });
    }

    if (action === 'list_atividades_contadores') {
      // Eventos.jsx fazia 6 roundtrips (countAtividades por status + por janela de agenda) a
      // cada busca/filtro via Promise.all -- aqui aplica o mesmo access-scope/filtros uma unica
      // vez e devolve tudo via count(*) filter (where ...) num unico SELECT. filters.status e
      // as janelas de agenda sao ignorados de proposito: essas quebras sao as proprias colunas
      // agregadas, nao filtros de entrada (Eventos.jsx so manda resumoFilters: empresa,
      // responsavel_id, periodo).
      const entity: EntityName = 'atendimentos';
      const rawFilters = typeof body.filters === 'object' && body.filters ? body.filters : {};
      const contadorSearch = typeof body.search === 'string' ? body.search : '';
      const directFilters = { ...rawFilters };
      delete directFilters.empresa;
      delete directFilters.origem_id;
      delete directFilters.responsavel_id;
      delete directFilters.status;

      const filterParts = buildSqlFilters(directFilters, 1, baseAlias(entity) || undefined);
      const advancedParts = buildAdvancedFilters(entity, rawFilters, filterParts.values.length + 1);
      const searchPart = buildSearchFilter(entity, contadorSearch, filterParts.values.length + advancedParts.values.length + 1);
      const accessPart = buildAccessScope(
        entity,
        access,
        collaborator,
        filterParts.values.length + advancedParts.values.length + searchPart.values.length + 1,
      );
      const clauses = [...filterParts.clauses, ...advancedParts.clauses, searchPart.clause, accessPart.clause].filter(Boolean);
      const whereClause = clauses.length ? `where ${clauses.join(' and ')}` : '';
      const queryValues = [...filterParts.values, ...advancedParts.values, ...searchPart.values, ...accessPart.values];

      // proximo_contato e "date" puro (sem hora, ver 20260618150000_add_gestao_crm_core.sql:90)
      // -- "<"/"="/">" contra current_date reproduzem exatamente os tres filtros de
      // getAgendaScopeDates (atrasados: <= ontem: hoje: janela e strs. futuros: >= amanha).
      const [row] = await sql.unsafe(
        `
          select
            count(*) filter (where a."status" = 'planejada') as planejada,
            count(*) filter (where a."status" = 'concluida') as concluida,
            count(*) filter (where a."status" = 'cancelada') as cancelada,
            count(*) filter (where a."status" = 'planejada' and a."proximo_contato" < current_date) as atrasados,
            count(*) filter (where a."status" = 'planejada' and a."proximo_contato" = current_date) as hoje,
            count(*) filter (where a."status" = 'planejada' and a."proximo_contato" > current_date) as futuros
          ${buildCountFromClause(entity)}
          ${whereClause}
        `,
        queryValues,
      );

      return json({
        statusCounts: {
          planejada: Number(row?.planejada) || 0,
          concluida: Number(row?.concluida) || 0,
          cancelada: Number(row?.cancelada) || 0,
        },
        agendaCounts: {
          atrasados: Number(row?.atrasados) || 0,
          hoje: Number(row?.hoje) || 0,
          futuros: Number(row?.futuros) || 0,
        },
      });
    }

    if (action === 'dashboard_metricas') {
      // Nivel 1 da auditoria do CRM (2026-10-20): Dashboard.jsx fazia 7+N round-trips
      // (countEntity por metrica + 1 por origem de lead cadastrada) a cada abertura/filtro --
      // mesmo padrao do list_atividades_contadores acima, mas combinando 3 entidades (leads,
      // clientes, atendimentos) num unico SELECT via CTE, cada uma com seu proprio
      // buildAccessScope/buildCountFromClause (mesmos usados no list generico), devolvendo tudo
      // num so roundtrip.
      const rawFilters = typeof body.filters === 'object' && body.filters ? body.filters : {};
      const empresaFilter = typeof rawFilters.empresa === 'string' && rawFilters.empresa ? rawFilters.empresa : '';
      const empresaEq = empresaFilter ? { empresa: empresaFilter } : {};

      const leadsFilterParts = buildSqlFilters(empresaEq, 1, 'l');
      const leadsAccessPart = buildAccessScope('leads', access, collaborator, leadsFilterParts.values.length + 1);
      const leadsClauses = [...leadsFilterParts.clauses, leadsAccessPart.clause].filter(Boolean);
      const leadsWhere = leadsClauses.length ? `where ${leadsClauses.join(' and ')}` : '';
      const leadsValues = [...leadsFilterParts.values, ...leadsAccessPart.values];

      let idx = leadsValues.length + 1;
      const clientesFilterParts = buildSqlFilters(empresaEq, idx, 'clientes');
      idx += clientesFilterParts.values.length;
      const clientesAccessPart = buildAccessScope('clientes', access, collaborator, idx);
      idx += clientesAccessPart.values.length;
      const clientesClauses = [...clientesFilterParts.clauses, clientesAccessPart.clause].filter(Boolean);
      const clientesWhere = clientesClauses.length ? `where ${clientesClauses.join(' and ')}` : '';
      const clientesValues = [...clientesFilterParts.values, ...clientesAccessPart.values];

      const atendimentosAdvancedParts = buildAdvancedFilters('atendimentos', empresaEq, idx);
      idx += atendimentosAdvancedParts.values.length;
      const atendimentosAccessPart = buildAccessScope('atendimentos', access, collaborator, idx);
      idx += atendimentosAccessPart.values.length;
      const atendimentosClauses = [...atendimentosAdvancedParts.clauses, atendimentosAccessPart.clause].filter(Boolean);
      const atendimentosWhere = atendimentosClauses.length ? `where ${atendimentosClauses.join(' and ')}` : '';
      const atendimentosValues = [...atendimentosAdvancedParts.values, ...atendimentosAccessPart.values];

      const queryValues = [...leadsValues, ...clientesValues, ...atendimentosValues];

      const [row] = await sql.unsafe(
        `
          with leads_scope as (
            select l."id", l."etapa_tipo", l."origem_id"
            ${buildCountFromClause('leads')}
            ${leadsWhere}
          ),
          clientes_scope as (
            select clientes."id"
            ${buildCountFromClause('clientes')}
            ${clientesWhere}
          ),
          atendimentos_scope as (
            select a."id", a."status"
            ${buildCountFromClause('atendimentos')}
            ${atendimentosWhere}
          )
          select
            (select count(*) from clientes_scope) as clientes_total,
            (select count(*) from leads_scope) as leads_total,
            (select count(*) from leads_scope where "etapa_tipo" = 'ganho') as leads_convertidos,
            (select count(*) from atendimentos_scope) as atividades_total,
            (select count(*) from atendimentos_scope where "status" = 'planejada') as planejada,
            (select count(*) from atendimentos_scope where "status" = 'concluida') as concluida,
            (select count(*) from atendimentos_scope where "status" = 'cancelada') as cancelada,
            (
              select coalesce(jsonb_object_agg("origem_id"::text, cnt), '{}'::jsonb)
              from (
                select "origem_id", count(*) as cnt
                from leads_scope
                where "origem_id" is not null
                group by "origem_id"
              ) agg
            ) as origem_counts
        `,
        queryValues,
      );

      return json({
        clientesTotal: Number(row?.clientes_total) || 0,
        leadsTotal: Number(row?.leads_total) || 0,
        leadsConvertidos: Number(row?.leads_convertidos) || 0,
        atividadesTotal: Number(row?.atividades_total) || 0,
        statusCounts: {
          planejada: Number(row?.planejada) || 0,
          concluida: Number(row?.concluida) || 0,
          cancelada: Number(row?.cancelada) || 0,
        },
        origemCounts: row?.origem_counts || {},
      });
    }

    if (action === 'list_responsaveis') {
      const level = getAccessLevel(access);
      const scopeUnitId = level === 'admin' ? null : (collaborator?.unidade_id || null);
      const scopeCollaboratorId = level === 'usuario' ? collaborator?.id : null;
      const rows = await sql.unsafe(
        `
          select distinct
            c.id,
            c.nome,
            c.email,
            c.unidade_id,
            u.nome as unidade_nome,
            aus.nivel_acesso,
            coalesce(vd.ativo, true) as distribuicao_ativa
          from public.colaboradores c
          join public.acessos_usuario_sistema aus
            on aus.colaborador_id = c.id
            and aus.ativo = true
          join public.sistemas s
            on s.id = aus.sistema_id
            and s.slug = $1
            and s.ativo = true
          left join public.unidades u on u.id = c.unidade_id
          left join ${CRM_SCHEMA}.vendedores_distribuicao vd
            on vd.unidade_id = c.unidade_id and vd.colaborador_id = c.id
          where c.status <> 'inativo'
            and ($2::uuid is null or c.unidade_id = $2::uuid)
            and ($3::uuid is null or c.id = $3::uuid)
          order by c.nome;
        `,
        [CRM_SYSTEM_SLUG, scopeUnitId, scopeCollaboratorId],
      );
      return json({ rows });
    }

    if (action === 'cliente_buscar') {
      const busca = String(body.busca || '').trim();
      if (!busca) return json({ rows: [] });

      const scope = buildAccessScope('clientes', access, collaborator, 2);
      const whereScope = scope.clause ? `and ${scope.clause}` : '';
      const rows = await sql.unsafe(
        `
          select clientes.id, clientes.nome, clientes.telefone, clientes.email, clientes.cpf_cnpj
          from public.clientes
          where (clientes.nome ilike $1 or clientes.telefone ilike $1 or clientes.cpf_cnpj ilike $1)
          ${whereScope}
          order by clientes.nome
          limit 20;
        `,
        [`%${busca}%`, ...scope.values],
      );

      return json({ rows });
    }

    // Contato adicional (ex.: WhatsApp, financeiro, frota) alem do telefone
    // principal de public.clientes.telefone -- nao participa da deduplicacao
    // de cliente feita em 'create'/'update' (que so olha telefone/email
    // principais), so complementa o cadastro para uso futuro (ex. escolher
    // qual numero notificar).
    if (action === 'cliente_contato_adicionar') {
      const clienteId = String(body.cliente_id || '');
      const telefoneRaw = String(body.telefone || '').trim();
      const tipo = body.tipo ? String(body.tipo).trim() : null;
      if (!clienteId || !telefoneRaw) {
        return json({ error: 'cliente_id e telefone sao obrigatorios.' }, 400);
      }
      const digits = telefoneRaw.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 11) {
        return json({ error: 'Telefone invalido. Informe DDD + numero (10 ou 11 digitos).' }, 400);
      }

      await ensureEntityAccess('clientes', clienteId, access, collaborator);

      const insertQuery = buildInsertQuery('public', 'clientes_telefones_adicionais', {
        cliente_id: clienteId,
        telefone: digits,
        telefone_normalizado: digits,
        tipo,
      });
      const rows = await sql.unsafe(insertQuery.text, insertQuery.values);
      return json({ row: rows[0] });
    }

    if (action === 'cliente_contato_remover') {
      const contatoId = String(body.id || '');
      if (!contatoId) return json({ error: 'id obrigatorio.' }, 400);

      const contatoRows = await sql.unsafe(
        'select cliente_id from public.clientes_telefones_adicionais where id = $1 limit 1;',
        [contatoId],
      );
      if (!contatoRows[0]) return json({ error: 'Contato nao encontrado.' }, 404);

      await ensureEntityAccess('clientes', String(contatoRows[0].cliente_id), access, collaborator);
      await sql.unsafe('delete from public.clientes_telefones_adicionais where id = $1;', [contatoId]);
      return json({ success: true });
    }

    // Card 3 do Trello (Atendimento): substitui os dados mockados de venda do painel lateral
    // (MOCK_VEICULO_ATUAL/MOCK_ULTIMA_COMPRA/MOCK_TICKET_MEDIO/MOCK_SATISFACAO) por leitura real.
    // Veiculo atual/ultima compra/ticket medio vem da venda mais recente do cliente; CSAT vem de
    // gestao_crm.avaliacoes_cliente (registro manual, sem pesquisa automatizada).
    if (action === 'get_cliente_resumo_vendas') {
      const clienteId = String(body.cliente_id || '');
      if (!clienteId) return json({ error: 'cliente_id obrigatorio.' }, 400);
      await ensureEntityAccess('clientes', clienteId, access, collaborator);

      const vendasRows = await sql.unsafe(`
        select
          v.valor_final,
          v.data_venda,
          v.criado_em,
          mk.nome as marca_nome,
          mv.nome as modelo_nome,
          vs.nome as versao_nome,
          vc.placa,
          vc.km
        from ${CRM_SCHEMA}.vendas v
        join ${CRM_SCHEMA}.veiculos_estoque ve on ve.id = v.veiculo_estoque_id
        join public.veiculos vc on vc.id = ve.veiculo_id
        left join public.modelos_veiculo mv on mv.id = vc.modelo_id
        left join public.marcas_veiculo mk on mk.id = mv.marca_id
        left join public.versoes_veiculo vs on vs.id = vc.versao_id
        where v.cliente_id = $1 and v.status = 'concluida'
        order by v.data_venda desc, v.criado_em desc;
      `, [clienteId]);

      const avaliacaoRows = await sql.unsafe(`
        select
          round(avg(nota)::numeric, 1) as media,
          count(*)::integer as total
        from ${CRM_SCHEMA}.avaliacoes_cliente
        where cliente_id = $1;
      `, [clienteId]);

      const ultimaVenda = vendasRows[0] || null;
      const totalVendas = vendasRows.length;
      const ticketMedio = totalVendas
        ? vendasRows.reduce((sum: number, row: Record<string, unknown>) => sum + Number(row.valor_final || 0), 0) / totalVendas
        : null;

      return json({
        veiculo_atual: ultimaVenda
          ? {
              modelo: [ultimaVenda.marca_nome, ultimaVenda.modelo_nome, ultimaVenda.versao_nome].filter(Boolean).join(' '),
              placa: ultimaVenda.placa || null,
              km: ultimaVenda.km ?? null,
            }
          : null,
        ultima_compra_em: ultimaVenda?.data_venda || null,
        ticket_medio: ticketMedio,
        total_vendas: totalVendas,
        cliente_recorrente: totalVendas > 1,
        avaliacoes: {
          media: avaliacaoRows[0]?.media !== null && avaliacaoRows[0]?.media !== undefined
            ? Number(avaliacaoRows[0].media)
            : null,
          total: Number(avaliacaoRows[0]?.total || 0),
        },
      });
    }

    if (action === 'get_distribution_config') {
      ensureCanConfigure(access);
      const scopeUnitId = String(access?.nivel_acesso) === 'admin'
        ? null
        : (collaborator?.unidade_id || null);
      const units = await sql.unsafe(`
        select distinct
          u.id,
          u.nome,
          coalesce(cd.ativa, true) as ativa,
          coalesce(cd.estrategia, 'menor_carteira') as estrategia,
          cd.limite_padrao_leads_ativos,
          coalesce(cd.sla_primeiro_contato_minutos, 30) as sla_primeiro_contato_minutos,
          coalesce(cd.sla_alerta_minutos, 10) as sla_alerta_minutos
        from public.unidades u
        join public.colaboradores c on c.unidade_id = u.id and c.status <> 'inativo'
        join public.acessos_usuario_sistema aus on aus.colaborador_id = c.id and aus.ativo = true
        join public.sistemas s on s.id = aus.sistema_id and s.slug = $1 and s.ativo = true
        left join ${CRM_SCHEMA}.configuracoes_distribuicao cd on cd.unidade_id = u.id
        where ($2::uuid is null or u.id = $2::uuid)
        order by u.nome;
      `, [CRM_SYSTEM_SLUG, scopeUnitId]);
      const sellers = await sql.unsafe(`
        select
          c.id,
          c.nome,
          c.email,
          c.unidade_id,
          coalesce(vd.ativo, true) as ativo,
          vd.limite_leads_ativos,
          vd.ultimo_lead_atribuido_em,
          count(l.id)::integer as leads_ativos
        from public.colaboradores c
        join public.acessos_usuario_sistema aus on aus.colaborador_id = c.id and aus.ativo = true
        join public.sistemas s on s.id = aus.sistema_id and s.slug = $1 and s.ativo = true
        left join ${CRM_SCHEMA}.vendedores_distribuicao vd
          on vd.unidade_id = c.unidade_id and vd.colaborador_id = c.id
        left join ${CRM_SCHEMA}.leads l
          on l.responsavel_id = c.id
         and l.etapa_tipo = 'em_andamento'
        where c.status <> 'inativo' and c.unidade_id is not null
          and ($2::uuid is null or c.unidade_id = $2::uuid)
        group by c.id, c.nome, c.email, c.unidade_id, vd.ativo,
          vd.limite_leads_ativos, vd.ultimo_lead_atribuido_em
        order by c.nome;
      `, [CRM_SYSTEM_SLUG, scopeUnitId]);
      return json({ units, sellers });
    }

    if (action === 'save_distribution_config') {
      ensureCanConfigure(access);
      const unitId = String(body.unidade_id || '');
      const strategy = String(body.estrategia || 'menor_carteira');
      const defaultLimit = body.limite_padrao_leads_ativos === null || body.limite_padrao_leads_ativos === ''
        ? null
        : Number(body.limite_padrao_leads_ativos);
      const slaFirstContactMinutes = Number(body.sla_primeiro_contato_minutos || 30);
      const slaAlertMinutes = Number(body.sla_alerta_minutos ?? 10);
      const sellers = Array.isArray(body.sellers) ? body.sellers : [];

      if (!unitId) return json({ error: 'Unidade obrigatoria.' }, 400);
      if (String(access?.nivel_acesso) === 'gestor' && String(collaborator?.unidade_id || '') !== unitId) {
        return json({ error: 'Gestores podem configurar somente a propria unidade.' }, 403);
      }
      if (!['menor_carteira', 'rodizio'].includes(strategy)) return json({ error: 'Estrategia invalida.' }, 400);
      if (defaultLimit !== null && (!Number.isInteger(defaultLimit) || defaultLimit < 1)) {
        return json({ error: 'O limite padrao deve ser um numero maior que zero.' }, 400);
      }
      if (!Number.isInteger(slaFirstContactMinutes) || slaFirstContactMinutes < 1) {
        return json({ error: 'O SLA de primeiro contato deve ser maior que zero.' }, 400);
      }
      if (!Number.isInteger(slaAlertMinutes) || slaAlertMinutes < 0) {
        return json({ error: 'O alerta de SLA deve ser zero ou maior.' }, 400);
      }

      await withTransaction(sql, async (transaction) => {
        await transaction.unsafe(`
          insert into ${CRM_SCHEMA}.configuracoes_distribuicao
            (unidade_id, ativa, estrategia, limite_padrao_leads_ativos, sla_primeiro_contato_minutos, sla_alerta_minutos)
          values ($1, $2, $3, $4, $5, $6)
          on conflict (unidade_id) do update set
            ativa = excluded.ativa,
            estrategia = excluded.estrategia,
            limite_padrao_leads_ativos = excluded.limite_padrao_leads_ativos,
            sla_primeiro_contato_minutos = excluded.sla_primeiro_contato_minutos,
            sla_alerta_minutos = excluded.sla_alerta_minutos;
        `, [unitId, body.ativa !== false, strategy, defaultLimit, slaFirstContactMinutes, slaAlertMinutes]);

        // Nivel 1 da auditoria do CRM (2026-10-20): antes era 1 insert por vendedor dentro do
        // loop (N round-trips ao banco por save). Dedup por colaborador_id (ultima ocorrencia
        // vence, mesmo comportamento do loop anterior via on conflict) e insere tudo de uma vez
        // via unnest de arrays paralelos, mesmo padrao usado em notificar() (_shared/notificacoes.ts).
        const sellersById = new Map<string, { ativo: boolean; limite: number | null }>();
        for (const seller of sellers) {
          const collaboratorId = String(seller?.colaborador_id || '');
          if (!collaboratorId) continue;
          const limit = seller?.limite_leads_ativos === null || seller?.limite_leads_ativos === ''
            ? null
            : Number(seller.limite_leads_ativos);
          if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
            throw Object.assign(new Error('O limite individual deve ser maior que zero.'), { status: 400 });
          }
          sellersById.set(collaboratorId, { ativo: seller.ativo !== false, limite: limit });
        }

        if (sellersById.size > 0) {
          const collaboratorIds = [...sellersById.keys()];
          const ativos = collaboratorIds.map((id) => sellersById.get(id)!.ativo);
          const limites = collaboratorIds.map((id) => sellersById.get(id)!.limite);

          await transaction.unsafe(`
            insert into ${CRM_SCHEMA}.vendedores_distribuicao
              (unidade_id, colaborador_id, ativo, limite_leads_ativos)
            select $1, c.id, v.ativo, v.limite_leads_ativos
            from unnest($2::uuid[], $3::boolean[], $4::int[]) as v(colaborador_id, ativo, limite_leads_ativos)
            join public.colaboradores c on c.id = v.colaborador_id and c.unidade_id = $1
            on conflict (unidade_id, colaborador_id) do update set
              ativo = excluded.ativo,
              limite_leads_ativos = excluded.limite_leads_ativos;
          `, [unitId, collaboratorIds, ativos, limites]);
        }
      });

      return json({ success: true });
    }

    // Fila/distribuicao automatica de conversas de atendimento (Fase 1, item 5 do roadmap): o
    // atendente_id e' atribuido por um trigger BEFORE INSERT em conversas_atendimento
    // (gestao_crm.prepare_conversa_atendimento, ver migration 20261107100000), espelhando
    // get_distribution_config/save_distribution_config (leads) -- mas sem unidade_id, porque uma
    // conversa nova pode nao ter lead/cliente vinculado ainda e portanto nao tem unidade. Gestor
    // so edita participacao do proprio time; os campos globais do singleton sao admin-only.
    if (action === 'get_fila_atendimento_config') {
      ensureCanConfigure(access);
      const scopeUnitId = String(access?.nivel_acesso) === 'admin'
        ? null
        : (collaborator?.unidade_id || null);
      const [config] = await sql.unsafe(`
        select ativa, estrategia, limite_padrao_conversas_ativas
        from ${CRM_SCHEMA}.configuracao_fila_atendimento
        where id = true;
      `);
      const atendentes = await sql.unsafe(`
        select
          c.id,
          c.nome,
          c.email,
          c.unidade_id,
          coalesce(af.ativo, true) as ativo,
          af.limite_conversas_ativas,
          af.ultimo_atendimento_atribuido_em,
          count(ca.id)::integer as conversas_ativas
        from public.colaboradores c
        join public.acessos_usuario_sistema aus on aus.colaborador_id = c.id and aus.ativo = true
        join public.sistemas s on s.id = aus.sistema_id and s.slug = $1 and s.ativo = true
        left join ${CRM_SCHEMA}.atendentes_fila af on af.colaborador_id = c.id
        left join ${CRM_SCHEMA}.conversas_atendimento ca
          on ca.atendente_id = c.id
         and ca.status in ('aberta', 'aguardando_humano')
        where c.status <> 'inativo'
          and ($2::uuid is null or c.unidade_id = $2::uuid)
        group by c.id, c.nome, c.email, c.unidade_id, af.ativo,
          af.limite_conversas_ativas, af.ultimo_atendimento_atribuido_em
        order by c.nome;
      `, [CRM_SYSTEM_SLUG, scopeUnitId]);
      return json({
        config: config
          ? config
          : { ativa: true, estrategia: 'rodizio', limite_padrao_conversas_ativas: null },
        atendentes,
      });
    }

    if (action === 'save_fila_atendimento_config') {
      ensureCanConfigure(access);
      const nivelAcesso = String(access?.nivel_acesso || '');
      const atendentes = Array.isArray(body.atendentes) ? body.atendentes : [];
      const alterouConfigGlobal = body.ativa !== undefined
        || body.estrategia !== undefined
        || body.limite_padrao_conversas_ativas !== undefined;

      if (alterouConfigGlobal && nivelAcesso !== 'admin') {
        return json({ error: 'Apenas administradores podem alterar as regras globais da fila.' }, 403);
      }

      if (alterouConfigGlobal) {
        const strategy = String(body.estrategia || 'rodizio');
        const defaultLimit = body.limite_padrao_conversas_ativas === null || body.limite_padrao_conversas_ativas === ''
          ? null
          : Number(body.limite_padrao_conversas_ativas);

        if (!['rodizio', 'menor_carga'].includes(strategy)) return json({ error: 'Estrategia invalida.' }, 400);
        if (defaultLimit !== null && (!Number.isInteger(defaultLimit) || defaultLimit < 1)) {
          return json({ error: 'O limite padrao deve ser um numero maior que zero.' }, 400);
        }

        await sql.unsafe(`
          update ${CRM_SCHEMA}.configuracao_fila_atendimento
          set ativa = $1, estrategia = $2, limite_padrao_conversas_ativas = $3
          where id = true;
        `, [body.ativa !== false, strategy, defaultLimit]);
      }

      const atendentesById = new Map<string, { ativo: boolean; limite: number | null }>();
      for (const atendente of atendentes) {
        const collaboratorId = String(atendente?.colaborador_id || '');
        if (!collaboratorId) continue;
        const limit = atendente?.limite_conversas_ativas === null || atendente?.limite_conversas_ativas === ''
          ? null
          : Number(atendente.limite_conversas_ativas);
        if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
          return json({ error: 'O limite individual deve ser maior que zero.' }, 400);
        }
        atendentesById.set(collaboratorId, { ativo: atendente.ativo !== false, limite: limit });
      }

      if (atendentesById.size > 0) {
        const collaboratorIds = [...atendentesById.keys()];

        if (nivelAcesso === 'gestor') {
          const [{ fora_de_escopo }] = await sql.unsafe(`
            select count(*)::integer as fora_de_escopo
            from public.colaboradores
            where id = any($1::uuid[]) and unidade_id is distinct from $2;
          `, [collaboratorIds, collaborator?.unidade_id || null]);
          if (fora_de_escopo > 0) {
            return json({ error: 'Gestores podem configurar somente atendentes da propria unidade.' }, 403);
          }
        }

        const ativos = collaboratorIds.map((id) => atendentesById.get(id)!.ativo);
        const limites = collaboratorIds.map((id) => atendentesById.get(id)!.limite);

        await sql.unsafe(`
          insert into ${CRM_SCHEMA}.atendentes_fila (colaborador_id, ativo, limite_conversas_ativas)
          select v.colaborador_id, v.ativo, v.limite_conversas_ativas
          from unnest($1::uuid[], $2::boolean[], $3::int[]) as v(colaborador_id, ativo, limite_conversas_ativas)
          on conflict (colaborador_id) do update set
            ativo = excluded.ativo,
            limite_conversas_ativas = excluded.limite_conversas_ativas;
        `, [collaboratorIds, ativos, limites]);
      }

      return json({ success: true });
    }

    if (action === 'clear_crm_test_data') {
      if (String(access?.nivel_acesso || '') !== 'admin') {
        return json({ error: 'Apenas administradores podem limpar os dados do CRM.' }, 403);
      }

      const CLEAR_CONFIRM_PHRASE = 'LIMPAR-DADOS-CRM';
      if (String(body.confirm || '') !== CLEAR_CONFIRM_PHRASE) {
        return json({ error: 'Confirmacao ausente ou invalida para limpar os dados do CRM.' }, 400);
      }

      const scopeUnitId = typeof body.unidade_id === 'string' && body.unidade_id ? body.unidade_id : null;
      let scopeUnitName: string | null = null;

      if (scopeUnitId) {
        const [unidade] = await sql.unsafe(`select nome from public.unidades where id = $1;`, [scopeUnitId]);
        if (!unidade) return json({ error: 'Unidade nao encontrada.' }, 400);
        if (String(body.confirm_unidade_nome || '').trim() !== unidade.nome) {
          return json({ error: 'Nome da unidade nao confere para confirmar a limpeza parcial.' }, 400);
        }
        scopeUnitName = unidade.nome;
      } else if (body.confirmar_global !== true) {
        return json(
          { error: 'Confirme explicitamente que deseja limpar TODAS as unidades (confirmar_global: true).' },
          400,
        );
      }

      const counts = await withTransaction(sql, async (transaction) => {
        const leadFilter = scopeUnitId ? `where unidade_id = $1` : '';
        const leadFilterValues = scopeUnitId ? [scopeUnitId] : [];

        const [{ count: leadsCount }] = await transaction.unsafe(
          `select count(*)::int as count from ${CRM_SCHEMA}.leads ${leadFilter};`,
          leadFilterValues,
        );
        const [{ count: atendimentosCount }] = await transaction.unsafe(
          scopeUnitId
            ? `select count(*)::int as count from ${CRM_SCHEMA}.atendimentos
               where lead_id in (select id from ${CRM_SCHEMA}.leads where unidade_id = $1);`
            : `select count(*)::int as count from ${CRM_SCHEMA}.atendimentos;`,
          leadFilterValues,
        );
        const [{ count: historicoCount }] = await transaction.unsafe(
          scopeUnitId
            ? `select count(*)::int as count from ${CRM_SCHEMA}.historico_atendimentos
               where lead_id in (select id from ${CRM_SCHEMA}.leads where unidade_id = $1);`
            : `select count(*)::int as count from ${CRM_SCHEMA}.historico_atendimentos;`,
          leadFilterValues,
        );
        const [{ count: clientesCount }] = scopeUnitId
          ? [{ count: 0 }]
          : await transaction.unsafe(`select count(*)::int as count from ${CRM_SCHEMA}.clientes_crm;`);

        await transaction.unsafe(
          `insert into ${CRM_SCHEMA}.logs_auditoria (entidade, acao, actor_colaborador_id, actor_email, metadados)
           values ($1, $2, $3, $4, $5::jsonb);`,
          [
            'crm',
            'clear_crm_test_data',
            collaborator?.id || null,
            user.email || null,
            JSON.stringify({
              escopo: scopeUnitId ? 'unidade' : 'global',
              unidade_id: scopeUnitId,
              unidade_nome: scopeUnitName,
              clientes: clientesCount,
              leads: leadsCount,
              atendimentos: atendimentosCount,
              historico_atendimentos: historicoCount,
            }),
          ],
        );

        // Sistema ainda em fase de teste: a limpeza e total, inclusive propostas e vendas
        // (a regra de "venda nunca e apagada" de 20260923120000 vale para o uso normal do
        // app, nao para esta ferramenta de reset de ambiente de teste). FK
        // propostas/vendas.lead_id e .cliente_id sao "on delete restrict" desde
        // 20261020100000, entao propostas/vendas precisam ser apagadas antes dos leads.
        if (scopeUnitId) {
          await transaction.unsafe(
            `delete from ${CRM_SCHEMA}.propostas
             where lead_id in (select id from ${CRM_SCHEMA}.leads where unidade_id = $1);`,
            [scopeUnitId],
          );
          await transaction.unsafe(
            `delete from ${CRM_SCHEMA}.vendas
             where lead_id in (select id from ${CRM_SCHEMA}.leads where unidade_id = $1);`,
            [scopeUnitId],
          );
          await transaction.unsafe(
            `delete from ${CRM_SCHEMA}.historico_atendimentos
             where lead_id in (select id from ${CRM_SCHEMA}.leads where unidade_id = $1);`,
            [scopeUnitId],
          );
          await transaction.unsafe(
            `delete from ${CRM_SCHEMA}.atendimentos
             where lead_id in (select id from ${CRM_SCHEMA}.leads where unidade_id = $1);`,
            [scopeUnitId],
          );
          await transaction.unsafe(`delete from ${CRM_SCHEMA}.leads where unidade_id = $1;`, [scopeUnitId]);
          await transaction.unsafe(
            `update ${CRM_SCHEMA}.vendedores_distribuicao
             set ultimo_lead_atribuido_em = null
             where unidade_id = $1;`,
            [scopeUnitId],
          );
        } else {
          const clienteIds = (await transaction.unsafe(`select id from ${CRM_SCHEMA}.clientes_crm;`)).map(
            (row: { id: string }) => row.id,
          );
          await transaction.unsafe(`delete from ${CRM_SCHEMA}.propostas;`);
          await transaction.unsafe(`delete from ${CRM_SCHEMA}.vendas;`);
          await transaction.unsafe(`delete from ${CRM_SCHEMA}.historico_atendimentos;`);
          await transaction.unsafe(`delete from ${CRM_SCHEMA}.atendimentos;`);
          await transaction.unsafe(`delete from ${CRM_SCHEMA}.leads;`);
          if (clienteIds.length) {
            await transaction.unsafe(`delete from ${CRM_SCHEMA}.clientes_crm where id = any($1);`, [clienteIds]);
          }
          // identidade em public.clientes so e removida se nao houver mais nenhuma
          // extensao viva de outro app apontando pra ela -- hoje o modulo Servicos/Oficina
          // referencia public.clientes direto (restrict/no action, ver
          // 20260917020000_add_gestao_servicos_oficina_checklist.sql e
          // 20260918160000_add_veiculo_proprietario_atual.sql), entao um cliente de teste do
          // CRM que tambem apareceu num checklist de oficina precisa ficar de fora, senao o
          // delete falha e aborta a transacao inteira.
          const clienteIdsSemVinculoExterno = clienteIds.length
            ? (
                await transaction.unsafe(
                  `select id from unnest($1::uuid[]) as id
                   where id not in (
                     select cliente_id from gestao_servicos.checklist_avaliacoes where cliente_id is not null
                   )
                   and id not in (select cliente_id from public.veiculos_proprietarios)
                   and id not in (
                     select cliente_atual_id from public.veiculos where cliente_atual_id is not null
                   );`,
                  [clienteIds],
                )
              ).map((row: { id: string }) => row.id)
            : [];
          if (clienteIdsSemVinculoExterno.length) {
            await transaction.unsafe(`delete from public.clientes where id = any($1);`, [
              clienteIdsSemVinculoExterno,
            ]);
          }
          await transaction.unsafe(`
            update ${CRM_SCHEMA}.vendedores_distribuicao
            set ultimo_lead_atribuido_em = null;
          `);
        }

        return { clientesCount, leadsCount, atendimentosCount, historicoCount };
      });

      console.log('[crm-api] clear_crm_test_data executado', {
        actor: user.email,
        collaboratorId: collaborator?.id,
        escopo: scopeUnitId ? 'unidade' : 'global',
        unidadeId: scopeUnitId,
        counts,
      });

      return json({
        success: true,
        scope: scopeUnitId ? 'unidade' : 'global',
        clientesPreservados: Boolean(scopeUnitId),
      });
    }

    // Acoes compostas: agrupam em uma unica invocacao (e uma unica checagem de
    // auth/acesso, ja feita acima) o que antes exigia varias chamadas HTTP
    // sequenciais do client (cada uma pagando seu proprio round-trip de auth).
    if (action === 'save_lead_full') {
      const leadId = typeof body.leadId === 'string' && body.leadId ? body.leadId : '';
      const clienteIdParam = typeof body.clienteId === 'string' && body.clienteId ? body.clienteId : '';
      const clientePayloadRaw = sanitizePayload('clientes', body.clientePayload || {});
      validateContactFields('clientes', clientePayloadRaw);
      const leadPayloadRaw = sanitizePayload('leads', body.leadPayload || {});
      validateContactFields('leads', leadPayloadRaw);

      if (leadId) {
        await ensureEntityAccess('leads', leadId, access, collaborator);
        // eh_teste so pode ser setado na criacao (mesmo padrao de checklist_iniciar em
        // servicos-oficina-api) -- update nunca deixa marcar/desmarcar depois.
        delete leadPayloadRaw.eh_teste;
      } else if (leadPayloadRaw.eh_teste === true && !['admin', 'gestor'].includes(String(access?.nivel_acesso || ''))) {
        // Mesmo gate de 'propostas' (linha ~2109): nunca confiar no valor enviado pelo
        // cliente sem checar o nivel de acesso no servidor.
        return json({ error: 'Apenas administradores e gestores podem marcar um lead como teste.' }, 403);
      }

      let clienteIdentidadeSelecionada: Record<string, unknown> | null = null;
      if (clienteIdParam) {
        const rows = await sql.unsafe(`select * from public.clientes where id = $1 limit 1;`, [clienteIdParam]);
        if (!rows[0]) return json({ error: 'Cliente selecionado nao encontrado.' }, 404);
        clienteIdentidadeSelecionada = rows[0];
      }

      const { identidade: clienteIdentidadeRaw, extensao: clienteExtensaoRaw } = splitClientePayload(clientePayloadRaw);

      const result = await withTransaction(sql, async (transaction) => {
        // Cliente escolhido explicitamente via busca (ClienteLeadPicker): usa a
        // identidade ja existente em public.clientes direto por id, sem passar pelo
        // dedup por telefone/email abaixo -- o usuario ja confirmou que e esse cliente.
        let clienteIdentidade;
        if (clienteIdentidadeSelecionada) {
          clienteIdentidade = clienteIdentidadeSelecionada;
        } else {
          // identidade (public.clientes): dedup por telefone/email, reaproveitavel por
          // qualquer app -- ver 20260915120000_extract_public_clientes.sql.
          const phone = String(clienteIdentidadeRaw.telefone_normalizado || '');
          const email = String(clienteIdentidadeRaw.email_normalizado || '');
          const existingClienteRows = phone
            ? await transaction.unsafe(
                `select * from public.clientes where telefone_normalizado = $1 ${email ? 'or email_normalizado = $2' : ''} limit 1;`,
                email ? [phone, email] : [phone],
              )
            : [];

          if (existingClienteRows[0]) {
            const mergedIdentidade = {
              ...clienteIdentidadeRaw,
              nome: clienteIdentidadeRaw.nome || existingClienteRows[0].nome,
              email: clienteIdentidadeRaw.email || existingClienteRows[0].email,
              email_normalizado: clienteIdentidadeRaw.email_normalizado || existingClienteRows[0].email_normalizado,
            };
            const updateQuery = buildUpdateQuery('public', 'clientes', existingClienteRows[0].id, mergedIdentidade);
            const rows = await transaction.unsafe(updateQuery.text, updateQuery.values);
            clienteIdentidade = rows[0];
          } else {
            const insertQuery = buildInsertQuery('public', 'clientes', {
              ...clienteIdentidadeRaw,
              origem_cadastro: 'crm_lead',
            });
            const rows = await transaction.unsafe(insertQuery.text, insertQuery.values);
            clienteIdentidade = rows[0];
          }
        }

        // extensao comercial (gestao_crm.clientes_crm), mesmo id da identidade -- pode
        // ja existir mesmo numa identidade recem-criada? nao, mas pode ja existir
        // extensao para uma identidade que ja era cliente de outra origem (ex.: futura
        // extensao de servicos), entao sempre verificamos por id antes de decidir
        // insert/update.
        const existingExtensaoRows = await transaction.unsafe(
          `select * from ${CRM_SCHEMA}.clientes_crm where id = $1 limit 1;`,
          [clienteIdentidade.id],
        );

        let cliente;
        if (existingExtensaoRows[0]) {
          const mergedExtensao = applyCreateScope('clientes', {
            ...clienteExtensaoRaw,
            status_relacionamento: clienteExtensaoRaw.status_relacionamento || existingExtensaoRows[0].status_relacionamento,
          }, access, collaborator);
          const updateQuery = buildUpdateQuery(CRM_SCHEMA, 'clientes_crm', clienteIdentidade.id, mergedExtensao);
          const rows = await transaction.unsafe(updateQuery.text, updateQuery.values);
          cliente = { ...rows[0], ...clienteIdentidade };
        } else {
          const insertPayload = applyCreateScope('clientes', { ...clienteExtensaoRaw }, access, collaborator);
          insertPayload.id = clienteIdentidade.id;
          if (collaborator?.id) insertPayload.criado_por = collaborator.id;
          const insertQuery = buildInsertQuery(CRM_SCHEMA, 'clientes_crm', insertPayload);
          const rows = await transaction.unsafe(insertQuery.text, insertQuery.values);
          cliente = { ...rows[0], ...clienteIdentidade };
        }

        const leadPayload = applyCreateScope('leads', { ...leadPayloadRaw, cliente_id: cliente.id }, access, collaborator, leadId ? 'update' : 'create');
        let leadRow;
        if (leadId) {
          const updateQuery = buildUpdateQuery(CRM_SCHEMA, 'leads', leadId, leadPayload);
          const rows = await transaction.unsafe(updateQuery.text, updateQuery.values);
          leadRow = rows[0];
        } else {
          if (collaborator?.id) leadPayload.criado_por = collaborator.id;
          const insertQuery = buildInsertQuery(CRM_SCHEMA, 'leads', leadPayload);
          const rows = await transaction.unsafe(insertQuery.text, insertQuery.values);
          leadRow = rows[0];
        }

        let vehicleRow = null;
        if (body.vehiclePayload) {
          const vehiclePayloadRaw = sanitizePayload('veiculos_interesse', {
            ...body.vehiclePayload,
            lead_id: leadRow.id,
          });
          let vehicleId = typeof body.vehicleId === 'string' && body.vehicleId ? body.vehicleId : '';
          if (!vehicleId) {
            const existingVehicle = await transaction.unsafe(
              `select id from ${CRM_SCHEMA}.veiculos_interesse where lead_id = $1 order by principal desc, criado_em asc limit 1;`,
              [leadRow.id],
            );
            vehicleId = existingVehicle[0]?.id || '';
          }
          if (vehicleId) {
            const updateQuery = buildUpdateQuery(CRM_SCHEMA, 'veiculos_interesse', vehicleId, vehiclePayloadRaw);
            const rows = await transaction.unsafe(updateQuery.text, updateQuery.values);
            vehicleRow = rows[0];
          } else {
            const insertPayload = { ...vehiclePayloadRaw };
            if (collaborator?.id) insertPayload.criado_por = collaborator.id;
            const insertQuery = buildInsertQuery(CRM_SCHEMA, 'veiculos_interesse', insertPayload);
            const rows = await transaction.unsafe(insertQuery.text, insertQuery.values);
            vehicleRow = rows[0];
          }
        }

        if (body.historico) {
          const historicoPayload: Record<string, unknown> = {
            cliente_id: leadRow.cliente_id,
            lead_id: leadRow.id,
            atendimento_id: null,
            tipo: body.historico.tipo,
            descricao: body.historico.descricao,
            entidade: 'Lead',
            entidade_id: leadRow.id,
          };
          if (collaborator?.id) historicoPayload.criado_por = collaborator.id;
          const insertQuery = buildInsertQuery(CRM_SCHEMA, 'historico_atendimentos', historicoPayload);
          await transaction.unsafe(insertQuery.text, insertQuery.values);
        }

        // Historico de troca de status: gravado pelo trigger register_lead_change_history.

        return { lead: leadRow, vehicle: vehicleRow };
      });

      return json(result);
    }

    if (action === 'save_evento_full') {
      const eventoId = typeof body.eventoId === 'string' && body.eventoId ? body.eventoId : '';
      const payloadRaw = sanitizePayload('atendimentos', body.payload || {});
      if (!Object.keys(payloadRaw).length) return json({ error: 'Payload vazio.' }, 400);

      if (eventoId) {
        await ensureEntityAccess('atendimentos', eventoId, access, collaborator);
      }
      if (payloadRaw.lead_id) {
        await ensureLeadAccessLight(String(payloadRaw.lead_id), access, collaborator);
      } else if (!eventoId) {
        return json({ error: 'Atividade deve estar vinculada a um lead.' }, 400);
      }

      // resultado = 'venda_realizada' passou a exigir a criacao de uma gestao_crm.vendas de
      // verdade na mesma transacao (20261202120000_crm_activity_venda_realizada_requires_venda.sql):
      // sem isso, gestao_crm.apply_activity_outcome() nao move mais o lead pra etapa ganho, pra
      // nao deixar conversao sem venda (sem baixa de estoque, sem valor/forma de pagamento, sem
      // historico venda_fechada). Mesma validacao de close_venda, feita antes de abrir a
      // transacao pra falhar rapido.
      const isVendaRealizada = payloadRaw.resultado === 'venda_realizada';
      let vendaPayloadRaw: Record<string, unknown> = {};
      if (isVendaRealizada) {
        vendaPayloadRaw = sanitizePayload('vendas', body.vendaPayload || {});
        if (!vendaPayloadRaw.veiculo_estoque_id) return json({ error: 'Selecione o veiculo vendido.' }, 400);
        const vendaValidationError = validateVendaPayload(vendaPayloadRaw);
        if (vendaValidationError) return json({ error: vendaValidationError }, 400);
      }

      const result = await withTransaction(sql, async (transaction) => {
        let eventoRow;
        if (eventoId) {
          const updateQuery = buildUpdateQuery(CRM_SCHEMA, 'atendimentos', eventoId, payloadRaw);
          const rows = await transaction.unsafe(updateQuery.text, updateQuery.values);
          eventoRow = rows[0];
        } else {
          const insertPayload = { ...payloadRaw };
          if (collaborator?.id) insertPayload.criado_por = collaborator.id;
          const insertQuery = buildInsertQuery(CRM_SCHEMA, 'atendimentos', insertPayload);
          const rows = await transaction.unsafe(insertQuery.text, insertQuery.values);
          eventoRow = rows[0];
        }

        let vendaRow = null;
        if (isVendaRealizada) {
          const vendaPayload: Record<string, unknown> = {
            ...vendaPayloadRaw,
            proposta_id: null,
            lead_id: eventoRow.lead_id,
            cliente_id: eventoRow.cliente_id,
          };
          if (collaborator?.id) vendaPayload.criado_por = collaborator.id;
          const insertVenda = buildInsertQuery(CRM_SCHEMA, 'vendas', vendaPayload);
          const vendaRows = await transaction.unsafe(insertVenda.text, insertVenda.values);
          vendaRow = vendaRows[0];
        }

        if (body.historico) {
          const historicoPayload: Record<string, unknown> = {
            cliente_id: eventoRow.cliente_id,
            lead_id: eventoRow.lead_id,
            atendimento_id: eventoRow.id,
            tipo: body.historico.tipo,
            descricao: body.historico.descricao,
            entidade: 'Evento',
            entidade_id: eventoRow.id,
            status: eventoRow.status,
          };
          if (collaborator?.id) historicoPayload.criado_por = collaborator.id;
          const insertQuery = buildInsertQuery(CRM_SCHEMA, 'historico_atendimentos', historicoPayload);
          await transaction.unsafe(insertQuery.text, insertQuery.values);
        }

        if (body.proximaAtividade?.payload) {
          const nextPayloadRaw = sanitizePayload('atendimentos', body.proximaAtividade.payload);
          // lead_id/cliente_id nunca vem do payload do client aqui: forcamos o mesmo lead/cliente
          // ja validado do evento principal, para nao permitir vincular a proxima atividade a um
          // lead fora do escopo do usuario.
          const insertPayload = { ...nextPayloadRaw, lead_id: eventoRow.lead_id, cliente_id: eventoRow.cliente_id };
          if (collaborator?.id) insertPayload.criado_por = collaborator.id;
          const insertQuery = buildInsertQuery(CRM_SCHEMA, 'atendimentos', insertPayload);
          const rows = await transaction.unsafe(insertQuery.text, insertQuery.values);
          const nextEventoRow = rows[0];

          if (body.proximaAtividade.historico) {
            const nextHistoricoPayload: Record<string, unknown> = {
              cliente_id: nextEventoRow.cliente_id,
              lead_id: nextEventoRow.lead_id,
              atendimento_id: nextEventoRow.id,
              tipo: body.proximaAtividade.historico.tipo,
              descricao: body.proximaAtividade.historico.descricao,
              entidade: 'Evento',
              entidade_id: nextEventoRow.id,
              status: nextEventoRow.status,
            };
            if (collaborator?.id) nextHistoricoPayload.criado_por = collaborator.id;
            const nextInsertQuery = buildInsertQuery(CRM_SCHEMA, 'historico_atendimentos', nextHistoricoPayload);
            await transaction.unsafe(nextInsertQuery.text, nextInsertQuery.values);
          }
        }

        return { evento: eventoRow, venda: vendaRow };
      });

      return json(result);
    }

    // Busca um public.veiculos ja existente por chassi/placa (ex.: importado para um cliente via
    // Servicos/lote, nunca colocado no estoque) -- usado pela tela de Estoque para oferecer
    // "vincular esse veiculo" em vez de deixar o unique de chassi/placa travar a criacao com um
    // erro generico. So considera util quando o veiculo ainda NAO esta no estoque.
    if (action === 'veiculo_buscar_existente') {
      ensureCanConfigure(access);

      const chassi = typeof body.chassi === 'string' ? body.chassi.trim().toUpperCase() : '';
      const placa = typeof body.placa === 'string'
        ? body.placa.trim().toUpperCase().replace(/\s+/g, '')
        : '';
      if (!chassi && !placa) {
        return json({ veiculo: null });
      }

      const rows = await sql.unsafe(
        `
          select
            v.id, v.chassi, v.placa, v.km, v.cor_id, v.modelo_id, v.versao_id,
            mk.id as marca_id, mv.nome as modelo_nome, mk.nome as marca_nome,
            c.nome as cliente_atual_nome,
            (select id from ${CRM_SCHEMA}.veiculos_estoque where veiculo_id = v.id limit 1) as estoque_id
          from public.veiculos v
          left join public.modelos_veiculo mv on mv.id = v.modelo_id
          left join public.marcas_veiculo mk on mk.id = mv.marca_id
          left join public.clientes c on c.id = v.cliente_atual_id
          where ($1 <> '' and v.chassi = $1) or ($2 <> '' and v.placa = $2)
          limit 1;
        `,
        [chassi, placa],
      );

      return json({ veiculo: rows[0] || null });
    }

    if (action === 'save_veiculo_estoque_full') {
      ensureCanConfigure(access);

      const estoqueId = typeof body.estoqueId === 'string' && body.estoqueId ? body.estoqueId : '';
      // Permite reaproveitar um public.veiculos ja existente (ex.: importado para um cliente via
      // Servicos/lote, nunca colocado no estoque) em vez de tentar criar um novo -- o unique de
      // chassi/placa bloquearia a criacao duplicada. Ver ModeloCombobox/veiculo_buscar_existente.
      const veiculoExistenteId = typeof body.veiculoExistenteId === 'string' && body.veiculoExistenteId
        ? body.veiculoExistenteId
        : '';
      const veiculoPayloadRaw = sanitizeVeiculoPayload(body.veiculoPayload || {});
      const estoquePayloadRaw = sanitizePayload('veiculos_estoque', body.estoquePayload || {});

      const result = await withTransaction(sql, async (transaction) => {
        let veiculoRow;
        if (estoqueId) {
          const existing = await transaction.unsafe(
            `select veiculo_id from ${CRM_SCHEMA}.veiculos_estoque where id = $1 limit 1;`,
            [estoqueId],
          );
          const veiculoId = existing[0]?.veiculo_id;
          if (!veiculoId) {
            throw Object.assign(new Error('Veiculo em estoque nao encontrado.'), { status: 404 });
          }
          const updateQuery = buildUpdateQuery('public', 'veiculos', veiculoId, veiculoPayloadRaw);
          const rows = await transaction.unsafe(updateQuery.text, updateQuery.values);
          veiculoRow = rows[0];
        } else if (veiculoExistenteId) {
          const jaNoEstoque = await transaction.unsafe(
            `select id from ${CRM_SCHEMA}.veiculos_estoque where veiculo_id = $1 limit 1;`,
            [veiculoExistenteId],
          );
          if (jaNoEstoque[0]) {
            throw Object.assign(new Error('Este veiculo ja esta no estoque.'), { status: 409 });
          }
          // Entrar no estoque = a empresa adquiriu o veiculo do cliente -- encerra o vinculo de
          // propriedade atual (mesmo padrao de "ate = now()" usado em veiculo_transferir no
          // servicos-oficina-api) e zera cliente_atual_id, senao o dono anterior continuaria
          // aparecendo como proprietario de um carro que agora e' da revenda.
          await transaction.unsafe(
            `update public.veiculos_proprietarios set ate = now() where veiculo_id = $1 and ate is null;`,
            [veiculoExistenteId],
          );
          const updateQuery = buildUpdateQuery(
            'public',
            'veiculos',
            veiculoExistenteId,
            { ...veiculoPayloadRaw, cliente_atual_id: null },
          );
          const rows = await transaction.unsafe(updateQuery.text, updateQuery.values);
          if (!rows[0]) {
            throw Object.assign(new Error('Veiculo existente nao encontrado.'), { status: 404 });
          }
          veiculoRow = rows[0];
        } else {
          const insertQuery = buildInsertQuery('public', 'veiculos', veiculoPayloadRaw);
          const rows = await transaction.unsafe(insertQuery.text, insertQuery.values);
          veiculoRow = rows[0];
        }

        let estoqueRow;
        if (estoqueId) {
          const updateQuery = buildUpdateQuery(CRM_SCHEMA, 'veiculos_estoque', estoqueId, estoquePayloadRaw);
          const rows = await transaction.unsafe(updateQuery.text, updateQuery.values);
          estoqueRow = rows[0];
        } else {
          const insertPayload = { ...estoquePayloadRaw, veiculo_id: veiculoRow.id };
          if (collaborator?.id) insertPayload.criado_por = collaborator.id;
          const insertQuery = buildInsertQuery(CRM_SCHEMA, 'veiculos_estoque', insertPayload);
          const rows = await transaction.unsafe(insertQuery.text, insertQuery.values);
          estoqueRow = rows[0];
        }

        if (veiculoRow.cor_id) {
          const corRows = await transaction.unsafe(
            `select nome from public.cores_veiculo where id = $1 limit 1;`,
            [veiculoRow.cor_id],
          );
          veiculoRow.cor = corRows[0]?.nome ?? null;
        } else {
          veiculoRow.cor = null;
        }

        return { estoque: estoqueRow, veiculo: veiculoRow };
      });

      return json(result);
    }

    // Action dedicada de reserva/liberacao: nao reenvia o veiculo inteiro (diferente de
    // save_veiculo_estoque_full), valida regras de negocio que o update generico nunca checava
    // (imobilizado, reserva de outro vendedor) e grava o historico da troca na mesma transacao.
    if (action === 'veiculo_estoque_reserva') {
      ensureCanConfigure(access);

      const estoqueId = typeof body.estoqueId === 'string' && body.estoqueId ? body.estoqueId : '';
      const acaoReserva = body.acao === 'liberar' ? 'liberar' : body.acao === 'reservar' ? 'reservar' : '';
      const forcar = body.forcar === true;
      const prazoHorasRaw = Number(body.prazoHoras);
      const prazoHoras = Number.isFinite(prazoHorasRaw) && prazoHorasRaw > 0 ? prazoHorasRaw : 48;

      if (!estoqueId) {
        return json({ error: 'estoqueId obrigatorio.' }, 400);
      }
      if (!acaoReserva) {
        return json({ error: 'Acao invalida. Use "reservar" ou "liberar".' }, 400);
      }

      const vendedorId = typeof body.vendedorId === 'string' && body.vendedorId ? body.vendedorId : '';
      const clienteId = typeof body.clienteId === 'string' && body.clienteId ? body.clienteId : '';
      if (acaoReserva === 'reservar' && (!vendedorId || !clienteId)) {
        return json({ error: 'Selecione vendedor e cliente da reserva.' }, 400);
      }

      const estoqueRow = await withTransaction(sql, async (transaction) => {
        const existingRows = await transaction.unsafe(
          `select status, situacao, vendedor_reserva_id, cliente_reserva_id
           from ${CRM_SCHEMA}.veiculos_estoque where id = $1 limit 1 for update;`,
          [estoqueId],
        );
        const existing = existingRows[0];
        if (!existing) {
          throw Object.assign(new Error('Veiculo em estoque nao encontrado.'), { status: 404 });
        }

        if (acaoReserva === 'reservar') {
          if (existing.situacao === 'imobilizado') {
            throw Object.assign(new Error('Este veiculo esta imobilizado.'), { status: 409 });
          }
          if (
            existing.status === 'reservado'
            && existing.vendedor_reserva_id
            && existing.vendedor_reserva_id !== vendedorId
            && !forcar
          ) {
            throw Object.assign(
              new Error('Este veiculo esta reservado para outro vendedor. Confirme para assumir a reserva.'),
              { status: 409 },
            );
          }

          // cliente_reserva_id referencia gestao_crm.clientes_crm (extensao comercial do CRM),
          // mas o picker de cliente do dialog busca em public.clientes (identidade generica,
          // compartilhada entre apps -- ver 20260915120000_extract_public_clientes.sql). Um
          // cliente que nunca passou por um lead do CRM nao tem linha em clientes_crm ainda,
          // entao provisionamos uma aqui, mesmo padrao ja usado em save_lead_full (linha ~1803).
          const existingExtensaoRows = await transaction.unsafe(
            `select id from ${CRM_SCHEMA}.clientes_crm where id = $1 limit 1 for update;`,
            [clienteId],
          );
          if (!existingExtensaoRows[0]) {
            const identidadeRows = await transaction.unsafe(
              `select id from public.clientes where id = $1 limit 1;`,
              [clienteId],
            );
            if (!identidadeRows[0]) {
              throw Object.assign(new Error('Cliente selecionado nao encontrado.'), { status: 404 });
            }
            const extensaoPayload = applyCreateScope('clientes', { id: clienteId }, access, collaborator);
            if (collaborator?.id) extensaoPayload.criado_por = collaborator.id;
            const insertExtensao = buildInsertQuery(CRM_SCHEMA, 'clientes_crm', extensaoPayload);
            await transaction.unsafe(insertExtensao.text, insertExtensao.values);
          }
        }

        const payload: Record<string, unknown> = acaoReserva === 'reservar'
          ? {
              status: 'reservado',
              vendedor_reserva_id: vendedorId,
              cliente_reserva_id: clienteId,
              reserva_expira_em: new Date(Date.now() + prazoHoras * 60 * 60 * 1000).toISOString(),
            }
          : {
              status: existing.status === 'reservado' ? 'disponivel' : existing.status,
              vendedor_reserva_id: null,
              cliente_reserva_id: null,
              reserva_expira_em: null,
            };

        const updateQuery = buildUpdateQuery(CRM_SCHEMA, 'veiculos_estoque', estoqueId, payload);
        const rows = await transaction.unsafe(updateQuery.text, updateQuery.values);

        let acaoHistorico: 'reservado' | 'liberado' | 'trocado';
        if (acaoReserva === 'liberar') {
          acaoHistorico = 'liberado';
        } else if (!existing.vendedor_reserva_id) {
          acaoHistorico = 'reservado';
        } else {
          acaoHistorico = 'trocado';
        }

        const historicoPayload: Record<string, unknown> = {
          veiculo_estoque_id: estoqueId,
          acao: acaoHistorico,
          vendedor_anterior_id: existing.vendedor_reserva_id,
          cliente_anterior_id: existing.cliente_reserva_id,
          vendedor_novo_id: acaoReserva === 'reservar' ? vendedorId : null,
          cliente_novo_id: acaoReserva === 'reservar' ? clienteId : null,
        };
        if (collaborator?.id) historicoPayload.alterado_por = collaborator.id;
        const historicoInsert = buildInsertQuery(CRM_SCHEMA, 'veiculos_estoque_historico_reserva', historicoPayload);
        await transaction.unsafe(historicoInsert.text, historicoInsert.values);

        return rows[0];
      });

      return json({ estoque: estoqueRow });
    }

    // accept_proposta/close_venda sao as unicas portas para criar gestao_crm.vendas:
    // o INSERT dispara trg_crm_vendas_outcome (baixa de estoque + conversao do lead +
    // historico) dentro da mesma transacao que marca a proposta como aceita (quando
    // houver). Nunca expor 'vendas' via action 'create' generica para nao permitir
    // criar uma venda sem passar por essa validacao.
    if (action === 'accept_proposta') {
      const propostaId = typeof body.propostaId === 'string' && body.propostaId ? body.propostaId : '';
      if (!propostaId) return json({ error: 'Proposta obrigatoria.' }, 400);

      const proposta = await ensureEntityAccess('propostas', propostaId, access, collaborator);
      if (!['rascunho', 'enviada'].includes(String(proposta.status))) {
        return json({ error: 'Apenas propostas em rascunho ou enviadas podem ser aceitas.' }, 400);
      }

      const vendaPayloadRaw = sanitizePayload('vendas', body.vendaPayload || {});
      const veiculoEstoqueId = vendaPayloadRaw.veiculo_estoque_id || proposta.veiculo_estoque_id;
      if (!veiculoEstoqueId) {
        return json({ error: 'Esta proposta nao tem um veiculo do estoque vinculado. Vincule um veiculo antes de aceitar.' }, 400);
      }
      const vendaValidationError = validateVendaPayload(vendaPayloadRaw);
      if (vendaValidationError) return json({ error: vendaValidationError }, 400);

      const result = await withTransaction(sql, async (transaction) => {
        const updateProposta = buildUpdateQuery(CRM_SCHEMA, 'propostas', propostaId, { status: 'aceita' });
        const propostaRows = await transaction.unsafe(updateProposta.text, updateProposta.values);

        const vendaPayload: Record<string, unknown> = {
          ...vendaPayloadRaw,
          proposta_id: propostaId,
          lead_id: proposta.lead_id,
          veiculo_estoque_id: veiculoEstoqueId,
          vendedor_id: vendaPayloadRaw.vendedor_id || proposta.vendedor_id,
        };
        if (collaborator?.id) vendaPayload.criado_por = collaborator.id;
        const insertVenda = buildInsertQuery(CRM_SCHEMA, 'vendas', vendaPayload);
        const vendaRows = await transaction.unsafe(insertVenda.text, insertVenda.values);

        return { proposta: propostaRows[0], venda: vendaRows[0] };
      });

      return json(result);
    }

    if (action === 'close_venda') {
      const vendaPayloadRaw = sanitizePayload('vendas', body.vendaPayload || body.payload || {});
      const leadId = typeof vendaPayloadRaw.lead_id === 'string' && vendaPayloadRaw.lead_id ? vendaPayloadRaw.lead_id : '';
      if (!leadId) return json({ error: 'Lead obrigatorio.' }, 400);
      if (!vendaPayloadRaw.veiculo_estoque_id) return json({ error: 'Selecione o veiculo vendido.' }, 400);
      const vendaValidationError = validateVendaPayload(vendaPayloadRaw);
      if (vendaValidationError) return json({ error: vendaValidationError }, 400);

      await ensureLeadAccessLight(leadId, access, collaborator);

      const vendaPayload: Record<string, unknown> = { ...vendaPayloadRaw, proposta_id: null };
      if (collaborator?.id) vendaPayload.criado_por = collaborator.id;
      const insertVenda = buildInsertQuery(CRM_SCHEMA, 'vendas', vendaPayload);
      const vendaRows = await sql.unsafe(insertVenda.text, insertVenda.values);

      return json({ venda: vendaRows[0] });
    }

    // Soft cancel: reverte o estoque sempre e o lead so se ele ainda estiver em etapa
    // tipo 'ganho' (pode ja ter mudado de etapa por outro motivo depois da venda).
    // A venda nunca e apagada -- fica com status='cancelada' para auditoria. A proposta
    // associada (quando houver) nao e revertida, continua 'aceita' como registro
    // historico do que foi ofertado/aceito.
    if (action === 'cancel_venda') {
      ensureCanConfigure(access);

      const vendaId = typeof body.vendaId === 'string' && body.vendaId ? body.vendaId : '';
      if (!vendaId) return json({ error: 'Venda obrigatoria.' }, 400);

      const motivoCancelamento = typeof body.motivo_cancelamento === 'string' ? body.motivo_cancelamento.trim() : '';
      if (!motivoCancelamento) return json({ error: 'Informe o motivo do cancelamento.' }, 400);

      const venda = await ensureEntityAccess('vendas', vendaId, access, collaborator);
      if (venda.status === 'cancelada') {
        return json({ error: 'Esta venda ja foi cancelada.' }, 400);
      }

      const result = await withTransaction(sql, async (transaction) => {
        const vendaRows = await transaction.unsafe(
          `update ${CRM_SCHEMA}.vendas
           set status = 'cancelada', cancelada_em = now(), motivo_cancelamento = $1, cancelada_por = $2
           where id = $3 and status = 'concluida'
           returning *;`,
          [motivoCancelamento, collaborator?.id ?? null, vendaId],
        );
        const canceledVenda = vendaRows[0];
        if (!canceledVenda) {
          throw Object.assign(new Error('Esta venda ja foi cancelada.'), { status: 409 });
        }

        await transaction.unsafe(
          `update ${CRM_SCHEMA}.veiculos_estoque set status = 'disponivel' where id = $1 and status = 'vendido';`,
          [canceledVenda.veiculo_estoque_id],
        );

        // Lead em etapa de ganho volta para a pipelines.etapa_cancelamento_id configurada
        // (fallback: etapa de sistema 'negociacao', depois a ultima etapa ativa em andamento).
        // etapa_tipo e atualizado pelo trigger trg_crm_leads_a_sync_etapa (status nao existe mais
        // desde a fase 2.6 -- corte do legado).
        await transaction.unsafe(
          `update ${CRM_SCHEMA}.leads l
           set etapa_id = coalesce(
             (select p.etapa_cancelamento_id from ${CRM_SCHEMA}.pipelines p where p.id = l.pipeline_id),
             (select e.id from ${CRM_SCHEMA}.etapas_pipeline e
              where e.pipeline_id = l.pipeline_id and e.chave_sistema = 'negociacao'),
             (select e.id from ${CRM_SCHEMA}.etapas_pipeline e
              where e.pipeline_id = l.pipeline_id and e.tipo = 'em_andamento' and e.ativo
              order by e.ordem desc limit 1)
           )
           where l.id = $1
             and l.etapa_tipo = 'ganho'
             and exists (
               select 1 from ${CRM_SCHEMA}.etapas_pipeline e
               where e.pipeline_id = l.pipeline_id and e.tipo = 'em_andamento' and e.ativo
             );`,
          [canceledVenda.lead_id],
        );

        await transaction.unsafe(
          `insert into ${CRM_SCHEMA}.historico_atendimentos (
            cliente_id, lead_id, tipo, descricao, entidade, entidade_id, metadados, criado_por
          ) values ($1, $2, 'venda_cancelada', $3, 'Venda', $4, $5, $6);`,
          [
            canceledVenda.cliente_id,
            canceledVenda.lead_id,
            `Venda cancelada: ${motivoCancelamento}`,
            vendaId,
            JSON.stringify({ venda_id: vendaId, motivo_cancelamento: motivoCancelamento }),
            collaborator?.id ?? null,
          ],
        );

        return canceledVenda;
      });

      return json({ venda: result });
    }

    // Exclusao definitiva de uma proposta isolada -- mesmo esquema do checklist_excluir
    // (servicos-oficina-api): exige papel admin/gestor E que a proposta tenha sido marcada
    // como eh_teste na criacao. Diferente do `delete` generico abaixo (sem gate algum), essa
    // e a unica forma segura de remover uma proposta sem deixar rastro de teste no CRM. Fica
    // antes da validacao de `entity` porque essa action nao recebe entity no payload.
    if (action === 'proposta_excluir_teste') {
      ensureCanConfigure(access);
      const propostaId = typeof body.id === 'string' && body.id ? body.id : '';
      if (!propostaId) return json({ error: 'id e obrigatorio.' }, 400);
      await ensureEntityAccess('propostas', propostaId, access, collaborator);

      const rows = await sql.unsafe(
        `delete from ${CRM_SCHEMA}.propostas where id = $1 and eh_teste = true returning id;`,
        [propostaId],
      );
      if (!rows[0]) {
        return json({ error: 'Proposta nao encontrada ou nao esta marcada como teste.' }, 400);
      }
      return json({ success: true });
    }

    if (action === 'lead_excluir_teste') {
      ensureCanConfigure(access);
      const leadIdParaExcluir = typeof body.id === 'string' && body.id ? body.id : '';
      if (!leadIdParaExcluir) return json({ error: 'id e obrigatorio.' }, 400);
      await ensureEntityAccess('leads', leadIdParaExcluir, access, collaborator);

      // atendimentos/veiculos_interesse/propostas/vendas tem "on delete cascade" em lead_id --
      // somem junto. historico_atendimentos/conversas_atendimento tem "on delete set null" --
      // ficam orfaos, igual a qualquer outra exclusao de lead hoje (nao e regressao nova).
      // Nao apaga clientes_crm/public.clientes: mesmo motivo de cliente_excluir/veiculo_excluir
      // nao serem gated por eh_teste (20261006120000_add_eh_teste_cliente_veiculo_proposta.sql) --
      // identidade compartilhada, risco de apagar vinculo real.
      const rows = await sql.unsafe(
        `delete from ${CRM_SCHEMA}.leads where id = $1 and eh_teste = true returning id;`,
        [leadIdParaExcluir],
      );
      if (!rows[0]) {
        return json({ error: 'Lead nao encontrado ou nao esta marcado como teste.' }, 400);
      }
      return json({ success: true });
    }

    const entity = String(body.entity || '') as EntityName;
    const config = ENTITY_CONFIG[entity];

    if (!config) {
      return json({ error: 'Entidade invalida.' }, 400);
    }

    if (
      ['categorias_veiculo', 'marcas_veiculo', 'modelos_veiculo', 'versoes_veiculo', 'cores_veiculo', 'veiculos_estoque', 'pipelines', 'etapas_pipeline', 'pipeline_automacoes'].includes(entity)
      && ['create', 'update', 'delete'].includes(action)
    ) {
      ensureCanConfigure(access);
    }

    // Historico de reserva e somente leitura: gravado so pela action veiculo_estoque_reserva e
    // pela edge function de expiracao por TTL -- nunca via create/update/delete generico.
    if (entity === 'veiculos_estoque_historico_reserva' && ['create', 'update', 'delete'].includes(action)) {
      return json({ error: 'Historico de reserva e somente leitura.' }, 400);
    }

    // historico_atendimentos e trilha de auditoria, gravada so pelos triggers do banco --
    // nunca deve ser editavel/apagavel via update/delete generico (create continua permitido,
    // ver uso em action 'create' abaixo com ensureLeadAccessLight/ensureEntityAccess).
    if (entity === 'historico_atendimentos' && ['update', 'delete'].includes(action)) {
      return json({ error: 'Historico de atendimento e somente leitura.' }, 400);
    }

    // gestao_crm.vendas so pode ser criada via accept_proposta/close_venda (efeitos
    // colaterais em outras tabelas dentro da mesma transacao) -- nunca via create
    // generico, que pularia a baixa de estoque e a conversao do lead.
    if (entity === 'vendas' && action === 'create') {
      return json({ error: 'Use a acao de aceitar proposta ou fechar venda direta.' }, 400);
    }

    // status de vendas so pode mudar via cancel_venda (efeito colateral obrigatorio:
    // devolver o veiculo ao estoque e, se aplicavel, reabrir o lead) -- update generico
    // pularia isso e deixaria o estoque/lead dessincronizados da venda.
    if (entity === 'vendas' && action === 'update' && Object.prototype.hasOwnProperty.call(body.payload || {}, 'status')) {
      return json({ error: 'Use a acao de cancelar venda.' }, 400);
    }

    // Proposta so pode virar 'aceita' atraves de accept_proposta, porque essa
    // transicao tem efeito colateral obrigatorio (criar a Venda). Um UPDATE generico
    // com status='aceita' ficaria com a proposta aceita sem venda nenhuma registrada.
    if (entity === 'propostas' && action === 'update' && body.payload?.status === 'aceita') {
      return json({ error: 'Use a acao de aceitar proposta.' }, 400);
    }

    const id = typeof body.id === 'string' ? body.id : '';
    const filters = typeof body.filters === 'object' && body.filters ? body.filters : {};
    const orFilter = typeof body.or === 'string' ? body.or : undefined;
    const search = typeof body.search === 'string' ? body.search : '';
    const orderBy = ORDER_FIELD_MAP[String(body.orderBy || '')] || String(body.orderBy || config.orderBy);
    const orderDirection = body.ascending === true
      ? 'asc'
      : body.ascending === false
        ? 'desc'
        : String(config.orderDirection || 'asc');
    const limit = parseInteger(body.limit, 100, 1, 1000);
    const offset = parseInteger(body.offset, 0, 0, 1000000);
    const page = parseInteger(body.page, Math.floor(offset / limit) + 1, 1, 1000000);
    const effectiveOffset = body.page ? (page - 1) * limit : offset;

    if (action === 'get') {
      if (!id) return json({ error: 'ID obrigatorio.' }, 400);
      const row = await ensureEntityAccess(entity, id, access, collaborator);
      return json({ row });
    }

    if (action === 'list') {
      const directFilters = { ...filters };
      if (entity === 'atendimentos') {
        delete directFilters.empresa;
        delete directFilters.origem_id;
        delete directFilters.responsavel_id;
      }
      // veiculos_estoque: marca/modelo/chassi/placa/cor/km_max/preco_max sao tratados em
      // buildAdvancedFilters (join/operador proprios, ver comentario la) -- reservar aqui pra
      // buildSqlFilters nao tentar igualdade direta em "ve".marca (coluna que nao existe) ou
      // sobrescrever com semantica errada. Reservado so para esta entidade: veiculos_interesse
      // tem colunas reais "marca"/"modelo" que continuam filtrando por igualdade normalmente.
      const filterParts = buildSqlFilters(
        directFilters,
        1,
        baseAlias(entity) || undefined,
        entity === 'veiculos_estoque'
          ? ['marca', 'modelo', 'chassi', 'placa', 'cor', 'km_max', 'preco_max']
          : [],
      );
      const advancedParts = buildAdvancedFilters(entity, filters, filterParts.values.length + 1);
      const orPart = parseOrFilter(
        orFilter,
        filterParts.values.length + advancedParts.values.length + 1,
        baseAlias(entity) || undefined,
      );
      const searchPart = buildSearchFilter(
        entity,
        search,
        filterParts.values.length + advancedParts.values.length + orPart.values.length + 1,
      );
      const accessPart = buildAccessScope(
        entity,
        access,
        collaborator,
        filterParts.values.length + advancedParts.values.length + orPart.values.length + searchPart.values.length + 1,
      );
      const clauses = [
        ...filterParts.clauses,
        ...advancedParts.clauses,
        orPart.clause,
        searchPart.clause,
        accessPart.clause,
      ].filter(Boolean);
      const whereClause = clauses.length ? `where ${clauses.join(' and ')}` : '';
      const queryValues = [
        ...filterParts.values,
        ...advancedParts.values,
        ...orPart.values,
        ...searchPart.values,
        ...accessPart.values,
      ];
      // body.count === false pula a query de contagem -- usado pelo Kanban, que busca o
      // funil inteiro de uma vez e nao precisa do total (so da pagina, que nem existe ali).
      const wantCount = body.count !== false;
      const listPromise = sql.unsafe(
        `${buildListSelect(entity)} ${whereClause} order by ${scopedColumn(entity, orderBy)} ${orderDirection} limit ${limit} offset ${effectiveOffset};`,
        queryValues,
      );
      const countPromise = wantCount
        ? sql.unsafe(`${buildCountFrom(entity)} ${whereClause};`, queryValues)
        : Promise.resolve(null);
      const [rows, countRows] = await Promise.all([listPromise, countPromise]);
      const total = wantCount ? Number(countRows?.[0]?.crm_total_count) || 0 : null;
      return json({
        rows,
        count: total,
        page,
        pageSize: limit,
        offset: effectiveOffset,
      });
    }

    if (action === 'create') {
      const payload = applyCreateScope(entity, sanitizePayload(entity, body.payload || {}), access, collaborator, 'create');
      if (!Object.keys(payload).length) return json({ error: 'Payload vazio.' }, 400);
      validateContactFields(entity, payload);
      // So admin/gestor pode marcar uma proposta como teste -- mesma regra de
      // checklist_iniciar (servicos-oficina-api), so admin pode marcar na criacao.
      if (entity === 'propostas' && payload.eh_teste === true && !['admin', 'gestor'].includes(String(access?.nivel_acesso || ''))) {
        return json({ error: 'Apenas administradores e gestores podem marcar uma proposta como teste.' }, 403);
      }
      const entitiesWithoutCriadoPor = ['categorias_veiculo', 'origens_lead', 'marcas_veiculo', 'modelos_veiculo', 'versoes_veiculo', 'cores_veiculo', 'pipelines', 'etapas_pipeline', 'pipeline_automacoes', 'motivos_status', 'conversas_atendimento', 'mensagens_atendimento', 'notas_conversa'];
      if (collaborator?.id && !entitiesWithoutCriadoPor.includes(entity)) payload.criado_por = collaborator.id;
      await ensureLeadIdScope(entity, payload, access, collaborator);
      if (entity === 'mensagens_atendimento' && payload.conversa_id) {
        // Garante que o usuario tem acesso a conversa antes de deixar gravar uma
        // mensagem nela -- allowedFields nao impede um usuario mandar um conversa_id
        // de uma conversa que ele nao deveria enxergar.
        await ensureEntityAccess('conversas_atendimento', String(payload.conversa_id), access, collaborator);
      }
      if (entity === 'notas_conversa') {
        // Mesma validacao de mensagens_atendimento (acesso a conversa) + colaborador_id
        // sempre setado pelo servidor, nunca aceito do payload (mesmo espirito de criado_por).
        if (!payload.conversa_id) return json({ error: 'Conversa obrigatoria.' }, 400);
        await ensureEntityAccess('conversas_atendimento', String(payload.conversa_id), access, collaborator);
        if (collaborator?.id) payload.colaborador_id = collaborator.id;
      }
      if (entity === 'historico_atendimentos' && payload.lead_id) {
        await ensureLeadAccessLight(String(payload.lead_id), access, collaborator);
      }
      if (entity === 'historico_atendimentos' && !payload.lead_id && payload.cliente_id) {
        await ensureEntityAccess('clientes', String(payload.cliente_id), access, collaborator);
      }
      if (entity === 'clientes') {
        const { identidade, extensao } = splitClientePayload(payload);
        if (!identidade.nome || !identidade.telefone) {
          return json({ error: 'Nome e telefone sao obrigatorios.' }, 400);
        }
        const row = await withTransaction(sql, async (transaction) => {
          const insertIdentidade = buildInsertQuery('public', 'clientes', { ...identidade, origem_cadastro: 'crm_manual' });
          const identRows = await transaction.unsafe(insertIdentidade.text, insertIdentidade.values);
          const identRow = identRows[0];
          const insertExtensao = buildInsertQuery(CRM_SCHEMA, 'clientes_crm', { ...extensao, id: identRow.id });
          const extRows = await transaction.unsafe(insertExtensao.text, insertExtensao.values);
          return { ...extRows[0], ...identRow };
        });
        return json({ row });
      }
      const query = buildInsertQuery(config.schema ?? CRM_SCHEMA, config.table, payload);
      const rows = await sql.unsafe(query.text, query.values);
      return json({ row: rows[0] || null });
    }

    if (action === 'update') {
      if (entity === 'notas_conversa') {
        // Historico append-only, write-once (mesmo espirito de mensagens de chat) --
        // nao ha caso de uso de editar nota registrada.
        return json({ error: 'Nota de conversa nao pode ser editada.' }, 403);
      }
      if (!id) return json({ error: 'ID obrigatorio.' }, 400);
      const existingRow = await ensureEntityAccess(entity, id, access, collaborator);
      const payload = applyCreateScope(entity, sanitizePayload(entity, body.payload || {}), access, collaborator, 'update');
      if (!Object.keys(payload).length) return json({ error: 'Nenhum campo para atualizar.' }, 400);
      validateContactFields(entity, payload);
      await ensureLeadIdScope(entity, payload, access, collaborator);
      if (entity === 'clientes') {
        const { identidade, extensao } = splitClientePayload(payload);
        const { identidadeRow, extensaoRow } = await withTransaction(sql, async (transaction) => {
          let identidadeRow: Record<string, unknown> | null = null;
          let extensaoRow: Record<string, unknown> | null = null;
          if (Object.keys(identidade).length) {
            const q = buildUpdateQuery('public', 'clientes', id, identidade);
            const rows = await transaction.unsafe(q.text, q.values);
            identidadeRow = rows[0] || null;
          }
          if (Object.keys(extensao).length) {
            const q = buildUpdateQuery(CRM_SCHEMA, 'clientes_crm', id, extensao);
            const rows = await transaction.unsafe(q.text, q.values);
            extensaoRow = rows[0] || null;
          }
          return { identidadeRow, extensaoRow };
        });
        return json({ row: { ...existingRow, ...extensaoRow, ...identidadeRow } });
      }
      // Marcar como lida (botao "Marcar como lida" do card, ConversaListItem.jsx) so manda
      // nao_lida=false -- zera tambem o contador real de nao lidas junto, senao ele ficaria preso
      // no valor acumulado ate a proxima mensagem chegar (ver mensagens_nao_lidas_count).
      if (entity === 'conversas_atendimento' && payload.nao_lida === false) {
        payload.mensagens_nao_lidas_count = 0;
      }
      const query = buildUpdateQuery(config.schema ?? CRM_SCHEMA, config.table, id, payload);
      const rows = await sql.unsafe(query.text, query.values);
      const row = rows[0] || null;
      // Historico de troca de status de lead: gravado pelo trigger register_lead_change_history.

      return json({ row });
    }

    if (action === 'delete') {
      if (entity === 'notas_conversa') {
        return json({ error: 'Nota de conversa nao pode ser excluida.' }, 403);
      }
      if (!id) return json({ error: 'ID obrigatorio.' }, 400);
      await ensureEntityAccess(entity, id, access, collaborator);
      await sql.unsafe(`delete from ${config.schema ?? CRM_SCHEMA}.${config.table} where id = $1;`, [id]);
      return json({ success: true });
    }

    return json({ error: 'Acao invalida.' }, 400);
  } catch (error) {
    const status = getErrorStatus(error);
    if (status >= 500) {
      console.error('[crm-api] erro interno:', error);
    }
    return json({ error: mapDatabaseError(error) }, status);
  }
});
