import pg from "pg";

export interface PoolConfig {
  connectionString: string;
  max: number;
  applicationName: string;
}

/**
 * One pool per process. Sizing (api 10, each worker 5) keeps the total under PostgreSQL's max_connections.
 * statement_timeout stops a runaway query from holding a connection forever.
 */
export function createPool(config: PoolConfig): pg.Pool {
  return new pg.Pool({
    connectionString: config.connectionString,
    max: config.max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
    application_name: config.applicationName,
  });
}
