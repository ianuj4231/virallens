import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "../../..", ".env") });

export const config = {
  port: Number(process.env.API_PORT ?? 4000),
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:3000",
  databaseUrl:
    process.env.DATABASE_URL ??
    "postgresql://virallens:virallens@localhost:5432/virallens",
  jwtSecret: process.env.JWT_SECRET ?? "local-development-secret-change-me",
  uploadDir: process.env.UPLOAD_DIR ?? "uploads",
  llmApiKey: process.env.OPENROUTER_API_KEY ?? process.env.OPENAI_API_KEY,
  llmBaseUrl: process.env.LLM_BASE_URL ?? "https://openrouter.ai/api/v1",
  llmModel: process.env.LLM_MODEL ?? "openai/gpt-4o-mini",
  embeddingModel:
    process.env.EMBEDDING_MODEL ?? "openai/text-embedding-3-small",
  embeddingBaseUrl:
    process.env.EMBEDDING_BASE_URL ??
    process.env.LLM_BASE_URL ??
    "https://openrouter.ai/api/v1",
  embeddingApiKey:
    process.env.EMBEDDING_API_KEY ??
    process.env.OPENAI_API_KEY ??
    process.env.OPENROUTER_API_KEY,
};
