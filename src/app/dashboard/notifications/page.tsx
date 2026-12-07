"use client";

import { Suspense, useEffect, useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Bell,
  BellOff,
  BellRing,
  Briefcase,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  FileText,
  Star,
  Trash2,
  Zap,
  Clock,
  Search,
  ArrowRight,
  Sliders,
  Sparkles,
  Plus,
  X,
  Moon,
  MapPin,
  Save,
  Send,
  Mail,
  Smartphone,
  RefreshCw,
  Loader2,
  Info,
} from "lucide-react";
import { toast } from "sonner";
import DashboardLayout from "@/components/layouts/DashboardLayout";
import { useNotificationStore, type Notification } from "@/store/useNotificationStore";
import { resolveWebRoute } from "@/utils/appRoutes";

type AlertFrequency = "instant" | "daily" | "weekly";

interface JobAlertPreferences {
  push_enabled: boolean;
  job_matches_enabled: boolean;
  application_updates_enabled: boolean;
  interview_reminders_enabled: boolean;
  email_digest_enabled: boolean;
  marketing_emails_enabled: boolean;
  min_match_score: number;
  target_roles: string[];
  target_keywords: string[];
  preferred_locations: string[];
  remote_only: boolean;
  frequency: AlertFrequency;
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
  timezone: string;
}

interface ConnectedDevice {
  id: string;
  platform: "ios" | "android";
  deviceName: string;
  lastUsedAt: string | null;
}

const SCORE_PRESETS = [70, 75, 80, 85, 90];
const FREQUENCY_OPTIONS: { key: AlertFrequency; label: string; desc: string }[] = [
  { key: "instant", label: "Instant", desc: "As soon as matches appear" },
  { key: "daily", label: "Daily Digest", desc: "Best roles once per day" },
  { key: "weekly", label: "Weekly", desc: "Top matches every week" },
];
const QUIET_PRESETS = [
  { label: "10 PM – 8 AM", start: "22:00", end: "08:00" },
  { label: "9 PM – 7 AM", start: "21:00", end: "07:00" },
  { label: "11 PM – 8 AM", start: "23:00", end: "08:00" },
];

const TYPE_CONFIG: Record<
  Notification["type"],
  { icon: React.ReactNode; color: string; bg: string; border: string; label: string }
> = {
  job_saved: {
    icon: <Search className="w-5 h-5" />,
    color: "text-blue-600",
    bg: "bg-blue-50",
    border: "border-blue-100",
    label: "Job Match",
  },
  status_change: {
    icon: <Briefcase className="w-5 h-5" />,
    color: "text-emerald-600",
    bg: "bg-emerald-50",
    border: "border-emerald-100",
    label: "Application",
  },
  resume_created: {
    icon: <FileText className="w-5 h-5" />,
    color: "text-amber-600",
    bg: "bg-amber-50",
    border: "border-amber-100",
    label: "Resume",
  },
  resume_optimized: {
    icon: <Zap className="w-5 h-5" />,
    color: "text-violet-600",
    bg: "bg-violet-50",
    border: "border-violet-100",
    label: "AI Optimized",
  },
  subscription: {
    icon: <Star className="w-5 h-5" />,
    color: "text-rose-600",
    bg: "bg-rose-50",
    border: "border-rose-100",
    label: "Subscription",
  },
  system: {
    icon: <Zap className="w-5 h-5" />,
    color: "text-slate-600",
    bg: "bg-slate-100",
    border: "border-slate-200",
    label: "System",
  },
};

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function detectBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

const FILTER_TABS = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "job_saved", label: "Jobs" },
  { id: "status_change", label: "Applications" },
  { id: "resume_created", label: "Resumes" },
] as const;

function NotificationsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab") === "settings" ? "settings" : "feed";

  const [mainTab, setMainTab] = useState<"feed" | "settings">(initialTab);

  const {
    notifications,
    unreadCount,
    filter,
    isSyncingCloud,
    setFilter,
    syncFromServer,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    clearAll,
  } = useNotificationStore();

  // Alert Preferences state
  const [loadingPrefs, setLoadingPrefs] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [sendingTestInApp, setSendingTestInApp] = useState(false);
  const [refreshingDevices, setRefreshingDevices] = useState(false);
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [activeDevicesCount, setActiveDevicesCount] = useState(0);
  const [connectedDevices, setConnectedDevices] = useState<ConnectedDevice[]>([]);
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(true);
  const [resumeSuggestions, setResumeSuggestions] = useState<{
    roles: string[];
    keywords: string[];
    location: string;
  }>({ roles: [], keywords: [], location: "" });

  const [prefs, setPrefs] = useState<JobAlertPreferences>({
    push_enabled: true,
    job_matches_enabled: true,
    application_updates_enabled: true,
    interview_reminders_enabled: true,
    email_digest_enabled: true,
    marketing_emails_enabled: false,
    min_match_score: 75,
    target_roles: [],
    target_keywords: [],
    preferred_locations: [],
    remote_only: false,
    frequency: "daily",
    quiet_hours_start: "22:00",
    quiet_hours_end: "08:00",
    timezone: detectBrowserTimezone(),
  });

  const [roleInput, setRoleInput] = useState("");
  const [keywordInput, setKeywordInput] = useState("");
  const [locationInput, setLocationInput] = useState("");

  useEffect(() => {
    if (searchParams.get("tab") === "settings") {
      setMainTab("settings");
    }
  }, [searchParams]);

  const loadPreferences = useCallback(async () => {
    setLoadingPrefs(true);
    try {
      const res = await fetch("/api/notifications/preferences");
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data.preferences) {
        const loaded = data.preferences as JobAlertPreferences;
        const detectedTz = detectBrowserTimezone();
        setPrefs({
          ...loaded,
          timezone: loaded.timezone && loaded.timezone !== "UTC" ? loaded.timezone : detectedTz,
        });
        setQuietHoursEnabled(Boolean(loaded.quiet_hours_start && loaded.quiet_hours_end));
        setActiveDevicesCount(data.activeDevicesCount || 0);
        setConnectedDevices(Array.isArray(data.connectedDevices) ? data.connectedDevices : []);
        setEmailConfigured(Boolean(data.emailDigestConfigured));
        setResumeSuggestions(data.resumeSuggestions || { roles: [], keywords: [], location: "" });
      }
    } catch (err) {
      console.warn("[Web Notifications] Failed loading preferences:", err);
    } finally {
      setLoadingPrefs(false);
    }
  }, []);

  useEffect(() => {
    syncFromServer({ force: true });
    loadPreferences();
  }, [syncFromServer, loadPreferences]);

  useEffect(() => {
    if (!showConnectModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowConnectModal(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showConnectModal]);

  const handleRefreshDeviceStatus = async () => {
    setRefreshingDevices(true);
    try {
      const res = await fetch("/api/notifications/preferences");
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Could not check device connection status.");
      }
      const nextCount = Number(data.activeDevicesCount || 0);
      setActiveDevicesCount(nextCount);
      setConnectedDevices(Array.isArray(data.connectedDevices) ? data.connectedDevices : []);
      setEmailConfigured(Boolean(data.emailDigestConfigured));

      if (nextCount > 0) {
        setShowConnectModal(false);
        toast.success(
          `${nextCount} mobile device${nextCount > 1 ? "s" : ""} connected! You can now send a test push.`
        );
      } else {
        toast.info(
          "No mobile device detected yet. Open JobVanta on iOS or Android and enable push in Alert Settings."
        );
      }
    } catch (err: any) {
      toast.error(err?.message || "Could not refresh device status");
    } finally {
      setRefreshingDevices(false);
    }
  };

  const addTag = (
    field: "target_roles" | "target_keywords" | "preferred_locations",
    value: string,
    clear?: () => void
  ) => {
    const clean = value.trim();
    if (!clean) return;
    setPrefs((prev) => {
      const list = prev[field] || [];
      if (list.some((x) => x.toLowerCase() === clean.toLowerCase())) return prev;
      return { ...prev, [field]: [...list, clean] };
    });
    if (clear) clear();
  };

  const removeTag = (
    field: "target_roles" | "target_keywords" | "preferred_locations",
    value: string
  ) => {
    setPrefs((prev) => ({
      ...prev,
      [field]: (prev[field] || []).filter((x) => x !== value),
    }));
  };

  const handleSavePreferences = async () => {
    setSavingPrefs(true);
    try {
      const payload: JobAlertPreferences = {
        ...prefs,
        quiet_hours_start: quietHoursEnabled ? prefs.quiet_hours_start || "22:00" : null,
        quiet_hours_end: quietHoursEnabled ? prefs.quiet_hours_end || "08:00" : null,
        timezone: prefs.timezone || detectBrowserTimezone(),
      };
      const res = await fetch("/api/notifications/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Failed to save alert settings");
      }
      setPrefs(data.preferences);
      toast.success("Job Match Alert Settings saved & synced with Mobile!");
    } catch (err: any) {
      toast.error(err?.message || "Failed to save settings");
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleSendTestPush = async () => {
    if (activeDevicesCount === 0) {
      setShowConnectModal(true);
      return;
    }
    setSendingTest(true);
    try {
      const res = await fetch("/api/notifications/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "push" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        if (data?.reason === "no_active_device_tokens") {
          setActiveDevicesCount(0);
          setConnectedDevices([]);
          setShowConnectModal(true);
          toast.info(
            data?.error ||
              "No mobile device is connected yet. Enable notifications in the JobVanta mobile app first."
          );
          return;
        }
        throw new Error(
          data?.error ||
            "No mobile device is connected yet. Open JobVanta on iOS/Android and enable push first."
        );
      }
      toast.success(data.message || "Test push sent to your registered mobile device!");
      syncFromServer({ force: true });
    } catch (err: any) {
      toast.error(err?.message || "Could not send test push notification");
    } finally {
      setSendingTest(false);
    }
  };

  const handleSendTestInApp = async () => {
    setSendingTestInApp(true);
    try {
      const res = await fetch("/api/notifications/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "in_app" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Could not send test in-app alert.");
      }
      await syncFromServer({ force: true });
      setShowConnectModal(false);
      toast.success(data.message || "Test in-app alert delivered! Open the Alerts Feed tab to view it.", {
        action: {
          label: "View Feed",
          onClick: () => setMainTab("feed"),
        },
      });
    } catch (err: any) {
      toast.error(err?.message || "Could not send test in-app alert");
    } finally {
      setSendingTestInApp(false);
    }
  };

  const handleSendTestEmail = async () => {
    setSendingTestEmail(true);
    try {
      const res = await fetch("/api/notifications/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "email" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(
          data?.error || "Email delivery is not configured yet. Add RESEND_API_KEY and try again."
        );
      }
      toast.success(data.message || "Test application status email sent! Check your inbox.");
    } catch (err: any) {
      toast.error(err?.message || "Could not send test email");
    } finally {
      setSendingTestEmail(false);
    }
  };

  const filtered = notifications.filter((n) => {
    if (filter === "all") return true;
    if (filter === "unread") return !n.read;
    return n.type === filter;
  });

  const handleClick = (notif: Notification) => {
    markAsRead(notif.id);
    const webHref = resolveWebRoute(notif.actionUrl);
    if (webHref) {
      router.push(webHref);
    }
  };

  return (
    <DashboardLayout>
      <div className="p-4 sm:p-8 lg:p-10 pb-24 lg:pb-12 max-w-5xl mx-auto">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
          <div>
            <div className="flex items-center gap-3 mb-3">
              <div className="w-12 h-12 rounded-2xl bg-blue-600 flex items-center justify-center shadow-xl shadow-blue-600/20">
                <Bell className="w-6 h-6 text-white" />
              </div>
              {unreadCount > 0 && (
                <span className="px-3.5 py-1 rounded-full bg-red-500 text-white text-xs font-black animate-pulse">
                  {unreadCount} new
                </span>
              )}
            </div>
            <h1 className="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight">
              Notifi<span className="text-blue-600 mr-1.5">cations</span>
              <span>&amp; Job Alerts</span>
            </h1>
            <p className="text-slate-500 font-medium text-sm sm:text-base mt-1">
              Cloud-synced activity alerts, email digests, and personalised mobile push preferences.
            </p>
          </div>

          {/* Primary 2-Tab Switcher */}
          <div className="inline-flex p-1.5 bg-white border border-slate-200 rounded-2xl shadow-sm self-start md:self-auto">
            <button
              type="button"
              onClick={() => setMainTab("feed")}
              className={`px-4 py-2.5 rounded-xl text-xs font-black flex items-center gap-2 transition-all cursor-pointer ${
                mainTab === "feed"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <BellRing className="w-4 h-4" />
              Alerts Feed
              {unreadCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                    mainTab === "feed"
                      ? "bg-white/20 text-white"
                      : "bg-red-500 text-white"
                  }`}
                >
                  {unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setMainTab("settings")}
              className={`px-4 py-2.5 rounded-xl text-xs font-black flex items-center gap-2 transition-all cursor-pointer ${
                mainTab === "settings"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Sliders className="w-4 h-4" />
              Job Match Alert Settings
            </button>
          </div>
        </div>

        {/* TAB 1: ALERTS FEED */}
        {mainTab === "feed" ? (
          <div>
            {/* Filter & Bulk Action Row */}
            <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
              <div className="overflow-x-auto scrollbar-hide">
                <div className="inline-flex p-1.5 bg-slate-100 rounded-2xl gap-1 min-w-max">
                  {FILTER_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setFilter(tab.id as any)}
                      className={`px-4 py-2 rounded-xl text-xs font-black transition-all whitespace-nowrap cursor-pointer ${
                        filter === tab.id
                          ? "bg-white text-blue-600 shadow-sm"
                          : "text-slate-500 hover:text-slate-800 hover:bg-white/50"
                      }`}
                    >
                      {tab.label}
                      {tab.id === "unread" && unreadCount > 0 && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-red-500 text-white text-[10px] font-black">
                          {unreadCount}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => syncFromServer({ force: true })}
                  disabled={isSyncingCloud}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-slate-900 text-xs font-black cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCloud ? "animate-spin" : ""}`} />
                  Sync
                </button>
                {unreadCount > 0 && (
                  <button
                    onClick={markAllAsRead}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-50 text-blue-600 hover:bg-blue-100 font-black text-xs border border-blue-100 cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    Mark all read
                  </button>
                )}
                {notifications.length > 0 && (
                  <button
                    onClick={clearAll}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-50 text-slate-500 hover:bg-red-50 hover:text-red-500 font-black text-xs border border-slate-200 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* Notification List */}
            {notifications.length === 0 ? (
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex flex-col items-center justify-center py-24 gap-5 bg-white rounded-3xl border border-slate-200/80"
              >
                <div className="w-20 h-20 rounded-3xl bg-slate-100 flex items-center justify-center">
                  <BellOff className="w-9 h-9 text-slate-300" />
                </div>
                <div className="text-center max-w-md px-4">
                  <h3 className="text-lg font-black text-slate-900 mb-1.5">No notifications yet</h3>
                  <p className="text-sm text-slate-500 font-medium mb-5">
                    Personalised job match alerts, application updates, and activity events will appear here across both Web and Mobile.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <button
                      onClick={() => setMainTab("settings")}
                      className="inline-flex items-center gap-2 px-5 py-3 bg-indigo-600 text-white rounded-xl font-black text-xs hover:bg-indigo-700 cursor-pointer"
                    >
                      <Sliders className="w-4 h-4" />
                      Configure Job Alerts
                    </button>
                    <button
                      onClick={() => router.push("/jobs")}
                      className="inline-flex items-center gap-2 px-5 py-3 bg-slate-100 text-slate-800 rounded-xl font-black text-xs hover:bg-slate-200 cursor-pointer"
                    >
                      Explore Jobs <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </motion.div>
            ) : filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-24 gap-4 bg-white rounded-3xl border border-slate-200/80">
                <CheckCheck className="w-10 h-10 text-emerald-400" />
                <div className="text-center">
                  <h3 className="text-lg font-black text-slate-900 mb-1">
                    {filter === "unread" ? "All caught up!" : "Nothing in this filter"}
                  </h3>
                  <p className="text-sm text-slate-500 font-medium">
                    {filter === "unread"
                      ? "You've read all your notifications."
                      : 'No notifications match this filter. Try switching to "All".'}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <AnimatePresence mode="popLayout">
                  {filtered.map((notif, index) => {
                    const config = TYPE_CONFIG[notif.type] || TYPE_CONFIG.system;
                    const webHref = resolveWebRoute(notif.actionUrl);
                    return (
                      <motion.div
                        key={notif.id}
                        layout
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0, transition: { delay: Math.min(index * 0.03, 0.25) } }}
                        exit={{ opacity: 0, x: -30, transition: { duration: 0.2 } }}
                        className={`group relative rounded-3xl border transition-all duration-200 cursor-pointer overflow-hidden ${
                          notif.read
                            ? "bg-white border-slate-200/70 hover:border-slate-300"
                            : "bg-white border-blue-200 shadow-lg shadow-blue-100/40"
                        }`}
                        onClick={() => handleClick(notif)}
                      >
                        {!notif.read && (
                          <div className="absolute left-0 top-5 bottom-5 w-1 bg-blue-600 rounded-r-full" />
                        )}

                        <div className="flex items-start gap-4 p-5 sm:p-6">
                          <div
                            className={`w-11 h-11 rounded-2xl ${config.bg} ${config.border} border flex items-center justify-center shrink-0 ${config.color}`}
                          >
                            {config.icon}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1 flex-wrap">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${config.bg} ${config.color} ${config.border} border`}
                              >
                                {notif.metadata?.notificationType === "interview_reminder"
                                  ? "Interview"
                                  : notif.metadata?.notificationType === "test"
                                    ? "Test Alert"
                                    : config.label}
                              </span>
                              {notif.source === "cloud" && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200">
                                  Cloud Synced
                                </span>
                              )}
                              <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                {timeAgo(notif.createdAt)}
                              </span>
                            </div>

                            <h3
                              className={`text-sm font-black tracking-tight mb-0.5 ${
                                notif.read ? "text-slate-700" : "text-slate-900"
                              }`}
                            >
                              {notif.title}
                            </h3>
                            <p className="text-xs sm:text-sm font-medium text-slate-500 leading-relaxed line-clamp-2">
                              {notif.message}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteNotification(notif.id);
                              }}
                              className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-red-50 flex items-center justify-center text-slate-400 hover:text-red-500 transition-all cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                            {webHref && (
                              <div className="w-9 h-9 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600">
                                <ChevronRight className="w-4 h-4" />
                              </div>
                            )}
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            )}
          </div>
        ) : (
          /* TAB 2: JOB MATCH ALERT SETTINGS (100% PARITY WITH MOBILE) */
          loadingPrefs ? (
            <div className="bg-white rounded-3xl border border-slate-200 p-16 flex flex-col items-center justify-center gap-3">
              <Loader2 className="w-7 h-7 text-indigo-600 animate-spin" />
              <p className="text-xs font-bold text-slate-500">Loading your alert preferences...</p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Mobile Device Push Status Banner */}
              <div
                className={`rounded-3xl p-5 border flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                  activeDevicesCount > 0
                    ? "bg-emerald-50/70 border-emerald-200"
                    : "bg-indigo-50/70 border-indigo-200"
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div
                    className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                      activeDevicesCount > 0
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-indigo-100 text-indigo-700"
                    }`}
                  >
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-black text-slate-900">
                        {activeDevicesCount > 0
                          ? `${activeDevicesCount} Mobile Device${activeDevicesCount > 1 ? "s" : ""} Connected for Push`
                          : "No Mobile Device Connected Yet"}
                      </p>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                          activeDevicesCount > 0
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                            : "bg-white text-indigo-700 border border-indigo-200"
                        }`}
                      >
                        {activeDevicesCount > 0 ? "Mobile Push Live" : "Web & Email Active"}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 font-medium mt-1 leading-relaxed">
                      {activeDevicesCount > 0
                        ? "Changes saved here sync instantaneously with your iOS & Android JobVanta apps."
                        : "Email alerts and your Web Alerts Feed work right now. To also get instant phone push notifications, enable push in the JobVanta iOS or Android app."}
                    </p>
                    {activeDevicesCount > 0 && connectedDevices.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {connectedDevices.slice(0, 4).map((device) => (
                          <span
                            key={device.id}
                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/90 border border-emerald-200 text-[11px] font-bold text-emerald-800"
                          >
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            {device.platform === "ios" ? "iOS" : "Android"} · {device.deviceName}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleSendTestEmail}
                    disabled={sendingTestEmail}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shrink-0 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {sendingTestEmail ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Mail className="w-3.5 h-3.5" />
                    )}
                    {emailConfigured ? "Send Test Email" : "Test Email Setup"}
                  </button>

                  <button
                    type="button"
                    onClick={handleSendTestInApp}
                    disabled={sendingTestInApp}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-blue-50 border border-slate-200 hover:border-blue-200 text-slate-700 hover:text-blue-700 text-xs font-black shrink-0 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {sendingTestInApp ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <BellRing className="w-3.5 h-3.5" />
                    )}
                    Test In-App Alert
                  </button>

                  {activeDevicesCount > 0 ? (
                    <button
                      type="button"
                      onClick={handleSendTestPush}
                      disabled={sendingTest}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-700 text-xs font-black shrink-0 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {sendingTest ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      Send Test Push to Mobile
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowConnectModal(true)}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-black shrink-0 shadow-xs transition-colors cursor-pointer"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      Connect Mobile Device
                    </button>
                  )}
                </div>
              </div>

              {/* Alert Categories */}
              <div className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-7 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h2 className="text-base font-black text-slate-900">Alert Categories</h2>
                  {activeDevicesCount === 0 && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 px-3 py-1 rounded-full self-start sm:self-auto">
                      <Info className="w-3.5 h-3.5 shrink-0" />
                      Mobile push settings save now &amp; activate once a phone is connected
                    </span>
                  )}
                </div>

                {[
                  {
                    key: "push_enabled" as const,
                    title: "Master Push Notifications",
                    desc: "Turn all JobVanta mobile push alerts on or off across your connected devices",
                    channelLabel: activeDevicesCount > 0 ? "Mobile Push" : "Mobile Push · Pending Device",
                    master: true,
                  },
                  {
                    key: "job_matches_enabled" as const,
                    title: "Personalised Job Matches",
                    desc: "New verified roles scoring above your AI compatibility threshold",
                    channelLabel: "In-App & Push",
                  },
                  {
                    key: "application_updates_enabled" as const,
                    title: "Application Status Updates (Email & Push)",
                    desc: "Instant email & push updates when JobVanta starts, submits, pauses for missing details, or fails an application",
                    channelLabel: "Email, In-App & Push",
                    independent: true,
                  },
                  {
                    key: "interview_reminders_enabled" as const,
                    title: "Interview Prep Reminders",
                    desc: "Automated 24h Prepare Me and 2h 5-Min Refresh alerts before scheduled interviews",
                    channelLabel: "In-App & Push",
                  },
                  {
                    key: "email_digest_enabled" as const,
                    title: "Email Job Match & Interview Digests",
                    desc: "Receive curated high-fit job matches and interview reminders by email (even without a mobile device)",
                    channelLabel: "Email",
                    independent: true,
                  },
                  {
                    key: "marketing_emails_enabled" as const,
                    title: "Product Updates & Career Tips",
                    desc: "Occasional emails about new JobVanta features and career playbooks",
                    channelLabel: "Email",
                    independent: true,
                  },
                ].map((item) => {
                  const disabled = !item.master && !item.independent && !prefs.push_enabled;
                  return (
                    <div
                      key={item.key}
                      className={`flex items-center justify-between p-4 rounded-2xl bg-slate-50 border border-slate-100 ${
                        disabled ? "opacity-50" : ""
                      }`}
                    >
                      <div className="pr-4">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-extrabold text-slate-900">{item.title}</p>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-slate-200 text-slate-500">
                            {item.channelLabel}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 font-medium mt-0.5">{item.desc}</p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          className="sr-only peer"
                          checked={prefs[item.key]}
                          disabled={disabled}
                          onChange={(e) =>
                            setPrefs((p) => ({ ...p, [item.key]: e.target.checked }))
                          }
                        />
                        <div className="w-11 h-6 bg-slate-300 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600" />
                      </label>
                    </div>
                  );
                })}
              </div>

              {/* Minimum Compatibility Score */}
              <div className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-7 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-indigo-600" />
                    <h2 className="text-base font-black text-slate-900">
                      Minimum Compatibility Score
                    </h2>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-indigo-50 text-indigo-700 text-xs font-black">
                    {prefs.min_match_score}%+
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-medium">
                  Only notify me when a job matches at least this percentage of my resume.
                </p>
                <div className="flex flex-wrap gap-2">
                  {SCORE_PRESETS.map((score) => {
                    const active = prefs.min_match_score === score;
                    return (
                      <button
                        key={score}
                        type="button"
                        onClick={() => setPrefs((p) => ({ ...p, min_match_score: score }))}
                        className={`px-4 py-2 rounded-xl text-xs font-black border transition-colors cursor-pointer ${
                          active
                            ? "bg-indigo-600 border-indigo-600 text-white"
                            : "bg-slate-50 border-slate-200 text-slate-700 hover:border-indigo-300"
                        }`}
                      >
                        {score}%+
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Target Roles, Keywords & Locations */}
              <div className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-7 space-y-5">
                <div>
                  <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                    <Briefcase className="w-4 h-4 text-blue-600" />
                    Target Roles, Skills &amp; Locations
                  </h2>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">
                    Seeded from your resume — customize which roles and skills trigger alerts.
                  </p>
                </div>

                {/* Target Roles */}
                <div className="space-y-2">
                  <label className="text-xs font-black text-slate-700">Target Job Titles</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={roleInput}
                      onChange={(e) => setRoleInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addTag("target_roles", roleInput, () => setRoleInput(""));
                        }
                      }}
                      placeholder="e.g., Senior Frontend Engineer"
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => addTag("target_roles", roleInput, () => setRoleInput(""))}
                      className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {prefs.target_roles.map((r) => (
                      <span
                        key={r}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs font-bold"
                      >
                        {r}
                        <button
                          type="button"
                          onClick={() => removeTag("target_roles", r)}
                          className="hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  {resumeSuggestions.roles.filter((r) => !prefs.target_roles.includes(r)).length >
                    0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] font-bold text-slate-400">From resume:</span>
                      {resumeSuggestions.roles
                        .filter((r) => !prefs.target_roles.includes(r))
                        .slice(0, 4)
                        .map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => addTag("target_roles", r)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-50 hover:bg-indigo-50 border border-dashed border-slate-300 text-[11px] font-bold text-slate-600 cursor-pointer"
                          >
                            <Plus className="w-3 h-3 text-indigo-600" />
                            {r}
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                {/* Priority Keywords */}
                <div className="space-y-2">
                  <label className="text-xs font-black text-slate-700">
                    Priority Skills / Keywords
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={keywordInput}
                      onChange={(e) => setKeywordInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addTag("target_keywords", keywordInput, () => setKeywordInput(""));
                        }
                      }}
                      placeholder="e.g., TypeScript, React, SEO, AWS"
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        addTag("target_keywords", keywordInput, () => setKeywordInput(""))
                      }
                      className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {prefs.target_keywords.map((k) => (
                      <span
                        key={k}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold"
                      >
                        {k}
                        <button
                          type="button"
                          onClick={() => removeTag("target_keywords", k)}
                          className="hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  {resumeSuggestions.keywords.filter((k) => !prefs.target_keywords.includes(k))
                    .length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] font-bold text-slate-400">From resume:</span>
                      {resumeSuggestions.keywords
                        .filter((k) => !prefs.target_keywords.includes(k))
                        .slice(0, 6)
                        .map((k) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => addTag("target_keywords", k)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-50 hover:bg-emerald-50 border border-dashed border-slate-300 text-[11px] font-bold text-slate-600 cursor-pointer"
                          >
                            <Plus className="w-3 h-3 text-emerald-600" />
                            {k}
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                {/* Preferred Locations & Remote Only */}
                <div className="pt-3 border-t border-slate-100 space-y-3">
                  <label className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                    Preferred Locations
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={locationInput}
                      onChange={(e) => setLocationInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addTag("preferred_locations", locationInput, () => setLocationInput(""));
                        }
                      }}
                      placeholder="e.g., San Francisco, London, Remote"
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        addTag("preferred_locations", locationInput, () => setLocationInput(""))
                      }
                      className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {prefs.preferred_locations.map((loc) => (
                      <span
                        key={loc}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs font-bold"
                      >
                        {loc}
                        <button
                          type="button"
                          onClick={() => removeTag("preferred_locations", loc)}
                          className="hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center justify-between p-4 rounded-2xl bg-slate-50 border border-slate-100">
                    <div>
                      <p className="text-sm font-extrabold text-slate-900">Remote-Only Matches</p>
                      <p className="text-xs text-slate-500 font-medium">
                        Only alert me for 100% remote opportunities
                      </p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        className="sr-only peer"
                        checked={prefs.remote_only}
                        onChange={(e) =>
                          setPrefs((p) => ({ ...p, remote_only: e.target.checked }))
                        }
                      />
                      <div className="w-11 h-6 bg-slate-300 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600" />
                    </label>
                  </div>
                </div>
              </div>

              {/* Frequency & Quiet Hours */}
              <div className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-7 space-y-5">
                <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-indigo-600" />
                  Delivery Frequency &amp; Quiet Hours
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {FREQUENCY_OPTIONS.map((opt) => {
                    const selected = prefs.frequency === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setPrefs((p) => ({ ...p, frequency: opt.key }))}
                        className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${
                          selected
                            ? "bg-indigo-50 border-indigo-500"
                            : "bg-slate-50 border-slate-200 hover:border-slate-300"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-black text-slate-900">{opt.label}</p>
                          {selected && <CheckCircle2 className="w-4 h-4 text-indigo-600" />}
                        </div>
                        <p className="text-xs text-slate-500 font-medium mt-1">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-slate-100 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <Moon className="w-4 h-4 text-indigo-600" />
                      <div>
                        <p className="text-sm font-extrabold text-slate-900">Quiet Hours</p>
                        <p className="text-xs text-slate-500 font-medium">
                          Pause push notifications overnight ({prefs.timezone || "UTC"})
                        </p>
                      </div>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        className="sr-only peer"
                        checked={quietHoursEnabled}
                        onChange={(e) => {
                          setQuietHoursEnabled(e.target.checked);
                          if (e.target.checked && !prefs.quiet_hours_start) {
                            setPrefs((p) => ({
                              ...p,
                              quiet_hours_start: "22:00",
                              quiet_hours_end: "08:00",
                            }));
                          }
                        }}
                      />
                      <div className="w-11 h-6 bg-slate-300 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600" />
                    </label>
                  </div>

                  {quietHoursEnabled && (
                    <div className="flex flex-wrap gap-2">
                      {QUIET_PRESETS.map((q) => {
                        const active =
                          prefs.quiet_hours_start === q.start && prefs.quiet_hours_end === q.end;
                        return (
                          <button
                            key={q.label}
                            type="button"
                            onClick={() =>
                              setPrefs((p) => ({
                                ...p,
                                quiet_hours_start: q.start,
                                quiet_hours_end: q.end,
                              }))
                            }
                            className={`px-3.5 py-2 rounded-xl text-xs font-black border cursor-pointer transition-colors ${
                              active
                                ? "bg-indigo-600 border-indigo-600 text-white"
                                : "bg-slate-50 border-slate-200 text-slate-700 hover:border-indigo-300"
                            }`}
                          >
                            {q.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Save Footer */}
              <div className="flex flex-col sm:flex-row gap-3 justify-end">
                <button
                  type="button"
                  onClick={handleSavePreferences}
                  disabled={savingPrefs}
                  className="inline-flex items-center justify-center gap-2 px-8 py-4 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-sm shadow-lg shadow-indigo-600/20 transition-all cursor-pointer disabled:opacity-50"
                >
                  {savingPrefs ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  Save Alert Settings
                </button>
              </div>
            </div>
          )
        )}
      </div>

      {/* Connect Mobile Device Modal */}
      <AnimatePresence>
        {showConnectModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowConnectModal(false)}
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="connect-mobile-modal-title"
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden"
            >
              <div className="p-6 border-b border-slate-100 flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div>
                    <h2
                      id="connect-mobile-modal-title"
                      className="text-lg font-black text-slate-900"
                    >
                      Connect a Mobile Device for Push
                    </h2>
                    <p className="text-xs font-medium text-slate-500 mt-0.5">
                      Receive instant job match &amp; interview alerts on iOS or Android.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowConnectModal(false)}
                  aria-label="Close modal"
                  className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                <ol className="space-y-3">
                  {[
                    {
                      step: "1",
                      title: "Open JobVanta on a physical iPhone or Android device",
                      desc: "Sign in with the same JobVanta account you are using on the web (simulators/emulators cannot receive push alerts).",
                    },
                    {
                      step: "2",
                      title: "Enable Push Notifications in Mobile Alert Settings",
                      desc: "Inside the mobile app, go to Notifications → Alert Settings, tap Enable Push Notifications, and allow OS notifications when prompted.",
                    },
                    {
                      step: "3",
                      title: "Refresh your status right here",
                      desc: "Once enabled on your phone, click Refresh Device Status below to unlock Send Test Push to Mobile.",
                    },
                  ].map((item) => (
                    <li
                      key={item.step}
                      className="flex items-start gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-100"
                    >
                      <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                        {item.step}
                      </span>
                      <div>
                        <p className="text-xs font-black text-slate-900">{item.title}</p>
                        <p className="text-xs font-medium text-slate-500 mt-0.5 leading-relaxed">
                          {item.desc}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>

                <div className="rounded-2xl bg-blue-50/70 border border-blue-100 p-3.5 flex items-start gap-2.5">
                  <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <p className="text-xs font-medium text-blue-900 leading-relaxed">
                    <strong>Using desktop only?</strong> Email alerts and your cloud-synced Alerts
                    Feed already work without connecting a phone.
                  </p>
                </div>
              </div>

              <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleSendTestInApp}
                  disabled={sendingTestInApp}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-blue-50 border border-slate-200 text-slate-700 hover:text-blue-700 text-xs font-black transition-colors cursor-pointer disabled:opacity-50"
                >
                  {sendingTestInApp ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <BellRing className="w-3.5 h-3.5" />
                  )}
                  Test In-App Alert Instead
                </button>

                <button
                  type="button"
                  onClick={handleRefreshDeviceStatus}
                  disabled={refreshingDevices}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshingDevices ? "animate-spin" : ""}`} />
                  Refresh Device Status
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </DashboardLayout>
  );
}

export default function NotificationsPage() {
  return (
    <Suspense
      fallback={
        <DashboardLayout>
          <div className="p-12 flex items-center justify-center">
            <Loader2 className="w-7 h-7 text-blue-600 animate-spin" />
          </div>
        </DashboardLayout>
      }
    >
      <NotificationsContent />
    </Suspense>
  );
}
