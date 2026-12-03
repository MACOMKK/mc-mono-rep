import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { crmDataClient } from '@/api/crmDataClient';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Building2, Car, Phone, Tag, UserRound } from 'lucide-react';

import { findEtapaDoLead, isLeadAtivo, resultadoMotivoAplicaEm } from '@/lib/leadStatus';
import { usePipelineEtapas } from '@/hooks/usePipelineEtapas';
import MotivoStatusSelect from '@/components/leads/MotivoStatusSelect';
import { cn } from '@/lib/utils';

const PLANNED_ACTIVITY_STATUSES = new Set(['planejada']);

const RESULT_LABELS = {
  contato_realizado: 'Contato realizado',
  sem_resposta: 'Sem resposta',
  visita_agendada: 'Visita agendada',
  test_drive: 'Test-drive',
  proposta_enviada: 'Proposta enviada',
  venda_realizada: 'Venda realizada',
  lead_perdido: 'Lead perdido',
};

const STATUS_LABELS = {
  planejada: 'Planejada',
  concluida: 'Concluida',
  cancelada: 'Cancelada',
};

const STATUS_BADGE = {
  planejada: 'bg-blue-100 text-blue-700',
  concluida: 'bg-emerald-100 text-emerald-700',
  cancelada: 'bg-slate-200 text-slate-600',
};

const TIPO_LABELS = {
  ligacao: 'Ligacao',
  whatsapp: 'WhatsApp',
  email: 'E-mail',
  visita: 'Visita',
  test_drive: 'Test-drive',
  tarefa: 'Tarefa',
};

const FORMA_PAGAMENTO_OPTIONS = [
  { value: 'a_vista', label: 'A vista' },
  { value: 'financiamento', label: 'Financiamento' },
  { value: 'consorcio', label: 'Consorcio' },
  { value: 'troca', label: 'Troca' },
];

