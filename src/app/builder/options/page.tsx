"use client";

import { useEffect, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import StartMethodCard from "@/components/builder/StartMethodCard";
import Link from "next/link";
import {
  ChevronLeft,
  Sparkles,
  Loader2,
  ArrowRight,
  X,
  ClipboardPaste,
} from "lucide-react";
import MobileBottomNav from "@/components/navigation/MobileBottomNav";
import { useResumeStore } from "@/store/useResumeStore";
import { useSubscriptionStore } from "@/store/useSubscription";
import { DEFAULT_SYSTEM_QUOTAS } from "@/config/planCatalog";
import {
  MAX_RESUME_UPLOAD_BYTES,
  MIN_PASTED_RESUME_CHARS,
  MAX_PASTED_RESUME_CHARS,
  parseResumeQuotaError,
} from "@/utils/resumeHelpers";
import { TEMPLATES } from "@/constants/templates";
import UpgradeModal from "@/components/shared/UpgradeModal";
import { toast } from "sonner";
import { createClient } from "@/utils/supabase/client";

function BuilderOptionsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const setTemplateId = useResumeStore((s) => s.setTemplateId);
  const userResumes = useResumeStore((s) => s.userResumes);
  const { getPlanTier, usage, fetchSubscription } = useSubscriptionStore();

  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatusText, setUploadStatusText] = useState("Analyzing with AI");
  const [isDragOver, setIsDragOver] = useState(false);

  // Paste Text Modal state
  const [isPasteModalOpen, setIsPasteModalOpen] = useState(false);
  const [pastedText, setPastedText] = useState("");

  // Upgrade Modal state
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [upgradeTargetTier, setUpgradeTargetTier] = useState<"pro" | "unlimited">("pro");
  const [upgradeReason, setUpgradeReason] = useState("");

  useEffect(() => {
    const tid = searchParams.get("templateId");
    if (tid) {
      setTemplateId(tid);
    }
    useResumeStore.getState().fetchUserResumes();
    fetchSubscription();
  }, [searchParams, setTemplateId, fetchSubscription]);

  const checkResumeLimit = (): boolean => {
    const tier = getPlanTier();
    if (tier === "unlimited") return true;

    const limitFromUsage = usage?.limits?.resumes;
    if (limitFromUsage === "unlimited") return true;
    const limit =
      typeof limitFromUsage === "number" && limitFromUsage > 0
        ? limitFromUsage
        : tier === "pro"
        ? DEFAULT_SYSTEM_QUOTAS.pro_max_resumes
        : DEFAULT_SYSTEM_QUOTAS.free_max_resumes;

    if (userResumes.length >= limit) {
      setUpgradeTargetTier(tier === "free" ? "pro" : "unlimited");
      setUpgradeReason(
        tier === "free"
          ? `The Starter plan includes ${limit} resume. Upgrade to Job Hunter Pro to create up to ${DEFAULT_SYSTEM_QUOTAS.pro_max_resumes} resumes, unlock ${DEFAULT_SYSTEM_QUOTAS.pro_daily_ai_applies} daily AI applies, and prepare for interviews.`
          : `You have reached your Pro plan limit of ${limit} resumes. Upgrade to Career Accelerator for unlimited resumes and ${DEFAULT_SYSTEM_QUOTAS.unlimited_daily_ai_applies} daily AI applies.`
      );
      setIsUpgradeModalOpen(true);
      return false;
    }
    return true;
  };

  const handleParsedResult = async (resultData: any, fallbackTitle: string) => {
    const { data, storagePath, sourceFileName, fallbackUsed, importReport } =
      resultData;
    const { createResume } = useResumeStore.getState();

    const resumeTitle = data?.personalInfo?.fullName
      ? `${data.personalInfo.fullName}'s Resume`
      : fallbackTitle;

    const selectedTemplate = searchParams.get("templateId") || undefined;

    const newId = await createResume(resumeTitle, data, {
      templateId: selectedTemplate,
      sourceType: "imported",
      sourceFilePath: storagePath || null,
      sourceFileName: sourceFileName || null,
    });

    if (!newId) {
      const storeError = useResumeStore.getState().error;
      const quotaErr = parseResumeQuotaError(storeError);
      if (quotaErr.isQuotaError) {
        setUpgradeTargetTier(quotaErr.targetTier);
        setUpgradeReason(quotaErr.userMessage);
        setIsUpgradeModalOpen(true);
        setIsUploading(false);
        setUploadProgress(0);
        return;
      }
      throw new Error(
        storeError || "Failed to save your imported resume. Please try again."
      );
    }

    setUploadProgress(100);
    setUploadStatusText("Done! Opening editor...");

    if (fallbackUsed) {
      toast.warning("Imported as raw text (AI structuring was unavailable)", {
        description:
          "Your text was placed in the Summary section so nothing was lost. Review and organize your roles in the editor.",
        duration: 7000,
      });
    } else if (importReport) {
      const parts: string[] = [];
      if (importReport.experienceCount > 0) {
        parts.push(
          `${importReport.experienceCount} role${importReport.experienceCount === 1 ? "" : "s"}`
        );
      }
      if (importReport.educationCount > 0) {
        parts.push(
          `${importReport.educationCount} education entr${importReport.educationCount === 1 ? "y" : "ies"}`
        );
      }
      if (importReport.skillsCount > 0) {
        parts.push(`${importReport.skillsCount} skills`);
      }
      toast.success("Resume imported successfully!", {
        description:
          parts.length > 0
            ? `Extracted ${parts.join(", ")}. Review and polish in the editor.`
            : "Your resume is ready to review in the editor.",
      });
    } else {
      toast.success("Resume imported successfully!");
    }

    setTimeout(() => {
      router.push(`/builder/edit?id=${newId}`);
    }, 350);
  };

  const processFile = async (file: File) => {
    if (!checkResumeLimit()) return;

    const fileExt = file.name.split(".").pop()?.toLowerCase() || "";
    if (fileExt === "doc") {
      toast.error(
        "Legacy Word (.doc) files aren't supported. Save as .docx or .pdf, or use 'Paste Resume Text'."
      );
      return;
    }

    const allowedTypes = [
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "text/plain",
    ];
    const allowedExtensions = [".pdf", ".docx", ".txt"];
    const isAllowed =
      allowedTypes.includes(file.type) ||
      allowedExtensions.includes(`.${fileExt}`);

    if (!isAllowed) {
      toast.error(
        "Unsupported file type. Please upload a PDF, DOCX, or TXT file."
      );
      return;
    }

    if (file.size > MAX_RESUME_UPLOAD_BYTES) {
      toast.error("File too large. Maximum size is 10MB.");
      return;
    }

    setIsUploading(true);
    setUploadProgress(15);
    setUploadStatusText("Validating & reading your document...");

    const formData = new FormData();
    formData.append("file", file);

    try {
      setUploadProgress(35);
      setUploadStatusText(
        "Extracting work history, metrics, skills & education..."
      );

      const response = await fetch("/api/resume/parse", {
        method: "POST",
        body: formData,
      });

      setUploadProgress(70);
      setUploadStatusText("Structuring into ATS-ready sections...");

      let resultData: any;
      try {
        resultData = await response.json();
      } catch {
        throw new Error("Failed to read server response. Please try again.");
      }

      if (response.status === 503 && resultData?.code === "AI_TEMPORARILY_PAUSED") {
        toast.error(
          resultData.error ||
            "AI resume parsing is temporarily paused for maintenance. You can still Start Fresh right now."
        );
        setIsUploading(false);
        setUploadProgress(0);
        return;
      }

      if (!response.ok || !resultData?.success) {
        throw new Error(
          resultData?.error || "Failed to extract resume data. Please try again."
        );
      }

      setUploadProgress(88);
      setUploadStatusText("Setting up your live preview...");

      const fallbackTitle =
        file.name.replace(/\.[^/.]+$/, "") || "Imported Resume";
      await handleParsedResult(resultData, fallbackTitle);
    } catch (error: any) {
      console.error("[Resume Upload]", error);
      toast.error(
        error.message ||
          "Failed to parse resume. Try 'Paste Resume Text' or starting fresh."
      );
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  const handleParsePastedText = async () => {
    if (!checkResumeLimit()) return;
    const trimmed = pastedText.trim();
    if (trimmed.length < MIN_PASTED_RESUME_CHARS) {
      toast.error(
        `Please paste at least ${MIN_PASTED_RESUME_CHARS} characters of your resume.`
      );
      return;
    }

    setIsPasteModalOpen(false);
    setIsUploading(true);
    setUploadProgress(25);
    setUploadStatusText("Analyzing your pasted resume text with AI...");

    try {
      const response = await fetch("/api/resume/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pastedText: trimmed }),
      });

      setUploadProgress(70);
      setUploadStatusText("Formatting into structured sections...");

      let resultData: any;
      try {
        resultData = await response.json();
      } catch {
        throw new Error("Failed to read server response. Please try again.");
      }

      if (response.status === 503 && resultData?.code === "AI_TEMPORARILY_PAUSED") {
        toast.error(
          resultData.error ||
            "AI parsing is temporarily paused. Please try Start Fresh."
        );
        setIsUploading(false);
        setUploadProgress(0);
        return;
      }

      if (!response.ok || !resultData?.success) {
        throw new Error(
          resultData?.error || "Failed to parse pasted resume text."
        );
      }

      setUploadProgress(88);
      setUploadStatusText("Launching live editor...");
      setPastedText("");
      await handleParsedResult(resultData, "Imported Resume");
    } catch (error: any) {
      console.error("[Paste Resume Parse]", error);
      toast.error(error.message || "Failed to parse pasted text.");
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  const handleFileInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) {
      await processFile(file);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await processFile(file);
    }
  };

  const handleCreateScratch = async () => {
    if (!checkResumeLimit()) return;

    setIsUploading(true);
    setUploadProgress(20);
    setUploadStatusText("Setting up your clean workspace...");

    try {
      const { createResume } = useResumeStore.getState();

      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const meta = user?.user_metadata || {};
      const { data: profile } = user
        ? await supabase
            .from("profiles")
            .select("*")
            .eq("id", user.id)
            .maybeSingle()
        : { data: null };

      setUploadProgress(55);
      setUploadStatusText("Pre-filling your profile details...");

      const defaultName =
        profile?.full_name ||
        meta.full_name ||
        meta.name ||
        [meta.given_name, meta.family_name].filter(Boolean).join(" ") ||
        "";
      const defaultEmail = user?.email || profile?.email || "";
      const defaultPhone = profile?.phone_number || meta.phone || "";
      const defaultPhoto =
        profile?.avatar_url || meta.avatar_url || meta.picture || "";

      const emptyData = {
        personalInfo: {
          fullName: defaultName,
          email: defaultEmail,
          phone: defaultPhone,
          location: "",
          summary: "",
          photo: defaultPhoto,
          website: "",
        },
        experience: [],
        education: [],
        skills: [],
        projects: [],
        certifications: [],
        languages: [],
        interests: [],
        references: [],
      };

      const resumeTitle = defaultName
        ? `${defaultName}'s Resume`
        : "My Professional Resume";

      setUploadProgress(80);
      setUploadStatusText("Launching live editor...");

      const selectedTemplate = searchParams.get("templateId") || undefined;
      const newId = await createResume(resumeTitle, emptyData, {
        templateId: selectedTemplate,
        sourceType: "scratch",
      });

      if (!newId) {
        const storeError = useResumeStore.getState().error;
        const quotaErr = parseResumeQuotaError(storeError);
        if (quotaErr.isQuotaError) {
          setUpgradeTargetTier(quotaErr.targetTier);
          setUpgradeReason(quotaErr.userMessage);
          setIsUpgradeModalOpen(true);
          setIsUploading(false);
          setUploadProgress(0);
          return;
        }
        throw new Error(storeError || "Failed to create resume.");
      }

      setUploadProgress(100);
      router.push(`/builder/edit?id=${newId}&source=scratch`);
    } catch (error: any) {
      console.error("[Create Scratch]", error);
      toast.error(error.message || "Failed to initialize new resume.");
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 selection:bg-blue-100 text-slate-900 font-sans relative overflow-hidden">
      <div className="fixed top-0 left-1/4 w-[800px] h-[800px] bg-blue-100/30 rounded-full blur-[120px] -z-10" />
      <div className="fixed bottom-0 right-1/4 w-[600px] h-[600px] bg-indigo-100/20 rounded-full blur-[120px] -z-10" />

      <header className="sticky top-0 z-50 border-b border-slate-200/60 bg-white/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-6 sm:px-12 lg:px-16 h-20 flex items-center justify-between w-full">
          <Link href="/" className="flex items-center gap-2.5 group">
            <img
              src="/logo.png"
              alt="JobVanta Logo"
              className="w-8 h-8 rounded-lg object-cover shadow-sm group-hover:scale-105 transition-transform duration-300"
            />
            <span className="font-bold text-xl tracking-tight text-slate-900">
              JobVanta
            </span>
          </Link>

          <Link
            href="/builder"
            className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-slate-900 text-white text-xs sm:text-sm font-bold hover:bg-slate-800 transition-all shadow-xl shadow-slate-900/20 active:scale-95"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Back to My Resumes</span>
          </Link>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-8 py-12 md:py-16 pb-32 relative z-10">
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="text-center mb-12 sm:mb-14"
        >
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-blue-50 border border-blue-200/60 text-[11px] font-black text-blue-700 uppercase tracking-widest mb-6 shadow-xs">
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            30-Second Quick Start
          </div>

          <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-slate-900 mb-4 leading-tight">
            How would you like <br className="hidden sm:inline" />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-indigo-600">
              to start?
            </span>
          </h1>

          <p className="text-sm sm:text-base text-slate-500 max-w-xl mx-auto font-medium leading-relaxed">
            Import an existing PDF/DOCX, paste text from LinkedIn, or start fresh with your profile pre-filled. You can switch templates at any time.
          </p>
        </motion.div>

        {/* 3 Primary Quick-Start Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 relative">
          {/* Card 1: Upload Existing File */}
          <div className="relative">
            <input
              type="file"
              id="upload-resume"
              className="hidden"
              accept=".pdf,.docx,.txt"
              onChange={handleFileInputChange}
              disabled={isUploading}
            />
            <StartMethodCard
              title="Upload Resume File"
              description="Drag & drop or choose your PDF, DOCX, or TXT file (up to 10MB). AI structures every section automatically."
              icon="📁"
              badge="Fastest"
              isDragOver={isDragOver}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => document.getElementById("upload-resume")?.click()}
              isLoading={isUploading}
            />
          </div>

          {/* Card 2: Paste Resume Text */}
          <StartMethodCard
            title="Paste Resume Text"
            description="Copy-paste from LinkedIn, Google Docs, or a locked PDF. AI converts raw text into clean ATS sections."
            icon="📋"
            badge="LinkedIn Friendly"
            onClick={() => {
              if (!checkResumeLimit()) return;
              setIsPasteModalOpen(true);
            }}
            isLoading={isUploading}
          />

          {/* Card 3: Start Fresh */}
          <StartMethodCard
            title="Start Fresh"
            description="Build step-by-step with AI bullet writers and ATS tips, pre-filled with your account info."
            icon="✨"
            badge="Pre-filled"
            onClick={handleCreateScratch}
            isLoading={isUploading}
          />
        </div>

        {/* Alternative Template Choice Link */}
        <div className="text-center mt-12">
          <Link
            href="/builder?templates=true"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-slate-500 hover:text-blue-600 transition-colors group"
          >
            <span>
              Prefer to pick a design style first? Browse all {TEMPLATES.length}{" "}
              templates
            </span>
            <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-1" />
          </Link>
        </div>

        {/* Animated Progress Indicator */}
        <AnimatePresence>
          {isUploading && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="mt-12 p-8 sm:p-12 rounded-[36px] bg-white border border-blue-100 shadow-2xl flex flex-col items-center gap-6 text-center relative overflow-hidden"
            >
              <div className="absolute inset-0 bg-gradient-to-br from-blue-50/50 via-transparent to-indigo-50/50" />

              <div className="relative z-10">
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-100 flex items-center justify-center mb-5 mx-auto shadow-inner">
                  <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
                </div>
                <h3 className="text-2xl font-black text-slate-900 mb-2 tracking-tight">
                  Setting Up Your Resume
                </h3>
                <p className="text-slate-500 font-medium text-sm max-w-sm mx-auto">
                  {uploadStatusText}
                </p>
              </div>

              <div className="w-full max-w-sm relative z-10">
                <div className="flex justify-between items-center mb-2 px-1">
                  <span className="text-[11px] font-black text-slate-400 uppercase tracking-widest">
                    Progress
                  </span>
                  <span className="text-xs font-black text-blue-600">
                    {uploadProgress}%
                  </span>
                </div>
                <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden shadow-inner p-0.5">
                  <motion.div
                    className="h-full bg-gradient-to-r from-blue-500 to-indigo-500 rounded-full shadow-sm"
                    initial={{ width: 0 }}
                    animate={{ width: `${uploadProgress}%` }}
                    transition={{ duration: 0.4 }}
                  />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Paste Resume Text Modal */}
      <AnimatePresence>
        {isPasteModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsPasteModalOpen(false)}
              className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              className="relative w-full max-w-2xl bg-white rounded-[32px] shadow-2xl border border-slate-200 p-6 sm:p-8 z-10 space-y-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center">
                    <ClipboardPaste className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-slate-900">
                      Paste Your Resume or LinkedIn Profile
                    </h3>
                    <p className="text-xs font-medium text-slate-500 mt-0.5">
                      Include your experience, education, and skills — AI will structure everything cleanly.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsPasteModalOpen(false)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <textarea
                  rows={10}
                  value={pastedText}
                  onChange={(e) =>
                    setPastedText(e.target.value.slice(0, MAX_PASTED_RESUME_CHARS))
                  }
                  placeholder="Paste your full resume text or LinkedIn About + Experience + Education + Skills here..."
                  className="w-full p-4 rounded-2xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 outline-none text-sm text-slate-800 font-medium resize-y"
                />
                <div className="flex items-center justify-between mt-2 text-xs font-semibold">
                  <span
                    className={
                      pastedText.trim().length < MIN_PASTED_RESUME_CHARS
                        ? "text-amber-600"
                        : "text-emerald-600"
                    }
                  >
                    {pastedText.trim().length < MIN_PASTED_RESUME_CHARS
                      ? `Minimum ${MIN_PASTED_RESUME_CHARS} characters required (${pastedText.trim().length}/${MIN_PASTED_RESUME_CHARS})`
                      : "Ready to parse with AI"}
                  </span>
                  <span className="text-slate-400">
                    {pastedText.length.toLocaleString()} /{" "}
                    {MAX_PASTED_RESUME_CHARS.toLocaleString()}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setIsPasteModalOpen(false)}
                  className="px-5 py-3 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={pastedText.trim().length < MIN_PASTED_RESUME_CHARS}
                  onClick={handleParsePastedText}
                  className="px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black shadow-lg shadow-blue-600/20 disabled:opacity-50 flex items-center gap-2"
                >
                  <Sparkles className="w-4 h-4" />
                  Parse & Build Resume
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

      <MobileBottomNav />
    </div>
  );
}

export default function BuilderEntryPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center">
          <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
        </div>
      }
    >
      <BuilderOptionsContent />
    </Suspense>
  );
}
