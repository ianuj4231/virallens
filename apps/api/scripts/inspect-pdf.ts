import fs from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { chunksFromPage } from "../src/services/ingestion";

async function main(): Promise<void> {
  const file = process.argv[2] ?? "samples/sample-policy.pdf";
  const pdf = await getDocument({
    data: new Uint8Array(await fs.readFile(file)),
    useSystemFonts: true,
  }).promise;
  const chunks = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const text = await page.getTextContent();
    const items = text.items.flatMap((item) =>
      "str" in item
        ? [
            {
              str: item.str,
              x: item.transform[4],
              y: item.transform[5],
              width: item.width,
            },
          ]
        : [],
    );
    chunks.push(...chunksFromPage(items, pageNumber));
  }
  await pdf.destroy();
  console.log(JSON.stringify({ pages: pdf.numPages, chunks }, null, 2));
}
void main();
