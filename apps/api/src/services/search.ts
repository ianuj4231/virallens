import { pool } from "../db";
import { embed, vectorLiteral } from "./llm";
import { SearchHit } from "../types";

export async function semanticSearch(
  userId: string,
  query: string,
): Promise<SearchHit[]> {
  const vector = vectorLiteral(await embed(query));
  const result = await pool.query(
    `SELECT c.id, c.content, c.page_number AS "pageNumber", d.name AS "documentName", v.version_number AS "versionNumber", c.block_type AS "blockType", c.section_title AS "sectionTitle", 1 - (c.embedding <=> $1::vector) AS score FROM chunks c JOIN document_versions v ON v.id = c.version_id JOIN documents d ON d.id = v.document_id WHERE d.user_id = $2 AND d.active_version_id = v.id ORDER BY c.embedding <=> $1::vector LIMIT 20`,
    [vector, userId],
  );
  return result.rows;
}

export async function lexicalSearch(
  userId: string,
  keywords: string[],
): Promise<SearchHit[]> {
  const query = keywords.join(" | ") || "*";
  const result = await pool.query(
    `SELECT c.id, c.content, c.page_number AS "pageNumber", d.name AS "documentName", v.version_number AS "versionNumber", c.block_type AS "blockType", c.section_title AS "sectionTitle", ts_rank_cd(c.search_vector, websearch_to_tsquery('english', $1)) AS score FROM chunks c JOIN document_versions v ON v.id = c.version_id JOIN documents d ON d.id = v.document_id WHERE d.user_id = $2 AND d.active_version_id = v.id AND c.search_vector @@ websearch_to_tsquery('english', $1) ORDER BY score DESC LIMIT 20`,
    [query, userId],
  );
  return result.rows;
}

export function rrfFusion(
  semantic: SearchHit[],
  lexical: SearchHit[],
): SearchHit[] {
  const scores = new Map<string, { hit: SearchHit; score: number }>();
  for (const [list, weight] of [
    [semantic, 1],
    [lexical, 1],
  ] as const)
    list.forEach((hit, rank) => {
      const existing = scores.get(hit.id);
      scores.set(hit.id, {
        hit,
        score: (existing?.score ?? 0) + weight / (60 + rank + 1),
      });
    });
  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 20)
    .map(({ hit, score }) => ({ ...hit, score }));
}
