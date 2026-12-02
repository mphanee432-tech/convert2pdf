// Independent expected active-branch records. The fixture server never reads this oracle.
export const expectedMessages = [
  { id: "m01", role: "user", text: "First archived question." },
  { id: "m02", role: "assistant", text: "తెలుగు हिन्दी العربية 中文" },
  { id: "m03", role: "user", text: "Repeat this line." },
  {
    id: "m04",
    role: "assistant",
    text: "Combining: e\u0301. Math: ∀x ∈ ℝ ⇒ x² ≥ 0.",
  },
  { id: "m05", role: "user", text: "Repeat this line." },
  {
    id: "m06",
    role: "assistant",
    text: "Expandable answer. Full explanation.",
  },
  { id: "m07", role: "assistant", text: "Streaming finished: α β γ." },
  { id: "m08", role: "user", text: "Code with spaces follows." },
  { id: "m09", role: "assistant", text: "  if (x) {\n    keep();  \n  }\n" },
  { id: "m10", role: "assistant", text: "Newer answer." },
  { id: "m11", role: "user", text: "A newer request." },
  { id: "m12", role: "assistant", text: "Last accessible message." },
].map((message, sourceOrder) => ({
  ...message,
  type: "conversation-message",
  provenance: { sourceOrder },
}));