function Field({ label, children }) {
  return (
    <div className="space-y-1">
      <Label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

function ReadOnlyField({ label, value }) {
  if (!value) return null;
  return (
    <Field label={label}>
      <p className="text-sm">{value}</p>
    </Field>
  );
}

function leadToEvento(lead, base = {}) {
  if (!lead) return base;

  return {
    ...base,
    lead_id: lead.id,
    cliente_id: lead.cliente_id,
    cliente_nome: lead.nome,
    telefone: lead.telefone,
    empresa: lead.empresa,
    origem: lead.origem,
    modelo_interesse: lead.modelo_interesse,
  };
}

function createInitialData(evento, leads, initialLeadId) {
  if (evento) {
    const linkedLead = leads.find((lead) => lead.id === evento.lead_id)
      || leads.find((lead) => lead.telefone_normalizado && lead.telefone_normalizado === evento.telefone_normalizado);
    return leadToEvento(linkedLead, evento);
  }

  const firstLead = initialLeadId
    ? leads.find((lead) => lead.id === initialLeadId)
    : leads.find((lead) => isLeadAtivo(lead));

  return leadToEvento(firstLead, {
    lead_id: '',
    cliente_nome: '',
    telefone: '',
    titulo: '',
    status: 'planejada',
    tipo_evento: 'ligacao',
    origem: '',
    temperatura: 'morno',
    empresa: '',
    modelo_interesse: '',
    proximo_contato: '',
    horario_proximo_contato: '',
    observacoes: '',
    resultado: '',
    motivo_resultado: '',
    motivo_status_id: '',
    proxima_atividade: {
      titulo: '',
      tipo_evento: 'ligacao',
      proximo_contato: '',
      horario_proximo_contato: '',
    },
    venda: {
      veiculo_estoque_id: '',
      valor_final: '',
      forma_pagamento: 'a_vista',
      desconto_valor: '',
      vendedor_id: '',
    },
  });
}

export default function EventoForm({ open, onOpenChange, evento, leads = [], atendimentos = [], motivosStatus = [], initialLeadId, onSave, onDelete }) {
  const availableLeads = useMemo(() => {
    const hasOpenAttendance = (leadId) => atendimentos.some((atendimento) => (
      atendimento.lead_id === leadId &&
      atendimento.id !== evento?.id &&
      PLANNED_ACTIVITY_STATUSES.has(atendimento.status)
    ));

    if (evento?.lead_id) {
      return leads.filter((lead) => (
        lead.id === evento.lead_id ||
        (isLeadAtivo(lead) && !hasOpenAttendance(lead.id))
      ));
    }

    return leads.filter((lead) => isLeadAtivo(lead) && !hasOpenAttendance(lead.id));
  }, [atendimentos, evento?.id, evento?.lead_id, leads]);

  const [data, setData] = useState(() => createInitialData(evento, availableLeads.length ? availableLeads : leads, initialLeadId));
  const [confirmandoExclusao, setConfirmandoExclusao] = useState(false);
  const selectedLead = leads.find((lead) => lead.id === data.lead_id);
  const isClosed = ['concluida', 'cancelada'].includes(evento?.status);
  const closedContactDate = data.proximo_contato
    ? new Date(`${String(data.proximo_contato).slice(0, 10)}T00:00:00`)
    : null;
  const closedFormattedContactDate = closedContactDate && !Number.isNaN(closedContactDate.getTime())
    ? format(closedContactDate, 'dd/MM/yyyy')
    : null;
  const needsResult = data.status === 'concluida';
  const needsLossReason = needsResult && data.resultado === 'lead_perdido';
  const closesLead = needsResult && ['venda_realizada', 'lead_perdido'].includes(data.resultado);
  const needsNextActivity = needsResult && data.resultado && !closesLead && isLeadAtivo(selectedLead);
  const needsVenda = needsResult && data.resultado === 'venda_realizada';
  const needsScheduledDate = data.status === 'planejada';

  // Motivo exigido pelo resultado conforme a etapa atual do lead (espelha
  // prepare_activity_business_state / apply_activity_outcome).
  const { etapas, automacoes } = usePipelineEtapas({ pipelineId: selectedLead?.pipeline_id || undefined });
  const etapaAtualLead = findEtapaDoLead(etapas, selectedLead);
  const motivoAplicaEm = needsResult ? resultadoMotivoAplicaEm(data.resultado, etapaAtualLead, etapas, automacoes) : null;
  const needsMotivoStatus = Boolean(motivoAplicaEm);

  // Veiculo/vendedor so sao buscados quando realmente precisam (resultado venda_realizada) --
  // ver 20261202120000_crm_activity_venda_realizada_requires_venda.sql: concluir com esse
  // resultado agora exige criar a venda (veiculo, valor, forma de pagamento) na mesma chamada.
  const { data: veiculosEstoque = [] } = useQuery({
    queryKey: ['crm-evento-veiculos-estoque'],
    queryFn: () => crmDataClient.entities.VeiculoEstoque.list('-created_date'),
    enabled: needsVenda,
  });
  const { data: responsaveis = [] } = useQuery({
    queryKey: ['crm-evento-responsaveis'],
    queryFn: () => crmDataClient.entities.Responsavel.list(),
    enabled: needsVenda,
  });
  const { data: modelosVeiculo = [] } = useQuery({
    queryKey: ['crm-evento-modelos-veiculo'],
    queryFn: () => crmDataClient.entities.ModeloVeiculo.list('nome'),
    enabled: needsVenda,
  });
  const { data: marcasVeiculo = [] } = useQuery({
    queryKey: ['crm-evento-marcas-veiculo'],
    queryFn: () => crmDataClient.entities.MarcaVeiculo.list('nome'),
    enabled: needsVenda,
  });
  const modeloPorId = useMemo(() => Object.fromEntries(modelosVeiculo.map((modelo) => [modelo.id, modelo])), [modelosVeiculo]);
  const marcaNomePorId = useMemo(() => Object.fromEntries(marcasVeiculo.map((marca) => [marca.id, marca.nome])), [marcasVeiculo]);
  const veiculoLabel = (veiculo) => {
    const modelo = modeloPorId[veiculo.modelo_id];
    const marca = modelo ? marcaNomePorId[modelo.marca_id] : '';
    return [marca, modelo?.nome, veiculo.chassi].filter(Boolean).join(' ') || veiculo.id;
  };
  const veiculosDisponiveis = useMemo(
    () => veiculosEstoque.filter((veiculo) => (
      veiculo.id === data.venda?.veiculo_estoque_id
      || (['disponivel', 'reservado'].includes(veiculo.status) && veiculo.situacao !== 'imobilizado')
    )),
    [veiculosEstoque, data.venda?.veiculo_estoque_id],
  );

  const canSave = Boolean(
    data.lead_id
    && data.titulo
    && (!needsScheduledDate || data.proximo_contato)
    && (!needsResult || data.resultado)
    && (!needsLossReason || String(data.motivo_resultado || '').trim())
    && (!needsMotivoStatus || data.motivo_status_id)
    && (!needsNextActivity || (
      String(data.proxima_atividade?.titulo || '').trim()
      && data.proxima_atividade?.tipo_evento
      && data.proxima_atividade?.proximo_contato
    ))
    && (!needsVenda || (
      data.venda?.veiculo_estoque_id
      && data.venda?.valor_final
      && data.venda?.forma_pagamento
      && data.venda?.vendedor_id
    ))
  );

  const set = (field, value) => setData((current) => ({ ...current, [field]: value }));
  const setNextActivity = (field, value) => setData((current) => ({
    ...current,
    proxima_atividade: {
      ...(current.proxima_atividade || {}),
      [field]: value,
    },
  }));
  const setVenda = (field, value) => setData((current) => ({
    ...current,
    venda: {
      ...(current.venda || {}),
      [field]: value,
    },
  }));

  function selectLead(leadId) {
    const lead = leads.find((item) => item.id === leadId);
    setData((current) => leadToEvento(lead, current));
  }

  function setStatus(status) {
    setData((current) => ({
      ...current,
      status,
      resultado: status === 'concluida' ? current.resultado : '',
      motivo_resultado: status === 'concluida' ? current.motivo_resultado : '',
      motivo_status_id: status === 'concluida' ? current.motivo_status_id : '',
    }));
  }

  function setResultado(resultado) {
    // Troca de resultado sempre limpa o motivo: cada resultado usa um tipo de motivo diferente.
    setData((current) => ({
      ...current,
      resultado,
      motivo_status_id: resultado === current.resultado ? current.motivo_status_id : '',
      venda: resultado === 'venda_realizada'
        ? { ...(current.venda || {}), vendedor_id: current.venda?.vendedor_id || selectedLead?.responsavel_id || '' }
        : current.venda,
    }));
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto rounded-none p-0 gap-0">
        <DialogHeader className="bg-[#1a1a1a] px-6 py-4">
          <DialogTitle className="text-sm font-black uppercase tracking-widest text-white">
            {isClosed ? 'Atividade encerrada' : evento ? 'Editar Atividade' : 'Nova Atividade'}
          </DialogTitle>
        </DialogHeader>
        {isClosed ? (
          <div className="space-y-4 p-6">
            <div className="flex items-center gap-2">
              <span className={cn('rounded-sm px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider', STATUS_BADGE[evento.status] || 'bg-muted text-muted-foreground')}>
                {STATUS_LABELS[evento.status] || evento.status}
              </span>
            </div>
            <p className="border border-dashed bg-slate-50 px-3 py-2 text-xs text-muted-foreground">
              Atividade encerrada nao pode ser editada. Ela ja gerou os efeitos (e, se aplicavel, a
              proxima atividade) no momento em que foi concluida/cancelada.
            </p>
            <ReadOnlyField label="Lead vinculado" value={data.cliente_nome} />
            <div className="grid grid-cols-2 gap-4">
              <ReadOnlyField label="Titulo do atendimento" value={data.titulo} />
              <ReadOnlyField label="Tipo de atividade" value={TIPO_LABELS[data.tipo_evento] || data.tipo_evento} />
              <ReadOnlyField label="Data da atividade" value={closedFormattedContactDate} />
              <ReadOnlyField label="Resultado" value={RESULT_LABELS[data.resultado] || data.resultado} />
            </div>
            <ReadOnlyField label="Motivo da perda" value={data.motivo_resultado} />
            <ReadOnlyField label="Observacoes" value={data.observacoes} />
            <div className="flex justify-end border-t pt-2">
              <Button type="button" className="rounded-none text-xs font-bold uppercase tracking-wider" onClick={() => onOpenChange(false)}>
                Fechar
              </Button>
            </div>
          </div>
        ) : (
        <form onSubmit={(event) => { event.preventDefault(); if (canSave) onSave(data); }} className="space-y-4 p-6">
          <Field label="Lead vinculado *">
            {availableLeads.length > 0 ? (
              <Select value={data.lead_id} onValueChange={selectLead} disabled={Boolean(evento) || Boolean(initialLeadId)}>
                <SelectTrigger className="h-9 rounded-none text-sm"><SelectValue placeholder="Selecione um lead" /></SelectTrigger>
                <SelectContent className="rounded-none">
                  {availableLeads.map((lead) => (
                    <SelectItem key={lead.id} value={lead.id}>
                      {lead.nome} - {lead.modelo_interesse || 'Modelo nao informado'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="border border-dashed bg-slate-50 px-3 py-4 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                Nao ha lead ativo sem atividade planejada.
              </div>
            )}
          </Field>

          {selectedLead ? (
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 text-xs">
              <span className="flex min-w-0 items-center gap-2 font-semibold"><UserRound className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{selectedLead.nome}</span></span>
              <span className="flex min-w-0 items-center gap-2 text-muted-foreground"><Phone className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{selectedLead.telefone}</span></span>
              <span className="flex min-w-0 items-center gap-2 text-muted-foreground"><Car className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{selectedLead.modelo_interesse || 'Modelo nao informado'}</span></span>
              <span className="flex min-w-0 items-center gap-2 text-muted-foreground"><Tag className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{selectedLead.origem || 'Sem origem'}</span></span>
              <span className="col-span-2 flex min-w-0 items-center gap-2 text-muted-foreground"><Building2 className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{selectedLead.empresa}</span></span>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <Field label="Titulo do atendimento *">
                <Input required value={data.titulo} onChange={(event) => set('titulo', event.target.value)} className="h-9 rounded-none text-sm" />
              </Field>
            </div>
            <Field label="Status">
              <Select value={data.status} onValueChange={setStatus} disabled={isClosed}>
                <SelectTrigger className="h-9 rounded-none text-sm"><SelectValue /></SelectTrigger>
                <SelectContent className="rounded-none">
                  <SelectItem value="planejada">Planejada</SelectItem>
                  <SelectItem value="concluida">Concluida</SelectItem>
                  <SelectItem value="cancelada">Cancelada</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Tipo de atividade">
              <Select value={data.tipo_evento} onValueChange={(value) => set('tipo_evento', value)}>
                <SelectTrigger className="h-9 rounded-none text-sm"><SelectValue /></SelectTrigger>
                <SelectContent className="rounded-none">
                  <SelectItem value="ligacao">Ligacao</SelectItem>
                  <SelectItem value="whatsapp">WhatsApp</SelectItem>
                  <SelectItem value="email">E-mail</SelectItem>
                  <SelectItem value="visita">Visita</SelectItem>
                  <SelectItem value="test_drive">Test-drive</SelectItem>
                  <SelectItem value="tarefa">Tarefa</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={needsScheduledDate ? 'Data da atividade *' : 'Data da atividade'}>
              <Input required={needsScheduledDate} type="date" value={data.proximo_contato} onChange={(event) => set('proximo_contato', event.target.value)} className="h-9 rounded-none text-sm" />
            </Field>
            {data.tipo_evento === 'ligacao' ? (
              <Field label="Horario da ligacao">
                <Input
                  type="time"
                  value={data.horario_proximo_contato || ''}
                  onChange={(event) => set('horario_proximo_contato', event.target.value)}
                  className="h-9 rounded-none text-sm"
                />
              </Field>
            ) : null}
            {needsResult ? (
              <div className="col-span-2">
                <Field label="Resultado *">
                  <Select value={data.resultado || ''} onValueChange={setResultado} disabled={isClosed}>
                    <SelectTrigger className="h-9 rounded-none text-sm"><SelectValue placeholder="Selecione o resultado" /></SelectTrigger>
                    <SelectContent className="rounded-none">
                      <SelectItem value="contato_realizado">Contato realizado</SelectItem>
                      <SelectItem value="sem_resposta">Sem resposta</SelectItem>
                      <SelectItem value="visita_agendada">Visita agendada</SelectItem>
                      <SelectItem value="test_drive">Test-drive</SelectItem>
                      <SelectItem value="proposta_enviada">Proposta enviada</SelectItem>
                      <SelectItem value="venda_realizada">Venda realizada</SelectItem>
                      <SelectItem value="lead_perdido">Lead perdido</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
            ) : null}
            {needsLossReason ? (
              <div className="col-span-2">
                <Field label="Motivo da perda *">
                  <Textarea
                    required
                    value={data.motivo_resultado || ''}
                    onChange={(event) => set('motivo_resultado', event.target.value)}
                    disabled={isClosed}
                    className="resize-none rounded-none text-sm"
                    rows={2}
                  />
                </Field>
              </div>
            ) : null}
            {needsMotivoStatus ? (
              <div className="col-span-2">
                <Field label="Motivo *">
                  <MotivoStatusSelect
                    aplicaEm={motivoAplicaEm}
                    value={data.motivo_status_id || ''}
                    onChange={(value) => set('motivo_status_id', value)}
                    motivosStatus={motivosStatus}
                    disabled={isClosed}
                  />
                </Field>
              </div>
            ) : null}
            {needsNextActivity ? (
              <div className="col-span-2 border border-amber-200 bg-amber-50 p-4">
                <p className="mb-3 text-[10px] font-black uppercase tracking-widest text-amber-700">
                  Proxima atividade obrigatoria
                </p>
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <Field label="Titulo da proxima atividade *">
                      <Input
                        required
                        value={data.proxima_atividade?.titulo || ''}
                        onChange={(event) => setNextActivity('titulo', event.target.value)}
                        className="h-9 rounded-none bg-white text-sm"
                      />
                    </Field>
                  </div>
                  <Field label="Acao *">
                    <Select
                      value={data.proxima_atividade?.tipo_evento || 'ligacao'}
                      onValueChange={(value) => setNextActivity('tipo_evento', value)}
                    >
                      <SelectTrigger className="h-9 rounded-none bg-white text-sm"><SelectValue /></SelectTrigger>
                      <SelectContent className="rounded-none">
                        <SelectItem value="ligacao">Ligacao</SelectItem>
                        <SelectItem value="whatsapp">WhatsApp</SelectItem>
                        <SelectItem value="email">E-mail</SelectItem>
                        <SelectItem value="visita">Visita</SelectItem>
                        <SelectItem value="test_drive">Test-drive</SelectItem>
                        <SelectItem value="tarefa">Tarefa</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Data *">
                    <Input
                      required
                      type="date"
                      value={data.proxima_atividade?.proximo_contato || ''}
                      onChange={(event) => setNextActivity('proximo_contato', event.target.value)}
                      className="h-9 rounded-none bg-white text-sm"
                    />
                  </Field>
                  {data.proxima_atividade?.tipo_evento === 'ligacao' ? (
                    <Field label="Horario da ligacao">
                      <Input
                        type="time"
                        value={data.proxima_atividade?.horario_proximo_contato || ''}
                        onChange={(event) => setNextActivity('horario_proximo_contato', event.target.value)}
                        className="h-9 rounded-none bg-white text-sm"
                      />
                    </Field>
                  ) : null}
                </div>
              </div>
            ) : null}
            {needsVenda ? (
              <div className="col-span-2 border bg-slate-50 p-4">
                <p className="mb-3 text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                  Dados da venda
                </p>
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <Field label="Veiculo do estoque *">
                      <Select
                        value={data.venda?.veiculo_estoque_id || ''}
                        onValueChange={(value) => setVenda('veiculo_estoque_id', value)}
                      >
                        <SelectTrigger className="h-9 rounded-none bg-white text-sm"><SelectValue placeholder="Selecione o veiculo vendido" /></SelectTrigger>
                        <SelectContent className="rounded-none">
                          {veiculosDisponiveis.map((veiculo) => (
                            <SelectItem key={veiculo.id} value={veiculo.id}>
                              {veiculoLabel(veiculo)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {veiculosDisponiveis.length === 0 ? (
                        <p className="text-xs text-muted-foreground">Nenhum veiculo disponivel no estoque no momento.</p>
                      ) : null}
                    </Field>
                  </div>
                  <Field label="Valor final *">
                    <Input
                      required
                      type="number" min="0" step="0.01"
                      value={data.venda?.valor_final || ''}
                      onChange={(event) => setVenda('valor_final', event.target.value)}
                      className="h-9 rounded-none bg-white text-sm"
                    />
                  </Field>
                  <Field label="Desconto">
                    <Input
                      type="number" min="0" step="0.01"
                      value={data.venda?.desconto_valor || ''}
                      onChange={(event) => setVenda('desconto_valor', event.target.value)}
                      className="h-9 rounded-none bg-white text-sm"
                    />
                  </Field>
                  <Field label="Forma de pagamento *">
                    <Select
                      value={data.venda?.forma_pagamento || 'a_vista'}
                      onValueChange={(value) => setVenda('forma_pagamento', value)}
                    >
                      <SelectTrigger className="h-9 rounded-none bg-white text-sm"><SelectValue /></SelectTrigger>
                      <SelectContent className="rounded-none">
                        {FORMA_PAGAMENTO_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Vendedor *">
                    <Select
                      value={data.venda?.vendedor_id || ''}
                      onValueChange={(value) => setVenda('vendedor_id', value)}
                    >
                      <SelectTrigger className="h-9 rounded-none bg-white text-sm"><SelectValue placeholder="Selecione" /></SelectTrigger>
                      <SelectContent className="rounded-none">
                        {responsaveis.map((responsavel) => (
                          <SelectItem key={responsavel.id} value={responsavel.id}>{responsavel.nome}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              </div>
            ) : null}
            <div className="col-span-2">
              <Field label="Observacoes">
                <Textarea value={data.observacoes} onChange={(event) => set('observacoes', event.target.value)} className="resize-none rounded-none text-sm" rows={3} />
              </Field>
            </div>
          </div>
          <div className="flex justify-between border-t pt-2">
            {evento && onDelete ? (
              <Button
                type="button"
                variant="destructive"
                className="rounded-none text-xs font-bold uppercase tracking-wider"
                onClick={() => setConfirmandoExclusao(true)}
              >
                Excluir
              </Button>
            ) : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="rounded-none text-xs font-bold uppercase tracking-wider" onClick={() => onOpenChange(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={!canSave} className="rounded-none bg-primary text-xs font-bold uppercase tracking-wider hover:bg-primary/90">
                Salvar
              </Button>
            </div>
          </div>
        </form>
        )}
      </DialogContent>
    </Dialog>

    <AlertDialog open={confirmandoExclusao} onOpenChange={setConfirmandoExclusao}>
      <AlertDialogContent className="rounded-none">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-sm font-black uppercase tracking-widest">Excluir atividade</AlertDialogTitle>
          <AlertDialogDescription>
            Tem certeza que deseja excluir esta atividade? Essa acao nao pode ser desfeita.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="rounded-none text-xs font-bold uppercase tracking-wider">Cancelar</AlertDialogCancel>
          <AlertDialogAction
            className="rounded-none bg-red-600 text-xs font-bold uppercase tracking-wider hover:bg-red-700"
            onClick={() => {
              setConfirmandoExclusao(false);
              onDelete(evento.id);
            }}
          >
            Excluir
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}
