import { Pool, PoolClient } from "pg";
import { config } from "./config";

export const pool = new Pool({ connectionString: config.databaseUrl });

export async function withTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function migrate(): Promise<void> {
  await pool.query(`
    CREATE EXTENSION IF NOT EXISTS vector;
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
    CREATE TABLE IF NOT EXISTS users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text UNIQUE NOT NULL,
      password_hash text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS documents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name text NOT NULL,
      active_version_id uuid,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS document_versions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      version_number integer NOT NULL,
      status text NOT NULL CHECK (status IN ('processing', 'ready', 'failed')),
      stored_path text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(document_id, version_number)
    );
    CREATE TABLE IF NOT EXISTS chunks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      version_id uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
      page_number integer NOT NULL,
      block_type text NOT NULL,
      section_title text,
      content text NOT NULL,
      search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
      embedding vector(1536),
      chunk_index integer NOT NULL,
      table_name text,
      table_headers jsonb,
      table_row_index integer
    );
    ALTER TABLE chunks ADD COLUMN IF NOT EXISTS table_name text;
    ALTER TABLE chunks ADD COLUMN IF NOT EXISTS table_headers jsonb;
    ALTER TABLE chunks ADD COLUMN IF NOT EXISTS table_row_index integer;
    CREATE INDEX IF NOT EXISTS chunks_search_idx ON chunks USING GIN(search_vector);
    CREATE INDEX IF NOT EXISTS chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);
    CREATE INDEX IF NOT EXISTS documents_user_idx ON documents(user_id);
    CREATE INDEX IF NOT EXISTS versions_document_idx ON document_versions(document_id);
  `);
}
