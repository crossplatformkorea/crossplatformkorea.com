import { getConvexSize, type Value } from 'convex/values';

/**
 * Convex fails a query that reads more than 16 MiB. A public query over a whole
 * table would then fail for every visitor, so stop well before that and answer
 * from the rows read so far.
 */
const MAX_READ_BYTES = 8 * 1024 * 1024;
const MAX_READ_ROWS = 8000;

/** What one query may still read; share it between the reads of one handler. */
export type ReadBudget = { bytes: number; rows: number };

export const newReadBudget = (): ReadBudget => ({ bytes: MAX_READ_BYTES, rows: MAX_READ_ROWS });

export async function takeWithinBudget<T extends Record<string, Value | undefined>>(
  rows: AsyncIterable<T>,
  budget: ReadBudget = newReadBudget(),
): Promise<T[]> {
  const taken: T[] = [];
  if (budget.rows <= 0 || budget.bytes <= 0) return taken;
  for await (const row of rows) {
    taken.push(row);
    budget.rows -= 1;
    budget.bytes -= getConvexSize(row);
    if (budget.rows <= 0 || budget.bytes <= 0) break;
  }
  return taken;
}
