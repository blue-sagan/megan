export type WorkspaceView =
  | "companion"
  | "projects"
  | "routines"
  | "skills"
  | "video"
  | "models"
  | "memory"
  | "apps"
  | "desktop"
  | "knowledge"
  | "notes"
  | "notifications";

export type Project = {
  id: string;
  name: string;
  goal_summary: string | null;
  autonomy_mode: "advisor" | "copilot" | "autopilot";
  default_model_overrides: Record<string, string | null>;
  active_skill_ids: string[];
  created_at: string;
  updated_at: string;
};

export type ScheduledRoutine = {
  id: string;
  project_id: string | null;
  name: string;
  cron_expr: string;
  timezone: string;
  prompt: string;
  is_enabled: boolean;
  last_run_at: string | null;
  next_run_at: string | null;
  last_status: string | null;
  created_at: string;
  updated_at: string;
};

export type AgentRunSummary = {
  id: string;
  conversation_id: string | null;
  project_id: string | null;
  goal: string;
  status: "planning" | "running" | "awaiting_approval" | "completed" | "failed" | "cancelled";
  plan_json: { steps?: Array<{ id?: string; title?: string; assignedProfile?: string }> };
  final_summary: string | null;
  started_at: string;
  completed_at: string | null;
};

export type PendingToolCall = {
  id: string;
  run_id: string | null;
  conversation_id: string | null;
  app_slug: string;
  action_name: string;
  risk_summary: string;
  status: "pending" | "approved" | "rejected" | "expired";
  expires_at: string;
  created_at?: string;
};

export type VideoJob = {
  id: string;
  provider: "agnes" | "modelscope";
  model_id: string;
  prompt: string;
  duration_sec: number | null;
  resolution: string | null;
  external_job_id: string | null;
  status: string;
  video_url: string | null;
  thumbnail_url: string | null;
  created_at: string;
  updated_at: string;
};

export type KnowledgeSource = {
  id: string;
  project_id: string | null;
  file_name: string;
  mime_type: string;
  byte_size: number;
  status: "processing" | "ready" | "failed";
  chunk_count: number;
  created_at: string;
  updated_at: string;
};
