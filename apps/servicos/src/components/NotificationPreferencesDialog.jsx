import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { financeiroApi } from '@macom/api-client/financeiroApi';
import { Dialog, DialogContent, DialogHeader, DialogTitle, Switch, Spinner, useToast } from '@macom/ui';

const MODULO_LABEL = {
  financeiro: 'Financeiro',
  oficina: 'Oficina',
};

const preferenciasKey = ['servicos', 'preferencias-notificacao'];

export default function NotificationPreferencesDialog({ open, onOpenChange }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const preferenciasQuery = useQuery({
    queryKey: preferenciasKey,
    queryFn: () => financeiroApi.notificacoes.preferencias.list(),
    enabled: open,
  });
  const preferencias = preferenciasQuery.data || [];

  const setMutation = useMutation({
    mutationFn: ({ modulo, push_ativo }) => financeiroApi.notificacoes.preferencias.set(modulo, push_ativo),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: preferenciasKey }),
    onError: (error) => toast({ title: 'Erro', description: error.message, variant: 'destructive' }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Notificações por módulo</DialogTitle>
        </DialogHeader>

        {preferenciasQuery.isLoading ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : (
          <div className="space-y-4 py-2">
            {preferencias.map((item) => (
              <label key={item.modulo} className="flex items-center justify-between gap-3">
                <span>
                  <span className="block text-sm font-medium">{MODULO_LABEL[item.modulo] || item.modulo}</span>
                  <span className="block text-xs text-muted-foreground">
                    Receber notificação no celular/navegador com o app fechado
                  </span>
                </span>
                <Switch
                  checked={item.push_ativo}
                  disabled={setMutation.isPending}
                  onCheckedChange={(checked) => setMutation.mutate({ modulo: item.modulo, push_ativo: checked })}
                />
              </label>
            ))}
            <p className="text-xs text-muted-foreground">
              Desativar um módulo só afeta o push — as notificações continuam aparecendo
              normalmente no sino.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
