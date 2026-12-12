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
document.fontSize(11).text("The Pro plan is intended for teams with more than 5 users.");
document.addPage().fontSize(14).text("Pricing Policy - continued").moveDown();
document.fontSize(11).text("Plan        Price        User limit        Support");
document.text("Basic       $10          5 users           Email");
document.text("Pro         $30          20 users          Priority email");
document.text("Business    $80          100 users         Phone");
document.moveDown().text("The table above continues the pricing section from page 1.");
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
