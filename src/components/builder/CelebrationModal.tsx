"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { 
  Sparkles, 
  Target, 
  Mic, 
  Download, 
  ArrowRight, 
  X, 
  CheckCircle2, 
  Briefcase,
  Award
} from "lucide-react";

interface CelebrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  score: number;
  resumeId?: string | null;
  targetJobTitle?: string;
  onExportPDF: () => void;
}

export default function CelebrationModal({
  isOpen,
  onClose,
  score,
  resumeId,
  targetJobTitle = "Professional",
  onExportPDF,
}: CelebrationModalProps) {
  const router = useRouter();

  if (!isOpen) return null;

  const handleFindJobs = () => {
    onClose();
    if (resumeId) {
      router.push(`/jobs?resumeId=${resumeId}&triggerSearch=true`);
    } else {
      router.push("/jobs");
    }
  };

  const handlePracticeInterview = () => {
    onClose();
    // Route to application history where interview workspaces live, or directly to prepare
    router.push("/applications");
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl bg-white rounded-[36px] shadow-2xl overflow-hidden border border-slate-100 p-8 sm:p-10 text-center animate-in zoom-in-95 duration-300">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-6 right-6 p-2 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-400 hover:text-slate-700 transition-colors"
          title="Close"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Floating Celebration Header */}
        <div className="mx-auto w-20 h-20 rounded-3xl bg-gradient-to-tr from-amber-400 via-orange-400 to-emerald-400 flex items-center justify-center shadow-xl shadow-amber-400/20 mb-6">
          <Award className="w-10 h-10 text-white" />
        </div>

        {/* Title & Score Pill */}
        <div className="space-y-3 mb-8">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-black uppercase tracking-wider">
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            <span>Resume Score: {score}/100 · Top Tier</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight">
            You&apos;re Ready to Win the Job! 🎉
          </h2>
          <p className="text-slate-500 text-sm sm:text-base font-medium max-w-md mx-auto leading-relaxed">
            Other tools just give you a PDF. JobVanta takes you all the way across the finish line. Choose your next step:
          </p>
        </div>

        {/* The Two Big Doors */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-8 text-left">
          {/* Door 1: Find Matching Jobs */}
          <div 
            onClick={handleFindJobs}
            className="group relative p-6 rounded-3xl border-2 border-emerald-100 hover:border-emerald-400 bg-gradient-to-br from-emerald-50/60 to-white hover:shadow-xl hover:shadow-emerald-500/10 transition-all cursor-pointer flex flex-col justify-between"
          >
            <div className="space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500 flex items-center justify-center text-white shadow-md shadow-emerald-500/30 group-hover:scale-110 transition-transform">
                <Target className="w-6 h-6" />
              </div>
              <span className="text-[10px] font-black uppercase tracking-widest text-emerald-600 block">Step 1</span>
              <h3 className="text-lg font-black text-slate-900 group-hover:text-emerald-700 transition-colors">
                Find Matching Jobs
              </h3>
              <p className="text-xs text-slate-500 font-medium leading-relaxed">
                Search open roles matching your exact skills and experience. Apply with 1 click.
              </p>
            </div>

            <div className="pt-6">
              <span className="inline-flex items-center gap-2 font-black text-xs text-emerald-600 group-hover:translate-x-1 transition-transform">
                Search Jobs Now <ArrowRight className="w-4 h-4" />
              </span>
            </div>
          </div>

          {/* Door 2: Practice Interview */}
          <div 
            onClick={handlePracticeInterview}
            className="group relative p-6 rounded-3xl border-2 border-indigo-100 hover:border-indigo-400 bg-gradient-to-br from-indigo-50/60 to-white hover:shadow-xl hover:shadow-indigo-500/10 transition-all cursor-pointer flex flex-col justify-between"
          >
            <div className="space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-indigo-600 flex items-center justify-center text-white shadow-md shadow-indigo-600/30 group-hover:scale-110 transition-transform">
                <Mic className="w-6 h-6" />
              </div>
              <span className="text-[10px] font-black uppercase tracking-widest text-indigo-600 block">Step 2</span>
              <h3 className="text-lg font-black text-slate-900 group-hover:text-indigo-700 transition-colors">
                Practice the Interview
              </h3>
              <p className="text-xs text-slate-500 font-medium leading-relaxed">
                Practice role-specific interview questions, sound confident, and do 5-min voice prep.
              </p>
            </div>

            <div className="pt-6">
              <span className="inline-flex items-center gap-2 font-black text-xs text-indigo-600 group-hover:translate-x-1 transition-transform">
                Start Practice Prep <ArrowRight className="w-4 h-4" />
              </span>
            </div>
          </div>
        </div>

        {/* Secondary Actions */}
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          <button
            onClick={() => {
              onClose();
              onExportPDF();
            }}
            className="w-full sm:w-auto px-6 py-3 rounded-2xl bg-slate-900 text-white font-bold text-xs hover:bg-black transition-all flex items-center justify-center gap-2"
          >
            <Download className="w-4 h-4" /> Download PDF Now
          </button>
          <button
            onClick={onClose}
            className="w-full sm:w-auto px-6 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-xs transition-all"
          >
            Keep Editing Resume
          </button>
        </div>
      </div>
    </div>
  );
}
