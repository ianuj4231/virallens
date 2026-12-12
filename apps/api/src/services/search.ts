import { pool } from "../db";
import { embed, vectorLiteral } from "./llm";
import { SearchHit } from "../types";

export async function semanticSearch(
  userId: string,
  query: string,
  limit = 20,
): Promise<SearchHit[]> {
  const vector = vectorLiteral(await embed(query));
  const result = await pool.query(
    `SELECT c.id, c.content, c.page_number AS "pageNumber", d.name AS "documentName", v.version_number AS "versionNumber", c.block_type AS "blockType", c.section_title AS "sectionTitle", 1 - (c.embedding <=> $1::vector) AS score FROM chunks c JOIN document_versions v ON v.id = c.version_id JOIN documents d ON d.id = v.document_id WHERE d.user_id = $2 AND d.active_version_id = v.id ORDER BY c.embedding <=> $1::vector LIMIT $3`,
    [vector, userId, Math.max(1, Math.min(limit, 100))],
  );
  return result.rows;
}

export async function lexicalSearch(
  userId: string,
  keywords: string[],
  limit = 20,
): Promise<SearchHit[]> {
  const terms = [...new Set(
    keywords.flatMap((keyword) => keyword.split(/\s+/))
      .map((term) => term.replace(/[^\p{L}\p{N}$-]/gu, ""))
      .filter((term) => term.length > 1),
  )];
  const query = terms.map((term) => `"${term}"`).join(" OR ") || "*";
  const result = await pool.query(
    `SELECT c.id, c.content, c.page_number AS "pageNumber", d.name AS "documentName", v.version_number AS "versionNumber", c.block_type AS "blockType", c.section_title AS "sectionTitle", ts_rank_cd(c.search_vector, websearch_to_tsquery('english', $1)) AS score FROM chunks c JOIN document_versions v ON v.id = c.version_id JOIN documents d ON d.id = v.document_id WHERE d.user_id = $2 AND d.active_version_id = v.id AND c.search_vector @@ websearch_to_tsquery('english', $1) ORDER BY score DESC LIMIT $3`,
    [query, userId, Math.max(1, Math.min(limit, 100))],
  );
  return result.rows;
}

export function rrfFusion(
  semantic: SearchHit[],
  lexical: SearchHit[],
  limit = 20,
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
    .slice(0, limit)
    .map(({ hit, score }) => ({ ...hit, score }));
}
