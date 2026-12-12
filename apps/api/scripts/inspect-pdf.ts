import fs from "node:fs/promises";
import { PDFParse } from "pdf-parse";
import { makeChunks } from "../src/services/ingestion";

async function main(): Promise<void> {
  const file = process.argv[2] ?? "samples/sample-policy.pdf";
  const parser = new PDFParse({ data: await fs.readFile(file) });
  const parsed = await parser.getText({
    lineEnforce: true,
    cellSeparator: " | ",
    cellThreshold: 7,
  });
  const chunks = parsed.pages.flatMap((page) =>
    makeChunks(page.text).map((chunk) => ({ ...chunk, pageNumber: page.num })),
  );
  await parser.destroy();
  console.log(
    JSON.stringify(
      { pages: parsed.total, characters: parsed.text.length, chunks },
      null,
      2,
    ),
  );
}
void main();
