import fs from "node:fs/promises";
import path from "node:path";
import { PDFParse } from "pdf-parse";
import { pool } from "../db";
import { embed, vectorLiteral } from "./llm";
import { config } from "../config";

type Chunk = {
  pageNumber: number;
  blockType: string;
  sectionTitle: string | null;
  content: string;
  chunkIndex: number;
};

export function makeChunks(text: string): Chunk[] {
  const pages = text.split(/\f/);
  const chunks: Chunk[] = [];
  let index = 0;
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    const page = pages[pageIndex].replace(/\r/g, "").trim();
    if (!page) continue;
    const paragraphs = page
      .split(/\n\s*\n/)
      .map((item) => item.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    for (const paragraph of paragraphs) {
      const sentences = paragraph.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [
        paragraph,
      ];
      for (let cursor = 0; cursor < sentences.length; cursor += 6) {
        const content = sentences
          .slice(cursor, cursor + 6)
          .join(" ")
          .trim();
        if (content)
          chunks.push({
            pageNumber: pageIndex + 1,
            blockType: content.includes("|") ? "table" : "paragraph",
            sectionTitle: null,
            content,
            chunkIndex: index++,
          });
      }
    }
  }
  return chunks;
}

export async function ingestVersion(
  versionId: string,
  filePath: string,
): Promise<void> {
  try {
    const buffer = await fs.readFile(filePath);
    const parser = new PDFParse({ data: buffer });
    const parsed = await parser.getText({
      lineEnforce: true,
      cellSeparator: " | ",
      cellThreshold: 7,
    });
    const chunks = parsed.pages.flatMap((page) =>
      makeChunks(page.text).map((chunk) => ({
        ...chunk,
        pageNumber: page.num,
      })),
    );
    await parser.destroy();
    if (!chunks.length)
      throw new Error("No readable text found. This PDF may require OCR.");
    for (const chunk of chunks) {
      const embedding = await embed(chunk.content);
      await pool.query(
        `INSERT INTO chunks (version_id, page_number, block_type, section_title, content, embedding, chunk_index) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          versionId,
          chunk.pageNumber,
          chunk.blockType,
          chunk.sectionTitle,
          chunk.content,
          vectorLiteral(embedding),
          chunk.chunkIndex,
        ],
      );
    }
    await pool.query(
      `UPDATE document_versions SET status = 'ready' WHERE id = $1`,
      [versionId],
    );
    await pool.query(
      `UPDATE documents d SET active_version_id = v.id FROM document_versions v WHERE v.id = $1 AND d.id = v.document_id`,
      [versionId],
    );
  } catch (error) {
    await pool.query(
      `UPDATE document_versions SET status = 'failed' WHERE id = $1`,
      [versionId],
    );
    throw error;
  }
}

export async function ensureUploadDir(): Promise<void> {
  await fs.mkdir(path.resolve(config.uploadDir), { recursive: true });
}
