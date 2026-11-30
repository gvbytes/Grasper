import { z } from "zod";

export const LessonSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  risk_level: z.enum(["high", "medium", "low"]),
  security: z.boolean(),
  body: z.string().min(1),
  file_refs: z.array(z.object({ path: z.string(), lines: z.string() })).default([]),
  reason_check: z.string().default(""),
  question: z.string().min(1),
});

export const LessonsPayloadSchema = z.object({
  lessons: z.array(LessonSchema).min(1),
});

export const GradeSchema = z.object({
  score: z.number().min(0).max(100),
  got_right: z.array(z.string()),
  missed: z.array(z.string()),
});

export type Lesson = z.infer<typeof LessonSchema>;
export type Grade = z.infer<typeof GradeSchema>;
