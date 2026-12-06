"use client";

import { useEffect, useMemo, useRef, useState, Suspense } from "react";
import {
  ChevronLeft,
  Save,
  Sparkles,
  Download,
  FileText,
  Settings2,
  Building2,
  Briefcase,
  AlignLeft,
  User,
  Copy,
  Undo2,
  ChevronDown,
  Loader2,
  Check,
  UserCheck,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { useJobStore } from "@/store/useJobStore";
import {
  COVER_LETTER_TONES,
  type CoverLetterMode,
  type CoverLetterTone,
  computeCoverLetterStats,
  normalizeCoverLetterTone,
} from "@/utils/coverLetterHelpers";
import { sanitizeExportFilename } from "@/utils/exportHelpers";
import { toast } from "sonner";

function CoverLetterBuilderContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const idParam = searchParams.get("id");
  const jobIdParam = searchParams.get("jobId") || searchParams.get("matchJobId");
  const resumeIdParam = searchParams.get("resumeId");

  const [docId, setDocId] = useState<string | null>(idParam);
  const [title, setTitle] = useState("My Cover Letter");
  const [targetJobTitle, setTargetJobTitle] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [jobDescription, setJobDescription] = useState("");
  const [tone, setTone] = useState<CoverLetterTone>("Professional & Confident");
  const [content, setContent] = useState("");
  const [previousContent, setPreviousContent] = useState<string | null>(null);

  const [resumes, setResumes] = useState<any[]>([]);
  const [selectedResumeId, setSelectedResumeId] = useState<string>(resumeIdParam || "");

  const [isGenerating, setIsGenerating] = useState(false);
  const [rewritingMode, setRewritingMode] = useState<CoverLetterMode | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving">("saved");
  const [exportingFormat, setExportingFormat] = useState<"pdf" | "docx" | null>(null);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);

  const hydratedJobRef = useRef<string | null>(null);
  const hydratedDocRef = useRef<string | null>(null);

  const stats = useMemo(() => computeCoverLetterStats(content), [content]);

  // Fetch user's resumes ordered by primary first
  useEffect(() => {
    const fetchResumes = async () => {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const { data } = await supabase
        .from("resumes")
        .select("id, title, content, is_primary, updated_at")
        .eq("user_id", user.id)
        .order("is_primary", { ascending: false })
        .order("updated_at", { ascending: false });

      if (data && data.length > 0) {
        setResumes(data);
        setSelectedResumeId((current) => {
          if (current) return current;
          if (resumeIdParam && data.some((r) => r.id === resumeIdParam)) return resumeIdParam;
          const primary = data.find((r) => r.is_primary) || data[0];
          return primary.id;
        });
      }
    };
    fetchResumes();
  }, [resumeIdParam]);

  // Load existing cover letter when `id` query param is present
  useEffect(() => {
    if (!idParam || hydratedDocRef.current === idParam) return;
    hydratedDocRef.current = idParam;
    setDocId(idParam);

    const loadCoverLetter = async () => {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("cover_letters")
        .select("*")
        .eq("id", idParam)
        .maybeSingle();

      if (error || !data) {
        toast.error("Cover letter not found.");
        return;
      }

      setTitle(data.title || "My Cover Letter");
      setTargetJobTitle(data.target_job_title || "");
      setCompanyName(data.company_name || "");
      setRecipientName(data.recipient_name || data.content?.recipientName || "");
      setContent(data.content?.text || "");
      setJobDescription(data.job_description || data.content?.jobDescription || "");
      setTone(normalizeCoverLetterTone(data.tone || data.content?.tone));
      if (data.resume_id) setSelectedResumeId(data.resume_id);
      setSaveState("saved");
    };

    loadCoverLetter();
  }, [idParam]);

  // Hydrate target job from `?jobId=` or `?matchJobId=` (store + Supabase fallback)
  useEffect(() => {
    if (!jobIdParam || idParam || hydratedJobRef.current === jobIdParam) return;
    hydratedJobRef.current = jobIdParam;

    const hydrateJob = async () => {
      const state = useJobStore.getState();
      const storeSelected = state.selectedJob?.id === jobIdParam ? state.selectedJob : null;
      const storeSearch = state.searchResults.find((j) => j.id === jobIdParam) || null;
      const storeSaved =
        state.savedJobs.find((j) => j.id === jobIdParam || j.metadata?.id === jobIdParam) || null;

      if (storeSelected) {
        setTargetJobTitle(storeSelected.title || "");
        setCompanyName(storeSelected.company || "");
        setJobDescription(storeSelected.description || "");
        setTitle(`Cover Letter - ${storeSelected.title || "Application"}`);
        return;
      }
      if (storeSearch) {
        setTargetJobTitle(storeSearch.title || "");
        setCompanyName(storeSearch.company || "");
        setJobDescription(storeSearch.description || "");
        setTitle(`Cover Letter - ${storeSearch.title || "Application"}`);
        return;
      }
      if (storeSaved) {
        const jt = storeSaved.job_title || storeSaved.metadata?.title || "";
        const co = storeSaved.company_name || storeSaved.metadata?.company || "";
        const jd = storeSaved.metadata?.description || "";
        setTargetJobTitle(jt);
        setCompanyName(co);
        setJobDescription(jd);
        if (jt) setTitle(`Cover Letter - ${jt}`);
        return;
      }

      // Supabase fallback (works after hard refresh or deep link)
      const isUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          jobIdParam
        );
      if (!isUuid) return;

      const supabase = createClient();
      const { data: savedRow } = await supabase
        .from("saved_jobs")
        .select("job_title, company_name, metadata")
        .eq("id", jobIdParam)
        .maybeSingle();

      if (savedRow) {
        setTargetJobTitle(savedRow.job_title || "");
        setCompanyName(savedRow.company_name || "");
        setJobDescription((savedRow.metadata as any)?.description || "");
        if (savedRow.job_title) setTitle(`Cover Letter - ${savedRow.job_title}`);
        return;
      }

      const { data: jobRow } = await supabase
        .from("jobs")
        .select("title, company, description")
        .eq("id", jobIdParam)
        .maybeSingle();

      if (jobRow) {
        setTargetJobTitle(jobRow.title || "");
        setCompanyName(jobRow.company || "");
        setJobDescription(jobRow.description || "");
        if (jobRow.title) setTitle(`Cover Letter - ${jobRow.title}`);
      }
    };

    hydrateJob();
  }, [jobIdParam, idParam]);

  const persistCoverLetter = async (
    overrideContent?: string,
    silent = false
  ): Promise<string | null> => {
    setIsSaving(true);
    setSaveState("saving");
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      const finalText = overrideContent !== undefined ? overrideContent : content;
      const computedTitle =
        title.trim() && title.trim() !== "My Cover Letter"
          ? title.trim()
          : targetJobTitle.trim()
          ? `Cover Letter - ${targetJobTitle.trim()}${companyName.trim() ? ` (${companyName.trim()})` : ""}`
          : "My Cover Letter";

      const payload = {
        user_id: user.id,
        title: computedTitle,
        target_job_title: targetJobTitle.trim(),
        company_name: companyName.trim(),
        tone,
        job_description: jobDescription.trim() || null,
        recipient_name: recipientName.trim() || null,
        content: {
          text: finalText,
          jobDescription: jobDescription.trim(),
          tone,
          recipientName: recipientName.trim(),
        },
        resume_id: selectedResumeId || null,
        updated_at: new Date().toISOString(),
      };

      const activeId = docId || idParam;
      if (activeId) {
        const { error } = await supabase
          .from("cover_letters")
          .update(payload)
          .eq("id", activeId);
        if (error) throw error;
        setTitle(computedTitle);
        setSaveState("saved");
        if (!silent) toast.success("Cover letter saved!");
        return activeId;
      }

      // Always insert a new row so users can maintain unlimited letters per resume
      const { data, error } = await supabase
        .from("cover_letters")
        .insert([payload])
        .select("id")
        .single();

      if (error) throw error;
      if (data?.id) {
        setDocId(data.id);
        hydratedDocRef.current = data.id;
        setTitle(computedTitle);
        setSaveState("saved");
        router.replace(`/cover-letter/builder?id=${data.id}`);
        if (!silent) toast.success("Cover letter saved!");
        return data.id;
      }
      return null;
    } catch (error: any) {
      console.error("Save cover letter error:", error);
      setSaveState("dirty");
      toast.error(error.message || "Failed to save cover letter.");
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  // Keyboard shortcut Cmd/Ctrl+S
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        persistCoverLetter();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const handleGenerate = async () => {
    if (!targetJobTitle.trim()) {
      toast.error("Please enter a target job title.");
      return;
    }

    setIsGenerating(true);
    try {
      const selectedResume = resumes.find((r) => r.id === selectedResumeId);
      const resumeData = selectedResume ? selectedResume.content : null;

      const res = await fetch("/api/cover-letter/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "generate",
          targetJobTitle: targetJobTitle.trim(),
          companyName: companyName.trim(),
          recipientName: recipientName.trim(),
          tone,
          jobDescription: jobDescription.trim(),
          resumeData,
        }),
      });

      const data = await res.json();
      if (res.status === 503 || data?.code === "AI_TEMPORARILY_PAUSED") {
        toast.error(
          data?.error || "AI writing is temporarily paused by administrators. Please try again shortly."
        );
        return;
      }
      if (!res.ok) throw new Error(data.error || "Generation failed");

      const generatedContent = data.content || data.data?.content;
      if (!generatedContent) throw new Error("No content returned from AI. Please try again.");

      if (content.trim()) {
        setPreviousContent(content);
      }
      setContent(generatedContent);
      setSaveState("dirty");
      await persistCoverLetter(generatedContent, true);
      toast.success("Tailored cover letter generated & saved!");
    } catch (error: any) {
      console.error(error);
      toast.error(error.message || "Failed to generate cover letter.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRewrite = async (mode: Exclude<CoverLetterMode, "generate">) => {
    if (!content.trim()) {
      toast.info("Write or generate your cover letter first.");
      return;
    }

    setRewritingMode(mode);
    const labelMap: Record<Exclude<CoverLetterMode, "generate">, string> = {
      polish: "Polishing wording and flow...",
      shorter: "Tightening to a crisp recruiter-ready length...",
      stronger: "Strengthening persuasive impact...",
      formal: "Refining to an executive formal register...",
    };
    const toastId = toast.loading(labelMap[mode]);

    try {
      const selectedResume = resumes.find((r) => r.id === selectedResumeId);
      const res = await fetch("/api/cover-letter/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          targetJobTitle: targetJobTitle.trim(),
          companyName: companyName.trim(),
          recipientName: recipientName.trim(),
          tone,
          jobDescription: jobDescription.trim(),
          existingContent: content,
          resumeData: selectedResume ? selectedResume.content : null,
        }),
      });

      const data = await res.json();
      if (res.status === 503 || data?.code === "AI_TEMPORARILY_PAUSED") {
        toast.error(
          data?.error || "AI writing is temporarily paused. Please try again shortly.",
          { id: toastId }
        );
        return;
      }
      if (!res.ok) throw new Error(data.error || "Rewrite failed");

      if (data.content) {
        setPreviousContent(content);
        setContent(data.content);
        setSaveState("dirty");
        toast.success("Cover letter updated — click Undo anytime to revert.", { id: toastId });
      }
    } catch (e: any) {
      toast.error(e.message || "Rewrite failed", { id: toastId });
    } finally {
      setRewritingMode(null);
    }
  };

  const handleUndo = () => {
    if (previousContent === null) return;
    const prev = previousContent;
    setPreviousContent(content);
    setContent(prev);
    setSaveState("dirty");
    toast.info("Reverted to previous version.");
  };

  const handleCopy = async () => {
    if (!content.trim()) return;
    try {
      await navigator.clipboard.writeText(content);
      toast.success("Cover letter copied to clipboard!");
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  };

  const handleExport = async (format: "pdf" | "docx") => {
    if (!content.trim()) {
      toast.info("Write or generate your cover letter before exporting.");
      return;
    }
    setIsExportMenuOpen(false);
    setExportingFormat(format);

    try {
      const savedId = await persistCoverLetter(undefined, true);
      if (!savedId) return;

      const res = await fetch(
        `/api/cover-letter/export?id=${encodeURIComponent(savedId)}&format=${format}`
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Failed to export ${format.toUpperCase()}`);
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = sanitizeExportFilename(title || "Cover_Letter", format);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast.success(`Downloaded ${format.toUpperCase()} letterhead cover letter!`);
    } catch (err: any) {
      toast.error(err.message || "Export failed.");
    } finally {
      setExportingFormat(null);
    }
  };

  const selectedResume = resumes.find((r) => r.id === selectedResumeId);
  const candidateHeaderName = selectedResume?.content?.personalInfo?.fullName || "";
  const candidateContactLine = [
    selectedResume?.content?.personalInfo?.email,
    selectedResume?.content?.personalInfo?.phone,
    selectedResume?.content?.personalInfo?.location,
  ]
    .filter(Boolean)
    .join("  •  ");

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans">
      {/* Top Bar */}
      <header className="h-20 border-b border-slate-200/70 bg-white/90 backdrop-blur-xl flex items-center justify-between px-4 sm:px-8 z-30 sticky top-0 gap-4">
        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
          <Link
            href="/cover-letter"
            className="group flex items-center gap-1.5 px-3 py-2 rounded-2xl hover:bg-slate-50 transition-all shrink-0"
          >
            <ChevronLeft className="w-5 h-5 text-slate-400 group-hover:text-blue-600 group-hover:-translate-x-0.5 transition-all" />
            <span className="text-sm font-bold text-slate-500 group-hover:text-slate-900 hidden sm:inline">
              Letters
            </span>
          </Link>
          <div className="h-7 w-px bg-slate-200 hidden sm:block" />
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-purple-600 flex items-center justify-center shadow-md shadow-indigo-500/20 shrink-0">
              <FileText className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <input
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setSaveState("dirty");
                }}
                className="text-base sm:text-lg font-black tracking-tight text-slate-900 bg-transparent border-none outline-none hover:bg-slate-50 px-2 py-0.5 rounded-lg transition-colors focus:ring-2 focus:ring-indigo-500/20 w-full max-w-[280px] truncate"
              />
              <p className="text-[11px] font-bold px-2 text-slate-400">
                {saveState === "saving"
                  ? "Saving..."
                  : saveState === "dirty"
                  ? "Unsaved changes (⌘S)"
                  : "All changes saved"}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            disabled={!content.trim()}
            className="px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs sm:text-sm hover:bg-slate-50 transition-all flex items-center gap-1.5 disabled:opacity-40"
          >
            <Copy className="w-4 h-4" />
            <span className="hidden md:inline">Copy</span>
          </button>

          <button
            type="button"
            onClick={() => persistCoverLetter()}
            disabled={isSaving}
            className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs sm:text-sm hover:bg-slate-50 transition-all flex items-center gap-1.5 disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : saveState === "saved" ? (
              <Check className="w-4 h-4 text-emerald-600" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            <span>Save</span>
          </button>

          {/* Real PDF + Word Export Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsExportMenuOpen((v) => !v)}
              disabled={Boolean(exportingFormat) || !content.trim()}
              className="px-4 sm:px-5 py-2.5 rounded-xl bg-slate-900 text-white font-bold text-xs sm:text-sm hover:bg-black transition-all flex items-center gap-1.5 disabled:opacity-40"
            >
              {exportingFormat ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>{exportingFormat ? `Exporting ${exportingFormat.toUpperCase()}...` : "Export"}</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            {isExportMenuOpen && (
              <div className="absolute right-0 mt-2 w-52 bg-white rounded-2xl shadow-xl border border-slate-200 p-1.5 z-40">
                <button
                  type="button"
                  onClick={() => handleExport("pdf")}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl hover:bg-slate-50 text-sm font-bold text-slate-800 flex items-center justify-between"
                >
                  <span>Download PDF</span>
                  <span className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-rose-50 text-rose-600">
                    Letterhead
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExport("docx")}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl hover:bg-slate-50 text-sm font-bold text-slate-800 flex items-center justify-between"
                >
                  <span>Download Word</span>
                  <span className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-blue-50 text-blue-600">
                    .DOCX
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Left Panel: Tailoring Controls */}
        <aside className="w-full lg:w-[440px] overflow-y-auto p-6 sm:p-8 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white flex-shrink-0">
          <div className="space-y-6">
            <div>
              <h2 className="text-xl font-black text-slate-900 flex items-center gap-2 mb-1">
                <Settings2 className="w-5 h-5 text-indigo-600" />
                Tailoring Controls
              </h2>
              <p className="text-xs text-slate-500 font-medium">
                Grounds every claim in your resume &amp; aligns directly to the job description.
              </p>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.18em] flex items-center gap-1.5">
                  <Briefcase className="w-3.5 h-3.5 text-indigo-500" /> Target Job Title *
                </label>
                <input
                  value={targetJobTitle}
                  onChange={(e) => {
                    setTargetJobTitle(e.target.value);
                    setSaveState("dirty");
                  }}
                  placeholder="e.g. Senior Frontend Engineer"
                  className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-500/10 transition-all outline-none text-sm font-medium text-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.18em] flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-indigo-500" /> Company (Optional)
                  </label>
                  <input
                    value={companyName}
                    onChange={(e) => {
                      setCompanyName(e.target.value);
                      setSaveState("dirty");
                    }}
                    placeholder="e.g. Stripe"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-500/10 transition-all outline-none text-sm font-medium text-slate-800"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.18em] flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-indigo-500" /> Hiring Manager
                  </label>
                  <input
                    value={recipientName}
                    onChange={(e) => {
                      setRecipientName(e.target.value);
                      setSaveState("dirty");
                    }}
                    placeholder="Optional (e.g. Sarah Lin)"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-500/10 transition-all outline-none text-sm font-medium text-slate-800"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.18em] flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-indigo-500" /> Source Resume
                </label>
                <select
                  value={selectedResumeId}
                  onChange={(e) => {
                    setSelectedResumeId(e.target.value);
                    setSaveState("dirty");
                  }}
                  className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-500/10 transition-all outline-none text-sm font-medium text-slate-800"
                >
                  <option value="">Standalone (no linked resume)</option>
                  {resumes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title}
                      {r.is_primary ? " (Primary)" : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.18em]">
                  Tone &amp; Voice
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {COVER_LETTER_TONES.map((t) => {
                    const active = tone === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          setTone(t);
                          setSaveState("dirty");
                        }}
                        className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all text-left ${
                          active
                            ? "bg-indigo-50 border-indigo-500 text-indigo-700"
                            : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.18em] flex items-center gap-1.5">
                  <AlignLeft className="w-3.5 h-3.5 text-indigo-500" /> Job Description (Optional)
                </label>
                <textarea
                  value={jobDescription}
                  onChange={(e) => {
                    setJobDescription(e.target.value);
                    setSaveState("dirty");
                  }}
                  placeholder="Paste the job posting so AI connects your verified achievements to what they need..."
                  rows={5}
                  className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-500/10 transition-all outline-none text-sm font-medium text-slate-700 resize-y"
                />
              </div>

              <button
                type="button"
                onClick={handleGenerate}
                disabled={isGenerating || Boolean(rewritingMode) || !targetJobTitle.trim()}
                className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-black text-base hover:shadow-xl hover:shadow-indigo-500/25 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" /> Generating Tailored Letter...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-5 h-5" />
                    {content.trim() ? "Regenerate Cover Letter" : "Generate Cover Letter"}
                  </>
                )}
              </button>
            </div>
          </div>
        </aside>

        {/* Right Panel: Live Letterhead Editor */}
        <main className="flex-1 bg-slate-100 overflow-y-auto p-4 sm:p-8 flex justify-center">
          <div className="w-full max-w-[800px] min-h-[960px] bg-white shadow-xl rounded-2xl border border-slate-200/80 flex flex-col">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 sm:px-10 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-500">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>{stats.wordCount} words</span>
                <span>•</span>
                <span>~{stats.readingSeconds}s read</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {previousContent !== null && (
                  <button
                    type="button"
                    onClick={handleUndo}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center gap-1 transition-all"
                  >
                    <Undo2 className="w-3.5 h-3.5" /> Undo
                  </button>
                )}
                {(
                  [
                    { mode: "polish", label: "Polish" },
                    { mode: "shorter", label: "Shorter" },
                    { mode: "stronger", label: "Stronger" },
                  ] as const
                ).map((action) => (
                  <button
                    key={action.mode}
                    type="button"
                    onClick={() => handleRewrite(action.mode)}
                    disabled={Boolean(rewritingMode) || isGenerating || !content.trim()}
                    className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs flex items-center gap-1 transition-all disabled:opacity-40"
                  >
                    {rewritingMode === action.mode ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3 text-indigo-500" />
                    )}
                    {action.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Letterhead Preview Strip */}
            <div className="px-8 sm:px-14 pt-8 pb-4">
              {(candidateHeaderName || candidateContactLine) && (
                <div className="border-b-2 border-blue-600 pb-4 mb-5">
                  {candidateHeaderName && (
                    <h1 className="text-2xl font-black text-slate-900 tracking-tight">
                      {candidateHeaderName}
                    </h1>
                  )}
                  {candidateContactLine && (
                    <p className="text-xs font-medium text-slate-500 mt-1">
                      {candidateContactLine}
                    </p>
                  )}
                </div>
              )}

              {(companyName || targetJobTitle || recipientName) && (
                <div className="text-xs text-slate-500 space-y-0.5 mb-4">
                  {recipientName && <p className="font-bold text-slate-800">{recipientName}</p>}
                  {companyName && <p className="font-bold text-slate-800">{companyName}</p>}
                  {targetJobTitle && <p className="italic">Re: Application for {targetJobTitle}</p>}
                </div>
              )}
            </div>

            {/* Editable Letter Body */}
            <div className="px-8 sm:px-14 pb-12 flex-1 flex flex-col">
              <textarea
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  setSaveState("dirty");
                }}
                placeholder="Click 'Generate Cover Letter' on the left or start writing your letter directly here..."
                className="w-full flex-1 min-h-[560px] resize-none border-none outline-none text-slate-800 font-serif leading-relaxed text-base placeholder:text-slate-300"
              />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

export default function CoverLetterBuilder() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center text-slate-500 font-bold">
          Loading Cover Letter Studio...
        </div>
      }
    >
      <CoverLetterBuilderContent />
    </Suspense>
  );
}
