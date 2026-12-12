import fs from "node:fs/promises";
import path from "node:path";
import { Response } from "express";
import { z } from "zod";
import { AuthRequest } from "../types";
import { lexicalSearch, rrfFusion, semanticSearch } from "../services/search";
import { answerQuestion, rewriteQuery } from "../services/llm";

const body = z.object({ question: z.string().min(3).max(2000) });
export async function chat(req: AuthRequest, res: Response): Promise<void> {
  const { question } = body.parse(req.body);
  const query = await rewriteQuery(question);
  const [semantic, lexical] = await Promise.all([
    semanticSearch(req.user!.id, query.searchQuery),
    lexicalSearch(req.user!.id, query.keywords),
  ]);
  const hits = rrfFusion(semantic, lexical);
  const answer = await answerQuestion(question, hits);
  await writeRetrievalLog({
    question,
    query,
    semanticCandidates: semantic,
    lexicalCandidates: lexical,
    fusedCandidates: hits,
    answer,
  });
  res.json({ query, ...answer, sources: hits });
}

async function writeRetrievalLog(payload: Record<string, unknown>): Promise<void> {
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
