import { pool } from "../src/db";
import { ingestVersion } from "../src/services/ingestion";

async function main(): Promise<void> {
  const result = await pool.query(
    `SELECT v.id, v.stored_path
     FROM document_versions v
     JOIN documents d ON d.id = v.document_id
     WHERE d.active_version_id = v.id
     ORDER BY d.created_at DESC
     LIMIT 1`,
  );
  if (!result.rowCount) throw new Error("No active document version found.");
  const version = result.rows[0] as { id: string; stored_path: string };
  await pool.query("DELETE FROM chunks WHERE version_id = $1", [version.id]);
  await pool.query(
    `UPDATE document_versions SET status = 'processing' WHERE id = $1`,
    [version.id],
  );
  await ingestVersion(version.id, version.stored_path);
  console.log(`Reingested active version ${version.id}`);
}

void main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
