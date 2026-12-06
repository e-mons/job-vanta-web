"use client";

import { useEffect, useState, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useResumeStore } from "@/store/useResumeStore";

function MatcherRedirect() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const jobId = searchParams.get("jobId");
  const { userResumes, fetchUserResumes } = useResumeStore();
  const [hasLoaded, setHasLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    fetchUserResumes().finally(() => {
      if (active) setHasLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [fetchUserResumes]);

  useEffect(() => {
    if (!jobId) {
      router.replace("/jobs");
      return;
    }
    if (!hasLoaded) return;

    if (userResumes.length > 0) {
      const primary = userResumes.find((r) => r.is_primary) || userResumes[0];
      router.replace(
        `/builder/edit?id=${primary.id}&matchJobId=${encodeURIComponent(jobId)}&tab=optimize`
      );
    } else {
      router.replace(`/builder?matchJobId=${encodeURIComponent(jobId)}`);
    }
  }, [jobId, userResumes, hasLoaded, router]);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8">
      <div className="flex flex-col items-center gap-4 text-center max-w-sm">
        <div className="w-16 h-16 rounded-3xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shadow-xl shadow-blue-600/10">
          <Loader2 className="w-8 h-8 animate-spin" />
        </div>
        <div>
          <h3 className="text-base font-black text-slate-900">
            Preparing Tailored Resume Studio...
          </h3>
          <p className="text-xs text-slate-500 font-medium mt-1">
            Loading your primary resume and job requirements into the ATS Optimizer.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function AIJobMatcherPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      }
    >
      <MatcherRedirect />
    </Suspense>
  );
}
