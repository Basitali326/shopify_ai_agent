// Shared (client + server) plan definitions.
export const PLAN_GROWTH = "Qiyafa Growth";
export const PLAN_PRO = "Qiyafa Pro";

export const PLANS = {
  free: { name: "Free", monthlyChatLimit: 200 },
  growth: { name: "Growth", monthlyChatLimit: 3000 },
  pro: { name: "Pro", monthlyChatLimit: 20000 },
} as const;
