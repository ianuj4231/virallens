import fs from "node:fs/promises";
import path from "node:path";
import { Response } from "express";
import { z } from "zod";
import { AuthRequest } from "../types";
import { lexicalSearch, rrfFusion, semanticSearch } from "../services/search";
import { answerQuestion, rewriteQuery } from "../services/llm";

const body = z.object({ question: z.string().trim().min(2).max(2000) });
export async function chat(req: AuthRequest, res: Response): Promise<void> {
  const parsed = body.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Enter a question using at least 2 characters." });
    return;
  }
  const { question } = parsed.data;
  if (isSmallTalk(question)) {
    res.json({
      query: { searchQuery: question, keywords: [] },
      answer:
        "Hi! I'm ready to answer questions about your uploaded documents.",
      citations: [],
      refusal: false,
      sources: [],
    });
    return;
  }
  const query = await rewriteQuery(question);
  const [semantic, lexical] = await Promise.all([
    semanticSearch(req.user!.id, query.searchQuery),
    lexicalSearch(req.user!.id, query.keywords),
  ]);
  const hits = rrfFusion(semantic, lexical);
  const answerContext = hits.slice(0, 5);
  const answerResult = await answerQuestion(question, hits, answerContext);
  const { usedLLM, ...answer } = answerResult;
  await writeRetrievalLog({
    question,
    query,
    semanticCandidates: semantic,
    lexicalCandidates: lexical,
    fusedCandidates: hits,
    answerContext,
    answer,
    usedLLM,
  });
  res.json({ query, ...answer, sources: hits });
}

function isSmallTalk(question: string): boolean {
  const normalized = question
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /^(?:(?:hi|hello|hey)(?: how are you| how r u)?|good morning|good afternoon|good evening|how are you|how r u|thanks|thank you|who are you)(\s+please)?$/.test(
    normalized,
  );
}

async function writeRetrievalLog(
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    const directory = path.resolve(__dirname, "../../../../logsqn1");
    await fs.mkdir(directory, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    await fs.writeFile(
      path.join(directory, `${timestamp}.json`),
      `${JSON.stringify({ loggedAt: new Date().toISOString(), ...payload }, null, 2)}\n`,
      "utf8",
    );
  } catch (error) {
    console.error("Could not write retrieval log", error);
  }
}
