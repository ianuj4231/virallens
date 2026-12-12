import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";

const output = path.resolve("samples", "sample-policy.pdf");
fs.mkdirSync(path.dirname(output), { recursive: true });
const document = new PDFDocument({ autoFirstPage: true });
document.pipe(fs.createWriteStream(output));
document.fontSize(20).text("ViralLens Sample Policy").moveDown();
document.fontSize(14).text("Pricing Policy").moveDown();
document.fontSize(11).text("Plan        Price        User limit");
document.text("Basic       $10          5 users");
document.text("Pro         $30          20 users");
document.addPage().fontSize(14).text("Cancellation Policy").moveDown();
document
  .fontSize(11)
  .text("Customers may cancel within 7 days of purchase for a full refund.");
document.end();
console.log(`Wrote ${output}`);
