import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

let pool: Pool | undefined;
let adminPool: Pool | undefined;

export function getPool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: true } : undefined,
    });
  }
  return pool;
}

function getAdminPool(): Pool {
  if (!process.env.DATABASE_ADMIN_URL) {
    throw new Error("DATABASE_ADMIN_URL is not configured");
  }
  if (!adminPool) {
    adminPool = new Pool({
      connectionString: process.env.DATABASE_ADMIN_URL,
      max: 3,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: true } : undefined,
    });
  }
  return adminPool;
}

export async function withAdminTransaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getAdminPool().connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function queryAdmin<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<QueryResult<T>> {
  return getAdminPool().query<T>(text, values);
}

export async function withTransaction<T>(
  tenantId: string | null,
  callback: (client: PoolClient) => Promise<T>,
  userId?: string,
  inviteCode?: string,
  authIdentifier?: string,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    if (tenantId) {
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
    }
    if (userId) {
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId]);
    }
    if (inviteCode) {
      await client.query("SELECT set_config('app.invite_code', $1, true)", [inviteCode]);
    }
    if (authIdentifier) {
      await client.query("SELECT set_config('app.auth_identifier', $1, true)", [authIdentifier]);
    }
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, values);
}
