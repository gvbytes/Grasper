import type { Finding } from "./findings.js";
import type { Grade, Lesson } from "./lessons.js";

export const PASS_MARK = 60;
export const HIGH_FINDING_PENALTY = 15;

export type ScoreBreakdown = {
  score: number;
  baseScore: number;
  passedLessons: number;
  totalLessons: number;
  passedWeight: number;
  totalWeight: number;
  openHighFindings: number;
  penalty: number;
};

export function computeScoreBreakdown(input: {
  lessons: Lesson[];
  grades: Record<string, Grade>;
  findings: Finding[];
}): ScoreBreakdown {
  const { lessons, grades, findings } = input;

  let totalWeight = 0;
  let passedWeight = 0;
  let passedLessons = 0;

  for (const lesson of lessons) {
    const weight = lesson.security ? 2 : 1;
    totalWeight += weight;
    const grade = grades[lesson.id];
    if (grade && grade.score >= PASS_MARK) {
      passedWeight += weight;
      passedLessons++;
    }
  }

  const baseScore = totalWeight === 0 ? 0 : Math.round((100 * passedWeight) / totalWeight);
  const openHighFindings = findings.filter((f) => f.severity === "high" && f.status === "open").length;
  const penalty = HIGH_FINDING_PENALTY * openHighFindings;
  const score = Math.max(0, Math.min(100, baseScore - penalty));

  return {
    score,
    baseScore,
    passedLessons,
    totalLessons: lessons.length,
    passedWeight,
    totalWeight,
    openHighFindings,
    penalty,
  };
}

export function computeScore(input: {
  lessons: Lesson[];
  grades: Record<string, Grade>;
  findings: Finding[];
}): number {
  return computeScoreBreakdown(input).score;
}
