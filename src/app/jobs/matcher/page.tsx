"use client";

import { useEffect, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { useResumeStore } from "@/store/useResumeStore";

function MatcherRedirect() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const jobId = searchParams.get("jobId");
  const { userResumes, fetchUserResumes } = useResumeStore();

  useEffect(() => {
    fetchUserResumes();
  }, [fetchUserResumes]);

  useEffect(() => {
    if (!jobId) {
      router.replace("/jobs");
      return;
    }

    if (userResumes.length > 0) {
      const targetResumeId = userResumes[0].id;
      router.replace(`/builder/edit?id=${targetResumeId}&matchJobId=${jobId}`);
    } else {
      router.replace(`/builder?matchJobId=${jobId}`);
    }
  }, [jobId, userResumes, router]);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8">
      <div className="flex flex-col items-center gap-4 text-center max-w-sm">
        <div className="w-16 h-16 rounded-3xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shadow-xl shadow-blue-600/10">
          <Loader2 className="w-8 h-8 animate-spin" />
        </div>
        <div>
          <h3 className="text-base font-black text-slate-900">Preparing Tailored Resume Studio...</h3>
          <p className="text-xs text-slate-500 font-medium mt-1">
            Loading your job requirements directly into the Live Resume Builder.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function AIJobMatcherPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    }>
      <MatcherRedirect />
    </Suspense>
  );
}
