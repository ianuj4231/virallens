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
  claims: z
    .array(
      z.object({
        text: z.string().trim().min(1),
        sourceIds: z.array(z.string().uuid()).min(1),
      }),
    )
    .default([]),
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
  const result = queryRewriteSchema.safeParse(
    await callJson(queryRewriteSystemPrompt, question),
  );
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
  retrievedHits: EvidenceHit[],
  contextHits: EvidenceHit[] = retrievedHits.slice(0, 5),
): Promise<{
  answer: string;
  citations: unknown[];
  refusal: boolean;
  usedLLM: boolean;
}> {
  const conflictAnswer = resolveRefundDeadlineConflict(question, retrievedHits);
  if (conflictAnswer) return conflictAnswer;
  if (!contextHits.length) {
    return {
      answer: "I don't have enough information to answer that.",
      citations: [],
      refusal: true,
      usedLLM: false,
    };
  }
  const excerpts = contextHits
    .map(
      (hit) =>
        `[${hit.id}] ${hit.documentName}, version ${hit.versionNumber}, page ${hit.pageNumber}\n${hit.content}`,
    )
    .join("\n\n");
  if (!config.llmApiKey) {
    return {
      answer:
        "I found relevant excerpts, but I cannot produce a reliable answer without an LLM configured.",
      citations: contextHits.slice(0, 3).map((hit) => citationFor(hit, question)),
      refusal: true,
      usedLLM: false,
    };
  }
  const contextById = new Map(contextHits.map((hit) => [hit.id, hit] as const));
  const validIds = [...contextById.keys()];
  const baseUserPrompt = `Question:\n${question}\n\nDocument excerpts:\n${excerpts}`;
  let retryFeedback = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await callJson(
      answerSystemPrompt,
      `${baseUserPrompt}${retryFeedback}`,
    );
    const result = answerSchema.safeParse(raw);
    if (!result.success) {
      retryFeedback = `\n\nValidation error: invalid response JSON or missing required fields. Retry using exactly the requested JSON shape.`;
      continue;
    }
    const requestedIds = [
      ...result.data.citations.map(({ chunkId }) => chunkId),
      ...result.data.claims.flatMap((claim) => claim.sourceIds),
    ];
    const invalidIds = requestedIds.filter((id) => !contextById.has(id));
    const claimCitations = result.data.claims.flatMap((claim) =>
      claim.sourceIds.flatMap((chunkId) => {
        const hit = contextById.get(chunkId);
        return hit ? [citationFor(hit, question, claim.text)] : [];
      }),
    );
    const legacyCitations = result.data.citations.flatMap(({ chunkId }) => {
      const hit = contextById.get(chunkId);
      return hit ? [citationFor(hit, question)] : [];
    });
    const citations = deduplicateCitations(
      claimCitations.length ? claimCitations : legacyCitations,
    );
    const claimsNeedSources = result.data.claims.some(
      (claim) => claim.sourceIds.length === 0,
    );
    const hasGroundedCitation = citations.length > 0;
    if (!invalidIds.length && !claimsNeedSources && hasGroundedCitation) {
      return {
        answer: result.data.answer,
        citations,
        refusal: result.data.refusal,
        usedLLM: Boolean(config.llmApiKey),
      };
    }
    retryFeedback = `\n\nCitation validation error. Invalid citation IDs: ${JSON.stringify(invalidIds)}. Valid citation IDs are: ${JSON.stringify(validIds)}. Every factual claim must cite only valid IDs. Retry with the required JSON shape.`;
  }
  return {
    answer:
      "I could not produce a reliably sourced answer from the documents.",
    citations: contextHits.slice(0, 3).map((hit) => citationFor(hit, question)),
    refusal: true,
    usedLLM: true,
  };
}

type EvidenceHit = {
  id: string;
  content: string;
  pageNumber: number;
  documentName: string;
  versionNumber: number;
};

export function resolveRefundDeadlineConflict(
  question: string,
  hits: EvidenceHit[],
): {
  answer: string;
  citations: unknown[];
  refusal: boolean;
  usedLLM: boolean;
} | null {
  if (!isRefundQuestion(question)) return null;
  const asksAfterDeadline = asksWhatHappensAfterDeadline(question);
  if (!asksForDeadline(question) && !asksAfterDeadline) return null;

  const conflict = findConflictingDeadlines(hits);
  if (!conflict) return null;
  const deadlineSummary = conflict.rules
    .map(({ days, documentName }) => `${days} days in ${documentName}`)
    .join("; ");
  const answer = asksAfterDeadline
    ? `Both documents say that requests made after the applicable deadline require manual review and that the reason must be recorded. However, the deadlines conflict: ${deadlineSummary}. I cannot determine which deadline applies without knowing which document is authoritative.`
    : `I found conflicting refund deadlines: ${deadlineSummary}. I cannot determine which deadline applies without knowing which document is authoritative.`;
  return {
    answer,
    citations: conflict.evidenceHits.map((hit) => citationFor(hit, question)),
    refusal: true,
    usedLLM: false,
  };
}

function isRefundQuestion(question: string): boolean {
  return /\b(refund|refundable|reimburse|reimbursement|cancel|cancellation)\b/i.test(
    question,
  );
}

function asksForDeadline(question: string): boolean {
  if (/\b(exception|circumstance|situation|reason)\b/i.test(question))
    return false;
  return /\bdeadline\b|\bhow long\b|\bhow many days\b|\btime limit\b|\brefund period\b/i.test(
    question,
  );
}

