/** True for a PostgreSQL unique-constraint violation (23505), whether or not Drizzle wrapped the driver error. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === "object" && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const pg = e as { code?: unknown; constraint?: unknown };
    if (pg.code === "23505") return constraint === undefined || pg.constraint === constraint;
  }
  return false;
}
