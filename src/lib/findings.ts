
export type Finding = {
  id: string;
  severity: "high" | "medium" | "low";
  title: string;
  file?: string;
  line?: number;
  source: "bandit" | "custom";
  detail: string;
  status: "open" | "fixed";
};
