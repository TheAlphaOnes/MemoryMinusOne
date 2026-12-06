/**
 * Mem0's LoCoMo judge prompt (evaluation/metrics/llm_judge.py), word for word,
 * so an Eve answer is graded exactly as bench/qa.ts grades a retrieval answer.
 */
function prompt(question: string, gold: string, generated: string): string {
  return `Your task is to label an answer to a question as 'CORRECT' or 'WRONG'. You will be given the following data:\n    (1) a question (posed by one user to another user), \n    (2) a 'gold' (ground truth) answer, \n    (3) a generated answer\nwhich you will score as CORRECT/WRONG.\n\nThe point of the question is to ask about something one user should know about the other user based on their prior conversations.\nThe gold answer will usually be a concise and short answer that includes the referenced topic, for example:\nQuestion: Do you remember what I got the last time I went to Hawaii?\nGold answer: A shell necklace\nThe generated answer might be much longer, but you should be generous with your grading - as long as it touches on the same topic as the gold answer, it should be counted as CORRECT. \n\nFor time related questions, the gold answer will be a specific date, month, year, etc. The generated answer might be much longer or use relative time references (like "last Tuesday" or "next month"), but you should be generous with your grading - as long as it refers to the same date or time period as the gold answer, it should be counted as CORRECT. Even if the format differs (e.g., "May 7th" vs "7 May"), consider it CORRECT if it's the same date.\n\nNow it's time for the real question:\nQuestion: ${question}\nGold answer: ${gold}\nGenerated answer: ${generated}\n\nFirst, provide a short (one sentence) explanation of your reasoning, then finish with CORRECT or WRONG. \nDo NOT include both CORRECT and WRONG in your response, or it will break the evaluation script.\n\nJust return the label CORRECT or WRONG in a json format with the key as "label".`;
}

export async function judge(question: string, gold: string, generated: string): Promise<boolean> {
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey) throw new Error("SARVAM_API_KEY is not set");
  const body = JSON.stringify({
    model: process.env.MMO_JUDGE ?? "deepseekv4.1-flash-1017",
    messages: [{ role: "user", content: prompt(question, gold, generated) }],
    temperature: 0,
    max_tokens: 200,
    reasoning_effort: "none",
  });
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch("https://api.sarvam.ai/v2/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(120_000),
    });
    if (response.ok) {
      const data = (await response.json()) as { choices: Array<{ message: { content: string | null } }> };
      const text = data.choices[0]?.message.content ?? "";
      return /CORRECT/.test(text.replace(/INCORRECT/g, "WRONG")) && !/"label"\s*:\s*"WRONG"/.test(text);
    }
    if ((response.status !== 429 && response.status < 500) || attempt >= 12) {
      throw new Error(`judge returned ${response.status}: ${(await response.text()).slice(0, 200)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(30_000, 1000 * 2 ** attempt) * (0.5 + Math.random())));
  }
}
