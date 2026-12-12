import fs from "node:fs/promises";
import path from "node:path";
import { pool } from "../apps/api/src/db";
import {
  lexicalSearch,
  rrfFusion,
  semanticSearch,
} from "../apps/api/src/services/search";
import { answerQuestion, rewriteQuery } from "../apps/api/src/services/llm";
import { SearchHit } from "../apps/api/src/types";
import { config } from "../apps/api/src/config";

type GoldQuestion = {
  id: string;
  question: string;
  evidencePhrase: string;
  expectedAnswer: string;
  answerMustMention: string[];
};
type GoldenSet = {
  dataset: string;
  version: number;
  documentName: string;
  questions: GoldQuestion[];
};
type SearchQuery = { searchQuery: string; keywords: string[] };

const root = path.resolve(__dirname, "..");
const evalDirectory = path.join(root, "evals");
const initialK = 80;
const answerK = 5;

function recall(retrieved: SearchHit[], relevantIds: Set<string>): number {
  if (!relevantIds.size) return 0;
  const found = new Set(retrieved.map((hit) => hit.id));
  return (
    [...relevantIds].filter((id) => found.has(id)).length / relevantIds.size
  );
}

function precisionAtK(
  retrieved: SearchHit[],
  relevantIds: Set<string>,
  k: number,
): number {
  return (
    retrieved.slice(0, k).filter((hit) => relevantIds.has(hit.id)).length / k
  );
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

async function save(report: Record<string, unknown>): Promise<void> {
  await fs.mkdir(path.join(evalDirectory, "results"), { recursive: true });
  await fs.writeFile(
    path.join(evalDirectory, "results", "latest.json"),
    `${JSON.stringify(report, null, 2)}\n`,
    "utf8",
  );
}

async function main(): Promise<void> {
  const gold = JSON.parse(
    await fs.readFile(path.join(evalDirectory, "golden.json"), "utf8"),
  ) as GoldenSet;
  const reuseRewrites = process.argv.includes("--reuse-rewrites");
  const cachedRewriteById = new Map<string, SearchQuery>();
  let reusedFromRun: string | null = null;
  if (reuseRewrites) {
    const prior = JSON.parse(
      await fs.readFile(
        path.join(evalDirectory, "results", "latest.json"),
        "utf8",
      ),
    ) as {
      startedAt: string;
      questions: Array<{ id: string; rewrittenQuery: SearchQuery }>;
    };
    reusedFromRun = prior.startedAt;
    for (const result of prior.questions)
      cachedRewriteById.set(result.id, result.rewrittenQuery);
  }
  const documentResult = await pool.query(
    `SELECT d.id AS document_id, d.user_id, v.id AS version_id, v.version_number
     FROM documents d
     JOIN document_versions v ON v.id = d.active_version_id
     WHERE d.name = $1 AND v.status = 'ready'
     ORDER BY d.created_at DESC LIMIT 1`,
    [gold.documentName],
  );
  if (!documentResult.rowCount)
    throw new Error(`Upload ${gold.documentName} before running the eval.`);
  const document = documentResult.rows[0] as {
    document_id: string;
    user_id: string;
    version_id: string;
    version_number: number;
  };
  const chunksResult = await pool.query(
    `SELECT c.id, c.content, c.page_number AS "pageNumber", c.block_type AS "blockType",
            c.section_title AS "sectionTitle", c.chunk_index AS "chunkIndex",
            d.name AS "documentName", v.version_number AS "versionNumber"
     FROM chunks c JOIN document_versions v ON v.id = c.version_id
     JOIN documents d ON d.id = v.document_id
     WHERE c.version_id = $1 ORDER BY c.page_number, c.chunk_index`,
    [document.version_id],
  );
  const documentChunks = chunksResult.rows as SearchHit[];
  const report: Record<string, unknown> = {
    status: "running",
    dataset: gold.dataset,
    datasetVersion: gold.version,
    document: gold.documentName,
    documentVersion: document.version_number,
    startedAt: new Date().toISOString(),
    settings: {
      chunking: "existing production chunking; no chunking parameters changed",
      semanticCandidateK: initialK,
      lexicalCandidateK: initialK,
      rrfCandidateK: initialK,
      llmContextK: answerK,
      metricOrder: ["recall@80", "recall@5", "precision@5"],
      precisionDenominator: answerK,
    },
    callBudget: {
      plannedChatCompletionCalls:
        gold.questions.length * (reuseRewrites ? 1 : 2),
      plannedQueryEmbeddingCalls: gold.questions.length,
      reusedQueryRewriteCalls: cachedRewriteById.size,
      reusedRewriteFromRun: reusedFromRun,
      actualChatCompletionCalls: 0,
      actualQueryRewriteCalls: 0,
      actualAnswerGenerationCalls: 0,
      actualQueryEmbeddingCalls: 0,
    },
    questions: [] as Record<string, unknown>[],
  };
  await save(report);

  for (const item of gold.questions) {
    const relevant = documentChunks.filter((chunk) =>
      chunk.content.toLowerCase().includes(item.evidencePhrase.toLowerCase()),
    );
    if (!relevant.length)
      throw new Error(
        `Golden evidence for ${item.id} was not found in the active document chunks.`,
      );
    const relevantIds = new Set(relevant.map((chunk) => chunk.id));

    let rewritten = cachedRewriteById.get(item.id);
    if (!rewritten) {
      if (config.llmApiKey) {
        (
          report.callBudget as { actualChatCompletionCalls: number }
        ).actualChatCompletionCalls += 1;
        (
          report.callBudget as { actualQueryRewriteCalls: number }
        ).actualQueryRewriteCalls += 1;
      }
      rewritten = await rewriteQuery(item.question);
    }
    if (config.embeddingApiKey)
      (
        report.callBudget as { actualQueryEmbeddingCalls: number }
      ).actualQueryEmbeddingCalls += 1;
    const [semantic, lexical] = await Promise.all([
      semanticSearch(document.user_id, rewritten.searchQuery, initialK),
      lexicalSearch(document.user_id, rewritten.keywords, initialK),
    ]);
    const fused = rrfFusion(semantic, lexical, initialK);
    const context = fused.slice(0, answerK);
    const llmAnswer = await answerQuestion(item.question, fused, context);
    if (llmAnswer.usedLLM) {
      (
        report.callBudget as { actualChatCompletionCalls: number }
      ).actualChatCompletionCalls += 1;
      (
        report.callBudget as { actualAnswerGenerationCalls: number }
      ).actualAnswerGenerationCalls += 1;
    }
    const answerText = normalize(llmAnswer.answer);
    const checklist = item.answerMustMention.map((phrase) => ({
      expectedPhrase: phrase,
      present: answerText.includes(normalize(phrase)),
    }));
    const citedIds = new Set(
      (llmAnswer.citations as Array<{ chunkId: string }>).map(
        (citation) => citation.chunkId,
      ),
    );
    const result = {
      id: item.id,
      question: item.question,
      expectedAnswer: item.expectedAnswer,
      expectedEvidence: item.evidencePhrase,
      relevantChunkIds: [...relevantIds],
      rewrittenQuery: rewritten,
      retrieval: {
        semanticCandidates: semantic.length,
        lexicalCandidates: lexical.length,
        fusedCandidates: fused.length,
        recallAt80: {
          semantic: recall(semantic, relevantIds),
          lexical: recall(lexical, relevantIds),
          rrf: recall(fused, relevantIds),
          relevantChunkCount: relevantIds.size,
        },
        recallAt5: recall(context, relevantIds),
        precisionAt5: precisionAtK(context, relevantIds, answerK),
        llmContext: context.map((hit, rank) => ({
          rank: rank + 1,
          chunkId: hit.id,
          pageNumber: hit.pageNumber,
          documentName: hit.documentName,
          relevant: relevantIds.has(hit.id),
          content: hit.content,
        })),
      },
      generatedAnswer: llmAnswer.answer,
      refusal: llmAnswer.refusal,
      citationCheck: {
        citations: llmAnswer.citations,
        atLeastOneRelevantCitation: [...citedIds].some((id) =>
          relevantIds.has(id),
        ),
      },
      answerPhraseChecklist: {
        note: "Literal phrase checks are a quick diagnostic, not a semantic correctness judge.",
        items: checklist,
        matched: checklist.filter((check) => check.present).length,
        total: checklist.length,
      },
    };
    (report.questions as Record<string, unknown>[]).push(result);
    await save(report);
    console.log(
      `${item.id}: recall@80=${result.retrieval.recallAt80.rrf}, recall@5=${result.retrieval.recallAt5}, precision@5=${result.retrieval.precisionAt5}`,
    );
  }

  const results = report.questions as Array<{
    retrieval: {
      recallAt80: { semantic: number; lexical: number; rrf: number };
      recallAt5: number;
      precisionAt5: number;
    };
    citationCheck: { atLeastOneRelevantCitation: boolean };
    answerPhraseChecklist: { matched: number; total: number };
  }>;
  const mean = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length;
  report.summary = {
    evaluatedQuestions: results.length,
    recallAt80: {
      semantic: mean(
        results.map((result) => result.retrieval.recallAt80.semantic),
      ),
      lexical: mean(
        results.map((result) => result.retrieval.recallAt80.lexical),
      ),
      rrf: mean(results.map((result) => result.retrieval.recallAt80.rrf)),
    },
    recallAt5: mean(results.map((result) => result.retrieval.recallAt5)),
    precisionAt5: mean(results.map((result) => result.retrieval.precisionAt5)),
    questionsWithRelevantCitation: results.filter(
      (result) => result.citationCheck.atLeastOneRelevantCitation,
    ).length,
    answerPhraseChecksMatched: results.reduce(
      (sum, result) => sum + result.answerPhraseChecklist.matched,
      0,
    ),
    answerPhraseChecksTotal: results.reduce(
      (sum, result) => sum + result.answerPhraseChecklist.total,
      0,
    ),
  };
  report.status = "complete";
  report.completedAt = new Date().toISOString();
  await save(report);
  console.log(JSON.stringify(report.summary, null, 2));
  console.log(
    `Detailed results: ${path.join(evalDirectory, "results", "latest.json")}`,
  );
}

void main()
  .catch(async (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Evaluation failed: ${message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
