import { createAdminClient } from "@/utils/supabase/admin";
import { recordAdminAuditLog } from "./qaAuditService";
import { prepareApplicationQA } from "../qa/qaEngineService";
import { getQASettings } from "./qaSettingsService";
import { buildJobApplicationContextSummary } from "@/utils/adminOpsHelpers";
import type {
  SafeDiagnosticSummary,
  StorageCleanupCheckResult,
  QAErrorCategory,
} from "@shared/types/adminQa";

interface StorageFileEntry {
  path: string;
  createdAtMs: number;
}

/**
 * Recursively collects leaf object paths inside a Supabase Storage bucket.
 * Practice audio is stored at `{userId}/{questionId}/{timestamp}.{ext}`.
 */
async function listBucketFilesRecursively(
  adminClient: ReturnType<typeof createAdminClient>,
  bucket: string,
  prefix = "",
  depth = 0
): Promise<StorageFileEntry[]> {
  if (depth > 4) return [];

  const { data: items, error } = await adminClient.storage
    .from(bucket)
    .list(prefix, { limit: 1000, sortBy: { column: "created_at", order: "asc" } });

  if (error || !items || items.length === 0) {
    return [];
  }

  const files: StorageFileEntry[] = [];

  for (const item of items) {
    if (!item.name || item.name.startsWith(".")) continue;
    const fullPath = prefix ? `${prefix}/${item.name}` : item.name;

    // Supabase Storage represents folders with `id === null` and no metadata
    const isFolder = !item.id && !item.metadata;
    if (isFolder) {
      const nested = await listBucketFilesRecursively(
        adminClient,
        bucket,
        fullPath,
        depth + 1
      );
      files.push(...nested);
    } else {
      const createdAtMs = item.created_at ? new Date(item.created_at).getTime() : 0;
      files.push({ path: fullPath, createdAtMs });
    }
  }

  return files;
}

/**
 * Returns a strictly privacy-redacted diagnostic summary for support diagnostics.
 * NEVER returns raw resume text, generated answers, or sensitive career details.
 */
export async function getPrivacyRedactedContextSummary(
  workspaceId: string
): Promise<SafeDiagnosticSummary> {
  const adminClient = createAdminClient();

  // 1. Fetch workspace and application parent using live job_applications columns
  const { data: ws, error: wsError } = await adminClient
    .from("application_qa_workspaces")
    .select(`
      id,
      application_id,
      user_id,
      status,
      stale_reason,
      application:job_applications(
        id,
        status,
        crm_stage,
        metadata,
        filled_fields,
        resume_snapshot,
        resume_id
      )
    `)
    .eq("id", workspaceId)
    .maybeSingle();

  if (wsError || !ws) {
    throw new Error(`Workspace not found: ${workspaceId}`);
  }

  const app: any = Array.isArray(ws.application) ? ws.application[0] : ws.application;
  const resumeSnapshot = app?.resume_snapshot;

  // 2. Determine presence of resume (count only — never return raw content)
  let resumeAvailable = false;
  let experienceCount = 0;
  let skillsCount = 0;

  if (resumeSnapshot?.content) {
    resumeAvailable = true;
    experienceCount = Array.isArray(resumeSnapshot.content.experience)
      ? resumeSnapshot.content.experience.length
      : 0;
    skillsCount = Array.isArray(resumeSnapshot.content.skills)
      ? resumeSnapshot.content.skills.length
      : 0;
  } else if (app?.resume_id) {
    const { data: resData } = await adminClient
      .from("resumes")
      .select("content")
      .eq("id", app.resume_id)
      .maybeSingle();

    if (resData?.content) {
      resumeAvailable = true;
      experienceCount = Array.isArray(resData.content.experience)
        ? resData.content.experience.length
        : 0;
      skillsCount = Array.isArray(resData.content.skills)
        ? resData.content.skills.length
        : 0;
    }
  }

  const appContext = buildJobApplicationContextSummary(app);

  // 3. Fetch latest telemetry log for this workspace
  const { data: latestLog } = await adminClient
    .from("qa_generation_logs")
    .select("status, error_category, error_message, platform, retry_count")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const retryEligible =
    ws.status === "failed" || ws.status === "stale" || ws.status === "not_prepared";

  return {
    workspaceId: ws.id,
    applicationId: ws.application_id,
    status: ws.status,
    stageTitle: appContext.status || "application",
    platform: (latestLog?.platform as "web" | "mobile") || "web",
    resumeAvailable,
    experienceRecordsCount: experienceCount,
    skillsCount,
    jobDescriptionLength: appContext.jobDescriptionLength,
    applicationAnswersCount: appContext.applicationAnswersCount,
    lastErrorCategory: (latestLog?.error_category as QAErrorCategory) || null,
    lastErrorMessage: latestLog?.error_message || ws.stale_reason || null,
    retryEligible,
    attemptsCount: (latestLog?.retry_count || 0) + 1,
  };
}

/**
 * Safely triggers an administrative retry for a failed generation.
 * Adheres strictly to Prompt 2 idempotency: reuses existing workspace, preserves user custom answers,
 * and passes through Truth Lock verification.
 */
