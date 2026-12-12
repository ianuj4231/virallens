import fs from "node:fs/promises";
import path from "node:path";
import { pool } from "../db";
import { embed, vectorLiteral } from "./llm";
import { config } from "../config";

type Chunk = {
  pageNumber: number;
  blockType: string;
  sectionTitle: string | null;
  content: string;
  chunkIndex: number;
  tableName?: string;
  tableHeaders?: string[];
  tableRowIndex?: number;
};

type PositionedText = { str: string; x: number; y: number; width: number };
type TextLine = { y: number; items: PositionedText[] };

// Whitespace-delimited words are a lightweight approximation, not model tokens.
const PROSE_CHUNK_WORDS = 256;
const PROSE_OVERLAP_WORDS = 40;

function groupLines(items: PositionedText[]): TextLine[] {
  const lines: TextLine[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2.5);
    if (!line) {
      line = { y: item.y, items: [] };
      lines.push(line);
    }
    line.items.push(item);
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => b.y - a.y);
}

function sameColumns(first: TextLine, next: TextLine): boolean {
  return (
    first.items.length >= 3 &&
    next.items.length >= 3 &&
    first.items.length === next.items.length &&
    first.items.every(
      (cell, index) => Math.abs(cell.x - next.items[index].x) <= 4,
    )
  );
}

function lineText(line: TextLine): string {
  return line.items
    .map((item) => item.str.trim())
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function isHeading(text: string): boolean {
  const words = text.split(/\s+/);
  return words.length <= 8 && !/[.!?]$/.test(text);
}

function splitRecursively(text: string, limit = PROSE_CHUNK_WORDS): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= limit) return [text];

  // Prefer sentence boundaries; split unusually long sentences at word boundaries.
  const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [text];
  const pieces = sentences.flatMap((sentence) => {
    const trimmed = sentence.trim();
    const sentenceWords = trimmed.split(/\s+/);
    if (sentenceWords.length <= limit) return [trimmed];
    const wordPieces: string[] = [];
    for (let start = 0; start < sentenceWords.length; start += limit) {
      wordPieces.push(sentenceWords.slice(start, start + limit).join(" "));
    }
    return wordPieces;
  });

  const chunks: string[] = [];
  let current: string[] = [];
  for (const piece of pieces) {
    const pieceWords = piece.split(/\s+/).filter(Boolean);
    if (current.length && current.length + pieceWords.length > limit) {
      chunks.push(current.join(" "));
      current = current.slice(-PROSE_OVERLAP_WORDS);
    }
    current.push(...pieceWords);
  }
  if (current.length) chunks.push(current.join(" "));
  return chunks;
}

export function chunksFromPage(
  items: PositionedText[],
  pageNumber: number,
): Chunk[] {
  const lines = groupLines(items.filter((item) => item.str.trim().length > 0));
  const chunks: Chunk[] = [];
  let index = 0;
  let pendingHeading: string | null = null;
  let proseLines: TextLine[] = [];

  const flushProse = () => {
    if (!proseLines.length) return;
    const paragraph = proseLines
      .map(lineText)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const sectionTitle = pendingHeading;
    for (const proseChunk of splitRecursively(paragraph)) {
      const content = sectionTitle ? `${sectionTitle}\n${proseChunk}` : proseChunk;
      chunks.push({
        pageNumber,
        blockType: "paragraph",
        sectionTitle,
        content,
        chunkIndex: index++,
      });
    }
    proseLines = [];
    pendingHeading = null;
  };

  for (let cursor = 0; cursor < lines.length;) {
    let end = cursor;
    while (
      end + 1 < lines.length &&
      lines[end].y - lines[end + 1].y < 45 &&
      sameColumns(lines[cursor], lines[end + 1])
    )
      end += 1;

    if (end - cursor >= 1 && lines[cursor].items.length >= 3) {
      flushProse();
      const tableLines = lines.slice(cursor, end + 1);
      const headers = tableLines[0].items.map((cell) => cell.str.trim());
      const preceding = lines
        .slice(0, cursor)
        .find(
          (line) => line.items.length === 1 && line.y - lines[cursor].y < 100,
        );
      const tableName =
        preceding?.items[0].str.trim() ?? `Table on page ${pageNumber}`;
      for (const [rowIndex, row] of tableLines.slice(1).entries()) {
        const values = row.items.map((cell) => cell.str.trim());
        const content = `Table: ${tableName}\n${headers.map((header, column) => `${header}: ${values[column] ?? ""}`).join(" | ")}`;
        chunks.push({
          pageNumber,
          blockType: "table",
          sectionTitle: tableName,
          content,
          chunkIndex: index++,
          tableName,
          tableHeaders: headers,
          tableRowIndex: rowIndex + 1,
        });
      }
      cursor = end + 1;
      continue;
    }

    const line = lines[cursor];
    const text = lineText(line);
    const previous = proseLines.at(-1);
    const lineGap = previous ? previous.y - line.y : 0;
    const isWrappedContinuation =
      previous &&
      lineGap <= 20 &&
      Math.abs(previous.items[0].x - line.items[0].x) <= 12;
    if (text && !isWrappedContinuation && proseLines.length) flushProse();
    if (text && isHeading(text)) {
      flushProse();
      pendingHeading = text;
    } else if (text) {
      proseLines.push(line);
    }
    cursor += 1;
  }
  flushProse();
  return chunks;
}

export async function ingestVersion(
  versionId: string,
  filePath: string,
): Promise<void> {
  try {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const buffer = await fs.readFile(filePath);
    const pdf = await getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
    }).promise;
    const chunks: Chunk[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const text = await page.getTextContent();
      const positioned = text.items.flatMap((item) => {
        if (!("str" in item)) return [];
        return [
          {
            str: item.str,
            x: item.transform[4],
            y: item.transform[5],
            width: item.width,
          },
        ];
      });
      chunks.push(...chunksFromPage(positioned, pageNumber));
    }
    await pdf.destroy();
    if (!chunks.length)
      throw new Error("No readable text found. This PDF may require OCR.");
    for (const chunk of chunks) {
      const embedding = await embed(chunk.content);
      await pool.query(
        `INSERT INTO chunks (version_id, page_number, block_type, section_title, content, embedding, chunk_index, table_name, table_headers, table_row_index) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          versionId,
          chunk.pageNumber,
          chunk.blockType,
          chunk.sectionTitle,
          chunk.content,
          vectorLiteral(embedding),
          chunk.chunkIndex,
          chunk.tableName ?? null,
          chunk.tableHeaders ? JSON.stringify(chunk.tableHeaders) : null,
          chunk.tableRowIndex ?? null,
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
