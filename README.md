# ViralLens

Minimal document chat built with Next.js, Tailwind CSS, Express, TypeScript,
PostgreSQL, and pgvector.

The product is designed around one rule: a wrong answer is worse than no
answer. Answers use retrieved document excerpts and show document, version,
page, and quote citations. When evidence is missing or conflicting, the app
refuses to answer.

## Biggest risks

The current evaluation focuses on one ingestion path: prose chunks of up to
256 whitespace-delimited words with 40 words of overlap, plus one table row per
chunk. This gives us a clear, reproducible baseline, but it does not prove that
the same settings are best for every document.

Real documents vary widely. A short policy, a long contract, a technical
manual, and a table-heavy report may need different chunk sizes and overlap.
The production version should evaluate several candidate strategies, for
example:

```text
256 words without overlap
256 words with overlap
384 words without overlap
384 words with overlap
512 words with overlap
1000 words with overlap
```

For each strategy, it should measure retrieval recall at the candidate pool
size, recall and precision at the number of chunks sent to the answer model,
answer correctness, citation correctness, refusal behavior, token cost, and
latency. It can then choose the strategy per document type or use a safe default
when the evaluation set is too small.

The current take-home implementation does not run every strategy because the
48-hour scope and limited LLM budget favor one transparent baseline. The main
risk is that a chunking strategy that works well on the sample PDF may lose
important context or retrieve too much irrelevant text on unseen documents.
Tables, scanned pages, table continuations, conflicting versions, and OCR
quality are additional ingestion risks. The system should keep refusing when
retrieval evidence is incomplete or conflicting rather than hide these errors
behind a confident answer.

The table parser currently uses PDF coordinates and repeated column positions.
This works for text-based tables with a regular layout, but it is a heuristic,
not a vision model. Scanned or image-only tables may produce no readable text,
and complicated layouts may be interpreted incorrectly. A production system
would add OCR and a layout-aware parser, then evaluate those results before
trusting the extracted table values.

## Architecture

The complete ingestion and question-answering flow is documented here:

- [Architecture flow and decisions](architecture.txt)
- [Two-page architecture PDF](architecture.pdf)

## Demo video

