import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";

const output = path.resolve(
  process.argv[2] ?? path.join("samples", "sample-policy.pdf"),
);
fs.mkdirSync(path.dirname(output), { recursive: true });
const document = new PDFDocument({ autoFirstPage: true });
document.pipe(fs.createWriteStream(output));
document.fontSize(20).text("ViralLens Demo Policy").moveDown();
document.fontSize(14).text("Overview").moveDown();
document
  .fontSize(11)
  .text(
    "This three-page document is for testing upload, page citations, versioning, and table continuation.",
  )
  .moveDown();
document.fontSize(14).text("Pricing Policy").moveDown();
document
  .fontSize(11)
  .text("The Pro plan is intended for teams with more than 5 users.");
document.addPage().fontSize(14).text("Pricing Policy - continued").moveDown();
const tableX = 72;
const tableY = 145;
const columnWidths = [130, 90, 120, 150];
const rowHeight = 28;
const tableRows = [
  ["Plan", "Price", "User limit", "Support"],
  ["Basic", "$10", "5 users", "Email"],
  ["Pro", "$30", "20 users", "Priority email"],
  ["Business", "$80", "100 users", "Phone"],
];
let currentY = tableY;
for (const row of tableRows) {
  let currentX = tableX;
  for (const [columnIndex, value] of row.entries()) {
    const width = columnWidths[columnIndex];
    document.rect(currentX, currentY, width, rowHeight).stroke();
    document
      .fontSize(10)
      .text(value, currentX + 8, currentY + 8, { width: width - 16 });
    currentX += width;
  }
  currentY += rowHeight;
}
document
  .fontSize(11)
  .text(
    "The bordered table above continues the pricing section from page 1.",
    72,
    currentY + 20,
  );
document.addPage().fontSize(14).text("Cancellation Policy").moveDown();
document
  .fontSize(11)
  .text("Customers may cancel within 7 days of purchase for a full refund.")
  .moveDown();
document.fontSize(14).text("Decision rule").moveDown();
document
  .fontSize(11)
  .text(
    "Refunds requested after 7 days require manual review. The support team must record the reason for approval.",
  );
document.end();
console.log(`Wrote ${output}`);
