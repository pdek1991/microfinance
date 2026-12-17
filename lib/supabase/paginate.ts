import type { PostgrestFilterBuilder } from "@supabase/postgrest-js";

/**
 * Fetches all rows from a Supabase query by paginating in chunks of 1000,
 * preventing PostgREST's default 1000-row cap from silently truncating results.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAllRows<T = any>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  buildQuery: () => PostgrestFilterBuilder<any, any, any, any>,
  pageSize = 1000
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) {
      throw new Error(`DATABASE_ERROR: ${error.message}`);
    }
    const rows = (data ?? []) as T[];
    if (rows.length === 0) break;
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}