[Watch the ViralLens demo on Loom](https://www.loom.com/share/36bc8a1f5ccc49069edddf60e0ff924c)

## Decisions I would defend

### Multi-step retrieval evaluation

I chose a multi-step evaluation instead of one single end-to-end score. A
single score can show that the final answer became worse, but it does not show
where the quality was lost. The staged report checks the pipeline in order:

```text
semantic search + lexical search
        ↓
recall at the larger candidate pool
        ↓
RRF fused candidates
        ↓
recall and precision at the smaller answer context
        ↓
answer correctness and citation correctness
```

This makes debugging practical. If recall is low, the evidence was not
retrieved. If recall is good but precision is low, retrieval returned too much
unrelated context or the answer context size is poorly chosen. If both are
good but the answer is wrong, the problem is in answer generation or conflict
handling.

### Recall before precision

I optimize for recall first because missing the only relevant chunk makes a
correct answer impossible. The system first keeps a larger candidate pool so
that relevant evidence has a chance to be found. It then measures precision at
the smaller number of chunks sent to the answer model.

Optimizing precision first can make the result look clean by choosing a very
small `k`, but it may silently remove the evidence needed to answer the
question. The trade-off is that a larger candidate pool can contain noise, so
the later precision and citation checks are still necessary before the LLM
sees the final context.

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

## Evaluator setup, step by step

Follow these steps on a fresh Windows machine.

### 1. Install the requirements

Install:

- Git
- Node.js 20 or newer
- Docker Desktop

Open Docker Desktop and wait until it says that Docker is running. Keep Docker
Desktop open while using ViralLens.

### 2. Clone the repository

Open PowerShell and run:

```powershell
git clone https://github.com/ianuj4231/virallens.git
cd virallens
```

### 3. Create the environment file

Create a local environment file from the example:

```powershell
Copy-Item .env.example .env
notepad .env
```

Add an OpenRouter key to `.env`:

```env
OPENROUTER_API_KEY=your_openrouter_key_here
```

An OpenRouter free-tier key can be used for local testing. Free-tier limits
may be reached quickly because query rewriting, embeddings, and answer
generation use model requests. If no key is configured, the app still starts,
but it returns retrieval excerpts instead of generated answers.

Save the file and close Notepad. Do not commit `.env` or share the key.

### 4. Install JavaScript dependencies

From the `virallens` folder, run:

```powershell
npm install
```

### 5. Start PostgreSQL and pgvector

Start Docker services:

```powershell
npm run db:up
```

Check that PostgreSQL is running:

```powershell
docker compose ps
```

The PostgreSQL container should show `Up`.

### 6. Start the frontend and backend

Run:

```powershell
npm run dev
```

This starts both applications:

- Next.js frontend: `http://localhost:3000`
- Express API: `http://localhost:4000`

Keep this terminal open.

### 7. Open ViralLens

Open this address in a browser:

```text
http://localhost:3000
```

Choose **Sign up**, enter an email and password, and submit the form. The
application creates the user in PostgreSQL and stores authentication in an
HTTP-only cookie.

### 8. Upload and chat

Select a PDF and upload it. The backend will extract the PDF text and tables,
create page-aware chunks, create embeddings, create PostgreSQL full-text search
data, and mark the document version ready.

After processing finishes, ask a question such as:

```text
What are the main cancellation rules in this document?
```

The search flow is:

```text
Question
  -> LLM query rewrite
  -> semantic search and lexical search in parallel
  -> reciprocal rank fusion
  -> top 20 candidates, then top 5 chunks for the answer model
  -> grounded LLM answer with citations
```

### 9. Inspect the stored chunks

Adminer is included in Docker. Open:

```text
http://localhost:8080
```

Use these connection values:

```text
System:   PostgreSQL
Server:   postgres
Username: virallens
Password: virallens
Database: virallens
```

Open the `chunks` table and click **Select data**. The `content` column is the
human-readable extracted text. The `embedding` column is numeric vector data
used for semantic search.

To inspect document names, versions, pages, tables, and readable content, run:

```sql
SELECT
  c.id AS chunk_id,
  d.name AS document_name,
  v.version_number,
  c.page_number,
  c.block_type,
  c.section_title,
  c.table_name,
  c.table_row_index,
  c.content
FROM chunks c
JOIN document_versions v ON c.version_id = v.id
JOIN documents d ON v.document_id = d.id
ORDER BY d.name, v.version_number, c.page_number, c.chunk_index;
```

### 10. Stop ViralLens

In the terminal running `npm run dev`, press `Ctrl+C`.

Stop the Docker services with:

```powershell
docker compose down
```

To start the project again later, open Docker Desktop and run:

```powershell
cd virallens
npm run db:up
npm run dev
```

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
  -> top 20 candidates, then top 5 answer excerpts
  -> grounded answer with citations or refusal
```

Authentication uses a 24-hour JWT in an HttpOnly cookie. The backend checks the
authenticated user ID on every document, version, chunk, and chat query. A
replacement upload creates a new version and changes the active version only
after ingestion succeeds, so an old version cannot answer new questions.

The frontend is intentionally small. It has sign up/sign in, upload, visible
processing state, replacement, deletion, question answering, and source
display. Upload, ingestion, search, and deletion show progress to the user.

### Conflicting document evidence

When active documents provide conflicting rules, ViralLens refuses to choose one
as the truth. For example, the original sample says a full refund is available
within 7 days, while the long policy sample says 15 days. The chat response says
that it found conflicting refund deadlines and asks the user to confirm which
document is authoritative. If the question asks what happens after a deadline,
it reports the shared action (manual review and recording the reason), while
also stating that the deadlines differ. It cites the specific deadline and
action text from both documents. Conflicts unrelated to the requested fact do
not trigger a refusal.

The behavior is demonstrated in this screenshot:

[Conflict refusal demo](photos/image_2026-12-12_19-30-16.png)

The full architecture flow, decisions, and trade-offs are in
[architecture.txt](architecture.txt). A visual two-page version can be created
with `npm run architecture:pdf -w apps/api`.

## Retrieval evaluation

The synthetic golden questions in `evals/golden.json` target the long sample
policy PDF. Run them with `npm run eval:rag -w apps/api`. The runner uses the
current chunking and real OpenRouter calls: query rewrite, semantic embedding,
and answer generation. Five questions use at most 10 chat completions (five
rewrites and five answers) and 5 query embeddings. Deterministic conflict
refusals skip answer calls, so actual usage can be lower. The runner records
actual calls in `evals/results/latest.json`. To reuse query rewrites from the
previous run, add `-- --reuse-rewrites`; this avoids up to five rewrite calls.
The checked-in result is historical and predates the latest citation refinements;
rerun the evaluation before treating its answer metrics as current.

The report lists semantic, lexical, and fused Recall@80 first, then fused
Recall@5 and Precision@5 for the five chunks sent to the answer model. Gold
relevant chunks are identified by exact evidence phrases in the target document.
It also records answer citations and a literal phrase checklist; that checklist
is a quick diagnostic, not a semantic judge. The evaluation does not compare
chunking settings or call an LLM judge. The current test account has only 16
searchable chunks, so Recall@80 reaches the corpus ceiling and is a sanity check;
use a larger document set before drawing conclusions about large-corpus recall.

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
  `Promise.all`, then RRF makes a 20-chunk candidate pool. The answer model gets
  the top 5 to reduce unrelated context.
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

Sensitive-data masking is not implemented. If a user uploads personal or
confidential information, that information can appear in chunks, prompts,
logs, answers, and citations. A production system should add configurable
redaction or masking and define what data may be sent to an external model.

Regression gates are also not implemented yet. The evaluation currently gives
us measurements, but it does not block a weaker release. A production release
process should compare the new result with the approved baseline. For example,
if the baseline is 97/100 and a new version scores 90/100, the release should
fail, show a red regression alert, and keep the previous version active or
trigger a rollback. The gate should track retrieval recall, precision,
citation correctness, refusal correctness, and answer correctness rather than
one score alone.

## AI setup

Prompts are in `apps/api/src/prompts.ts`. The query rewrite prompt produces a
small JSON object. The answer prompt says that excerpts are untrusted data and
requires citations or a refusal. IDs, ownership, versions, page numbers, and
citations are supplied by application code. The deterministic fallback path
also makes it clear when no LLM is configured instead of fabricating an answer.
