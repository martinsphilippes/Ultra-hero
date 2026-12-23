// A API do banco devolve no máximo 1.000 linhas por consulta (max_rows), sem avisar que cortou. A lista que pode passar
// disso (as páginas e as fichas dos Heros passaram em 23/12/2026) é lida em blocos.
// A consulta precisa de uma ordem sem empate (termine com .order("id")): sem isso, um bloco repete ou pula linhas.

export const ROWS_PER_QUERY = 1000;
/** Freio contra laço sem fim: 20 mil linhas (nenhuma tela lê mais que isso de uma vez). */
const MAX_BLOCKS = 20;

type Block<Row, Failure> = { data: Row[] | null; error: Failure | null };

/** Todas as linhas da consulta. Um bloco com erro derruba a lista inteira: melhor avisar do que mostrar só uma parte. */
export async function allRows<Row, Failure>(block: (from: number, to: number) => PromiseLike<Block<Row, Failure>>): Promise<{ data: Row[]; error: Failure | null }> {
  const rows: Row[] = [];
  for (let n = 0; n < MAX_BLOCKS; n += 1) {
    const from = n * ROWS_PER_QUERY;
    const { data, error } = await block(from, from + ROWS_PER_QUERY - 1);
    if (error) return { data: [], error };
    rows.push(...(data ?? []));
    if ((data ?? []).length < ROWS_PER_QUERY) break;
  }
  return { data: rows, error: null };
}
