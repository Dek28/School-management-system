/**
 * Issues the next per-school number of a kind (e.g. 'admission', 'receipt'), optionally per scope
 * (e.g. an academic year). Must run inside withTenant(): the row is locked by the UPDATE until the
 * surrounding transaction ends, so concurrent callers get distinct, gap-free numbers, and a rolled
 * back transaction gives its number back.
 */
export async function nextNumber(tx, kind, scopeKey = '') {
  // Make sure the counter row exists; ignore the race where another transaction just created it.
  await tx.$executeRaw`
    INSERT INTO number_sequences (school_id, kind, scope_key)
    VALUES (app_current_school_id(), ${kind}, ${scopeKey})
    ON CONFLICT (school_id, kind, scope_key) DO NOTHING`;
  const rows = await tx.$queryRaw`
    UPDATE number_sequences
       SET next_value = next_value + 1, updated_at = now()
     WHERE school_id = app_current_school_id() AND kind = ${kind} AND scope_key = ${scopeKey}
     RETURNING next_value - 1 AS value`;
  if (rows.length !== 1) throw new Error('Number sequence unavailable (no tenant context?)');
  return Number(rows[0].value);
}
