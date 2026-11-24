// Drizzle returns PostgreSQL `numeric` columns as strings (to avoid float rounding). Money and ratios are stored as
// numeric(.., 2) and cross the API as numbers, so every conversion goes through these two functions.

export function numericToNumber(value: string | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error("stored numeric value is not a finite number");
  return n;
}

export function numberToNumeric(value: number): string {
  if (!Number.isFinite(value)) throw new Error("amount must be a finite number");
  return value.toFixed(2);
}
