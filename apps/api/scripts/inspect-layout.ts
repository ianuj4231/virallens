import fs from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

async function main(): Promise<void> {
  const file = process.argv[2] ?? "samples/sample-policy.pdf";
  const data = new Uint8Array(await fs.readFile(file));
  const document = await getDocument({ data, useSystemFonts: true }).promise;
  const page = await document.getPage(2);
  const content = await page.getTextContent();
  console.log(JSON.stringify(content.items, null, 2));
  await document.destroy();
}

void main();
