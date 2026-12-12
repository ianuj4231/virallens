import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";

const output = path.resolve(process.argv[2] ?? "architecture.pdf");
fs.mkdirSync(path.dirname(output), { recursive: true });
const pdf = new PDFDocument({ size: "LETTER", margin: 42 });
pdf.pipe(fs.createWriteStream(output));

function box(
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  pdf.roundedRect(x, y, width, height, 6).lineWidth(1).stroke();
  pdf
    .fontSize(9)
    .text(text, x + 8, y + 8, {
      width: width - 16,
      height: height - 16,
      align: "center",
    });
}
function arrow(x: number, y: number, length: number) {
  pdf
    .moveTo(x, y)
    .lineTo(x, y + length)
    .stroke();
  pdf
    .moveTo(x, y + length)
    .lineTo(x - 4, y + length - 7)
    .stroke();
  pdf
    .moveTo(x, y + length)
    .lineTo(x + 4, y + length - 7)
    .stroke();
}

pdf
  .fontSize(18)
  .text("ViralLens: how a PDF becomes an answer", { align: "center" });
pdf
  .fontSize(10)
  .text("Page 1: upload and ingestion", { align: "center" })
  .moveDown();
box("User uploads a PDF", 190, 90, 230, 36);
arrow(305, 126, 20);
box("Express receives it and checks the signed-in user", 150, 146, 310, 38);
arrow(305, 184, 20);
box("pdfjs-dist reads every page and keeps text positions", 135, 204, 340, 38);
arrow(305, 242, 20);
box("Group nearby text into visual lines", 170, 262, 270, 36);
arrow(305, 298, 20);
box("Table? Keep headers and one complete row per chunk", 80, 318, 205, 52);
box(
  "Prose? Keep headings, join wrapped lines, then split long prose",
  325,
  318,
  245,
  52,
);
pdf
  .fontSize(10)
  .text("The two paths meet here", 247, 382, { width: 120, align: "center" });
arrow(305, 398, 20);
box(
  "Save readable content, page data, full-text index, and embedding in PostgreSQL",
  105,
  418,
  400,
  50,
);
arrow(305, 468, 20);
box(
  "Current prose baseline: up to 256 words with 40 words repeated between chunks",
  105,
  488,
  400,
  48,
);
pdf
  .fontSize(9)
  .text(
    "Layout rule: pdfjs-dist returns text plus x/y positions. Repeated x positions across nearby lines suggest columns and a table. Nearby lines without repeated columns become prose. This is a coordinate heuristic, not OCR or a vision model.",
    65,
    555,
    { width: 470, align: "center" },
  );
pdf
  .fontSize(9)
  .text(
    "Hierarchy saved: document -> version -> page -> section/table -> chunk. Each chunk keeps readable content, page number, section title, and table metadata.",
    65,
    620,
    { width: 470, align: "center" },
  );

pdf.addPage();
pdf
  .fontSize(18)
  .text("ViralLens: from question to cited answer", { align: "center" });
pdf
  .fontSize(10)
  .text("Page 2: retrieval and answer generation", { align: "center" })
  .moveDown();
box("User asks a question", 190, 88, 230, 36);
arrow(305, 124, 18);
box("LLM rewrite returns JSON: searchQuery + keywords", 145, 142, 320, 42);
arrow(305, 184, 18);
box("Semantic search: embed searchQuery and compare vectors", 55, 202, 225, 52);
box(
  "Lexical search: search keywords in PostgreSQL text index",
  330,
  202,
  225,
  52,
);
pdf
  .fontSize(9)
  .text("asyncio.gather / Promise.all", 240, 274, {
    width: 130,
    align: "center",
  });
arrow(305, 290, 18);
box(
  "RRF combines the lists and keeps a pool of 20 candidates",
  125,
  310,
  360,
  45,
);
arrow(305, 355, 18);
box("Send the top 5 candidates to the final LLM", 150, 375, 310, 40);
arrow(305, 415, 18);
box("Zod validates the structured answer and citation IDs", 145, 435, 320, 42);
arrow(305, 477, 18);
box(
  "Answer, or refuse when evidence is missing or conflicting",
  115,
  497,
  380,
  45,
);
pdf
  .fontSize(9)
  .text(
    "Each citation shows document name, version, page, and a quote. Cross-encoder reranking is intentionally left out for this take-home because it would add another model step, latency, and free-tier calls.",
    70,
    570,
    { width: 460, align: "center" },
  );
pdf
  .fontSize(9)
  .text(
    "PostgreSQL keeps users, documents, versions, chunks, search_vector, embeddings, table headers, and row indexes. Search filters by user and active_version_id.",
    70,
    630,
    { width: 460, align: "center" },
  );
pdf
  .fontSize(8)
  .text(
    "Why rewrite? People add polite words and multiple conditions. searchQuery preserves meaning for embeddings; keywords preserve exact dates, names, and terms for lexical search. The rewrite LLM prepares search only; it does not answer.",
    65,
    690,
    { width: 470, align: "center" },
  );
pdf.end();
console.log(`Wrote ${output}`);
