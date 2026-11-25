export interface User {
  id: number;
  email: string;
  role: string;
  twoFactorEnabled?: boolean;
}

export interface Account {
  id: number;
  label: string;
  status: string;
  executionMode: string;
  freelancerUserId?: number | null;
  autobidEnabled?: boolean;
  token?: { expiresAt?: string | null; expired?: boolean; expiringSoon?: boolean } | null;
}

export interface FeedProject {
  id: number;
  freelancerProjectId: number;
  title: string;
  link: string | null;
  language: string | null;
  currency: string;
  budget: { min: number | null; max: number | null };
  projectType: string;
  postedAt: string;
  decision: string | null;
  listing?: Record<string, boolean>;
  client?: { country: string | null; city: string | null; rating: number | null };
  myBid?: { id: number; status: string; amount: number; source: string } | null;
  suggested?: { amount: number; periodDays: number; currency: string } | null;
  aiEligible?: boolean | null;
  sealed?: boolean;
}

export interface BidRow {
  id: number;
  title: string;
  status: string;
  source: string;
  label: string;
  kind: string;
  amount: number;
  periodDays: number;
  currency: string;
  createdAt: string;
  freelancerProjectId: number;
}

export interface SetupChecks {
  ready: boolean;
  includedSkills: number;
  withoutTemplate: { count: number; skills: { skillId: number; name: string }[] };
  withoutAiTemplate: { count: number; skills: { skillId: number; name: string }[] };
}
