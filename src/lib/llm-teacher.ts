import type { Decision } from "../plugin/guard.js";
import type { AppContext } from "./codebase.js";
import type { Finding } from "./findings.js";
import { GradeSchema, LessonsPayloadSchema, type Grade, type Lesson } from "./lessons.js";

export type TeacherProvider = "gemini" | "anthropic" | "openai" | "cline-pass";

export function detectTeacherProvider(): TeacherProvider {
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (process.env.OPENAI_API_KEY) return "openai";
  return "cline-pass";
}

function extractJson(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate);
}

async function callGemini(system: string, user: string, model: string): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set.");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { responseMimeType: "application/json" },
    }),
  });
  if (!res.ok) throw new Error(`Gemini API ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini API returned empty content.");
  return text;
}

async function callAnthropic(system: string, user: string, model: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set.");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      system,
      messages: [{ role: "user", content: user }],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = data.content?.find((b) => b.type === "text")?.text;
  if (!text) throw new Error("Anthropic API returned empty content.");
  return text;
}

async function callOpenAI(system: string, user: string, model: string): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not set.");
  const baseUrl = (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI API ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error("OpenAI API returned empty content.");
  return text;
}

async function callProvider(
  provider: Exclude<TeacherProvider, "cline-pass">,
  role: "teacher" | "grader",
  system: string,
  user: string
): Promise<string> {
  const envModel =
    role === "teacher"
      ? process.env.TEACHER_MODEL ?? process.env.GRASPER_MODEL
      : process.env.GRADER_MODEL ?? process.env.GRASPER_MODEL;

  if (provider === "gemini") {
    return callGemini(system, user, envModel ?? "gemini-2.5-flash");
  }
  if (provider === "anthropic") {
    return callAnthropic(system, user, envModel ?? "claude-sonnet-4-20250514");
  }
  return callOpenAI(system, user, envModel ?? "gpt-4.1-mini");
}

const LESSON_SYSTEM = `You are the Grasper teacher. You teach a builder the app their AI agent wrote.
Writing rules:
- One fact per sentence. Sentences under 20 words.
- Explain clearly and define technical terms.
- Cite real file names and line numbers from the provided code.
- Lesson 1 is always "How your app works" (risk_level: "low", security: false) tracing files, routes, and one end-to-end request.
- Next, one lesson per high or medium finding, riskiest first (security: true when security-related).
- Next, one lesson for any blocked install or blocked secret.
- Then up to three lessons for the biggest decisions (framework, database, auth).
- Every lesson needs a descriptive slug id (e.g. "sql-injection-login"), reason_check comparing logged reasons against the code, and one explain-back question.
Return ONLY valid JSON matching:
{"lessons":[{"id":"...","title":"...","risk_level":"high|medium|low","security":true,"body":"...","file_refs":[{"path":"...","lines":"..."}],"reason_check":"...","question":"..."}]}`;

const GRADER_SYSTEM = `You are the Grasper grader. Grade a user's explain-back answer against the real code.
Rules:
- Grade against the real code, not just the lesson text.
- Security understanding counts most. A wrong security claim caps the score at 40.
- got_right and missed must be arrays of short, concrete strings.
Return ONLY valid JSON matching:
{"score":0,"got_right":["..."],"missed":["..."]}`;

export async function generateLessonsAnyProvider(input: {
  decisions: Decision[];
  findings: Finding[];
  guardEvents: { kind: string; summary: string }[];
  app: AppContext;
  appDir: string;
}): Promise<Lesson[]> {
  const provider = detectTeacherProvider();
  if (provider === "cline-pass") {
    const { generateLessons } = await import("../adapters/cline/teacher.js");
    return generateLessons(input);
  }

  const userPrompt = `## Decisions logged during the build
${input.decisions.map((d) => `- ${d.topic} = ${d.choice}: ${d.reason}${d.inferred ? " (inferred)" : ""}`).join("\n") || "(none)"}

## Guard events
${input.guardEvents.map((g) => `- [${g.kind}] ${g.summary}`).join("\n") || "(none)"}

## Scan findings
${input.findings.map((f) => `- [${f.severity}] ${f.title} (${f.source}${f.file ? `, ${f.file}${f.line ? `:${f.line}` : ""}` : ""})`).join("\n") || "(none)"}

## App code (${input.app.mode} mode, ${input.app.fileCount} files)
${input.app.text}`;

  const raw = await callProvider(provider, "teacher", LESSON_SYSTEM, userPrompt);
  const parsed = LessonsPayloadSchema.parse(extractJson(raw));
  return parsed.lessons;
}

export async function gradeExplainBackAnyProvider(input: {
  lesson: Lesson;
  answer: string;
  app: AppContext;
  appDir: string;
}): Promise<Grade> {
  const provider = detectTeacherProvider();
  if (provider === "cline-pass") {
    const { gradeExplainBack } = await import("../adapters/cline/teacher.js");
    return gradeExplainBack(input);
  }

  const userPrompt = `Lesson: ${input.lesson.title}
Question: ${input.lesson.question}
Files: ${input.lesson.file_refs.map((r) => `${r.path}:${r.lines}`).join(", ") || "(none)"}

User's answer:
${input.answer}

App code (${input.app.mode} mode):
${input.app.text}`;

  const raw = await callProvider(provider, "grader", GRADER_SYSTEM, userPrompt);
  return GradeSchema.parse(extractJson(raw));
}