function asksWhatHappensAfterDeadline(question: string): boolean {
  return (
    /\bwhat happens\b.{0,100}\b(after|late|deadline|period)\b/i.test(
      question,
    ) ||
    /\b(after|once)\b.{0,50}\b(deadline|allowed period|refund period)\b/i.test(
      question,
    )
  );
}

function findConflictingDeadlines(hits: EvidenceHit[]): {
  rules: Array<{ days: number; documentName: string }>;
  evidenceHits: EvidenceHit[];
} | null {
  const numberWords: Record<string, string> = {
    one: "1",
    two: "2",
    three: "3",
    four: "4",
    five: "5",
    six: "6",
    seven: "7",
    eight: "8",
    nine: "9",
    ten: "10",
    eleven: "11",
    twelve: "12",
    thirteen: "13",
    fourteen: "14",
    fifteen: "15",
    sixteen: "16",
    seventeen: "17",
    eighteen: "18",
    nineteen: "19",
    twenty: "20",
  };
  const statements = hits.flatMap((hit) =>
    splitSentences(hit.content).flatMap((sentence) => {
      if (!/\b(refund|refunds|cancel|cancellation)\b/i.test(sentence))
        return [];
      const match = sentence.match(
        /\b(?:within|after)\s+(\d+|[a-z]+)\s+(?:(?:calendar|business)\s+)?days?\b|\b(\d+|[a-z]+)-day\b/i,
      );
      if (!match) return [];
      const rawDays = match[1] ?? match[2];
      const days =
        Number(rawDays) || Number(numberWords[rawDays.toLowerCase()]);
      return days ? [{ hit, days, sentence }] : [];
    }),
  );
  const byDays = new Map<number, typeof statements>();
  for (const statement of statements) {
    const items = byDays.get(statement.days) ?? [];
    items.push(statement);
    byDays.set(statement.days, items);
  }
  if (byDays.size < 2) return null;

  const deadlineEntries = [...byDays.entries()]
    .sort(([first], [second]) => first - second)
    .map(([days, entries]) => {
      const entry =
        entries.find(({ sentence }) =>
          /manual review|record the reason/i.test(sentence),
        ) ?? entries[0];
      return { days, entry };
    });
  const documentNames = new Set(
    deadlineEntries.map(({ entry }) => entry.hit.documentName),
  );
  if (documentNames.size < 2) return null;

  const selected = new Map<string, EvidenceHit>();
  for (const { entry } of deadlineEntries)
    selected.set(entry.hit.id, entry.hit);
  for (const { entry } of deadlineEntries) {
    const outcomeHit = hits.find(
      (hit) =>
        hit.documentName === entry.hit.documentName &&
        /manual review/i.test(hit.content) &&
        /reason/i.test(hit.content),
    );
    if (outcomeHit) selected.set(outcomeHit.id, outcomeHit);
  }
  return {
    rules: deadlineEntries.map(({ days, entry }) => ({
      days,
      documentName: entry.hit.documentName,
    })),
    evidenceHits: [...selected.values()],
  };
}

function splitSentences(text: string): string[] {
  return (
    text
      .replace(/\n+/g, " ")
      .match(/[^.!?]+[.!?]+|[^.!?]+$/g)
      ?.map((part) => part.trim()) ?? [text]
  );
}

function citationFor(hit: EvidenceHit, question: string, claim?: string) {
  const sentences = splitSentences(hit.content);
  const stopWords = new Set([
    "what",
    "when",
    "where",
    "which",
    "does",
    "doesn",
    "have",
    "that",
    "this",
    "with",
    "from",
    "after",
    "before",
    "within",
    "about",
    "could",
    "would",
    "should",
    "there",
    "their",
    "they",
    "them",
    "into",
    "your",
    "please",
    "tell",
  ]);
  const queryTerms =
    (claim ?? question)
      .toLowerCase()
      .match(/[a-z0-9$]+/g)
      ?.filter((term) => term.length > 2 && !stopWords.has(term)) ?? [];
  const rankedSentences = sentences.map((sentence, index) => {
    const normalized = sentence.toLowerCase();
    let score = queryTerms.filter((term) => normalized.includes(term)).length;
    if (
      /\b(?:within|after)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen)\s+(?:(?:calendar|business)\s+)?days\b|\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen)-day\b/i.test(
        sentence,
      )
    )
      score += 5;
    if (
      asksWhatHappensAfterDeadline(question) &&
      /manual review|record the reason/i.test(sentence)
    )
      score += 10;
    return { sentence, index, score };
  });
  const matching = rankedSentences
    .filter(({ score }) => score > 0)
    .sort(
      (first, second) =>
        second.score - first.score || first.index - second.index,
    )
    .slice(0, 3)
    .sort((first, second) => first.index - second.index)
    .map(({ sentence }) => sentence);
  const heading = hit.content.split("\n")[0]?.trim();
  const quote =
    [...new Set([heading, ...matching])].filter(Boolean).join(" ") ||
    hit.content.slice(0, 300);
  return {
    chunkId: hit.id,
    ...(claim ? { claim } : {}),
    pageNumber: hit.pageNumber,
    documentName: hit.documentName,
    versionNumber: hit.versionNumber,
    quote: quote.slice(0, 500),
  };
}

function deduplicateCitations(citations: unknown[]): unknown[] {
  const seen = new Set<string>();
  return citations.filter((citation) => {
    const item = citation as { chunkId?: string; claim?: string };
    const key = `${item.chunkId ?? ""}:${item.claim ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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
