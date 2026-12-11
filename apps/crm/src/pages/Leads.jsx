import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { crmDataClient } from '@/api/crmDataClient';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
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
import { Plus, LayoutGrid, List, Search, RotateCcw } from 'lucide-react';
import LeadForm from '@/components/leads/LeadForm';
import MotivoStatusSelect from '@/components/leads/MotivoStatusSelect';
import LeadViewer from '@/components/leads/LeadViewer';
import LeadsKanban from '@/components/leads/LeadsKanban';
import EventoForm from '@/components/eventos/EventoForm';
import ListPagination from '@/components/ListPagination';
import { useEmpresa } from '@/context/EmpresaContext';
import { useAuth } from '@/lib/AuthContext';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/use-toast';
import {
  canSubmitLeadPipelineMove,
  etapaMotivoAplicaEm,
  findEtapaDoLead,
  getEtapaVisual,
  getLeadEtapaLabel,
  resolveEtapaInicialSugerida,
  resolveLeadDragAction,
} from '@/lib/leadStatus';
import { usePipelineEtapas } from '@/hooks/usePipelineEtapas';
import { useLeadsCatalogos } from '@/hooks/useLeadsCatalogos';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';

const SLA_STYLES = {
  atrasado: 'bg-red-100 text-red-700',
  alerta: 'bg-amber-100 text-amber-700',
  no_prazo: 'bg-blue-100 text-blue-700',
  concluido: 'bg-green-100 text-green-700',
};

const SLA_LABELS = {
  atrasado: '1o contato atrasado',
  alerta: '1o contato perto',
  no_prazo: '1o contato no prazo',
  concluido: '1o contato realizado',
};

const formatDateTime = (value) => value
  ? new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
  : '-';

