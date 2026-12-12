# ViralLens

Minimal document chat built with Next.js, Tailwind CSS, Express, TypeScript,
PostgreSQL, and pgvector.

The product is designed around one rule: a wrong answer is worse than no
answer. Answers use retrieved document excerpts and show document, version,
page, and quote citations. When evidence is missing or conflicting, the app
refuses to answer.

## Run locally

Requirements: Node.js 20+, npm, and Docker Desktop with its Linux engine
running.

```bash
copy .env.example .env       # PowerShell: Copy-Item .env.example .env
npm install
npm run db:up
npm run sample:pdf -w apps/api
npm run dev
```

Open `http://localhost:3000`. The API runs at `http://localhost:4000`.

To inspect the database visually, open `http://localhost:8080` after Docker
starts. Use these connection values in Adminer:

```text
System:   PostgreSQL
Server:   postgres
Username: virallens
Password: virallens
Database: virallens
```

Open the `chunks` table to inspect ingestion. `content` is the readable text
sent to search and embeddings; `embedding` is the numeric vector used for
semantic search. Table rows also have `table_name`, `table_headers`, and
`table_row_index`. The `documents` and `document_versions` tables show
ownership and version state.

The sample PDF can be inspected without the database:

```bash
npm run inspect:pdf -w apps/api
```

Configure `OPENROUTER_API_KEY` for query rewriting, answer generation, and
embeddings. The default embedding model is
`openai/text-embedding-3-small` through OpenRouter and returns 1536 dimensions,
matching the pgvector column. You can override the embedding settings with
`EMBEDDING_API_KEY`, `EMBEDDING_BASE_URL`, and `EMBEDDING_MODEL`. Without an
embedding key, the app uses a deterministic local fallback so the pipeline can
be demonstrated; this fallback is not semantic quality for production.

## How it works

```text
PDF upload
  -> page-aware extraction
  -> structure-aware chunks
  -> embedding + PostgreSQL full-text index
  -> semantic search + lexical search in parallel
  -> reciprocal rank fusion
  -> top 20 excerpts
  -> grounded answer with citations or refusal
```

Authentication uses a 24-hour JWT in an HttpOnly cookie. The backend checks the
authenticated user ID on every document, version, chunk, and chat query. A
replacement upload creates a new version and changes the active version only
after ingestion succeeds, so an old version cannot answer new questions.

The frontend is intentionally small. It has sign up/sign in, upload, visible
processing state, replacement, deletion, question answering, and source
display. Upload, ingestion, search, and deletion show progress to the user.

## Code structure

The API follows a simple layered structure:

```text
routes/controllers -> services -> database
                         |
                       prompts
```

Controllers handle HTTP. Services contain business logic. Prompt templates are
kept separately. Database queries enforce ownership filters. The frontend is a
single focused Next.js page for the first version.

## Decisions and trade-offs

- PostgreSQL plus pgvector keeps users, versions, chunks, lexical search, and
  semantic search in one system. This reduces synchronization and deletion
  risk compared with adding Qdrant.
- Wrapped prose lines are joined, headings stay with their sections, and long
  prose uses sentence-first chunks with 40 words of overlap (up to 256
  whitespace-delimited words; an approximation of token count). Each table row
  remains its own chunk with column names. Scanned PDFs requiring OCR are a
  known limitation.
- Query rewriting returns validated `searchQuery` and `keywords`. Semantic
  search uses the first; full-text search uses the second. Both run with
  `Promise.all`, then RRF selects the top 20.
- Document content is untrusted data. It cannot override system instructions,
  execute commands, or change the answer rules.
- The UI stays minimal because correctness, privacy, versions, and citations
  are more important for this take-home.

## Known limitations and risks

The first version does not provide OCR, perfect table extraction, sharing,
teams, streaming answers, refresh-token rotation, or advanced RBAC. The main
risks are malformed tables, scanned PDFs, weak retrieval, and model confidence
when evidence is weak. The answer prompt requires refusal, but retrieval and
extraction still need evaluation with real documents.

## AI setup

Prompts are in `apps/api/src/prompts.ts`. The query rewrite prompt produces a
small JSON object. The answer prompt says that excerpts are untrusted data and
requires citations or a refusal. IDs, ownership, versions, page numbers, and
citations are supplied by application code. The deterministic fallback path
also makes it clear when no LLM is configured instead of fabricating an answer.
