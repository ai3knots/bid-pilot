import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

/** Calendar dates in a time zone (inclusive); the database turns them into instants. */
export interface DateRange {
  from: string;
  to: string;
  tz: string;
}

/** True for rows whose `column` falls on those calendar dates in that zone: midnight at the start of `from` up to midnight after `to`. */
export const withinRange = (column: SQLWrapper, r: DateRange): SQL =>
  sql`${column} >= ((${r.from}::date)::timestamp AT TIME ZONE ${r.tz}) and ${column} < ((${r.to}::date + 1)::timestamp AT TIME ZONE ${r.tz})`;