const createTempId = () => `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const formatVehicleLabel = (vehicle, fallback = '') => {
  vehicle = vehicle || {};
  const label = [
    vehicle.marca,
    vehicle.modelo,
    vehicle.versao,
    vehicle.ano,
  ].filter(Boolean).join(' ');
  return label || fallback;
};

export default function Leads() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canConfigure = user?.role === 'admin' || user?.role === 'manager';
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [viewingLead, setViewingLead] = useState(null);
  const [leadParaExcluirTeste, setLeadParaExcluirTeste] = useState(null);
  const [activityFormOpen, setActivityFormOpen] = useState(false);
  const [editingActivity, setEditingActivity] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null); // { lead, etapa }
  const [statusMotivoId, setStatusMotivoId] = useState('');
  const [statusFiltro, setStatusFiltro] = useState('todos'); // 'todos' ou id da etapa
  const PIPELINE_ID_STORAGE_KEY = 'crm:leads-pipeline-id';
  const [pipelineId, setPipelineId] = useState(() => {
    try { return window.localStorage.getItem(PIPELINE_ID_STORAGE_KEY) || null; } catch { return null; }
  });
  const { pipeline, pipelines, etapas, etapasAtivas, leadsContagem } = usePipelineEtapas({ pipelineId: pipelineId || undefined });
  const contagemPorPipeline = useMemo(() => {
    const mapa = {};
    leadsContagem.forEach((item) => { mapa[item.pipeline_id] = Number(item.total) || 0; });
    return mapa;
  }, [leadsContagem]);
  // Id persistido pode ter ficado orfao (pipeline excluido/inativado depois de salvo) --
  // usePipelineEtapas so cai no fallback padrao/ativo quando pipelineId e falsy, entao sem isso
  // o Kanban ficaria em branco silenciosamente com um id que nao existe mais na lista.
  useEffect(() => {
    if (!pipelineId || pipelines.length === 0) return;
    if (pipelines.some((item) => item.id === pipelineId)) return;
    setPipelineId(null);
    try { window.localStorage.removeItem(PIPELINE_ID_STORAGE_KEY); } catch {}
  }, [pipelineId, pipelines]);
  const [pipelineMoveTarget, setPipelineMoveTarget] = useState(null); // lead sendo movido de pipeline
  const [movePipelineId, setMovePipelineId] = useState('');
  const [moveEtapaId, setMoveEtapaId] = useState('');
  const [moveMotivoId, setMoveMotivoId] = useState('');
  const {
    pipeline: movePipeline,
    etapasAtivas: moveEtapasAtivas,
  } = usePipelineEtapas({ pipelineId: movePipelineId || undefined, enabled: Boolean(movePipelineId) });
  const moveEtapasEmAndamento = useMemo(
    () => moveEtapasAtivas.filter((item) => item.tipo === 'em_andamento'),
    [moveEtapasAtivas],
  );
  useEffect(() => {
    if (!movePipelineId || moveEtapasEmAndamento.length === 0) return;
    const sugestao = resolveEtapaInicialSugerida(moveEtapasEmAndamento, movePipeline?.etapa_inicial_id);
    setMoveEtapaId(sugestao?.id || '');
  }, [movePipelineId, movePipeline, moveEtapasEmAndamento]);
  const [viewMode, setViewMode] = useState('kanban');
  const [busca, setBusca] = useState('');
  const buscaDebounced = useDebouncedValue(busca);
  const [responsavelFiltro, setResponsavelFiltro] = useState('todos');
  const [origemFiltro, setOrigemFiltro] = useState('todas');
  const [slaFiltro, setSlaFiltro] = useState('todos');
  const [periodoInicio, setPeriodoInicio] = useState('');
  const [periodoFim, setPeriodoFim] = useState('');
  const { empresa } = useEmpresa();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const filters = useMemo(() => ({
    ...(pipeline?.id ? { pipeline_id: pipeline.id } : {}),
    ...(empresa !== 'Todas' ? { empresa } : {}),
    ...(statusFiltro !== 'todos' ? { etapa_id: statusFiltro } : {}),
    ...(responsavelFiltro !== 'todos' && responsavelFiltro !== 'sem_responsavel' ? { responsavel_id: responsavelFiltro } : {}),
    ...(responsavelFiltro === 'sem_responsavel' ? { responsavel_id: '__NULL__' } : {}),
    ...(origemFiltro !== 'todas' ? { origem_id: origemFiltro } : {}),
    ...(slaFiltro !== 'todos' ? { sla_status: slaFiltro } : {}),
    ...(periodoInicio ? { created_from: `${periodoInicio}T00:00:00` } : {}),
    ...(periodoFim ? { created_to: `${periodoFim}T23:59:59.999` } : {}),
  }), [empresa, origemFiltro, periodoFim, periodoInicio, pipeline?.id, responsavelFiltro, slaFiltro, statusFiltro]);

  const leadsQueryKey = ['leads', { filters, busca: buscaDebounced, page, pageSize }];

  useEffect(() => {
    setPage(1);
  }, [buscaDebounced, empresa, origemFiltro, periodoFim, periodoInicio, pipeline?.id, responsavelFiltro, slaFiltro, statusFiltro]);

  useEffect(() => {
    setStatusFiltro('todos');
  }, [pipeline?.id]);

  const kanbanAtivo = viewMode === 'kanban';
  // pipeline vem de usePipelineEtapas, que por sua vez depende de uma query propria
  // (crm-pipelines) -- so resolve depois do mount. filters inclui pipeline_id so quando
  // pipeline.id existe, entao sem esse gate as duas queries de leads abaixo (tabela e kanban,
  // as mais pesadas da tela) disparavam de imediato com filters={} (sem pipeline_id) e
  // disparavam de novo, do zero, no instante em que pipeline.id chegava -- dobrando o fetch
  // mais caro da pagina. Medido via Playwright (2026-10-22): esse ciclo duplicado era a maior
  // causa da lentidao percebida na abertura da tela de Leads.
  const pipelineResolvido = Boolean(pipeline?.id);

  const { data: leadsPage = { rows: [], count: 0, page: 1, pageSize }, isFetching, isError, error: leadsError } = useQuery({
    queryKey: leadsQueryKey,
    enabled: !kanbanAtivo && pipelineResolvido,
    queryFn: () => crmDataClient.entities.Lead.listPage({
      orderBy: '-created_date',
      page,
      limit: pageSize,
      filters,
      search: buscaDebounced,
    }),
  });
  const leads = leadsPage.rows;
  const totalPages = Math.max(1, Math.ceil((leadsPage.count || 0) / pageSize));

  const KANBAN_LEADS_CAP = 500;
  // Kanban precisa do funil inteiro (nao so a pagina de 50 da tabela), senao leads antigos em
  // etapas avancadas somem sem aviso. count: false evita pagar a contagem num fetch em massa
  // (item 2 do plano de performance). Pede cap+1 pra saber se truncou sem precisar de um
  // segundo roundtrip so pra contar.
  const leadsKanbanQueryKey = ['leads-kanban', { filters, busca: buscaDebounced }];
  const { data: leadsKanbanRows = [] } = useQuery({
    queryKey: leadsKanbanQueryKey,
    enabled: kanbanAtivo && pipelineResolvido,
    queryFn: () => crmDataClient.entities.Lead.listPage({
      orderBy: '-created_date',
      limit: KANBAN_LEADS_CAP + 1,
      filters,
      search: buscaDebounced,
      count: false,
    }).then((result) => result.rows || []),
  });
  // Nivel 1 da auditoria (2026-10-20): .slice() cria array novo a cada render mesmo quando
  // leadsKanbanRows nao mudou -- sem useMemo, quebra a memoizacao de LeadsKanban/LeadCard
  // (React.memo compara por referencia) a cada tecla digitada na busca, antes do debounce
  // sequer disparar a query.
  const leadsKanban = useMemo(() => leadsKanbanRows.slice(0, KANBAN_LEADS_CAP), [leadsKanbanRows]);
  const leadsKanbanTruncado = leadsKanbanRows.length > KANBAN_LEADS_CAP;
  const { data: atividadesPlanejadas = [] } = useQuery({
    queryKey: ['atividade-planejadas-kanban', { empresa }],
    enabled: kanbanAtivo,
    queryFn: () => crmDataClient.entities.Atividade.listPage({
      limit: 500,
      filters: { ...(empresa !== 'Todas' ? { empresa } : {}), status: 'planejada' },
    }).then((result) => result.rows || []),
  });
  const leadsComAtividadePendente = useMemo(
    () => new Set(atividadesPlanejadas.map((atividade) => atividade.lead_id).filter(Boolean)),
    [atividadesPlanejadas]
  );

  // viewingLead e um snapshot tirado no clique (useState) -- sem isso, o modal aberto nao reflete
  // edicoes/trocas de etapa feitas por outro usuario via Realtime (o cache de ['leads']/
  // ['leads-kanban'] e atualizado, mas o snapshot em estado local nao). Reconcilia com a versao
  // mais recente presente em qualquer uma das duas listas cacheadas antes de repassar pro viewer.
  const viewingLeadAtual = useMemo(() => {
    if (!viewingLead) return null;
    const daTabela = leadsPage.rows?.find((item) => item.id === viewingLead.id);
    const doKanban = leadsKanbanRows?.find((item) => item.id === viewingLead.id);
    return daTabela || doKanban || viewingLead;
  }, [viewingLead, leadsPage.rows, leadsKanbanRows]);

  const saveMutation = useMutation({
    mutationFn: ({ id, data }) => id
      ? crmDataClient.entities.Lead.update(id, data)
      : crmDataClient.entities.Lead.create(data),
    onMutate: async ({ id, data }) => {
      await queryClient.cancelQueries({ queryKey: ['leads'] });
      const previousLeads = queryClient.getQueryData(leadsQueryKey);
      const now = new Date().toISOString();
      const tempId = createTempId();
      const selectedResponsavel = responsaveis.find((item) => item.id === data.responsavel_id) || null;
      const optimisticData = {
        ...data,
        modelo_interesse: formatVehicleLabel(data.veiculo_interesse, data.modelo_interesse),
        responsavel: selectedResponsavel,
        responsavel_nome: selectedResponsavel?.nome || '',
      };

      queryClient.setQueryData(leadsQueryKey, (currentPage = leadsPage) => {
        const current = currentPage.rows || [];
        const nextRows = id
          ? current.map((lead) => (
              lead.id === id
                ? { ...lead, ...optimisticData, updated_date: now }
                : lead
            ))
          : [
              {
                id: tempId,
                created_date: now,
                updated_date: now,
                empresa: data.empresa || 'Macom Ananindeua',
                ...optimisticData,
              },
              ...current,
            ];

        return {
          ...currentPage,
          rows: nextRows,
          count: id ? currentPage.count : (currentPage.count || 0) + 1,
        };
      });

      return { previousLeads, tempId, id };
    },
    onSuccess: (saved, variables, context) => {
      setFormOpen(false);
      setEditing(null);
      const selectedResponsavel = responsaveis.find((item) => item.id === variables.data.responsavel_id) || null;
      const hydratedSaved = saved
        ? {
            ...saved,
            responsavel: selectedResponsavel || saved.responsavel,
            responsavel_nome: selectedResponsavel?.nome || saved.responsavel_nome || '',
          }
        : saved;
      queryClient.setQueryData(leadsQueryKey, (currentPage = leadsPage) => {
        const current = currentPage.rows || [];
        if (!hydratedSaved) return currentPage;
        const rows = context?.tempId
          ? current.map((lead) => lead.id === context.tempId ? hydratedSaved : lead)
          : current.map((lead) => lead.id === hydratedSaved.id ? hydratedSaved : lead);

        return { ...currentPage, rows };
      });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-kanban'] });
      queryClient.invalidateQueries({ queryKey: ['clientes'] });
      if (saved?.id) {
        queryClient.invalidateQueries({ queryKey: ['lead-historico', saved.id] });
      }
      toast({
        title: context?.id ? 'Lead atualizado' : 'Lead criado',
        description: context?.id
          ? 'As informacoes do lead foram salvas.'
          : 'O lead foi cadastrado na central.',
        variant: 'success',
      });
    },
    onError: (error, _data, context) => {
      if (context?.previousLeads) {
        queryClient.setQueryData(leadsQueryKey, context.previousLeads);
      }
      toast({
        title: 'Nao foi possivel salvar o lead',
        description: error.message || 'Revise os dados informados.',
        variant: 'destructive',
      });
    },
  });

  const excluirTesteMutation = useMutation({
    mutationFn: (id) => crmDataClient.entities.Lead.excluirTeste(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['leads'] });
      await queryClient.invalidateQueries({ queryKey: ['leads-kanban'] });
      setViewingLead(null);
      toast({ title: 'Lead de teste excluido', variant: 'success' });
    },
    onError: (error) => toast({
      title: 'Nao foi possivel excluir o lead',
      description: error.message || 'Tente novamente.',
      variant: 'destructive',
    }),
  });

  const autoSaveMutation = useMutation({
    mutationFn: ({ id, data }) => crmDataClient.entities.Lead.update(id, data),
    onSuccess: (saved) => {
      if (!saved) return;
      queryClient.setQueryData(leadsQueryKey, (currentPage = leadsPage) => ({
        ...currentPage,
        rows: (currentPage.rows || []).map((lead) => (lead.id === saved.id ? saved : lead)),
      }));
    },
    onError: (error) => {
      toast({
        title: 'Nao foi possivel salvar automaticamente',
        description: error.message || 'Tente novamente.',
        variant: 'destructive',
      });
    },
  });

  // responsaveis/origensLead/motivosStatus vem do mesmo combo de useLeadsCatalogos consumido
  // acima por usePipelineEtapas (mesma queryKey crm-leads-catalogos) -- React Query faz dedupe,
  // entao isso nao dispara uma chamada de rede extra.
  const { responsaveis, origensLead, motivosStatus } = useLeadsCatalogos();

  const { data: activityFormAtendimentos = [] } = useQuery({
    queryKey: ['lead-atividades-planejadas', viewingLead?.id],
    enabled: activityFormOpen && Boolean(viewingLead?.id),
    queryFn: () => crmDataClient.entities.Atividade.listPage({
      limit: 20,
      filters: { lead_id: viewingLead.id, status: 'planejada' },
    }).then((result) => result.rows || []),
  });

  const invalidateActivityQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['lead-atividades', viewingLead?.id] });
    queryClient.invalidateQueries({ queryKey: ['lead-atividades-planejadas', viewingLead?.id] });
    queryClient.invalidateQueries({ queryKey: ['leads'] });
    queryClient.invalidateQueries({ queryKey: ['leads-kanban'] });
    queryClient.invalidateQueries({ queryKey: ['eventos'] });
    queryClient.invalidateQueries({ queryKey: ['eventos-contadores'] });
    queryClient.invalidateQueries({ queryKey: ['crm-atividades-atrasadas'] });
  };

  const saveActivityMutation = useMutation({
    mutationFn: ({ id, data }) => (id
      ? crmDataClient.entities.Atividade.update(id, data)
      : crmDataClient.entities.Atividade.create(data)),
    onMutate: () => {
      setActivityFormOpen(false);
      setEditingActivity(null);
    },
    onSuccess: (_result, variables) => {
      invalidateActivityQueries();
      toast({
        title: variables.id ? 'Atividade atualizada' : 'Atividade criada',
        description: variables.id ? 'As alteracoes foram salvas.' : 'A atividade foi registrada para o lead.',
        variant: 'success',
      });
    },
    onError: (error) => {
      toast({
        title: 'Nao foi possivel salvar a atividade',
        description: error.message || 'Revise os dados informados.',
        variant: 'destructive',
      });
    },
  });

  const deleteActivityMutation = useMutation({
    mutationFn: (id) => crmDataClient.entities.Atividade.delete(id),
    onSuccess: () => {
      invalidateActivityQueries();
      setActivityFormOpen(false);
      setEditingActivity(null);
      toast({ title: 'Atividade excluida', variant: 'success' });
    },
    onError: (error) => {
      toast({
        title: 'Nao foi possivel excluir a atividade',
        description: error.message || 'Tente novamente.',
        variant: 'destructive',
      });
    },
  });

  const editingId = editing?.id || '';
  const { data: historicoPage = { rows: [] } } = useQuery({
    queryKey: ['lead-historico', editingId],
    enabled: Boolean(editingId),
    queryFn: () => crmDataClient.entities.HistoricoAtendimento.listPage({
      orderBy: '-created_date',
      limit: 200,
      filters: { lead_id: editingId },
    }),
  });
  const historico = historicoPage.rows || [];

  const getLeadHistoricoQueryKey = (leadId = editingId) => ['lead-historico', leadId || editingId];

  const updateHistoricoCache = (queryKey, updater) => {
    queryClient.setQueryData(queryKey, (current = { rows: [], count: 0 }) => {
      const rows = Array.isArray(current) ? current : (current.rows || []);
      const nextRows = updater(rows);

      if (Array.isArray(current)) {
        return nextRows;
      }

      return {
        ...current,
        rows: nextRows,
        count: nextRows.length,
      };
    });
  };

  const replaceHistoricoItem = (queryKey, tempId, saved) => {
    if (!saved) return;
    updateHistoricoCache(queryKey, (rows) => rows.map((item) => item.id === tempId ? saved : item));
  };

  const updateStatusMutation = useMutation({
    mutationFn: ({ id, etapa, ...extra }) => crmDataClient.entities.Lead.update(id, { etapa_id: etapa.id, etapa, ...extra }),
    onMutate: async ({ id, etapa }) => {
      await queryClient.cancelQueries({ queryKey: ['leads'] });
      const previousLeads = queryClient.getQueryData(leadsQueryKey);
      const previousLeadsKanban = queryClient.getQueryData(leadsKanbanQueryKey);
      const applyEtapa = (lead) => (lead.id === id
        ? { ...lead, etapa_id: etapa.id, etapa_tipo: etapa.tipo }
        : lead);

      queryClient.setQueryData(leadsQueryKey, (currentPage = leadsPage) => ({
        ...currentPage,
        rows: (currentPage.rows || []).map(applyEtapa),
      }));
      // O drag-and-drop acontece na view Kanban, que desde o item 3 do plano de performance
      // busca o funil inteiro numa query propria (leads-kanban) -- precisa do mesmo update
      // otimista, senao o card volta pra coluna antiga ate o invalidate/refetch.
      queryClient.setQueryData(leadsKanbanQueryKey, (currentRows = []) => currentRows.map(applyEtapa));

      setStatusTarget(null);
      setStatusMotivoId('');

      return { previousLeads, previousLeadsKanban };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-kanban'] });
      queryClient.invalidateQueries({ queryKey: ['clientes'] });
      queryClient.invalidateQueries({ queryKey: ['lead-historico', editingId] });
    },
    onError: (error, _variables, context) => {
      if (context?.previousLeads) {
        queryClient.setQueryData(leadsQueryKey, context.previousLeads);
      }
      if (context?.previousLeadsKanban) {
        queryClient.setQueryData(leadsKanbanQueryKey, context.previousLeadsKanban);
      }

      toast({
        title: 'Nao foi possivel atualizar o lead',
        description: error.message || 'Revise os dados informados.',
        variant: 'destructive',
      });
    },
  });

  const movePipelineMutation = useMutation({
    mutationFn: ({ id, pipeline_id, etapa_id, motivo_status_id }) => crmDataClient.entities.Lead.update(id, {
      pipeline_id,
      etapa_id,
      ...(motivo_status_id ? { motivo_status_id } : {}),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-kanban'] });
      queryClient.invalidateQueries({ queryKey: ['clientes'] });
      queryClient.invalidateQueries({ queryKey: ['lead-historico', pipelineMoveTarget?.id] });
      setPipelineMoveTarget(null);
      setMovePipelineId('');
      setMoveEtapaId('');
      setMoveMotivoId('');
      setViewingLead(null);
      toast({ title: 'Lead movido de pipeline com sucesso.' });
    },
    onError: (error) => {
      toast({
        title: 'Nao foi possivel mudar o lead de pipeline',
        description: error.message || 'Revise os dados informados.',
        variant: 'destructive',
      });
    },
  });

  const noteMutation = useMutation({
    mutationFn: ({ lead, text }) => crmDataClient.entities.HistoricoAtendimento.create({
      cliente_id: lead.cliente_id,
      lead_id: lead.id,
      tipo: 'observacao',
      descricao: text,
      entidade: 'Lead',
      entidade_id: lead.id,
      metadados: { origem: 'lead_note' },
    }),
    onMutate: async ({ lead, text }) => {
      const queryKey = getLeadHistoricoQueryKey(lead.id);
      await queryClient.cancelQueries({ queryKey });
      const previousHistorico = queryClient.getQueryData(queryKey);
      const tempId = createTempId();

      updateHistoricoCache(queryKey, (rows) => [
        {
          id: tempId,
          cliente_id: lead.cliente_id,
          lead_id: lead.id,
          tipo: 'observacao',
          descricao: text,
          entidade: 'Lead',
          entidade_id: lead.id,
          metadados: { origem: 'lead_note', pendente: true },
          created_date: new Date().toISOString(),
          updated_date: new Date().toISOString(),
        },
        ...rows,
      ]);

      return { previousHistorico, queryKey, tempId };
    },
    onSuccess: (saved, _variables, context) => {
      if (context?.queryKey && context?.tempId) {
        replaceHistoricoItem(context.queryKey, context.tempId, saved);
      }
      queryClient.invalidateQueries({ queryKey: context?.queryKey || getLeadHistoricoQueryKey() });
      toast({
        title: 'Nota registrada',
        description: 'A nota foi vinculada ao lead.',
        variant: 'success',
      });
    },
    onError: (error, _variables, context) => {
      if (context?.previousHistorico) {
        queryClient.setQueryData(context.queryKey, context.previousHistorico);
      }
      toast({
        title: 'Nao foi possivel registrar a nota',
        description: error.message || 'Tente novamente.',
        variant: 'destructive',
      });
    },
  });

  const attachmentMutation = useMutation({
    mutationFn: ({ lead, file }) => crmDataClient.entities.HistoricoAtendimento.uploadLeadAttachment({ lead, file }),
    onMutate: async ({ lead, file }) => {
      const queryKey = getLeadHistoricoQueryKey(lead.id);
      await queryClient.cancelQueries({ queryKey });
      const previousHistorico = queryClient.getQueryData(queryKey);
      const tempId = createTempId();

      updateHistoricoCache(queryKey, (rows) => [
        {
          id: tempId,
          cliente_id: lead.cliente_id,
          lead_id: lead.id,
          tipo: 'observacao',
          descricao: file.name,
          entidade: 'Lead',
          entidade_id: lead.id,
          metadados: {
            origem: 'lead_attachment',
            nome: file.name,
            tipo: file.type,
            tamanho: file.size,
            pendente: true,
          },
          created_date: new Date().toISOString(),
          updated_date: new Date().toISOString(),
        },
        ...rows,
      ]);

      return { previousHistorico, queryKey, tempId };
    },
    onSuccess: (saved, _variables, context) => {
      if (context?.queryKey && context?.tempId) {
        replaceHistoricoItem(context.queryKey, context.tempId, saved);
      }
      queryClient.invalidateQueries({ queryKey: context?.queryKey || getLeadHistoricoQueryKey() });
      toast({
        title: 'Anexo registrado',
        description: 'O arquivo foi vinculado ao lead.',
        variant: 'success',
      });
    },
    onError: (error, _variables, context) => {
      if (context?.previousHistorico) {
        queryClient.setQueryData(context.queryKey, context.previousHistorico);
      }
      toast({
        title: 'Nao foi possivel anexar o arquivo',
        description: error.message || 'Tente novamente.',
        variant: 'destructive',
      });
    },
  });

  const openAttachment = async (attachment) => {
    try {
      await crmDataClient.entities.HistoricoAtendimento.openAttachment(attachment);
    } catch (error) {
      toast({
        title: 'Nao foi possivel abrir o anexo',
        description: error.message || 'Tente novamente.',
        variant: 'destructive',
      });
    }
  };

  const deleteAttachmentMutation = useMutation({
    mutationFn: (attachment) => crmDataClient.entities.HistoricoAtendimento.deleteAttachment(attachment),
    onMutate: async (attachment) => {
      const queryKey = getLeadHistoricoQueryKey(attachment.lead_id);
      await queryClient.cancelQueries({ queryKey });
      const previousHistorico = queryClient.getQueryData(queryKey);

      updateHistoricoCache(queryKey, (rows) => rows.filter((item) => item.id !== attachment.id));

      return { previousHistorico, queryKey };
    },
    onSuccess: (_result, _attachment, context) => {
      queryClient.invalidateQueries({ queryKey: context?.queryKey || getLeadHistoricoQueryKey() });
      toast({
        title: 'Anexo excluido',
        description: 'O arquivo foi removido do lead.',
        variant: 'success',
      });
    },
    onError: (error, _attachment, context) => {
      if (context?.previousHistorico) {
        queryClient.setQueryData(context.queryKey, context.previousHistorico);
      }
      toast({
        title: 'Nao foi possivel excluir o anexo',
        description: error.message || 'Tente novamente.',
        variant: 'destructive',
      });
    },
  });

  const [attachmentParaExcluir, setAttachmentParaExcluir] = useState(null);

  const deleteAttachment = (attachment) => {
    setAttachmentParaExcluir(attachment);
  };

  // Nivel 1 da auditoria (2026-10-20): useCallback -- sem isso, LeadsKanban recebia uma funcao
  // nova a cada render de Leads.jsx (ex. a cada tecla da busca), o que por si so ja impedia
  // qualquer React.memo downstream de segurar o re-render.
  const handleDragEnd = useCallback((result) => {
    // leadsKanban, nao leads (tabela) -- o drag-and-drop acontece na view Kanban, e desde o
    // gate de pipelineResolvido a query da tabela fica desabilitada enquanto o Kanban esta
    // ativo, entao 'leads' pode estar vazio nesse momento.
    const action = resolveLeadDragAction(result, etapas, leadsKanban);
    if (action.type === 'noop') return;

    if (action.type === 'require_motivo') {
      setStatusTarget({ lead: action.lead, etapa: action.etapa });
      setStatusMotivoId('');
      return;
    }

    updateStatusMutation.mutate({ id: action.lead.id, etapa: action.etapa });
  }, [etapas, leadsKanban, updateStatusMutation]);

  const handleKanbanCardClick = useCallback((lead) => setViewingLead(lead), []);

  const filtrados = leads;

  const clearFilters = () => {
    setBusca('');
    setResponsavelFiltro('todos');
    setOrigemFiltro('todas');
    setSlaFiltro('todos');
    setStatusFiltro('todos');
    setPeriodoInicio('');
    setPeriodoFim('');
  };

  const counts = leads.reduce((acc, l) => {
    const etapaId = findEtapaDoLead(etapas, l)?.id;
    return etapaId ? { ...acc, [etapaId]: (acc[etapaId] || 0) + 1 } : acc;
  }, {});
  const editingNotes = editing
    ? historico.filter((item) => item.lead_id === editing.id && item.tipo === 'observacao' && item.metadados?.origem === 'lead_note')
    : [];
  const editingAttachments = editing
    ? historico.filter((item) => item.lead_id === editing.id && item.metadados?.origem === 'lead_attachment')
    : [];

  const STATUS_TABS = [{ id: 'todos', nome: 'Todos' }, ...etapasAtivas];

  return (
    <div className={cn(
      'px-4 md:px-6 xl:px-10 2xl:px-16',
      viewMode === 'kanban' ? 'pt-5 h-[calc(100vh-3.5rem)] flex flex-col overflow-hidden' : 'py-5'
    )}>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-black uppercase tracking-widest">Central de Leads</h1>
          <p className="text-xs text-muted-foreground uppercase tracking-wider mt-0.5">
            Funil comercial de captacao e conversao
          </p>
        </div>
        <div className="flex items-center gap-2">
          {pipelines.length > 1 ? (
            <Select
              value={pipeline?.id || ''}
              onValueChange={(value) => {
                setPipelineId(value);
                try { window.localStorage.setItem(PIPELINE_ID_STORAGE_KEY, value); } catch {}
              }}
            >
              <SelectTrigger className="h-9 w-44 rounded-none text-xs font-bold uppercase tracking-wider">
                <SelectValue placeholder="Pipeline" />
              </SelectTrigger>
              <SelectContent>
                {pipelines.map((item) => {
                  const total = contagemPorPipeline[item.id] || 0;
                  return (
                    <SelectItem key={item.id} value={item.id}>
                      <span className="flex items-center gap-2">
                        {item.nome}
                        {total > 0 ? (
                          <span className="inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1 rounded-full bg-muted text-[10px] font-bold">
                            {total}
                          </span>
                        ) : null}
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          ) : null}
          <div className="flex border border-border bg-white">
            <button
              onClick={() => setViewMode('kanban')}
              className={cn('p-2 transition-colors', viewMode === 'kanban' ? 'bg-[#1a1a1a] text-white' : 'text-muted-foreground hover:text-foreground')}
              title="Kanban"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setViewMode('table')}
              className={cn('p-2 transition-colors', viewMode === 'table' ? 'bg-[#1a1a1a] text-white' : 'text-muted-foreground hover:text-foreground')}
              title="Tabela"
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
          <Button
            onClick={() => { setEditing(null); setFormOpen(true); }}
            className="h-9 text-xs font-bold uppercase tracking-widest rounded-none px-5 bg-primary hover:bg-primary/90"
          >
            <Plus className="w-3.5 h-3.5 mr-1.5" /> Novo Lead
          </Button>
        </div>
      </div>

      {isError ? (
        <div className="mb-4 border border-dashed border-red-300 bg-red-50 px-4 py-3 text-xs font-semibold uppercase tracking-widest text-red-700">
          {leadsError?.message || 'Nao foi possivel carregar os leads.'}
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-2 border border-border bg-white p-3 shadow-sm">
        <div className="relative min-w-[240px] flex-1">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={busca}
            onChange={(event) => setBusca(event.target.value)}
            placeholder="Buscar nome, telefone, e-mail ou veiculo..."
            aria-label="Buscar leads"
            className="h-9 rounded-none pl-9 text-sm"
          />
        </div>
        <Select value={responsavelFiltro} onValueChange={setResponsavelFiltro}>
          <SelectTrigger className="h-9 w-48 rounded-none text-xs"><SelectValue placeholder="Responsavel" /></SelectTrigger>
          <SelectContent className="rounded-none">
            <SelectItem value="todos">Todos os responsaveis</SelectItem>
            <SelectItem value="sem_responsavel">Sem responsavel</SelectItem>
            {responsaveis.map((responsavel) => (
              <SelectItem key={responsavel.id} value={responsavel.id}>{responsavel.nome}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={origemFiltro} onValueChange={setOrigemFiltro}>
          <SelectTrigger className="h-9 w-40 rounded-none text-xs"><SelectValue placeholder="Origem" /></SelectTrigger>
          <SelectContent className="rounded-none">
            <SelectItem value="todas">Todas as origens</SelectItem>
            {origensLead.map((origem) => (
              <SelectItem key={origem.id} value={origem.id}>{origem.nome}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={slaFiltro} onValueChange={setSlaFiltro}>
          <SelectTrigger className="h-9 w-40 rounded-none text-xs"><SelectValue placeholder="SLA" /></SelectTrigger>
          <SelectContent className="rounded-none">
            <SelectItem value="todos">Todos os SLAs</SelectItem>
            <SelectItem value="atrasado">1o contato atrasado</SelectItem>
            <SelectItem value="alerta">1o contato perto</SelectItem>
            <SelectItem value="no_prazo">1o contato no prazo</SelectItem>
            <SelectItem value="concluido">1o contato realizado</SelectItem>
          </SelectContent>
        </Select>
        <Input
          type="date"
          value={periodoInicio}
          onChange={(event) => setPeriodoInicio(event.target.value)}
          className="h-9 w-40 rounded-none text-xs"
          title="Inicio do periodo de cadastro"
          aria-label="Inicio do periodo de cadastro"
        />
        <Input
          type="date"
          value={periodoFim}
          onChange={(event) => setPeriodoFim(event.target.value)}
          className="h-9 w-40 rounded-none text-xs"
          title="Fim do periodo de cadastro"
          aria-label="Fim do periodo de cadastro"
        />
        <Button type="button" variant="outline" size="icon" onClick={clearFilters} title="Limpar filtros" className="h-9 w-9 rounded-none">
          <RotateCcw className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Kanban View */}
      {viewMode === 'kanban' && (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          {leadsKanbanTruncado && (
            <div className="shrink-0 rounded-none bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-800">
              Mostrando {KANBAN_LEADS_CAP} de {KANBAN_LEADS_CAP}+ leads ativos — refine os filtros para ver todos.
            </div>
          )}
          <div className="flex-1 min-h-0">
            <LeadsKanban
              leads={leadsKanban}
              etapas={etapasAtivas}
              onDragEnd={handleDragEnd}
              onCardClick={handleKanbanCardClick}
              leadsComAtividadePendente={leadsComAtividadePendente}
            />
          </div>
        </div>
      )}

      {/* Table View */}
      {viewMode === 'table' && (
        <>
          <div className="flex gap-0 border-b border-border bg-white shadow-sm mb-4 overflow-x-auto">
            {STATUS_TABS.map((s) => (
              <button
                key={s.id}
                onClick={() => setStatusFiltro(s.id)}
                className={cn(
                  'px-4 py-2.5 text-xs font-bold uppercase tracking-widest whitespace-nowrap border-b-2 -mb-px transition-all',
                  statusFiltro === s.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
                )}
              >
                {s.nome}
                <span className={cn('ml-1.5 text-[10px] px-1.5 py-0.5 rounded-sm font-semibold', statusFiltro === s.id ? 'bg-primary text-white' : 'bg-muted text-muted-foreground')}>
                  {s.id === 'todos' ? leads.length : (counts[s.id] || 0)}
                </span>
              </button>
            ))}
          </div>
          <div className="bg-white shadow-sm overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-[#1a1a1a] hover:bg-[#1a1a1a]">
                  <TableHead className="text-white text-[10px] font-bold uppercase tracking-widest">Nome</TableHead>
                  <TableHead className="text-white text-[10px] font-bold uppercase tracking-widest">Telefone</TableHead>
                  <TableHead className="text-white text-[10px] font-bold uppercase tracking-widest">Origem</TableHead>
                  <TableHead className="text-white text-[10px] font-bold uppercase tracking-widest">Modelo</TableHead>
                  <TableHead className="text-white text-[10px] font-bold uppercase tracking-widest">Empresa</TableHead>
                  <TableHead className="text-white text-[10px] font-bold uppercase tracking-widest">Responsavel</TableHead>
                  <TableHead className="text-white text-[10px] font-bold uppercase tracking-widest">SLA 1o contato</TableHead>
                  <TableHead className="text-white text-[10px] font-bold uppercase tracking-widest">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtrados.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-xs font-semibold uppercase tracking-widest text-muted-foreground py-10">
                      Nenhum lead encontrado
                    </TableCell>
                  </TableRow>
                ) : filtrados.map((lead, i) => {
                  const etapaVisual = getEtapaVisual(findEtapaDoLead(etapas, lead), { etapaTipo: lead.etapa_tipo });
                  return (
                    <TableRow
                      key={lead.id}
                      className={cn('cursor-pointer hover:bg-red-50 transition-colors', i % 2 === 0 ? 'bg-white' : 'bg-[#f9f9f9]')}
                      onClick={() => setViewingLead(lead)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setViewingLead(lead);
                        }
                      }}
                    >
                      <TableCell className="font-bold text-sm">
                        <div className="flex items-center gap-1.5">
                          {lead.nome}
                          {lead.eh_teste ? (
                            <span className="rounded-full border border-slate-300 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                              Teste
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">{lead.telefone}</TableCell>
                      <TableCell className="text-xs font-semibold uppercase">{lead.origem}</TableCell>
                      <TableCell className="text-sm">{lead.modelo_interesse}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{lead.empresa}</TableCell>
                      <TableCell className="text-xs font-semibold">{lead.responsavel_nome || 'Automatico'}</TableCell>
                      <TableCell>
                        <span className={cn('px-2 py-1 text-[10px] font-bold uppercase tracking-wider', SLA_STYLES[lead.sla_status])}>
                          {SLA_LABELS[lead.sla_status] || '-'}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className={cn('text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-sm', etapaVisual.className)} style={etapaVisual.style}>
                          {getLeadEtapaLabel(etapas, lead)}
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <ListPagination
            className="mt-3"
            count={leadsPage.count}
            isFetching={isFetching}
            page={page}
            totalPages={totalPages}
            onPrev={() => setPage((current) => Math.max(1, current - 1))}
            onNext={() => setPage((current) => Math.min(totalPages, current + 1))}
          />
        </>
      )}

      <LeadViewer
        open={Boolean(viewingLead)}
        onOpenChange={(next) => { if (!next) setViewingLead(null); }}
        lead={viewingLeadAtual}
        onEdit={() => {
          setEditing(viewingLeadAtual);
          setViewingLead(null);
          setFormOpen(true);
        }}
        onCreateActivity={() => { setEditingActivity(null); setActivityFormOpen(true); }}
        onSelectActivity={(atividade) => { setEditingActivity(atividade); setActivityFormOpen(true); }}
        onCreateProposta={() => viewingLeadAtual && navigate(`/propostas?leadId=${viewingLeadAtual.id}`)}
        onIniciarConversa={() => viewingLeadAtual && navigate(`/atendimento?lead=${viewingLeadAtual.id}`)}
        canExcluirTeste={canConfigure}
        onExcluirTeste={() => setLeadParaExcluirTeste(viewingLeadAtual)}
        onMudarPipeline={() => {
          setPipelineMoveTarget(viewingLeadAtual);
          setMovePipelineId('');
          setMoveEtapaId('');
          setMoveMotivoId('');
        }}
      />

      {activityFormOpen && viewingLead && (
        <EventoForm
          open={activityFormOpen}
          onOpenChange={(next) => { setActivityFormOpen(next); if (!next) setEditingActivity(null); }}
          evento={editingActivity}
          initialLeadId={viewingLead.id}
          leads={[viewingLead]}
          atendimentos={activityFormAtendimentos}
          motivosStatus={motivosStatus}
          onSave={(data) => saveActivityMutation.mutate({ id: editingActivity?.id || null, data })}
          onDelete={(id) => deleteActivityMutation.mutate(id)}
        />
      )}

      {formOpen && (
        <LeadForm
          key={editing?.id || 'new'}
          open={formOpen}
          onOpenChange={setFormOpen}
          lead={editing}
          defaultPipelineId={!editing ? pipeline?.id : undefined}
          responsaveis={responsaveis}
          onSave={(data) => saveMutation.mutate({ id: editing?.id || null, data })}
          onAutoSave={(data) => editing?.id && autoSaveMutation.mutate({ id: editing.id, data })}
          notes={editingNotes}
          attachments={editingAttachments}
          addingNote={noteMutation.isPending}
          uploadingAttachment={attachmentMutation.isPending}
          deletingAttachment={deleteAttachmentMutation.isPending}
          onAddNote={(text) => editing && noteMutation.mutate({ lead: editing, text })}
          onAddAttachment={(file) => editing && attachmentMutation.mutate({ lead: editing, file })}
          onOpenAttachment={openAttachment}
          onDeleteAttachment={deleteAttachment}
        />
      )}

      {(() => {
        const motivoAplicaEm = statusTarget ? etapaMotivoAplicaEm(statusTarget.etapa) : null;
        const closeDialog = () => {
          setStatusTarget(null);
          setStatusMotivoId('');
        };
        const canSubmit = Boolean(statusTarget) && (!motivoAplicaEm || Boolean(statusMotivoId));

        return (
          <Dialog open={Boolean(statusTarget)} onOpenChange={(next) => { if (!next) closeDialog(); }}>
            <DialogContent className="max-w-md rounded-none p-0">
              <DialogHeader className={cn('px-6 py-4', statusTarget?.etapa?.tipo === 'perdido' ? 'bg-red-700' : 'bg-[#1a1a1a]')}>
                <DialogTitle className="text-sm font-black uppercase tracking-widest text-white">
                  Mover lead para {statusTarget?.etapa?.nome || ''}
                </DialogTitle>
              </DialogHeader>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!statusTarget || !canSubmit) return;
                  updateStatusMutation.mutate({
                    id: statusTarget.lead.id,
                    etapa: statusTarget.etapa,
                    ...(motivoAplicaEm ? { motivo_status_id: statusMotivoId } : {}),
                  });
                }}
                className="flex flex-col gap-4 p-6"
              >
                <p className="text-xs text-muted-foreground">
                  Informe os dados abaixo para mover <strong>{statusTarget?.lead?.nome}</strong> para {statusTarget?.etapa?.nome || ''}.
                </p>

                {motivoAplicaEm && (
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Motivo</label>
                    <MotivoStatusSelect
                      aplicaEm={motivoAplicaEm}
                      value={statusMotivoId}
                      onChange={setStatusMotivoId}
                      motivosStatus={motivosStatus}
                    />
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <Button type="button" variant="outline" className="rounded-none text-xs font-bold uppercase tracking-wider" onClick={closeDialog}>
                    Cancelar
                  </Button>
                  <Button type="submit" disabled={!canSubmit || updateStatusMutation.isPending} className="rounded-none text-xs font-bold uppercase tracking-wider">
                    {updateStatusMutation.isPending ? 'Salvando...' : 'Confirmar'}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        );
      })()}

      {(() => {
        const etapaDestino = moveEtapasEmAndamento.find((item) => item.id === moveEtapaId) || null;
        const motivoAplicaEmMove = etapaDestino ? etapaMotivoAplicaEm(etapaDestino) : null;
        const closeMoveDialog = () => {
          setPipelineMoveTarget(null);
          setMovePipelineId('');
          setMoveEtapaId('');
          setMoveMotivoId('');
        };
        const canSubmitMove = canSubmitLeadPipelineMove({
          hasTarget: Boolean(pipelineMoveTarget),
          pipelineId: movePipelineId,
          etapaId: moveEtapaId,
          etapaDestino,
          motivoId: moveMotivoId,
        });

        return (
          <Dialog open={Boolean(pipelineMoveTarget)} onOpenChange={(next) => { if (!next) closeMoveDialog(); }}>
            <DialogContent className="max-w-md rounded-none p-0">
              <DialogHeader className="px-6 py-4 bg-[#1a1a1a]">
                <DialogTitle className="text-sm font-black uppercase tracking-widest text-white">
                  Mudar lead de pipeline
                </DialogTitle>
              </DialogHeader>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!pipelineMoveTarget || !canSubmitMove) return;
                  movePipelineMutation.mutate({
                    id: pipelineMoveTarget.id,
                    pipeline_id: movePipelineId,
                    etapa_id: moveEtapaId,
                    ...(motivoAplicaEmMove ? { motivo_status_id: moveMotivoId } : {}),
                  });
                }}
                className="flex flex-col gap-4 p-6"
              >
                <p className="text-xs text-muted-foreground">
                  Mover <strong>{pipelineMoveTarget?.nome}</strong> para outro pipeline. O lead sai do pipeline
                  atual e passa a aparecer no Kanban do pipeline escolhido, na etapa selecionada.
                </p>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Pipeline de destino</label>
                  <Select value={movePipelineId} onValueChange={setMovePipelineId}>
                    <SelectTrigger className="h-9 rounded-none text-xs font-bold uppercase tracking-wider">
                      <SelectValue placeholder="Selecione o pipeline" />
                    </SelectTrigger>
                    <SelectContent>
                      {pipelines
                        .filter((item) => item.ativo && item.id !== pipelineMoveTarget?.pipeline_id)
                        .map((item) => (
                          <SelectItem key={item.id} value={item.id}>{item.nome}</SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>

                {movePipelineId ? (
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Etapa de destino</label>
                    <Select value={moveEtapaId} onValueChange={setMoveEtapaId}>
                      <SelectTrigger className="h-9 rounded-none text-xs font-bold uppercase tracking-wider">
                        <SelectValue placeholder="Selecione a etapa" />
                      </SelectTrigger>
                      <SelectContent>
                        {moveEtapasEmAndamento.map((item) => (
                          <SelectItem key={item.id} value={item.id}>{item.nome}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}

                {motivoAplicaEmMove && (
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Motivo</label>
                    <MotivoStatusSelect
                      aplicaEm={motivoAplicaEmMove}
                      value={moveMotivoId}
                      onChange={setMoveMotivoId}
                      motivosStatus={motivosStatus}
                    />
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <Button type="button" variant="outline" className="rounded-none text-xs font-bold uppercase tracking-wider" onClick={closeMoveDialog}>
                    Cancelar
                  </Button>
                  <Button type="submit" disabled={!canSubmitMove || movePipelineMutation.isPending} className="rounded-none text-xs font-bold uppercase tracking-wider">
                    {movePipelineMutation.isPending ? 'Salvando...' : 'Confirmar'}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        );
      })()}

      <AlertDialog open={Boolean(attachmentParaExcluir)} onOpenChange={(open) => !open && setAttachmentParaExcluir(null)}>
        <AlertDialogContent className="rounded-none">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sm font-black uppercase tracking-widest">Excluir anexo</AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja excluir "{attachmentParaExcluir?.metadados?.nome || attachmentParaExcluir?.descricao || 'este anexo'}"? Essa acao nao pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-none text-xs font-bold uppercase tracking-wider">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="rounded-none bg-red-600 text-xs font-bold uppercase tracking-wider hover:bg-red-700"
              onClick={() => {
                deleteAttachmentMutation.mutate(attachmentParaExcluir);
                setAttachmentParaExcluir(null);
              }}
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={Boolean(leadParaExcluirTeste)} onOpenChange={(open) => !open && setLeadParaExcluirTeste(null)}>
        <AlertDialogContent className="rounded-none">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sm font-black uppercase tracking-widest">Excluir lead de teste</AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja excluir o lead de teste "{leadParaExcluirTeste?.nome}"? Atendimentos, veiculos de
              interesse, propostas e vendas vinculados tambem serao excluidos. O cliente vinculado nao e afetado. Essa
              acao nao pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-none text-xs font-bold uppercase tracking-wider">Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="rounded-none bg-red-600 text-xs font-bold uppercase tracking-wider hover:bg-red-700"
              onClick={() => {
                excluirTesteMutation.mutate(leadParaExcluirTeste.id);
                setLeadParaExcluirTeste(null);
              }}
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
