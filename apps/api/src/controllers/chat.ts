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
  res.json({ query, ...answer, sources: hits });
}
