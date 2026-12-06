"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Plus,
  FileText,
  ChevronRight,
  Mail,
  Search,
  Copy,
  Files,
  Trash2,
  Loader2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import DashboardLayout from "@/components/layouts/DashboardLayout";
import { computeCoverLetterStats, normalizeCoverLetterTone } from "@/utils/coverLetterHelpers";
import { toast } from "sonner";

interface CoverLetterRow {
  id: string;
  resume_id: string | null;
  title: string;
  target_job_title: string | null;
  company_name: string | null;
  tone: string | null;
  job_description: string | null;
  recipient_name: string | null;
  content: { text?: string; tone?: string; jobDescription?: string; recipientName?: string } | null;
  updated_at: string;
}

export default function CoverLettersPage() {
  const [coverLetters, setCoverLetters] = useState<CoverLetterRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CoverLetterRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const router = useRouter();

  useEffect(() => {
    fetchCoverLetters();
  }, []);

  const fetchCoverLetters = async () => {
    setIsLoading(true);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("cover_letters")
      .select("*")
      .order("updated_at", { ascending: false });

    if (error) {
      console.error("Failed to load cover letters:", error);
      toast.error("Could not load cover letters.");
    } else if (data) {
      setCoverLetters(data as CoverLetterRow[]);
    }
    setIsLoading(false);
  };

  const filteredLetters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return coverLetters;
    return coverLetters.filter((cl) => {
      const hay = [
        cl.title,
        cl.target_job_title,
        cl.company_name,
        cl.content?.text,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [coverLetters, searchQuery]);

  const handleCopy = async (cl: CoverLetterRow) => {
    const text = cl.content?.text?.trim() || "";
    if (!text) {
      toast.info("This cover letter is empty.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Cover letter copied to clipboard!");
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  };

  const handleDuplicate = async (cl: CoverLetterRow) => {
    setDuplicatingId(cl.id);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      const tone = normalizeCoverLetterTone(cl.tone || cl.content?.tone);
      const { data: inserted, error } = await supabase
        .from("cover_letters")
        .insert([
          {
            user_id: user.id,
            resume_id: cl.resume_id || null,
            title: `${cl.title} (Copy)`,
            target_job_title: cl.target_job_title || "",
            company_name: cl.company_name || "",
            tone,
            job_description: cl.job_description || cl.content?.jobDescription || null,
            recipient_name: cl.recipient_name || cl.content?.recipientName || null,
            content: cl.content || { text: "" },
          },
        ])
        .select()
        .single();

      if (error) throw error;
      if (inserted) {
        setCoverLetters((prev) => [inserted as CoverLetterRow, ...prev]);
        toast.success("Cover letter duplicated!");
        router.push(`/cover-letter/builder?id=${inserted.id}`);
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to duplicate cover letter.");
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from("cover_letters")
        .delete()
        .eq("id", deleteTarget.id);

      if (error) throw error;
      setCoverLetters((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      toast.success("Cover letter deleted.");
      setDeleteTarget(null);
    } catch (err: any) {
      toast.error(err.message || "Failed to delete cover letter.");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="p-4 sm:p-8 lg:p-12 pb-24 lg:pb-12">
        <div className="max-w-6xl mx-auto space-y-8">
          {/* Header */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <div className="flex items-center gap-2 text-blue-600 mb-2">
                <Mail className="w-5 h-5" />
                <span className="text-xs font-black uppercase tracking-widest">Outreach Studio</span>
              </div>
              <h1 className="text-4xl font-black text-slate-900 tracking-tight">
                Cover <span className="text-blue-600">Letters</span>
              </h1>
              <p className="text-slate-500 font-medium mt-1">
                Create unlimited role-tailored cover letters linked to any resume — export as PDF or Word.
              </p>
            </div>

            <Link
              href="/cover-letter/builder"
              className="px-6 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold transition-all flex items-center gap-2 w-fit shadow-xl shadow-blue-600/20"
            >
              <Plus className="w-5 h-5" />
              New Cover Letter
            </Link>
          </div>

          {/* Search Bar */}
          {coverLetters.length > 0 && (
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by role, company, or title..."
                className="w-full pl-11 pr-10 py-3 rounded-2xl bg-white border border-slate-200 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 outline-none text-sm font-medium text-slate-700"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-72 bg-slate-100 rounded-3xl animate-pulse" />
              ))}
            </div>
          ) : filteredLetters.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredLetters.map((cl) => {
                const bodyText = cl.content?.text || "";
                const stats = computeCoverLetterStats(bodyText);
                const tone = normalizeCoverLetterTone(cl.tone || cl.content?.tone);

                return (
                  <div
                    key={cl.id}
                    className="group bg-white rounded-3xl p-6 border border-slate-100 hover:border-blue-200 shadow-sm hover:shadow-xl hover:shadow-blue-900/5 transition-all duration-300 relative overflow-hidden flex flex-col justify-between gap-5"
                  >
                    <div className="space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="w-12 h-12 rounded-2xl bg-slate-50 group-hover:bg-blue-600 flex items-center justify-center transition-colors shrink-0">
                          <FileText className="w-6 h-6 text-slate-400 group-hover:text-white transition-colors" />
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleCopy(cl)}
                            title="Copy text"
                            className="p-2 rounded-xl text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicate(cl)}
                            disabled={duplicatingId === cl.id}
                            title="Duplicate cover letter"
                            className="p-2 rounded-xl text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors disabled:opacity-50"
                          >
                            {duplicatingId === cl.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Files className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(cl)}
                            title="Delete cover letter"
                            className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div>
                        <h3 className="text-lg font-black text-slate-900 group-hover:text-blue-600 transition-colors mb-1.5 line-clamp-1">
                          {cl.title}
                        </h3>
                        <div className="space-y-1">
                          {cl.target_job_title && (
                            <p className="text-xs font-bold text-slate-600 flex items-center gap-2 line-clamp-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                              {cl.target_job_title}
                            </p>
                          )}
                          {cl.company_name && (
                            <p className="text-xs font-bold text-slate-600 flex items-center gap-2 line-clamp-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                              {cl.company_name}
                            </p>
                          )}
                        </div>
                      </div>

                      {bodyText ? (
                        <p className="text-xs text-slate-500 leading-relaxed line-clamp-3 font-serif bg-slate-50/70 rounded-xl p-3 border border-slate-100">
                          {bodyText}
                        </p>
                      ) : (
                        <p className="text-xs text-slate-400 italic">Draft — no content yet</p>
                      )}
                    </div>

                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                          {tone.split(" ")[0]}
                        </span>
                        <span>
                          {stats.wordCount} words • {new Date(cl.updated_at).toLocaleDateString()}
                        </span>
                      </div>

                      <Link
                        href={`/cover-letter/builder?id=${cl.id}`}
                        className="w-full py-2.5 rounded-xl bg-slate-50 group-hover:bg-blue-50 text-slate-700 group-hover:text-blue-700 font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                      >
                        Open Studio <ChevronRight className="w-4 h-4" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : coverLetters.length > 0 ? (
            <div className="bg-white rounded-3xl border border-slate-100 p-12 text-center max-w-lg mx-auto">
              <p className="text-slate-600 font-bold mb-2">No cover letters match &ldquo;{searchQuery}&rdquo;</p>
              <button
                onClick={() => setSearchQuery("")}
                className="text-sm font-bold text-blue-600 hover:underline"
              >
                Clear search
              </button>
            </div>
          ) : (
            <div className="bg-white rounded-3xl border border-slate-100 p-12 text-center max-w-2xl mx-auto shadow-sm">
              <div className="w-24 h-24 bg-blue-50 rounded-full flex items-center justify-center mx-auto mb-6">
                <FileText className="w-10 h-10 text-blue-600" />
              </div>
              <h2 className="text-2xl font-black text-slate-900 mb-4">No Cover Letters Yet</h2>
              <p className="text-slate-500 font-medium mb-8">
                Generate tailored, achievement-backed cover letters grounded in your resume and job description — then export as PDF or Word.
              </p>
              <Link
                href="/cover-letter/builder"
                className="px-8 py-4 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold transition-all inline-flex items-center gap-2 shadow-xl shadow-blue-600/20"
              >
                <Plus className="w-5 h-5" />
                Create First Cover Letter
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl border border-slate-100 space-y-5">
            <div>
              <h3 className="text-lg font-black text-slate-900">Delete Cover Letter?</h3>
              <p className="text-sm text-slate-500 mt-1">
                Permanently delete <span className="font-bold text-slate-800">&ldquo;{deleteTarget.title}&rdquo;</span>? This cannot be undone.
              </p>
            </div>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={isDeleting}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-bold text-sm hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm flex items-center gap-2 disabled:opacity-50"
              >
                {isDeleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
