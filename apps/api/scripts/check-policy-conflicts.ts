import assert from "node:assert/strict";
import { resolveRefundDeadlineConflict } from "../src/services/llm";

const evidence = [
  {
    id: "long-policy-page-1",
    documentName: "virallens-long-recursive-policy.pdf",
    versionNumber: 1,
    pageNumber: 1,
    content:
      "Return policy\nA customer may request a full refund within fifteen calendar days after the purchase date. If the request arrives after the allowed period, the support team must record the reason and send the case for manual review.",
  },
  {
    id: "sample-decision-rule",
    documentName: "sample-policy.pdf",
    versionNumber: 1,
    pageNumber: 3,
    content:
      "Decision rule\nRefunds requested after 7 days require manual review. The support team must record the reason for approval.",
  },
  {
    id: "pricing-row",
    documentName: "sample-policy.pdf",
    versionNumber: 1,
    pageNumber: 2,
    content: "Table: Pricing\nPlan: Pro | Price: $30 | User limit: 20 users",
  },
];

const outcome = resolveRefundDeadlineConflict(
  "What happens when a refund request arrives after the allowed period?",
  evidence,
);
assert.ok(outcome, "post-deadline question should flag different deadlines");
assert.equal(outcome.refusal, true);
assert.match(outcome.answer, /manual review/i);
assert.match(outcome.answer, /7 days/);
assert.match(outcome.answer, /15 days/);
const outcomeCitations = outcome.citations as Array<{
  documentName: string;
  quote: string;
}>;
assert.equal(outcomeCitations.length, 2);
assert.deepEqual(
  new Set(outcomeCitations.map((citation) => citation.documentName)),
  new Set(["sample-policy.pdf", "virallens-long-recursive-policy.pdf"]),
);
assert.ok(
  outcomeCitations.every((citation) => /manual review/i.test(citation.quote)),
);
const originalPolicyCitation = outcomeCitations.find((citation) =>
  citation.documentName.includes("sample-policy"),
);
const longPolicyCitation = outcomeCitations.find((citation) =>
  citation.documentName.includes("long-recursive"),
);
assert.match(originalPolicyCitation?.quote ?? "", /after 7 days/i);
assert.match(longPolicyCitation?.quote ?? "", /fifteen calendar days/i);
assert.match(longPolicyCitation?.quote ?? "", /after the allowed period/i);

const deadline = resolveRefundDeadlineConflict(
  "What is the refund deadline?",
  evidence,
);
assert.ok(deadline);
assert.match(deadline.answer, /7 days/);
assert.match(deadline.answer, /15 days/);

assert.equal(
  resolveRefundDeadlineConflict("What is the Pro plan price?", evidence),
  null,
  "unrelated refund evidence must not trigger a conflict refusal",
);
assert.equal(
  resolveRefundDeadlineConflict(
    "What situations can justify an exception to the refund deadline?",
    evidence,
  ),
  null,
  "a question about exception reasons must not be mistaken for a deadline question",
);

console.log("Policy conflict checks passed.");
