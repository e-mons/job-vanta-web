/**
 * Canonical Database Domain Types matching live Supabase schema (`yhbmnuoxcrvrgzzwzkuk`).
 * Mirrored identically between `web/src/shared/types/database.ts` and `shared/types/database.ts`.
 */

export interface Profile {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  email: string | null;
  phone_number: string | null;
  drivers_license: string | null;
  nin: string | null;
  created_at: string;
  updated_at: string;
}

export interface Resume {
  id: string;
  user_id: string;
  title: string;
  content: Record<string, any>;
  is_public: boolean;
  is_primary: boolean;
  source_type: 'scratch' | 'imported' | 'duplicated';
  source_file_path: string | null;
  source_file_name: string | null;
  ats_score: number | null;
  ats_target_job: string | null;
  ats_report: Record<string, any> | null;
  ats_last_scanned_at: string | null;
  onboarding_status: string | null;
  template_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface Subscription {
  id: string;
  user_id: string;
  dodo_customer_id: string | null;
  dodo_subscription_id: string | null;
  dodo_payment_id: string | null;
  plan_id: string | null;
  status: string | null;
  current_period_end: string | null;
  daily_ai_applies_count: number;
  daily_usage_date: string | null;
  last_payment_details: Record<string, any> | null;
  created_at: string;
  updated_at: string;
}

export interface UserDailyUsage {
  id: string;
  user_id: string;
  usage_date: string;
  ai_applies_count: number;
  resumes_created_count: number;
  metadata: Record<string, any> | null;
  created_at: string;
  updated_at: string;
}

export interface UserApplicationDetails {
  user_id: string;
  work_authorization: string | null;
  requires_sponsorship: string | null;
  notice_period: string | null;
  salary_expectation: string | null;
  willing_to_relocate: string | null;
  custom_answers: Record<string, any> | null;
  phone_number: string | null;
  drivers_license: string | null;
  nin: string | null;
  created_at: string;
  updated_at: string;
}

export interface Job {
  id: string;
  user_id: string;
  resume_id: string | null;
  search_fingerprint: string | null;
  platform: string;
  title: string;
  company: string;
  company_logo: string | null;
  location: string | null;
  salary: string | null;
  job_type: string | null;
  experience_level: string | null;
  description: string | null;
  tags: string[] | Record<string, any> | null;
  match_score: number | null;
  job_url: string;
  source_url: string | null;
  applied_status: string | null;
  saved_status: boolean;
  fetched_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SavedJob {
  id: string;
  user_id: string;
  job_title: string;
  company_name: string;
  job_url: string | null;
  location: string | null;
  status: string;
  notes?: string | null;
  metadata: Record<string, any> | null;
  created_at: string;
  updated_at: string;
}

export interface JobSearchHistory {
  id: string;
  user_id: string;
  search_query: string;
  location: string | null;
  filters?: Record<string, any> | null;
  created_at: string;
}

export interface ResumeTemplate {
  id: string;
  name: string;
  description: string | null;
  preview_image_url: string | null;
  structure: Record<string, any>;
  is_premium: boolean;
  created_at: string;
}

export interface JobApplication {
  id: string;
  user_id: string;
  resume_id: string | null;
  status: string;
  application_type: 'manual' | 'automated' | string | null;
  metadata: Record<string, any>;
  resume_snapshot: Record<string, any> | null;
  browserbase_session_id: string | null;
  detected_fields: Record<string, any>[] | Record<string, any> | null;
  missing_fields: Record<string, any>[] | Record<string, any> | null;
  filled_fields: Record<string, any> | null;
  error_message: string | null;
  submitted_at?: string | null;
  confirmation_text?: string | null;
  submission_receipt?: Record<string, any> | null;
  execution_logs?: Array<{ timestamp: string; stage: string; message: string; level?: string }> | null;
  crm_stage?: 'applied' | 'screening' | 'interviewing' | 'final_round' | 'offer' | 'rejected' | 'withdrawn' | string;
  notes?: string | null;
  next_interview_at?: string | null;
  follow_up_at?: string | null;
  recruiter_name?: string | null;
  recruiter_email?: string | null;
  salary_offered?: string | null;
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CoverLetter {
  id: string;
  user_id: string;
  resume_id: string | null;
  title: string;
  target_job_title: string | null;
  company_name: string | null;
  tone: string;
  job_description: string | null;
  recipient_name: string | null;
  content: Record<string, any>;
  created_at: string;
  updated_at: string;
}

export interface ContactSubmission {
  id: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  status: 'new' | 'in_progress' | 'resolved' | 'archived';
  created_at: string;
  updated_at: string;
}

// ============================================================================
// v1.1 Domain Tables — Compatibility, AI Career Coach & Push Notifications
// ============================================================================

export type CompatibilityVerdict = 'Strong Match' | 'Good Fit' | 'Stretch Role' | 'Low Match';

export interface JobCompatibilityAnalysis {
  id: string;
  user_id: string;
  resume_id: string;
  job_key: string;
  job_title: string;
  job_company: string | null;
  job_url: string | null;
  overall_score: number;
  skills_score: number;
  experience_score: number;
  role_alignment_score: number;
  ats_readiness_score: number;
  verdict: CompatibilityVerdict | string;
  matched_skills: string[];
  missing_skills: string[];
  strengths: string[];
  recommendations: string[];
  summary: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export type CareerCoachMode =
  | 'general'
  | 'resume'
  | 'interview'
  | 'salary'
  | 'skill_gap'
  | 'role_specific';

export interface CareerCoachSession {
  id: string;
  user_id: string;
  title: string;
  mode: CareerCoachMode;
  linked_job_id: string | null;
  linked_application_id: string | null;
  linked_resume_id: string | null;
  context_metadata: Record<string, any> | null;
  last_message_at: string;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface CareerCoachMessage {
  id: string;
  session_id: string;
  user_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  metadata: Record<string, any> | null;
  created_at: string;
}

export interface CareerCoachActionItem {
  id: string;
  user_id: string;
  session_id: string | null;
  title: string;
  description: string | null;
  priority: 'high' | 'medium' | 'low';
  category: string | null;
  action_route: string | null;
  is_completed: boolean;
  completed_at: string | null;
  due_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserPushToken {
  id: string;
  user_id: string;
  expo_push_token: string;
  platform: 'ios' | 'android';
  device_name: string | null;
  app_version: string | null;
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

export type JobAlertFrequency = 'instant' | 'daily' | 'weekly';

export interface JobAlertPreferences {
  user_id: string;
  push_enabled: boolean;
  job_matches_enabled: boolean;
  application_updates_enabled: boolean;
  interview_reminders_enabled: boolean;
  min_match_score: number;
  target_roles: string[];
  target_keywords: string[];
  preferred_locations: string[];
  remote_only: boolean;
  frequency: JobAlertFrequency;
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
  timezone: string | null;
  last_notified_at: string | null;
  created_at: string;
  updated_at: string;
}

export type PushNotificationType =
  | 'job_match'
  | 'application_update'
  | 'interview_reminder'
  | 'coach_nudge'
  | 'test';

export interface PushNotificationLog {
  id: string;
  user_id: string;
  notification_type: PushNotificationType;
  dedupe_key: string | null;
  title: string;
  body: string;
  deep_link: string | null;
  payload: Record<string, any> | null;
  status: string;
  expo_ticket_id: string | null;
  error_message: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}
