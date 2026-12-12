import fs from "node:fs/promises";
import path from "node:path";
import { Response } from "express";
import { z } from "zod";
import { config } from "../config";
import { pool, withTransaction } from "../db";
import { AuthRequest } from "../types";
import { ingestVersion } from "../services/ingestion";

export async function listDocuments(
  req: AuthRequest,
  res: Response,
): Promise<void> {
  const result = await pool.query(
    `SELECT d.id,d.name,d.created_at AS "createdAt",v.version_number AS "versionNumber",v.status FROM documents d LEFT JOIN document_versions v ON v.id=d.active_version_id WHERE d.user_id=$1 ORDER BY d.created_at DESC`,
    [req.user!.id],
  );
  res.json({ documents: result.rows });
}
export async function uploadDocument(
  req: AuthRequest,
  res: Response,
): Promise<void> {
  if (!req.file) {
    res.status(400).json({ error: "PDF file is required" });
    return;
  }
  const name = z
    .string()
    .min(1)
    .parse(req.body.name ?? req.file.originalname);
  const result = await withTransaction(async (client) => {
    const doc = await client.query(
      `INSERT INTO documents (user_id,name) VALUES ($1,$2) RETURNING id,name`,
      [req.user!.id, name],
    );
    const version = await client.query(
      `INSERT INTO document_versions (document_id,version_number,status,stored_path) VALUES ($1,1,'processing',$2) RETURNING id`,
      [doc.rows[0].id, req.file!.path],
    );
    return { ...doc.rows[0], versionId: version.rows[0].id };
  });
  res.status(202).json({ document: result, status: "processing" });
  void ingestVersion(result.versionId, req.file.path).catch((error) =>
    console.error("ingestion failed", error),
  );
}
export async function replaceDocument(
  req: AuthRequest,
  res: Response,
): Promise<void> {
  if (!req.file) {
    res.status(400).json({ error: "PDF file is required" });
    return;
  }
  const documentId = z.string().uuid().parse(req.params.id);
  const result = await withTransaction(async (client) => {
    const owner = await client.query(
      `SELECT id,name FROM documents WHERE id=$1 AND user_id=$2`,
      [documentId, req.user!.id],
    );
    if (!owner.rowCount) throw new Error("NOT_FOUND");
    const next = await client.query(
      `SELECT COALESCE(MAX(version_number),0)+1 AS number FROM document_versions WHERE document_id=$1`,
      [documentId],
    );
    const version = await client.query(
      `INSERT INTO document_versions (document_id,version_number,status,stored_path) VALUES ($1,$2,'processing',$3) RETURNING id`,
      [documentId, next.rows[0].number, req.file!.path],
    );
    return { ...owner.rows[0], versionId: version.rows[0].id };
  });
  res.status(202).json({ document: result, status: "processing" });
  void ingestVersion(result.versionId, req.file.path).catch((error) =>
    console.error("ingestion failed", error),
  );
}
export async function deleteDocument(
  req: AuthRequest,
  res: Response,
): Promise<void> {
  const id = z.string().uuid().parse(req.params.id);
  const result = await pool.query(
    `SELECT v.stored_path FROM documents d LEFT JOIN document_versions v ON v.document_id=d.id WHERE d.id=$1 AND d.user_id=$2`,
    [id, req.user!.id],
  );
  if (!result.rowCount) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  await pool.query(`DELETE FROM documents WHERE id=$1 AND user_id=$2`, [
    id,
    req.user!.id,
  ]);
  await Promise.all(
    result.rows.map((row) =>
      fs.unlink(path.resolve(row.stored_path)).catch(() => undefined),
    ),
  );
  res.status(204).end();
}
