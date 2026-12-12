import crypto from "node:crypto";
import { config } from "../config";
import { SearchQuery } from "../types";
import { answerSystemPrompt, queryRewriteSystemPrompt } from "../prompts";
import { z } from "zod";

const queryRewriteSchema = z.object({
  searchQuery: z.string().trim().min(1),
  keywords: z.array(z.string().trim().min(1)).max(12),
});

const answerSchema = z.object({
  answer: z.string().trim().min(1),
  citations: z.array(z.object({ chunkId: z.string().uuid() })),
  refusal: z.boolean(),
});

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
  const result = queryRewriteSchema.safeParse(await callJson(
    queryRewriteSystemPrompt,
    question,
  ));
  if (result.success) {
    return {
      searchQuery: result.data.searchQuery,
      keywords: result.data.keywords,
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
  const conflictingDeadlineHits = isRefundOrCancellationQuestion(question)
    ? findConflictingDeadlineHits(question, hits)
    : [];
  if (conflictingDeadlineHits.length > 1) {
    return {
      answer:
        "I found conflicting refund deadlines in the documents, so I cannot provide one reliable answer. Please review the cited policies or confirm which document is authoritative.",
      citations: conflictingDeadlineHits.map((hit) => ({
        chunkId: hit.id,
        pageNumber: hit.pageNumber,
        documentName: hit.documentName,
        versionNumber: hit.versionNumber,
        quote: hit.content.slice(0, 300),
      })),
      refusal: true,
    };
  }
  const excerpts = hits
    .map(
      (hit) =>
        `[${hit.id}] ${hit.documentName}, version ${hit.versionNumber}, page ${hit.pageNumber}\n${hit.content}`,
    )
    .join("\n\n");
  const result = answerSchema.safeParse(await callJson(
    answerSystemPrompt,
    `Question:\n${question}\n\nDocument excerpts:\n${excerpts}`,
  ));
  if (result.success) {
    const citations = result.data.citations.flatMap(({ chunkId }) => {
      const hit = hits.find((candidate) => candidate.id === chunkId);
      return hit
        ? [{
            chunkId: hit.id,
            pageNumber: hit.pageNumber,
            documentName: hit.documentName,
            versionNumber: hit.versionNumber,
            quote: hit.content.slice(0, 300),
          }]
        : [];
    });
    const hasGroundedCitation = citations.length > 0;
    return {
      answer:
        !result.data.refusal && !hasGroundedCitation
          ? "I don't have enough information to answer that."
          : result.data.answer,
      citations,
      refusal: result.data.refusal || !hasGroundedCitation,
    };
  }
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

function isRefundOrCancellationQuestion(question: string): boolean {
  return /\b(refund|refundable|reimburse|reimbursement|cancel|cancellation|deadline|days after purchase|trial period)\b/i.test(question);
}

function findConflictingDeadlineHits(
  question: string,
  hits: Array<{ id: string; content: string; pageNumber: number; documentName: string; versionNumber: number }>,
) {
  const numberWords: Record<string, string> = {
    one: "1", two: "2", three: "3", four: "4", five: "5", six: "6",
    seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11",
    twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15",
    sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19", twenty: "20",
  };
  const queryTerms = new Set(
    question
      .toLowerCase()
      .replace(/[^a-z0-9$]+/g, " ")
      .split(/\s+/)
      .filter((term) => term.length > 2 && !new Set(["what", "the", "and", "for", "this", "that", "with", "after", "from"]).has(term)),
  );
  const deadlineHits = hits.flatMap((hit) => {
    if (!/(refund|cancel)/i.test(hit.content)) return [];
    const contentTerms = new Set(hit.content.toLowerCase().replace(/[^a-z0-9$]+/g, " ").split(/\s+/));
    const matchingTerms = [...queryTerms].filter((term) => contentTerms.has(term));
    if (matchingTerms.length === 0) return [];
    const values = [...hit.content.matchAll(/\b(?:within|after)\s+(\d+|[a-z]+)\s+(?:calendar\s+)?days\b/gi)]
      .map((match) => numberWords[match[1].toLowerCase()] ?? match[1]);
    return values.length ? [{ hit, values: new Set(values) }] : [];
  });
  const distinctValues = new Set(deadlineHits.flatMap(({ values }) => [...values]));
  return distinctValues.size > 1
    ? deadlineHits.map(({ hit }) => hit)
    : [];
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
    if (!response.ok)
      throw new Error(`Embedding request failed: ${response.status}`);
    const data = (await response.json()) as {
      data?: Array<{ embedding?: number[] }>;
    };
    const embedding = data.data?.[0]?.embedding;
    if (!embedding || embedding.length !== 1536)
      throw new Error("Embedding provider returned an unexpected vector size.");
    return embedding;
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
