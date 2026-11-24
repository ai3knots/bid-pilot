import { timestamp } from "drizzle-orm/pg-core";

/** Audit columns shared by every table: both are UTC `timestamptz`. */
export const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};
