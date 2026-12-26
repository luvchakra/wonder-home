/** One page a person can read on a phone: what failed first, every conversation underneath. */
const escape = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** A broken check or a judge's "wrong" fails a scenario; "weak" is worth a look. */
export function outcome(result) {
  if (result.error || result.steps.some((step) => step.verdict === "fail") || result.judged?.verdict === "wrong") return "fail";
  return result.judged?.verdict === "weak" ? "weak" : "pass";
}

const WORD = { fail: "Failed", weak: "Weak", pass: "Passed" };

export function report(run) {
  const order = ["fail", "weak", "pass"];
  const results = [...run.results].sort((a, b) => order.indexOf(outcome(a)) - order.indexOf(outcome(b)));
  const count = (kind) => results.filter((r) => outcome(r) === kind).length;
  const step = (s) =>
    s.check
      ? `<li class="${s.verdict}"><b>Check:</b> ${escape(s.check)}: ${s.verdict === "pass" ? "yes" : s.verdict === "skipped" ? "needs the real AI" : `no, ${escape(s.detail)}`}</li>`
      : `<li class="${s.verdict}"><p class="said"><b>${escape(s.as)}</b>${s.voice ? " (spoken)" : ""}: ${escape(s.say ?? s.send ?? `photo: ${s.picture}`)}</p><p class="reply">${escape(s.reply)}</p>${s.detail ? `<p class="why">${escape(s.detail)}</p>` : ""}</li>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AI tester results</title><style>
body{font:16px/1.5 system-ui;margin:0 auto;max-width:760px;padding:16px;color:#1f2937;background:#fff}h1{font-size:24px}summary{cursor:pointer;padding:12px 0;font-weight:600}details{border-top:1px solid #d1d5db}ol{padding-left:20px}li{margin:10px 0}.said,.reply,.why{margin:2px 0;white-space:pre-wrap}.reply{padding:8px 12px;background:#f3f4f6;border-radius:8px}.why,li.fail>b,.tag.fail{color:#b91c1c}.tag.weak{color:#92400e}.tag.pass{color:#166534}</style>
<h1>AI tester results</h1><p>${escape(run.when)}. ${results.length} scenarios: ${count("pass")} passed, ${count("weak")} weak, ${count("fail")} failed. ${run.judged ? "Checked by rules and by an AI judge." : "Checked by rules only; no AI judge read these."} ${run.meter.mode === "live" ? `The real AI answered; it cost $${run.meter.spent.toFixed(2)}.` : "The real AI was not used, so WonderHome answered from its own rules."}</p>
${results.map((r) => `<details${outcome(r) === "fail" ? " open" : ""}><summary><span class="tag ${outcome(r)}">${WORD[outcome(r)]}</span> ${escape(r.id)} ${escape(r.title)}</summary>${r.error ? `<p class="why">${escape(r.error)}</p>` : ""}${r.judged ? `<p>${escape(r.judged.why)}</p>` : ""}<ol>${r.steps.map(step).join("")}</ol></details>`).join("\n")}</html>`;
}
