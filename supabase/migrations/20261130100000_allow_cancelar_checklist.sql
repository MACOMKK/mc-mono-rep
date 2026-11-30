-- Um checklist criado por erro ficava preso em 'em_andamento' para sempre -- a unica acao
-- destrutiva existente (checklist_excluir) e' hard delete e so funciona com eh_teste = true, nao
-- serve pra esse caso real de producao. Adiciona o status 'cancelado' (mesmo padrao usado em
-- parcelas_pagamento, 20260903130000_allow_cancelar_parcela.sql): nunca DELETE, so muda o status
-- e grava o motivo no historico_checklist. Usado pela nova action checklist_cancelar
-- (servicos-oficina-api), restrita a admin, com motivo obrigatorio.

alter table gestao_servicos.checklist_avaliacoes
  drop constraint if exists checklist_avaliacoes_status_check;

alter table gestao_servicos.checklist_avaliacoes
  add constraint checklist_avaliacoes_status_check
  check (status in ('em_andamento', 'avaliado', 'finalizado', 'cancelado'));

notify pgrst, 'reload schema';
