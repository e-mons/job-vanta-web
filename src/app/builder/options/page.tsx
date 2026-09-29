"use client";

import { useEffect, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import StartMethodCard from '@/components/builder/StartMethodCard';
import Link from 'next/link';
import { ChevronLeft, Sparkles, Loader2, FileCheck2, ArrowRight } from 'lucide-react';
import MobileBottomNav from '@/components/navigation/MobileBottomNav';
import { useResumeStore } from '@/store/useResumeStore';
import { toast } from 'sonner';
import { createClient } from '@/utils/supabase/client';

function BuilderOptionsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const setTemplateId = useResumeStore(s => s.setTemplateId);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatusText, setUploadStatusText] = useState("Analyzing with AI");
  const [isDragOver, setIsDragOver] = useState(false);

  useEffect(() => {
    const tid = searchParams.get('templateId');
    if (tid) {
      setTemplateId(tid);
    }
    useResumeStore.getState().fetchUserResumes();
  }, [searchParams, setTemplateId]);

  const processFile = async (file: File) => {
    // Client-side validation
    const allowedTypes = [
      "application/pdf", 
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 
      "text/plain"
    ];
    const allowedExtensions = [".pdf", ".docx", ".txt"];
    const fileExt = file.name.split(".").pop()?.toLowerCase() || "";
    const isAllowed = allowedTypes.includes(file.type) || allowedExtensions.includes(`.${fileExt}`);

    if (!isAllowed) {
      toast.error("Unsupported file type. Please upload a PDF, DOCX, or TXT file.");
      return;
    }

    const maxSizeMB = 10;
    if (file.size > maxSizeMB * 1024 * 1024) {
      toast.error(`File too large. Maximum size is ${maxSizeMB}MB.`);
      return;
    }

    setIsUploading(true);
    setUploadProgress(15);
    setUploadStatusText("Reading your document structure...");

    const formData = new FormData();
    formData.append("file", file);

    try {
      setUploadProgress(35);
      setUploadStatusText("Extracting your work history, skills & achievements...");

      const response = await fetch("/api/resume/parse", {
        method: "POST",
        body: formData,
      });

      setUploadProgress(65);
      setUploadStatusText("Formatting into clean sections...");

      let resultData: any;
      try {
        resultData = await response.json();
      } catch {
        throw new Error("Failed to read server response. Please try again.");
      }

      if (!response.ok || !resultData?.success) {
        throw new Error(resultData?.error || "Failed to extract resume data. Please try again.");
      }

      setUploadProgress(85);
      setUploadStatusText("Setting up your live preview...");

      const { data } = resultData;
      const { createResume } = useResumeStore.getState();

      const resumeTitle = data.personalInfo?.fullName
        ? `${data.personalInfo.fullName}'s Resume`
        : "Imported Resume";

      const newId = await createResume(resumeTitle, data);
      
      if (!newId) {
        const storeError = useResumeStore.getState().error;
        if (storeError === "PLAN_LIMIT_REACHED_PRO" || storeError === "PLAN_LIMIT_REACHED_UNLIMITED") {
          throw new Error("You have reached the resume limit for your plan. Please upgrade to import more resumes.");
        }
        throw new Error(storeError || "Failed to save your imported resume. Please try again.");
      }

      setUploadProgress(100);
      setUploadStatusText("Done! Opening editor...");
      toast.success("Resume imported successfully!");

      setTimeout(() => {
        router.push(`/builder/edit?id=${newId}`);
      }, 350);

    } catch (error: any) {
      console.error("[Resume Upload]", error);
      toast.error(error.message || "Failed to parse resume. Please try starting fresh.");
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
    setIsUploading(true);
    setUploadProgress(20);
    setUploadStatusText("Setting up your clean workspace...");

    try {
      const { createResume } = useResumeStore.getState();
      
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      const meta = user?.user_metadata || {};
      const { data: profile } = user
        ? await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle()
        : { data: null };

      setUploadProgress(50);
      setUploadStatusText("Pre-filling your basic details...");

      const defaultName =
        profile?.full_name ||
        meta.full_name ||
        meta.name ||
        [meta.given_name, meta.family_name].filter(Boolean).join(" ") ||
        "";
      const defaultEmail = user?.email || profile?.email || "";
      const defaultPhone = profile?.phone_number || meta.phone || "";
      const defaultPhoto = profile?.avatar_url || meta.avatar_url || meta.picture || "";

      const emptyData = {
        personalInfo: {
          fullName: defaultName,
          email: defaultEmail,
          phone: defaultPhone,
          location: '',
          summary: '',
          photo: defaultPhoto,
          website: '',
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
      
      const resumeTitle = defaultName ? `${defaultName}'s Resume` : 'My Professional Resume';
      
      setUploadProgress(80);
      setUploadStatusText("Launching live editor...");

      const newId = await createResume(resumeTitle, emptyData as any);
      
      if (!newId) {
        const storeError = useResumeStore.getState().error;
        if (storeError === "PLAN_LIMIT_REACHED_PRO" || storeError === "PLAN_LIMIT_REACHED_UNLIMITED") {
          toast.error("You have reached the resume limit for your plan. Please upgrade to create more resumes.");
          setIsUploading(false);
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
      {/* Decorative Background Elements */}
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

      <main className="max-w-4xl mx-auto px-4 sm:px-8 py-12 md:py-16 pb-32 relative z-10">
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
          className="text-center mb-12 sm:mb-16"
        >
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-blue-50 border border-blue-200/60 text-[11px] font-black text-blue-700 uppercase tracking-widest mb-6 shadow-xs">
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            30-Second Quick Start
          </div>

          <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-slate-900 mb-4 leading-tight">
            How would you like <br className="hidden sm:inline" />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-indigo-600">to start?</span>
          </h1>

          <p className="text-sm sm:text-base text-slate-500 max-w-xl mx-auto font-medium leading-relaxed">
            Choose the fastest way to get started. You can easily switch design templates or edit anything at any time.
          </p>
        </motion.div>

        {/* The 2 Primary Action Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 relative max-w-2xl mx-auto">
          {/* Card 1: Upload Old Resume (with Drag & Drop) */}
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
              title="Upload Old Resume"
              description="Drag and drop or select your PDF/Word resume. AI will format and polish it in seconds."
              icon="📁"
              badge="Fastest if you have a file"
              isDragOver={isDragOver}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => document.getElementById('upload-resume')?.click()}
              isLoading={isUploading}
            />
          </div>

          {/* Card 2: Start Fresh */}
          <StartMethodCard
            title="Start Fresh"
            description="Build step-by-step with simple, friendly AI assistance. Zero typing needed."
            icon="✨"
            badge="Pre-filled with your info"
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
            <span>Prefer to pick a design style first? Browse all 20+ templates</span>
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
                <h3 className="text-2xl font-black text-slate-900 mb-2 tracking-tight">Setting Up Your Resume</h3>
                <p className="text-slate-500 font-medium text-sm max-w-sm mx-auto">
                  {uploadStatusText}
                </p>
              </div>
              
              <div className="w-full max-w-sm relative z-10">
                <div className="flex justify-between items-center mb-2 px-1">
                  <span className="text-[11px] font-black text-slate-400 uppercase tracking-widest">Progress</span>
                  <span className="text-xs font-black text-blue-600">{uploadProgress}%</span>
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

      <MobileBottomNav />
    </div>
  );
}

export default function BuilderEntryPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
      </div>
    }>
      <BuilderOptionsContent />
    </Suspense>
  );
}
