"use client";

import { useState, useEffect, useMemo, Suspense as ReactSuspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import Image from "next/image";
import {
  ChevronLeft,
  LayoutTemplate,
  Star,
  Sparkles,
  Plus,
  ArrowUpRight,
  Search,
  Trash2,
  Target,
  MoreVertical,
  Copy,
  Pencil,
  Eye,
  AlertTriangle,
  Loader2,
  X,
  UploadCloud,
  CheckCircle2,
  Crown,
} from "lucide-react";
import DashboardLayout from "@/components/layouts/DashboardLayout";
import { useResumeStore, UserResume } from "@/store/useResumeStore";
import { TEMPLATES, CATEGORIES } from "@/constants/templates";
import HTMLPreview from "@/components/builder/Preview/HTMLPreview";
import { useSubscriptionStore } from "@/store/useSubscription";
import { DEFAULT_SYSTEM_QUOTAS } from "@/config/planCatalog";
import {
  computeResumeReadiness,
  parseResumeQuotaError,
} from "@/utils/resumeHelpers";
import { toast } from "sonner";
import UpgradeModal from "@/components/shared/UpgradeModal";

type SortMode = "primary_recent" | "updated_desc" | "title_asc";

function getStageBadge(status?: string) {
  switch (status) {
    case "completed":
      return {
        label: "Ready",
        className: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "step_2_optimize":
      return {
        label: "Optimize",
        className: "bg-blue-50 text-blue-700 border-blue-200",
      };
    case "step_3_cover_letter":
      return {
        label: "Cover Letter",
        className: "bg-purple-50 text-purple-700 border-purple-200",
      };
    default:
      return {
        label: "Draft",
        className: "bg-slate-100 text-slate-600 border-slate-200",
      };
  }
}

function BuilderContent() {
  const router = useRouter();
  const {
    templateId,
    setTemplateId,
    userResumes,
    fetchUserResumes,
    deleteResume,
    duplicateResume,
    renameResume,
    setPrimaryResume,
    getResumeLinkedCounts,
    isLoading,
  } = useResumeStore();
  const { isPremium, getPlanTier, usage, fetchSubscription } =
    useSubscriptionStore();
  const searchParams = useSearchParams();
  const isNew = searchParams.get("new") === "true";
  const isOptimizeMode = searchParams.get("optimize") === "true";

  const [view, setView] = useState<"list" | "templates">("list");
  const [activeCategory, setActiveCategory] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("primary_recent");

  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [upgradeTargetTier, setUpgradeTargetTier] = useState<"pro" | "unlimited">("pro");
  const [upgradeReason, setUpgradeReason] = useState("");

  // Card dropdown menu
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [busyCardId, setBusyCardId] = useState<string | null>(null);

  // Rename Modal state
  const [renameTarget, setRenameTarget] = useState<UserResume | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [isRenaming, setIsRenaming] = useState(false);

  // Delete Confirmation Modal state
  const [deleteTarget, setDeleteTarget] = useState<UserResume | null>(null);
  const [deleteLinkedCounts, setDeleteLinkedCounts] = useState<{
    coverLetters: number;
    applications: number;
  } | null>(null);
  const [isLoadingCounts, setIsLoadingCounts] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    fetchUserResumes();
    fetchSubscription();
  }, [fetchUserResumes, fetchSubscription]);

  // Close open menu on outside click
  useEffect(() => {
    if (!openMenuId) return;
    const close = () => setOpenMenuId(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [openMenuId]);

  const tier = getPlanTier();
  const maxResumes = useMemo(() => {
    if (tier === "unlimited") return Infinity;
    const limitFromUsage = usage?.limits?.resumes;
    if (limitFromUsage === "unlimited") return Infinity;
    if (typeof limitFromUsage === "number" && limitFromUsage > 0) {
      return limitFromUsage;
    }
    return tier === "pro"
      ? DEFAULT_SYSTEM_QUOTAS.pro_max_resumes
      : DEFAULT_SYSTEM_QUOTAS.free_max_resumes;
  }, [tier, usage?.limits?.resumes]);

  const openQuotaUpgradeModal = () => {
    const target: "pro" | "unlimited" = tier === "free" ? "pro" : "unlimited";
    setUpgradeTargetTier(target);
    setUpgradeReason(
      tier === "free"
        ? `The Starter plan includes ${maxResumes} resume. Upgrade to Job Hunter Pro to create up to ${DEFAULT_SYSTEM_QUOTAS.pro_max_resumes} resumes, unlock ${DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies} daily AI applies, and prepare for interviews.`
        : `You have reached your Pro plan limit of ${maxResumes} resumes. Upgrade to Career Accelerator for unlimited resumes and ${DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies} daily AI applies.`
    );
    setIsUpgradeModalOpen(true);
  };

  // Handle query params (?templates=true, ?new=true)
  useEffect(() => {
    if (isLoading) return;

    if (searchParams.get("templates") === "true") {
      setView("templates");
      return;
    }

    if (isNew) {
      if (userResumes.length >= maxResumes) {
        setView("list");
        openQuotaUpgradeModal();
      } else {
        router.push("/builder/options");
      }
    }
  }, [userResumes.length, isLoading, isNew, maxResumes, searchParams, router]);

  const filteredTemplates = useMemo(
    () =>
      activeCategory === "All"
        ? TEMPLATES
        : TEMPLATES.filter((t) => t.category === activeCategory),
    [activeCategory]
  );

  const displayedResumes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? userResumes.filter((r) => {
          const title = (r.title || "").toLowerCase();
          const name = (r.content?.personalInfo?.fullName || "").toLowerCase();
          const role = (r.content?.experience?.[0]?.role || "").toLowerCase();
          return title.includes(q) || name.includes(q) || role.includes(q);
        })
      : [...userResumes];

    filtered.sort((a, b) => {
      if (sortMode === "title_asc") {
        return (a.title || "").localeCompare(b.title || "");
      }
      if (sortMode === "primary_recent") {
        if (Boolean(b.is_primary) !== Boolean(a.is_primary)) {
          return b.is_primary ? 1 : -1;
        }
      }
      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    });

    return filtered;
  }, [userResumes, searchQuery, sortMode]);

  const handleCreateNewClick = () => {
    if (userResumes.length >= maxResumes) {
      openQuotaUpgradeModal();
      return;
    }
    router.push("/builder/options");
  };

  const handleSelectTemplate = (id: string, premiumTemplate: boolean) => {
    if (premiumTemplate && !isPremium()) {
      setUpgradeTargetTier("pro");
      setUpgradeReason(
        "This premium design template is included with Job Hunter Pro and Career Accelerator."
      );
      setIsUpgradeModalOpen(true);
      return;
    }
    if (userResumes.length >= maxResumes) {
      openQuotaUpgradeModal();
      return;
    }
    setTemplateId(id);
    router.push(`/builder/options?templateId=${id}`);
  };

  const handleOpenDeleteModal = async (resume: UserResume) => {
    setOpenMenuId(null);
    setDeleteTarget(resume);
    setDeleteLinkedCounts(null);
    setIsLoadingCounts(true);
    try {
      const counts = await getResumeLinkedCounts(resume.id);
      setDeleteLinkedCounts(counts);
    } catch {
      setDeleteLinkedCounts({ coverLetters: 0, applications: 0 });
    } finally {
      setIsLoadingCounts(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await deleteResume(deleteTarget.id);
      toast.success(`"${deleteTarget.title || "Resume"}" deleted.`);
      setDeleteTarget(null);
    } catch (err: any) {
      toast.error(`Delete failed: ${err.message || "Please try again."}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleOpenRenameModal = (resume: UserResume) => {
    setOpenMenuId(null);
    setRenameTarget(resume);
    setRenameInput(resume.title || "");
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameInput.trim()) return;
    setIsRenaming(true);
    const ok = await renameResume(renameTarget.id, renameInput.trim());
    setIsRenaming(false);
    if (ok) {
      toast.success("Resume renamed.");
      setRenameTarget(null);
    } else {
      toast.error("Failed to rename resume. Please try again.");
    }
  };

  const handleDuplicate = async (resume: UserResume) => {
    setOpenMenuId(null);
    if (userResumes.length >= maxResumes) {
      openQuotaUpgradeModal();
      return;
    }
    setBusyCardId(resume.id);
    const newId = await duplicateResume(
      resume.id,
      `${resume.title || "My Professional Resume"} (Copy)`
    );
    setBusyCardId(null);
    if (newId) {
      toast.success("Resume duplicated!");
    } else {
      const storeErr = useResumeStore.getState().error;
      const quotaErr = parseResumeQuotaError(storeErr);
      if (quotaErr.isQuotaError) {
        setUpgradeTargetTier(quotaErr.targetTier);
        setUpgradeReason(quotaErr.userMessage);
        setIsUpgradeModalOpen(true);
      } else {
        toast.error(storeErr || "Failed to duplicate resume.");
      }
    }
  };

  const handleSetPrimary = async (resume: UserResume) => {
    setOpenMenuId(null);
    if (resume.is_primary) return;
    setBusyCardId(resume.id);
    const ok = await setPrimaryResume(resume.id);
    setBusyCardId(null);
    if (ok) {
      toast.success(`"${resume.title}" is now your Primary Resume for job matching & auto-apply.`);
    } else {
      toast.error("Failed to update primary resume.");
    }
  };

  const quotaPillText =
    tier === "unlimited"
      ? `${userResumes.length} Resumes • Accelerator`
      : `${userResumes.length} / ${maxResumes} ${maxResumes === 1 ? "Resume" : "Resumes"} • ${
          tier === "pro" ? "Pro" : "Starter"
        }`;

  return (
    <DashboardLayout>
      <div className="p-4 sm:p-8 lg:p-12 pb-24 lg:pb-12">
        <div className="max-w-6xl mx-auto space-y-10">
          {/* Unified Top Header */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div>
              <div className="flex flex-wrap items-center gap-2.5 mb-2.5">
                <div className="flex items-center gap-2 text-blue-600">
                  <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center">
                    <LayoutTemplate className="w-5 h-5" />
                  </div>
                  <span className="text-xs font-black uppercase tracking-widest">
                    Resume Studio
                  </span>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider border ${
                    userResumes.length >= maxResumes
                      ? "bg-amber-50 text-amber-700 border-amber-200"
                      : "bg-slate-100 text-slate-600 border-slate-200"
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  {quotaPillText}
                </span>
              </div>

              <h1 className="text-3xl sm:text-4xl md:text-5xl font-black text-slate-900 tracking-tight leading-tight">
                {view === "templates" ? (
                  <>
                    Choose a{" "}
                    <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-indigo-600">
                      Template
                    </span>
                  </>
                ) : isOptimizeMode ? (
                  <>
                    Select Resume to{" "}
                    <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-indigo-600">
                      Optimize
                    </span>
                  </>
                ) : (
                  <>
                    My{" "}
                    <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-indigo-600">
                      Resumes
                    </span>
                  </>
                )}
              </h1>
              <p className="text-slate-500 font-medium mt-2 text-sm sm:text-base">
                {view === "templates"
                  ? `Explore all ${TEMPLATES.length} ATS-tested designs and start building immediately.`
                  : isOptimizeMode
                  ? "Pick a resume to scan against your target job description."
                  : "Manage your resumes, set your primary profile for job matching, or import a new document."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex p-1.5 bg-slate-100/80 backdrop-blur-md rounded-2xl border border-slate-200/60 shadow-inner">
                <button
                  onClick={() => setView("list")}
                  className={`px-5 py-2.5 rounded-xl text-sm font-bold transition-all duration-300 ${
                    view === "list"
                      ? "bg-white text-blue-600 shadow-[0_4px_12px_rgba(0,0,0,0.05)] ring-1 ring-slate-200/50"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  My Resumes
                </button>
                <button
                  onClick={() => setView("templates")}
                  className={`px-5 py-2.5 rounded-xl text-sm font-bold transition-all duration-300 ${
                    view === "templates"
                      ? "bg-white text-blue-600 shadow-[0_4px_12px_rgba(0,0,0,0.05)] ring-1 ring-slate-200/50"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  Templates ({TEMPLATES.length})
                </button>
              </div>

              {view === "list" && !isOptimizeMode && (
                <button
                  onClick={handleCreateNewClick}
                  className="px-6 py-3.5 bg-blue-600 text-white rounded-2xl font-black text-sm shadow-xl shadow-blue-600/20 hover:bg-blue-700 transition-all flex items-center gap-2 active:scale-95"
                >
                  <Plus className="w-4 h-4" />
                  New Resume
                </button>
              )}
            </div>
          </div>

          <AnimatePresence mode="wait">
            {view === "list" ? (
              <motion.div
                key="list-view"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                className="space-y-8"
              >
                {/* Search & Sort Toolbar */}
                {userResumes.length >= 2 && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200/80 shadow-xs">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search resumes by title, name, or role..."
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200/70 text-sm font-medium text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:bg-white transition-colors"
                      />
                    </div>
                    <select
                      value={sortMode}
                      onChange={(e) => setSortMode(e.target.value as SortMode)}
                      aria-label="Sort resumes"
                      className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200/70 text-xs font-bold text-slate-700 outline-none focus:border-blue-500"
                    >
                      <option value="primary_recent">Sort: Primary & Recent</option>
                      <option value="updated_desc">Sort: Recently Updated</option>
                      <option value="title_asc">Sort: Title (A–Z)</option>
                    </select>
                  </div>
                )}

                {userResumes.length === 0 && !isLoading ? (
                  <div className="p-8 sm:p-14 rounded-[36px] bg-white border border-slate-200/80 text-center space-y-6 max-w-xl mx-auto shadow-sm">
                    <div className="w-16 h-16 rounded-2xl bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center mx-auto shadow-xs">
                      <Sparkles className="w-8 h-8" />
                    </div>
                    <div className="space-y-2">
                      <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                        No Resumes Yet
                      </h2>
                      <p className="text-slate-500 font-medium text-sm max-w-md mx-auto leading-relaxed">
                        Create your standout resume in under 60 seconds. Upload an existing PDF/DOCX, paste from LinkedIn, or build fresh with AI.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                      <button
                        onClick={handleCreateNewClick}
                        className="w-full sm:w-auto px-6 py-3.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs shadow-md shadow-blue-600/20 transition-all active:scale-95 flex items-center justify-center gap-2"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Create My Resume Now</span>
                      </button>
                      <button
                        onClick={() => setView("templates")}
                        className="w-full sm:w-auto px-5 py-3.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl font-bold text-xs transition-colors"
                      >
                        Browse {TEMPLATES.length} Templates
                      </button>
                    </div>
                  </div>
                ) : displayedResumes.length === 0 && searchQuery.trim() ? (
                  <div className="p-10 rounded-3xl bg-white border border-slate-200 text-center space-y-3">
                    <p className="text-slate-700 font-bold">
                      No resumes match &ldquo;{searchQuery}&rdquo;
                    </p>
                    <button
                      onClick={() => setSearchQuery("")}
                      className="text-xs font-bold text-blue-600 hover:underline"
                    >
                      Clear search
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-7">
                    {displayedResumes.map((resume) => {
                      const readiness = computeResumeReadiness(resume.content);
                      const stage = getStageBadge(resume.onboarding_status);
                      const isMenuOpen = openMenuId === resume.id;
                      const isBusy = busyCardId === resume.id;

                      const readinessBarColor =
                        readiness.score >= 85
                          ? "bg-emerald-500"
                          : readiness.score >= 65
                          ? "bg-blue-500"
                          : "bg-amber-500";

                      return (
                        <div
                          key={resume.id}
                          className={`group relative bg-white rounded-[28px] border p-2.5 transition-all duration-300 hover:shadow-[0_20px_40px_-15px_rgba(37,99,235,0.15)] ${
                            resume.is_primary
                              ? "border-blue-300 ring-1 ring-blue-100"
                              : "border-slate-200/70 hover:border-blue-300"
                          }`}
                        >
                          {/* Top Floating Badges */}
                          <div className="absolute top-4 left-4 z-20 flex flex-wrap gap-1.5 pointer-events-none">
                            {resume.is_primary && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-600 text-white text-[10px] font-black uppercase tracking-wider shadow-md">
                                <Star className="w-3 h-3 fill-current" />
                                Primary
                              </span>
                            )}
                            {resume.source_type === "imported" && (
                              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-white/95 text-slate-700 border border-slate-200 text-[10px] font-bold shadow-xs">
                                <UploadCloud className="w-3 h-3 text-blue-600" />
                                Imported
                              </span>
                            )}
                          </div>

                          <Link
                            href={`/builder/edit?id=${resume.id}${
                              isOptimizeMode ? "&tab=optimize" : ""
                            }`}
                            className="block relative z-10"
                          >
                            <div className="aspect-[1/1.35] bg-white rounded-2xl mb-3 relative overflow-hidden border border-slate-100 group-hover:border-blue-200 transition-all duration-300 shadow-xs">
                              <div className="absolute top-0 left-1/2 -translate-x-1/2 origin-top scale-[0.36] md:scale-[0.40] w-[210mm] h-[297mm] pointer-events-none">
                                <HTMLPreview
                                  data={resume.content}
                                  templateId={resume.template_id || "modern"}
                                />
                              </div>

                              <div className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/10 backdrop-blur-[1px] opacity-0 group-hover:opacity-100 transition-all duration-300 flex items-center justify-center">
                                <div className="w-12 h-12 bg-white/95 rounded-2xl shadow-xl flex items-center justify-center border border-white/60">
                                  {isOptimizeMode ? (
                                    <Target className="w-6 h-6 text-blue-600" />
                                  ) : (
                                    <ArrowUpRight className="w-6 h-6 text-blue-600" />
                                  )}
                                </div>
                              </div>
                            </div>
                          </Link>

                          <div className="px-2.5 pb-2.5 space-y-2.5 relative z-20">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <h3
                                  className="font-bold text-slate-900 truncate text-sm"
                                  title={resume.title || "My Professional Resume"}
                                >
                                  {resume.title || "My Professional Resume"}
                                </h3>
                                <p className="text-[11px] font-medium text-slate-400 mt-0.5">
                                  Updated{" "}
                                  {new Date(resume.updated_at).toLocaleDateString()}
                                </p>
                              </div>

                              {/* Card Overflow Menu */}
                              <div className="relative">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setOpenMenuId(isMenuOpen ? null : resume.id);
                                  }}
                                  aria-label="Resume actions"
                                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                                >
                                  {isBusy ? (
                                    <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                                  ) : (
                                    <MoreVertical className="w-4 h-4" />
                                  )}
                                </button>

                                {isMenuOpen && (
                                  <div
                                    onClick={(e) => e.stopPropagation()}
                                    className="absolute right-0 bottom-9 w-48 bg-white rounded-2xl shadow-2xl border border-slate-200/80 py-1.5 z-40"
                                  >
                                    <Link
                                      href={`/builder/edit?id=${resume.id}`}
                                      className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                    >
                                      <ArrowUpRight className="w-3.5 h-3.5 text-blue-600" />
                                      Edit in Builder
                                    </Link>
                                    <Link
                                      href={`/resumes/${resume.id}`}
                                      className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                    >
                                      <Eye className="w-3.5 h-3.5 text-slate-500" />
                                      View Overview
                                    </Link>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenRenameModal(resume)}
                                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 text-left"
                                    >
                                      <Pencil className="w-3.5 h-3.5 text-slate-500" />
                                      Rename
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDuplicate(resume)}
                                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 text-left"
                                    >
                                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                                      Duplicate
                                    </button>
                                    {!resume.is_primary && (
                                      <button
                                        type="button"
                                        onClick={() => handleSetPrimary(resume)}
                                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-blue-600 hover:bg-blue-50 text-left"
                                      >
                                        <Star className="w-3.5 h-3.5" />
                                        Set as Primary
                                      </button>
                                    )}
                                    <div className="my-1 border-t border-slate-100" />
                                    <button
                                      type="button"
                                      onClick={() => handleOpenDeleteModal(resume)}
                                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-red-600 hover:bg-red-50 text-left"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      Delete Resume
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Readiness Bar & Stage Pill */}
                            <div className="space-y-1.5 pt-1 border-t border-slate-100">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border ${stage.className}`}
                                >
                                  {stage.label}
                                </span>
                                <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                                  {readiness.score >= 85 && (
                                    <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                                  )}
                                  {readiness.score}% Ready
                                </span>
                              </div>
                              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-500 ${readinessBarColor}`}
                                  style={{ width: `${readiness.score}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </motion.div>
            ) : (
              <motion.div
                key="templates-view"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
              >
                <div className="flex items-center gap-3 mb-8">
                  <button
                    onClick={() => setView("list")}
                    className="p-2.5 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-slate-900 transition-colors"
                    aria-label="Back to My Resumes"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <div className="flex flex-wrap gap-2">
                    {CATEGORIES.map((cat) => (
                      <button
                        key={cat}
                        onClick={() => setActiveCategory(cat)}
                        className={`px-4 py-2 rounded-full text-xs sm:text-sm font-bold transition-all duration-200 ${
                          activeCategory === cat
                            ? "bg-blue-600 text-white shadow-md shadow-blue-600/25"
                            : "bg-white text-slate-500 border border-slate-200 hover:border-blue-300 hover:text-blue-600 hover:bg-blue-50"
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Templates Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-8">
                  {filteredTemplates.map((template, index) => {
                    const isSelected = templateId === template.id;

                    return (
                      <motion.div
                        key={template.id}
                        layout
                        initial={{ opacity: 0, scale: 0.94 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ duration: 0.3, delay: index * 0.04 }}
                        onClick={() =>
                          handleSelectTemplate(template.id, template.premium)
                        }
                        className={`group relative rounded-[28px] cursor-pointer transition-all duration-300 ${
                          isSelected
                            ? "ring-4 ring-blue-600 ring-offset-4 ring-offset-slate-50 scale-[1.01]"
                            : "hover:scale-[1.02] hover:shadow-2xl hover:shadow-blue-900/10"
                        }`}
                      >
                        <div className="w-full aspect-[1/1.4] bg-slate-100 rounded-[28px] border border-slate-200 overflow-hidden relative">
                          <Image
                            src={template.image}
                            alt={template.name}
                            fill
                            sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                            className="object-cover transition-transform duration-700 group-hover:scale-105"
                          />
                          {template.premium && (
                            <span className="absolute top-3.5 right-3.5 z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500 text-white text-[10px] font-black uppercase tracking-wider shadow-md">
                              <Crown className="w-3 h-3" />
                              Pro
                            </span>
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 via-slate-900/20 to-transparent opacity-0 group-hover:opacity-100 transition-all duration-300 flex flex-col items-center justify-end pb-8">
                            <div className="px-7 py-3 rounded-2xl bg-white/95 backdrop-blur-sm text-blue-600 font-black shadow-2xl text-sm flex items-center gap-2">
                              <Sparkles className="w-4 h-4" />
                              Use Template
                            </div>
                          </div>
                        </div>
                        <div className="mt-4 px-1">
                          <span className="text-[10px] font-black text-blue-600 uppercase tracking-widest">
                            {template.category}
                          </span>
                          <h3 className="text-base font-bold text-slate-900 mt-0.5">
                            {template.name}
                          </h3>
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Rename Resume Modal */}
          <AnimatePresence>
            {renameTarget && (
              <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => !isRenaming && setRenameTarget(null)}
                  className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs"
                />
                <motion.div
                  initial={{ opacity: 0, scale: 0.95, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 12 }}
                  className="relative w-full max-w-md bg-white rounded-[28px] shadow-2xl border border-slate-200 p-7 z-10"
                >
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-xl font-black text-slate-900">
                      Rename Resume
                    </h3>
                    <button
                      type="button"
                      onClick={() => setRenameTarget(null)}
                      className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <form onSubmit={handleConfirmRename} className="space-y-5">
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1.5">
                        Resume Title
                      </label>
                      <input
                        type="text"
                        value={renameInput}
                        onChange={(e) => setRenameInput(e.target.value)}
                        maxLength={100}
                        autoFocus
                        placeholder="e.g. Senior Frontend Engineer — 2026"
                        className="w-full px-4 py-3 rounded-xl border border-slate-200 text-sm font-semibold text-slate-900 outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-2.5">
                      <button
                        type="button"
                        onClick={() => setRenameTarget(null)}
                        className="px-5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isRenaming || !renameInput.trim()}
                        className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black disabled:opacity-50 flex items-center gap-2"
                      >
                        {isRenaming && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Save Title
                      </button>
                    </div>
                  </form>
                </motion.div>
              </div>
            )}
          </AnimatePresence>

          {/* Delete Confirmation Modal with Linked Item Impact */}
          <AnimatePresence>
            {deleteTarget && (
              <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => !isDeleting && setDeleteTarget(null)}
                  className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs"
                />
                <motion.div
                  initial={{ opacity: 0, scale: 0.95, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 12 }}
                  className="relative w-full max-w-md bg-white rounded-[28px] shadow-2xl border border-slate-200 p-7 text-center z-10"
                >
                  <div className="w-14 h-14 rounded-2xl bg-red-50 border border-red-100 flex items-center justify-center mx-auto mb-4">
                    <AlertTriangle className="w-7 h-7 text-red-500" />
                  </div>
                  <h3 className="text-xl font-black text-slate-900 mb-2">
                    Delete &ldquo;{deleteTarget.title || "Resume"}&rdquo;?
                  </h3>
                  <p className="text-sm text-slate-500 font-medium leading-relaxed mb-4">
                    This permanently removes this resume, its archived source file, and all linked records. This cannot be undone.
                  </p>

                  <div className="mb-6 p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs font-semibold text-slate-600">
                    {isLoadingCounts ? (
                      <span className="inline-flex items-center gap-2 text-slate-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Checking linked cover letters & applications...
                      </span>
                    ) : (
                      <span>
                        Linked items that will also be deleted:{" "}
                        <strong className="text-slate-900">
                          {deleteLinkedCounts?.coverLetters ?? 0} cover letter
                          {(deleteLinkedCounts?.coverLetters ?? 0) === 1 ? "" : "s"}
                        </strong>{" "}
                        and{" "}
                        <strong className="text-slate-900">
                          {deleteLinkedCounts?.applications ?? 0} job application
                          {(deleteLinkedCounts?.applications ?? 0) === 1 ? "" : "s"}
                        </strong>
                        .
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setDeleteTarget(null)}
                      className="flex-1 py-3 rounded-2xl border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-50 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={handleConfirmDelete}
                      className="flex-1 py-3 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-black text-sm shadow-lg shadow-red-600/20 disabled:opacity-60 flex items-center justify-center gap-2 transition-colors"
                    >
                      {isDeleting && <Loader2 className="w-4 h-4 animate-spin" />}
                      Yes, Delete
                    </button>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>

          <UpgradeModal
            isOpen={isUpgradeModalOpen}
            onClose={() => setIsUpgradeModalOpen(false)}
            targetTier={upgradeTargetTier}
            featureContext="resume_limit"
            reason={upgradeReason}
          />
        </div>
      </div>
    </DashboardLayout>
  );
}

export default function BuilderPage() {
  return (
    <ReactSuspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center">
          <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
        </div>
      }
    >
      <BuilderContent />
    </ReactSuspense>
  );
}
