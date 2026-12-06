import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface Notification {
  id: string;
  type: "job_saved" | "status_change" | "resume_created" | "resume_optimized" | "subscription" | "system";
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
  actionUrl?: string;
  source?: "local" | "cloud";
  metadata?: Record<string, any>;
}

interface NotificationState {
  notifications: Notification[];
  unreadCount: number;
  filter: "all" | "unread" | "job_saved" | "status_change" | "resume_created" | "system";
  isSyncingCloud: boolean;
  lastSyncedAt: number;

  // Actions
  setFilter: (filter: NotificationState["filter"]) => void;
  pushNotification: (notif: Omit<Notification, "id" | "read" | "createdAt">) => void;
  syncFromServer: (options?: { force?: boolean }) => Promise<void>;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  deleteNotification: (id: string) => void;
  clearAll: () => void;
  resetLocalOnly: () => void;
}

const SYNC_COOLDOWN_MS = 30_000;

export const useNotificationStore = create<NotificationState>()(
  persist(
    (set, get) => ({
      notifications: [],
      unreadCount: 0,
      filter: "all",
      isSyncingCloud: false,
      lastSyncedAt: 0,

      setFilter: (filter) => set({ filter }),

      pushNotification: (notif) => {
        const newNotif: Notification = {
          ...notif,
          id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          read: false,
          source: notif.source || "local",
          createdAt: new Date().toISOString(),
        };
        const updated = [newNotif, ...get().notifications].slice(0, 100);
        set({
          notifications: updated,
          unreadCount: updated.filter((n) => !n.read).length,
        });
      },

      syncFromServer: async (options) => {
        const state = get();
        if (state.isSyncingCloud) return;
        const now = Date.now();
        if (!options?.force && state.lastSyncedAt > 0 && now - state.lastSyncedAt < SYNC_COOLDOWN_MS) {
          return;
        }
        set({ isSyncingCloud: true });
        try {
          const res = await fetch("/api/notifications/history");
          if (!res.ok) return;
          const data = await res.json().catch(() => ({}));
          if (!data?.success || !Array.isArray(data.notifications)) return;

          const existingById = new Map(get().notifications.map((n) => [n.id, n]));
          // Preserve local-only notifications; replace cloud items with fresh server truth
          // so dismissed items never resurrect and cross-device read state stays synchronized
          const localOnly = get().notifications.filter((n) => n.source !== "cloud");
          const serverCloud: Notification[] = data.notifications.map((row: any) => {
            const mappedType: Notification["type"] =
              row.notificationType === "job_match"
                ? "job_saved"
                : row.notificationType === "application_update" ||
                    row.notificationType === "interview_reminder"
                  ? "status_change"
                  : "system";

            const prev = existingById.get(row.id);
            return {
              id: row.id,
              type: mappedType,
              title: row.title || "JobVanta Alert",
              message: row.message || "",
              read: Boolean(row.read || prev?.read),
              createdAt: row.createdAt || new Date().toISOString(),
              actionUrl: row.deepLink || undefined,
              source: "cloud" as const,
              metadata: {
                ...(row.payload || {}),
                notificationType: row.notificationType,
                status: row.status,
              },
            };
          });

          const merged = [...localOnly, ...serverCloud].sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
          const capped = merged.slice(0, 100);
          set({
            notifications: capped,
            unreadCount: capped.filter((n) => !n.read).length,
            lastSyncedAt: Date.now(),
          });
        } catch (err) {
          console.warn("[Web NotificationStore] Cloud sync warning:", err);
        } finally {
          set({ isSyncingCloud: false });
        }
      },

      markAsRead: (id) => {
        const target = get().notifications.find((n) => n.id === id);
        const updated = get().notifications.map((n) =>
          n.id === id ? { ...n, read: true } : n
        );
        set({
          notifications: updated,
          unreadCount: updated.filter((n) => !n.read).length,
        });

        if (target?.source === "cloud" || id.startsWith("cloud_")) {
          fetch("/api/notifications/history", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id }),
          }).catch(() => {});
        }
      },

      markAllAsRead: () => {
        const hasCloud = get().notifications.some((n) => n.source === "cloud");
        const updated = get().notifications.map((n) => ({ ...n, read: true }));
        set({ notifications: updated, unreadCount: 0 });

        if (hasCloud) {
          fetch("/api/notifications/history", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ all: true }),
          }).catch(() => {});
        }
      },

      deleteNotification: (id) => {
        const target = get().notifications.find((n) => n.id === id);
        const updated = get().notifications.filter((n) => n.id !== id);
        set({
          notifications: updated,
          unreadCount: updated.filter((n) => !n.read).length,
        });

        if (target?.source === "cloud" || id.startsWith("cloud_")) {
          fetch("/api/notifications/history", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id }),
          }).catch(() => {});
        }
      },

      clearAll: () => {
        const hasCloud = get().notifications.some((n) => n.source === "cloud");
        set({ notifications: [], unreadCount: 0 });

        if (hasCloud) {
          fetch("/api/notifications/history", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ all: true }),
          }).catch(() => {});
        }
      },

      // Safe local-only reset for account sign-out (does NOT dismiss cloud notifications in DB)
      resetLocalOnly: () => set({ notifications: [], unreadCount: 0, lastSyncedAt: 0 }),
    }),
    {
      name: "jobvanta-notifications",
      partialize: (state) => ({
        notifications: state.notifications,
        unreadCount: state.unreadCount,
      }),
    }
  )
);

