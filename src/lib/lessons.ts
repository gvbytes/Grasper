
export type Lesson = {
  id: string;
  title: string;
  risk_level: "high" | "medium" | "low";
  security: boolean;
  body: string;
  file_refs: { path: string; lines: string }[];
  reason_check: string;
  question: string;
};

export type Grade = {
  score: number;
  got_right: string[];
  missed: string[];
};
