import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import { isActiveSubscriptionStatus } from "@/config/planCatalog";

export const dynamic = "force-dynamic";

const USER_FOLDER_BUCKETS = [
  "resumes",
  "qa_practice_audio",
  "support_attachments",
  "avatars",
] as const;

/**
 * Recursively collects and removes all storage objects inside `{userId}/...`
 * for private/public buckets, plus legacy root-level `{userId}-*` files in `avatars`.
 */
async function purgeUserStorage(
  adminClient: ReturnType<typeof createAdminClient>,
  userId: string
): Promise<number> {
  let deletedCount = 0;

  for (const bucket of USER_FOLDER_BUCKETS) {
    try {
      const pathsToRemove: string[] = [];

      // 1. Folder-based objects (`{userId}/...`)
      const { data: folderFiles } = await adminClient.storage
        .from(bucket)
        .list(userId, { limit: 500 });

      if (folderFiles && folderFiles.length > 0) {
        for (const item of folderFiles) {
          if (item.id) {
            pathsToRemove.push(`${userId}/${item.name}`);
          } else if (item.name) {
            // One level nested (e.g. support_attachments/{userId}/{ticketId}/file)
            const { data: nested } = await adminClient.storage
              .from(bucket)
              .list(`${userId}/${item.name}`, { limit: 200 });
            if (nested && nested.length > 0) {
              for (const sub of nested) {
                if (sub.name) {
                  pathsToRemove.push(`${userId}/${item.name}/${sub.name}`);
                }
              }
            }
          }
        }
      }

      // 2. Legacy root-level avatar naming (`{userId}-{random}.{ext}`)
      if (bucket === "avatars") {
        const { data: rootMatches } = await adminClient.storage
          .from("avatars")
          .list("", { limit: 200, search: `${userId}-` });

        if (rootMatches && rootMatches.length > 0) {
          for (const item of rootMatches) {
            if (item.name && item.name.startsWith(`${userId}-`)) {
              pathsToRemove.push(item.name);
            }
          }
        }
      }

      if (pathsToRemove.length > 0) {
        const { error: rmErr } = await adminClient.storage
          .from(bucket)
          .remove(pathsToRemove);
        if (rmErr) {
          console.warn(`[Account Delete] Storage cleanup warning (${bucket}):`, rmErr.message);
        } else {
          deletedCount += pathsToRemove.length;
        }
      }
    } catch (err: any) {
      console.warn(`[Account Delete] Storage sweep failed (${bucket}):`, err?.message);
    }
  }

  return deletedCount;
}

/**
 * Best-effort cancellation of any active Dodo Payments subscription
 * so deleted accounts are never billed on future renewal cycles.
 */
async function cancelActiveSubscriptionIfAny(
  adminClient: ReturnType<typeof createAdminClient>,
  userId: string
): Promise<{ attempted: boolean; cancelled: boolean }> {
  const { data: sub } = await adminClient
    .from("subscriptions")
    .select("dodo_subscription_id, status")
    .eq("user_id", userId)
    .maybeSingle();

  if (!sub?.dodo_subscription_id || !isActiveSubscriptionStatus(sub.status)) {
    return { attempted: false, cancelled: false };
  }

  if (!process.env.DODO_PAYMENTS_API_KEY) {
    console.warn("[Account Delete] DODO_PAYMENTS_API_KEY missing; skipping gateway cancel.");
    return { attempted: false, cancelled: false };
  }

  try {
    const { dodo } = await import("@/utils/dodo/server");
    await dodo.subscriptions.update(sub.dodo_subscription_id, {
      status: "cancelled",
    });
    return { attempted: true, cancelled: true };
  } catch (err: any) {
    console.warn(
      `[Account Delete] Could not cancel Dodo subscription ${sub.dodo_subscription_id}:`,
      err?.message
    );
    return { attempted: true, cancelled: false };
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const confirmation = typeof body?.confirmation === "string" ? body.confirmation.trim() : "";

    if (confirmation !== "DELETE") {
      return NextResponse.json(
        {
          error: 'Please type "DELETE" to permanently confirm account deletion.',
          code: "CONFIRMATION_REQUIRED",
        },
        { status: 400 }
      );
    }

    const adminClient = createAdminClient();

    // 1. Cancel any active recurring Dodo subscription first
    const subCancel = await cancelActiveSubscriptionIfAny(adminClient, user.id);

    // 2. Purge all user files from Storage buckets
    const purgedFiles = await purgeUserStorage(adminClient, user.id);

    // 3. Deactivate push tokens immediately
    await adminClient
      .from("user_push_tokens")
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq("user_id", user.id);

    // 4. Sign out current session before deleting user
    try {
      await supabase.auth.signOut({ scope: "global" });
    } catch {
      // Non-blocking: admin deleteUser will also cascade auth.sessions
    }

    // 5. Permanently delete auth.users row (cascades cleanly across all 41 tables)
    const { error: deleteErr } = await adminClient.auth.admin.deleteUser(user.id);
    if (deleteErr) {
      console.error("[DELETE /api/user/account] Failed deleting user:", deleteErr.message);
      return NextResponse.json(
        { error: "Could not complete account deletion. Please contact support." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Your JobVanta account and associated data have been permanently deleted.",
      details: {
        purgedFiles,
        subscriptionCancelled: subCancel.cancelled,
      },
    });
  } catch (err: any) {
    console.error("[DELETE /api/user/account] Unexpected error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to delete account." },
      { status: 500 }
    );
  }
}
