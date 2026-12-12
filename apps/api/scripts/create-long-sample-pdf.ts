import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";

const output = path.resolve(
  process.argv[2] ?? path.join("samples", "long-recursive-policy.pdf"),
);
fs.mkdirSync(path.dirname(output), { recursive: true });

const paragraphOne = `The return policy applies to every purchase made through the customer portal. A customer may request a full refund within fifteen calendar days after the purchase date, provided that the request includes the order number and the reason for cancellation. The support team should confirm the purchase date before approving the request, because the fifteen-day period begins when payment is completed rather than when the customer first contacts support. If the request arrives after the allowed period, the support team must record the reason and send the case for manual review. A manager may approve an exception when a service outage, billing error, or documented accessibility problem prevented the customer from cancelling on time. The approval must be saved with the case so that a later reviewer can understand why the normal rule was not applied. Customers should receive a written decision within three business days. If the refund is approved, the payment provider may require additional time to return the money to the original payment method. The customer should not be promised an exact banking date unless the payment provider has confirmed it. These rules apply to standard subscriptions, annual plans, and promotional purchases unless a separate signed agreement contains a different refund condition. When two documents appear to disagree, staff must use the active version and ask for manual review rather than guessing.`;

const paragraphTwo = `Account cancellation and refund decisions must be kept separate. Cancelling an account stops future renewal, but it does not automatically create a refund for an earlier payment. The support agent must check whether the customer requested cancellation before the renewal date and whether the payment has already settled. If the payment has not settled, the agent may stop the charge and close the request. If the payment has settled, the fifteen-day refund rule applies. Evidence can include the customer message, the payment receipt, the cancellation timestamp, and an internal incident number. The agent should write a short explanation in the case record and should not remove the original message. When an exception is approved, the approval reason must identify the relevant incident or billing error. When an exception is rejected, the response should explain the normal deadline and provide the escalation route. This process keeps the decision understandable to another person who reviews the case later. It also prevents a short note such as refund approved from being separated from the facts that justified the decision.`;
const continuation = `The case record should also identify the document version used for the decision, the person who reviewed the evidence, and the date on which the decision was made. A later reviewer must be able to follow the complete sequence from the original purchase through the customer request, the eligibility check, the approval or rejection, and the final notification. If a policy is replaced while a case is open, the reviewer should use the active policy for new decisions but preserve the earlier policy reference in the case history. This prevents an updated rule from silently changing an old decision. The support team should escalate uncertainty instead of filling gaps with assumptions.`;

const document = new PDFDocument({ size: "LETTER", margin: 54 });
document.pipe(fs.createWriteStream(output));
document.fontSize(20).text("Long Recursive Chunking Policy").moveDown();
document.fontSize(14).text("Return policy").moveDown();
document.fontSize(11).text(`${paragraphOne} ${continuation}`, { width: 500, lineGap: 3 });

document.addPage();
document.fontSize(14).text("Pricing policy - continued").moveDown();
const tableX = 54;
const tableY = 110;
const widths = [130, 90, 120, 150];
const rows = [
  ["Plan", "Price", "User limit", "Support"],
  ["Basic", "$10", "5 users", "Email"],
  ["Pro", "$30", "20 users", "Priority email"],
  ["Business", "$80", "100 users", "Phone"],
];
for (const [rowIndex, row] of rows.entries()) {
  let x = tableX;
  for (const [columnIndex, value] of row.entries()) {
    const width = widths[columnIndex];
    const y = tableY + rowIndex * 30;
    document.rect(x, y, width, 30).stroke();
    document.fontSize(10).text(value, x + 8, y + 9, { width: width - 16 });
    x += width;
  }
}
document.fontSize(11).text(
  "This bordered table continues the pricing section from page 1. Each row should remain a separate table chunk.",
  tableX,
  tableY + rows.length * 30 + 24,
  { width: 500 },
);

document.addPage();
document.fontSize(14).text("Cancellation procedure").moveDown();
document.fontSize(11).text(`${paragraphTwo} ${continuation}`, { width: 500, lineGap: 3 });
document.end();
console.log(`Wrote ${output}`);