export async function safeAdminRetryGeneration(
  workspaceId: string,
  adminContext: { adminId: string; adminEmail: string },
  reason?: string
) {
  const adminClient = createAdminClient();

  const { data: ws, error } = await adminClient
    .from("application_qa_workspaces")
    .select("id, application_id, user_id, status")
    .eq("id", workspaceId)
    .maybeSingle();

  if (error || !ws) {
    throw new Error(`Workspace not found: ${workspaceId}`);
  }

  // Execute server-side preparation with forceRegenerate=true
  const result = await prepareApplicationQA(ws.application_id, ws.user_id, {
    forceRegenerate: true,
    customSupabaseClient: adminClient,
  });

  // Record audit log
  await recordAdminAuditLog({
    adminId: adminContext.adminId,
    adminEmail: adminContext.adminEmail,
    action: "retry_generation",
    targetType: "application_qa_workspaces",
    targetId: workspaceId,
    details: {
      applicationId: ws.application_id,
      previousStatus: ws.status,
      newStatus: result.workspace.status,
      questionCount: result.questions.length,
    },
    reason: reason || "Administrative recovery of failed generation",
  });

  return result;
}

/**
 * Recursively scans the `qa_practice_audio` storage bucket for orphaned or expired files
 * using a single batched DB lookup (zero N+1 queries).
 */
export async function detectStorageOrphans(): Promise<StorageCleanupCheckResult> {
  const adminClient = createAdminClient();
  const settings = await getQASettings();
  const retentionMs = settings.audio_retention_hours * 60 * 60 * 1000;
  const cutoffTime = Date.now() - retentionMs;

  const [files, attemptsRes] = await Promise.all([
    listBucketFilesRecursively(adminClient, "qa_practice_audio"),
    adminClient
      .from("qa_practice_attempts")
      .select("audio_storage_path")
      .not("audio_storage_path", "is", null),
  ]);

  if (files.length === 0) {
    return {
      totalObjectsScanned: 0,
      validObjectsCount: 0,
      orphanedObjectsCount: 0,
      expiredObjectsCount: 0,
      candidateFilesForCleanup: [],
    };
  }

  const referencedPaths = new Set<string>(
    (attemptsRes.data || [])
      .map((row: { audio_storage_path?: string | null }) =>
        (row.audio_storage_path || "").replace(/^\/+/, "")
      )
      .filter(Boolean)
  );

  const candidateFiles: string[] = [];
  let expiredCount = 0;
  let orphanCount = 0;

  for (const file of files) {
    const normalizedPath = file.path.replace(/^\/+/, "");
    const isReferenced = referencedPaths.has(normalizedPath);
    const isExpired = file.createdAtMs > 0 && file.createdAtMs < cutoffTime;

    if (!isReferenced) {
      orphanCount++;
      candidateFiles.push(normalizedPath);
    } else if (isExpired) {
      expiredCount++;
      candidateFiles.push(normalizedPath);
    }
  }

  return {
    totalObjectsScanned: files.length,
    validObjectsCount: files.length - candidateFiles.length,
    orphanedObjectsCount: orphanCount,
    expiredObjectsCount: expiredCount,
    candidateFilesForCleanup: candidateFiles,
  };
}

/**
 * Safely removes verified orphan/expired audio files from storage in batches
 * and clears `audio_storage_path` on expired `qa_practice_attempts` rows.
 */
export async function runSafeOrphanCleanup(
  adminContext: { adminId: string; adminEmail: string },
  reason?: string
): Promise<{ cleanedCount: number; errorsCount: number }> {
  const adminClient = createAdminClient();
  const checkResult = await detectStorageOrphans();

  if (checkResult.candidateFilesForCleanup.length === 0) {
    return { cleanedCount: 0, errorsCount: 0 };
  }

  const filesToDelete = checkResult.candidateFilesForCleanup;
  let cleanedCount = 0;
  let errorsCount = 0;
  const successfullyRemoved: string[] = [];

  // Delete in batches of 100 to respect Supabase Storage API limits
  for (let i = 0; i < filesToDelete.length; i += 100) {
    const batch = filesToDelete.slice(i, i + 100);
    const { error } = await adminClient.storage
      .from("qa_practice_audio")
      .remove(batch);

    if (error) {
      console.error("[QA Storage Cleanup] Batch delete error:", error.message);
      errorsCount += batch.length;
    } else {
      cleanedCount += batch.length;
      successfullyRemoved.push(...batch);
    }
  }

  // Clear dangling audio_storage_path references on removed expired attempts
  if (successfullyRemoved.length > 0) {
    for (let i = 0; i < successfullyRemoved.length; i += 100) {
      const batch = successfullyRemoved.slice(i, i + 100);
      await adminClient
        .from("qa_practice_attempts")
        .update({ audio_storage_path: null })
        .in("audio_storage_path", batch);
    }
  }

  // Record audit log
  await recordAdminAuditLog({
    adminId: adminContext.adminId,
    adminEmail: adminContext.adminEmail,
    action: "orphan_cleanup",
    targetType: "storage.qa_practice_audio",
    targetId: "batch_cleanup",
    details: {
      candidatesScanned: checkResult.totalObjectsScanned,
      cleanedFiles: cleanedCount,
      errorsCount,
    },
    reason: reason || "Scheduled storage orphan cleanup",
  });

  return { cleanedCount, errorsCount };
}