// ─── Helper functions to push notifications from other stores ───

export function notifyJobSaved(jobTitle: string, company: string) {
  useNotificationStore.getState().pushNotification({
    type: "job_saved",
    title: "Job Saved Successfully",
    message: `You saved "${jobTitle}" at ${company} to your pipeline. Track your progress from Saved Jobs.`,
    actionUrl: "/jobs/saved",
    metadata: { jobTitle, company },
  });
}

export function notifyStatusChange(jobTitle: string, company: string, newStatus: string) {
  const statusLabels: Record<string, string> = {
    saved: "Saved",
    applied: "Applied",
    interviewing: "Interviewing",
    offered: "Offered",
    rejected: "Rejected",
  };
  const label = statusLabels[newStatus] || newStatus;
  useNotificationStore.getState().pushNotification({
    type: "status_change",
    title: `Application Status → ${label}`,
    message: `Your application for "${jobTitle}" at ${company} has been updated to "${label}".`,
    actionUrl: "/jobs/saved",
    metadata: { jobTitle, company, status: newStatus },
  });
}

export function notifyResumeCreated(resumeTitle: string) {
  useNotificationStore.getState().pushNotification({
    type: "resume_created",
    title: "New Resume Created",
    message: `Your resume "${resumeTitle}" has been created. Open the editor to customize it further.`,
    actionUrl: "/builder",
    metadata: { resumeTitle },
  });
}

export function notifyResumeOptimized(resumeTitle: string) {
  useNotificationStore.getState().pushNotification({
    type: "resume_optimized",
    title: "Resume Optimized with AI",
    message: `"${resumeTitle}" has been optimized by our AI engine for higher ATS scores.`,
    actionUrl: "/builder",
    metadata: { resumeTitle },
  });
}

export function notifySubscriptionChange(status: string) {
  const messages: Record<string, { title: string; message: string }> = {
    active: {
      title: "Premium Activated",
      message: "Your Premium subscription is now active. You have full access to all AI-powered features.",
    },
    trialing: {
      title: "Free Trial Started",
      message: "Your free trial has started. Explore all Premium features and decide if it's right for you.",
    },
    canceled: {
      title: "Subscription Canceled",
      message: "Your subscription has been canceled. You'll retain access until the end of your billing period.",
    },
    past_due: {
      title: "Payment Past Due",
      message: "Your last payment failed. Please update your payment method to avoid service interruption.",
    },
  };
  const info = messages[status];
  if (info) {
    useNotificationStore.getState().pushNotification({
      type: "subscription",
      title: info.title,
      message: info.message,
      actionUrl: "/dashboard/settings",
      metadata: { status },
    });
  }
}
