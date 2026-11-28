/**
 * Próximo capítulo a exibir no modo leitura.
 *
 * - `undefined`: nenhuma decisão (carregando ou a seleção atual é válida).
 * - `string`: capítulo escolhido.
 * - `null`: o projeto não tem capítulos.
 *
 * `requestedChapterId` é o capítulo pedido por `/read?chapter=…`. Ele tem
 * prioridade sobre a seleção corrente: a lista já vem filtrada para incluir o
 * pedido mesmo quando ele está arquivado. Sem pedido válido, volta-se ao
 * primeiro capítulo do projeto — nunca se recupera capítulo de outro projeto,
 * que era o que fazia a leitura alternar entre dois projetos.
 */
export function nextReadChapterId(input: {
  loading: boolean;
  chapterIds: string[];
  currentChapterId: string | null;
  requestedChapterId?: string | null;
}): string | null | undefined {
  if (input.loading) return undefined;
  if (
    input.requestedChapterId &&
    input.chapterIds.includes(input.requestedChapterId)
  ) {
    return input.requestedChapterId;
  }
  if (
    input.currentChapterId &&
    input.chapterIds.includes(input.currentChapterId)
  ) {
    return undefined;
  }
  return input.chapterIds[0] ?? null;
}
