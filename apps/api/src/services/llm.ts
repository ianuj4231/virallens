import crypto from "node:crypto";
import { config } from "../config";
import { SearchQuery } from "../types";
import { answerSystemPrompt, queryRewriteSystemPrompt } from "../prompts";

async function callJson(system: string, user: string): Promise<unknown | null> {
  if (!config.llmApiKey) return null;
  const response = await fetch(`${config.llmBaseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.llmApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.llmModel,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });
  if (!response.ok) throw new Error(`LLM request failed: ${response.status}`);
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return JSON.parse(data.choices?.[0]?.message?.content ?? "null");
}

export async function rewriteQuery(question: string): Promise<SearchQuery> {
  const result = (await callJson(
    queryRewriteSystemPrompt,
    question,
  )) as Partial<SearchQuery> | null;
  if (result?.searchQuery && Array.isArray(result.keywords)) {
    return {
      searchQuery: result.searchQuery,
      keywords: result.keywords
        .filter((x): x is string => typeof x === "string")
        .slice(0, 12),
    };
  }
  return {
    searchQuery: question,
    keywords: question
      .split(/\s+/)
      .filter((word) => word.length > 2)
      .slice(0, 12),
  };
}

export async function answerQuestion(
  question: string,
  hits: Array<{
    id: string;
    content: string;
    pageNumber: number;
    documentName: string;
    versionNumber: number;
  }>,
): Promise<{ answer: string; citations: unknown[]; refusal: boolean }> {
  const excerpts = hits
    .map(
      (hit) =>
        `[${hit.id}] ${hit.documentName}, version ${hit.versionNumber}, page ${hit.pageNumber}\n${hit.content}`,
    )
    .join("\n\n");
  const result = (await callJson(
    answerSystemPrompt,
    `Question:\n${question}\n\nDocument excerpts:\n${excerpts}`,
  )) as { answer?: string; citations?: unknown[]; refusal?: boolean } | null;
  if (result?.answer)
    return {
      answer: result.answer,
      citations: result.citations ?? [],
      refusal: Boolean(result.refusal),
    };
  if (!hits.length)
    return {
      answer: "I don't have enough information to answer that.",
      citations: [],
      refusal: true,
    };
  return {
    answer:
      "I found relevant excerpts, but I cannot produce a reliable answer without an LLM configured.",
    citations: hits
      .slice(0, 3)
      .map((hit) => ({
        chunkId: hit.id,
        pageNumber: hit.pageNumber,
        documentName: hit.documentName,
        versionNumber: hit.versionNumber,
        quote: hit.content.slice(0, 300),
      })),
    refusal: true,
  };
}

export async function embed(text: string): Promise<number[]> {
  if (config.embeddingApiKey) {
    const response = await fetch(`${config.embeddingBaseUrl}/embeddings`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.embeddingApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.embeddingModel,
        input: text,
        dimensions: 1536,
      }),
    });
    if (response.ok) {
      const data = (await response.json()) as {
        data?: Array<{ embedding?: number[] }>;
      };
      if (data.data?.[0]?.embedding?.length === 1536)
        return data.data[0].embedding;
    }
  }
  const vector = Array.from({ length: 1536 }, () => 0);
  for (let i = 0; i < text.length; i += 1)
    vector[
      crypto.createHash("sha256").update(`${text[i]}:${i}`).digest()[0] % 1536
    ] += 1;
  const magnitude =
    Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => value / magnitude);
}

export function vectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}
