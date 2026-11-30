// Preferencia de Web Push por modulo do app servicos (gestao_servicos.preferencias_notificacao).
// So filtra o ENVIO de push -- o sino (gestao_servicos.notificacoes e notificacoes.notificacoes)
// continua recebendo tudo, de todos os modulos, sempre. Modulos validos: ver
// SERVICOS_MODULOS_CONFIG em servicos-api/index.ts.
// deno-lint-ignore no-explicit-any
type Sql = any;

export async function filtrarPushAtivo(sql: Sql, colaboradorIds: string[], modulo: string): Promise<string[]> {
  if (!colaboradorIds.length) return [];
  const desativados = await sql.unsafe(
    `
      select colaborador_id from gestao_servicos.preferencias_notificacao
      where colaborador_id = any($1::uuid[]) and modulo = $2 and push_ativo = false;
    `,
    [colaboradorIds, modulo],
  );
  const bloqueados = new Set(desativados.map((r: { colaborador_id: string }) => String(r.colaborador_id)));
  return colaboradorIds.filter((id) => !bloqueados.has(id));
}
