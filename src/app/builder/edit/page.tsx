"use client";

import { useEffect, useState, Suspense } from 'react';
import { useResumeStore, OnboardingStatus } from '@/store/useResumeStore';
import { useSubscriptionStore } from '@/store/useSubscription';
import dynamic from 'next/dynamic';
import { Plus, Trash2, Wand2, ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Save, Sparkles, ShieldCheck, Crown, FileText, Download, ZoomIn, ZoomOut, CheckCircle2, AlertTriangle, X, ArrowRight, ArrowLeft, ArrowUp, ArrowDown, Loader2, Mail, Target, Layout, Palette, Eye, Award, Zap, Undo2, Redo2, Pencil, Check } from 'lucide-react';
import Link from 'next/link';
import { v4 as uuidv4 } from 'uuid';
import { useSearchParams, useRouter } from 'next/navigation';
import { useJobStore } from '@/store/useJobStore';
import UpgradeModal from '@/components/shared/UpgradeModal';
import { DEFAULT_SYSTEM_QUOTAS } from '@/config/planCatalog';
import { deduplicateStrings } from '@/utils/resumeHelpers';
import { sanitizeExportFilename } from '@/utils/exportHelpers';
import { computeAtsBreakdown, type AtsScoreBreakdown } from '@/utils/atsEngine';
import {
  COVER_LETTER_TONES,
  type CoverLetterMode,
  type CoverLetterTone,
  computeCoverLetterStats,
  normalizeCoverLetterTone,
} from '@/utils/coverLetterHelpers';
import type { ImproveMode } from '@/utils/resumeEditorAi';
import { z } from 'zod';
import { createClient } from '@/utils/supabase/client';
import { toast } from 'sonner';

const resumeSchema = z.object({
  personalInfo: z.object({
    fullName: z.string().min(2, "Full Name is required (at least 2 characters)."),
    email: z.string().min(3, "A valid email address is required."),
    phone: z.string().min(5, "A valid phone number is required."),
    location: z.string().min(2, "Location (City, State/Country) is required."),
    summary: z.string().min(20, "Professional Summary is required (at least 20 characters)."),
    website: z.string().optional(),
    photo: z.string().optional(),
  }),
  experience: z.array(z.object({
    id: z.string(),
    company: z.string().min(1, "Company name is required."),
    role: z.string().min(1, "Job title is required."),
    dates: z.string().min(1, "Duration is required."),
    bullets: z.array(z.string()),
  })).optional(),
  education: z.array(z.object({
    id: z.string(),
    school: z.string(),
    degree: z.string(),
    year: z.string(),
  })).optional(),
  skills: z.array(z.string()).min(3, "Please add at least 3 skills to proceed."),
  projects: z.array(z.object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    technologies: z.array(z.string()).optional(),
    link: z.string().optional(),
  })).optional(),
  certifications: z.array(z.object({
    id: z.string(),
    name: z.string(),
    issuer: z.string(),
    date: z.string().optional(),
    link: z.string().optional(),
  })).optional(),
});

import HTMLPreview from '@/components/builder/Preview/HTMLPreview';
const PDFPreview = dynamic(() => import('@/components/builder/Preview/PDFPreview'), { ssr: false });
import TemplateGallery from '@/components/builder/Templates/TemplateGallery';
import CelebrationModal from '@/components/builder/CelebrationModal';
import LiveTemplateBar from '@/components/builder/Preview/LiveTemplateBar';

const deriveJobTitleFromResume = (resume: any): string => {
  if (!resume) return "";
  
  // 1. Try to find from first experience role
  if (resume.experience && resume.experience.length > 0) {
    const firstRole = resume.experience[0].role;
    if (firstRole && firstRole.trim()) {
      return firstRole.trim();
    }
  }
  
  // 2. Try to find from any other experience role
  if (resume.experience) {
    for (const exp of resume.experience) {
      if (exp.role && exp.role.trim()) {
        return exp.role.trim();
      }
    }
  }
  
  // 3. Fallback based on skills
  if (resume.skills && resume.skills.length > 0) {
    const skillsText = (resume.skills || []).join(" ").toLowerCase();
    if (skillsText.includes("react") || skillsText.includes("typescript") || skillsText.includes("javascript") || skillsText.includes("frontend") || skillsText.includes("backend") || skillsText.includes("node") || skillsText.includes("software") || skillsText.includes("developer") || skillsText.includes("engineer")) {
      return "Software Engineer";
    }
    if (skillsText.includes("design") || skillsText.includes("ux") || skillsText.includes("ui") || skillsText.includes("figma") || skillsText.includes("photoshop")) {
      return "UI/UX Designer";
    }
    if (skillsText.includes("marketing") || skillsText.includes("seo") || skillsText.includes("social media") || skillsText.includes("sales")) {
      return "Marketing Manager";
    }
    if (skillsText.includes("finance") || skillsText.includes("accounting") || skillsText.includes("excel") || skillsText.includes("analyst")) {
      return "Financial Analyst";
    }
  }

  // 4. Fallback based on education
  if (resume.education && resume.education.length > 0) {
    const firstEdu = resume.education[0];
    const degree = (firstEdu.degree || "").toLowerCase();
    if (degree.includes("computer science") || degree.includes("information technology") || degree.includes("engineering")) {
      return "Software Engineer";
    }
    if (degree.includes("business") || degree.includes("marketing") || degree.includes("economics")) {
      return "Business Analyst";
    }
  }
  
  // 5. Default fallback
  return "Professional";
};

const calculateResumeHealthScore = (resumeData: any): number => {
  if (!resumeData) return 20;
  let score = 20;
  if (resumeData.personalInfo?.fullName?.trim()) score += 10;
  if (resumeData.personalInfo?.email?.trim() && resumeData.personalInfo?.phone?.trim()) score += 10;
  if (resumeData.personalInfo?.summary && resumeData.personalInfo.summary.trim().length >= 40) score += 20;
  else if (resumeData.personalInfo?.summary && resumeData.personalInfo.summary.trim().length > 0) score += 10;
  
  const experiences = resumeData.experience || [];
  if (experiences.length >= 1) {
    const hasBullets = experiences.some((e: any) => (e.bullets || []).filter((b: string) => b.trim().length > 10).length >= 2);
    if (hasBullets) score += 20;
    else score += 10;
  }
  
  const skillsCount = (resumeData.skills || []).filter((s: string) => s.trim().length > 0).length;
  if (skillsCount >= 5) score += 20;
  else if (skillsCount >= 2) score += 10;

  return Math.min(100, Math.max(0, score));
};

function BuilderEditContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const resumeId = searchParams.get('id');
  const {
    data,
    updatePersonalInfo,
    updateExperience,
    updateEducation,
    updateSkills,
    updateProjects,
    updateCertifications,
    updateLanguages,
    updateInterests,
    updateReferences,
    lastSaved,
    saveStatus,
    saveError,
    historyPast,
    historyFuture,
    undo,
    redo,
    flushSave,
    hydrateResume,
    renameResume,
    setCurrentResumeId,
    fetchUserResumes,
    userResumes,
    setResumeData,
    templateId,
    setTemplateId,
    updateOnboardingStatus,
  } = useResumeStore();
  const { isPremium, fetchSubscription, getPlanTier, usage } = useSubscriptionStore();
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [upgradeReason, setUpgradeReason] = useState("");
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [showValidationToast, setShowValidationToast] = useState(false);

  // ATS Scan State
  const [isATSModalOpen, setIsATSModalOpen] = useState(false);
  const [atsTargetJob, setAtsTargetJob] = useState("");
  const [atsJobDescription, setAtsJobDescription] = useState("");
  const [atsResult, setAtsResult] = useState<{
    score: number;
    feedback: string;
    keywordsMatched?: string[];
    keywordsMissing: string[];
    improvements: string[];
    breakdown?: AtsScoreBreakdown;
    targetJobTitle?: string;
    scannedAt?: string;
  } | null>(null);
  const baselineScore = calculateResumeHealthScore(data);
  const displayScore = atsResult?.score ?? baselineScore;
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isMatching, setIsMatching] = useState(false);
  const [matchedJob, setMatchedJob] = useState<{ title: string; company: string } | null>(null);
  const [isOptimizedForJob, setIsOptimizedForJob] = useState(false);
  const [showArrivalToast, setShowArrivalToast] = useState(false);

  // Onboarding state
  const currentResume = userResumes.find(r => r.id === resumeId);
  const onboardingStatus: OnboardingStatus = currentResume?.onboarding_status || 'completed';
  const isOnboarding = onboardingStatus !== 'completed';

  // Cover Letter state (Step 3)
  const [clId, setClId] = useState<string | null>(null);
  const [clJobTitle, setClJobTitle] = useState('');
  const [clCompany, setClCompany] = useState('');
  const [clRecipient, setClRecipient] = useState('');
  const [clJobDescription, setClJobDescription] = useState('');
  const [clTone, setClTone] = useState<CoverLetterTone>('Professional & Confident');
  const [isClJdOpen, setIsClJdOpen] = useState(false);
  const [clContent, setClContent] = useState('');
  const [clPrevContent, setClPrevContent] = useState<string | null>(null);
  const [isGeneratingCL, setIsGeneratingCL] = useState(false);
  const [rewritingCLMode, setRewritingCLMode] = useState<CoverLetterMode | null>(null);
  const [isSavingCL, setIsSavingCL] = useState(false);
  const [exportingCLFormat, setExportingCLFormat] = useState<'pdf' | 'docx' | null>(null);

  // AI Resume Generator State (clean empty default — never pre-fills fake persona)
  const [aiPrompt, setAiPrompt] = useState("");
  const [isGeneratingResume, setIsGeneratingResume] = useState(false);
  const [isAiGeneratorOpen, setIsAiGeneratorOpen] = useState(searchParams.get('source') === 'scratch');
  const [confirmOverwriteOpen, setConfirmOverwriteOpen] = useState(false);

  // Inline Title Rename State
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  // Quick-add Skills & Comma-safe Project Tech buffers
  const [newSkillInput, setNewSkillInput] = useState("");
  const [techDrafts, setTechDrafts] = useState<Record<string, string>>({});

  // Active Tab for completed mode
  const initialTab = searchParams.get('tab') as 'edit' | 'optimize' | 'cover_letter';
  const [activeTab, setActiveTab] = useState<'edit' | 'optimize' | 'cover_letter'>(initialTab || 'edit');

  // Preview state
  const [isPreviewMode, setIsPreviewMode] = useState<'live' | 'pdf'>('live');
  const [zoomScale, setZoomScale] = useState(0.6);
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  const [showMobilePreview, setShowMobilePreview] = useState(false);
  const [isCelebrationModalOpen, setIsCelebrationModalOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'pdf' | 'docx' | null>(null);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);

  const fetchCoverLetter = async (rId: string) => {
    try {
      const supabase = createClient();
      const { data: clRow, error } = await supabase
        .from('cover_letters')
        .select('*')
        .eq('resume_id', rId)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        console.error("Error fetching cover letter:", error);
        return;
      }

      if (clRow) {
        setClId(clRow.id);
        setClJobTitle(clRow.target_job_title || '');
        setClCompany(clRow.company_name || '');
        setClRecipient(clRow.recipient_name || (clRow.content as any)?.recipientName || '');
        setClJobDescription(clRow.job_description || (clRow.content as any)?.jobDescription || '');
        setClTone(normalizeCoverLetterTone(clRow.tone || (clRow.content as any)?.tone));
        if (clRow.content && typeof clRow.content === 'object') {
          setClContent((clRow.content as any).text || '');
        }
      }
    } catch (err) {
      console.error("Failed to load cover letter:", err);
    }
  };

  const handleSaveCoverLetter = async (customContent?: string, silent = false): Promise<string | null> => {
    if (!resumeId) return null;
    const contentToSave = customContent !== undefined ? customContent : clContent;
    if (!contentToSave.trim()) return null;

    setIsSavingCL(true);
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      const effectiveJd = (clJobDescription || atsJobDescription || '').trim();
      const clPayload = {
        resume_id: resumeId,
        user_id: user.id,
        title: `Cover Letter - ${clJobTitle.trim() || 'Untitled'}${clCompany.trim() ? ` (${clCompany.trim()})` : ''}`,
        target_job_title: clJobTitle.trim(),
        company_name: clCompany.trim(),
        tone: clTone,
        job_description: effectiveJd || null,
        recipient_name: clRecipient.trim() || null,
        content: {
          text: contentToSave,
          tone: clTone,
          jobDescription: effectiveJd,
          recipientName: clRecipient.trim(),
        },
        updated_at: new Date().toISOString()
      };

      if (clId) {
        const { error } = await supabase
          .from('cover_letters')
          .update(clPayload)
          .eq('id', clId);
        if (error) throw error;
        if (!silent) toast.success("Cover letter saved!");
        return clId;
      }

      const { data: inserted, error } = await supabase
        .from('cover_letters')
        .insert([clPayload])
        .select('id')
        .single();

      if (error) throw error;
      if (inserted?.id) {
        setClId(inserted.id);
        if (!silent) toast.success("Cover letter saved!");
        return inserted.id;
      }
      return null;
    } catch (err: any) {
      console.error("Failed to save cover letter:", err);
      toast.error(err.message || "Failed to save cover letter.");
      return null;
    } finally {
      setIsSavingCL(false);
    }
  };

  const handleGenerateCoverLetter = async () => {
    if (!clJobTitle.trim()) return;
    setIsGeneratingCL(true);
    try {
      const effectiveJd = (clJobDescription || atsJobDescription || '').trim();
      const res = await fetch('/api/cover-letter/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'generate',
          resumeData: data,
          jobTitle: clJobTitle.trim(),
          company: clCompany.trim(),
          recipientName: clRecipient.trim(),
          jobDescription: effectiveJd,
          tone: clTone,
        }),
      });
      const result = await res.json();
      if (res.status === 503 || result?.code === 'AI_TEMPORARILY_PAUSED') {
        toast.error(result?.error || 'AI writing is temporarily paused. Please try again shortly.');
        return;
      }
      if (!res.ok) throw new Error(result.error || 'Generation failed');
      if (result.content) {
        if (clContent.trim()) setClPrevContent(clContent);
        setClContent(result.content);
        await handleSaveCoverLetter(result.content, true);
        toast.success('Tailored cover letter generated & saved!');
      } else {
        throw new Error(result.error || 'Generation failed');
      }
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Failed to generate cover letter');
    } finally {
      setIsGeneratingCL(false);
    }
  };

  const handleRewriteCoverLetter = async (mode: Exclude<CoverLetterMode, 'generate'>) => {
    if (!clContent.trim()) return;
    setRewritingCLMode(mode);
    try {
      const effectiveJd = (clJobDescription || atsJobDescription || '').trim();
      const res = await fetch('/api/cover-letter/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          resumeData: data,
          jobTitle: clJobTitle.trim(),
          company: clCompany.trim(),
          recipientName: clRecipient.trim(),
          jobDescription: effectiveJd,
          tone: clTone,
          existingContent: clContent,
        }),
      });
      const result = await res.json();
      if (res.status === 503 || result?.code === 'AI_TEMPORARILY_PAUSED') {
        toast.error(result?.error || 'AI writing is temporarily paused. Please try again shortly.');
        return;
      }
      if (!res.ok) throw new Error(result.error || 'Rewrite failed');
      if (result.content) {
        setClPrevContent(clContent);
        setClContent(result.content);
        toast.success('Cover letter refined! Click Undo anytime to revert.');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to rewrite cover letter');
    } finally {
      setRewritingCLMode(null);
    }
  };

  const handleExportCoverLetter = async (format: 'pdf' | 'docx') => {
    if (!clContent.trim()) return;
    setExportingCLFormat(format);
    try {
      const savedId = await handleSaveCoverLetter(clContent, true);
      if (!savedId) return;
      const res = await fetch(`/api/cover-letter/export?id=${encodeURIComponent(savedId)}&format=${format}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Export ${format.toUpperCase()} failed`);
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = sanitizeExportFilename(`Cover_Letter_${clJobTitle || 'Application'}`, format);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast.success(`Downloaded ${format.toUpperCase()} cover letter!`);
    } catch (err: any) {
      toast.error(err.message || 'Export failed');
    } finally {
      setExportingCLFormat(null);
    }
  };

  const hasExistingResumeContent =
    (data.experience?.length || 0) > 0 ||
    (data.personalInfo?.summary?.trim().length || 0) > 20 ||
    (data.skills?.length || 0) > 2;

  const executeGenerateResume = async () => {
    if (!aiPrompt.trim() || aiPrompt.trim().length < 10) {
      toast.error("Please describe your background or target role (at least 10 characters).");
      return;
    }
    setConfirmOverwriteOpen(false);
    setIsGeneratingResume(true);
    try {
      const res = await fetch("/api/resume/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: aiPrompt.trim(),
          existingPersonalInfo: data.personalInfo,
        }),
      });
      const result = await res.json();
      if (res.status === 503 && result?.code === "AI_TEMPORARILY_PAUSED") {
        toast.error(result.error || "AI resume generation is temporarily paused for maintenance.");
        return;
      }
      if (!res.ok) throw new Error(result.error || "Generation failed");

      setResumeData(result.data);
      setIsAiGeneratorOpen(false);
      toast.success("Resume draft generated! Your contact info was preserved.", {
        description: "Review bracketed placeholders like [Add Company] or [X%] before exporting.",
        action: {
          label: "Undo",
          onClick: () => useResumeStore.getState().undo(),
        },
        duration: 7000,
      });
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || "Failed to generate resume");
    } finally {
      setIsGeneratingResume(false);
    }
  };

  const handleGenerateResume = () => {
    if (!aiPrompt.trim() || aiPrompt.trim().length < 10) {
      toast.error("Please describe your background or target role (at least 10 characters).");
      return;
    }
    if (hasExistingResumeContent) {
      setConfirmOverwriteOpen(true);
      return;
    }
    executeGenerateResume();
  };

  const handleCommitTitle = async () => {
    setIsEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (!resumeId || !trimmed || trimmed === currentResume?.title) return;
    const ok = await renameResume(resumeId, trimmed);
    if (ok) {
      toast.success("Resume title updated");
    } else {
      toast.error("Failed to rename resume");
    }
  };

  const advanceStep = async (next: OnboardingStatus) => {
    if (resumeId) {
      await updateOnboardingStatus(resumeId, next);
      if (next === 'completed') {
        // Onboarding finished — navigate to jobs page with resume context and trigger search immediately
        router.push(`/jobs?resumeId=${resumeId}&triggerSearch=true`);
      }
    }
  };

  const handleNextStep = () => {
    const result = resumeSchema.safeParse(data);
    if (!result.success) {
      const errors = result.error.issues.map(e => e.message);
      setValidationErrors(errors);
      setShowValidationToast(true);
      setTimeout(() => setShowValidationToast(false), 6000);
      toast.error("Please fill in all required fields before proceeding.");
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    
    setValidationErrors([]);
    setShowValidationToast(false);
    
    if (isOnboarding) {
      advanceStep('step_2_optimize');
    } else {
      setActiveTab('optimize');
    }
  };

  const handleTabSwitch = (targetTab: 'edit' | 'optimize' | 'cover_letter') => {
    if (activeTab === 'edit' && targetTab !== 'edit') {
      const result = resumeSchema.safeParse(data);
      if (!result.success) {
        setValidationErrors(result.error.issues.map((e) => e.message));
        toast.info("Tip: Some core resume fields are still incomplete — you can finish them anytime in Edit.");
      } else {
        setValidationErrors([]);
        setShowValidationToast(false);
      }
    }
    setActiveTab(targetTab);
  };

  const handleGetMatchingJobs = () => {
    setIsCelebrationModalOpen(true);
  };

  const handleTemplateUpgradeRequired = (templateName: string) => {
    setIsTemplateModalOpen(false);
    setUpgradeReason(
      `The "${templateName}" design is a Pro template. Upgrade to Job Hunter Pro or Career Accelerator to unlock all 10 executive templates.`
    );
    setIsUpgradeModalOpen(true);
  };

  const handleExportResume = async (format: 'pdf' | 'docx') => {
    setIsExportMenuOpen(false);
    if (!resumeId) {
      toast.error('Please save your resume first.');
      return;
    }

    const result = resumeSchema.safeParse(data);
    if (!result.success) {
      const errors = result.error.issues.map((e) => e.message);
      setValidationErrors(errors);
      setShowValidationToast(true);
      setTimeout(() => setShowValidationToast(false), 6000);
      toast.error('Please fill in required contact info, summary, and at least 3 skills before exporting.');
      return;
    }

    setValidationErrors([]);
    setShowValidationToast(false);
    setExportingFormat(format);
    const toastId = toast.loading(
      format === 'pdf' ? 'Generating ATS-ready PDF...' : 'Generating Word (.docx) document...'
    );

    try {
      // Always flush pending edits so the exported file reflects the latest changes
      await flushSave();

      const exportUrl = `/api/resume/export?id=${encodeURIComponent(
        resumeId
      )}&templateId=${encodeURIComponent(templateId || 'modern')}&format=${format}`;
      const res = await fetch(exportUrl);

      if (res.status === 403) {
        let body: any = null;
        try {
          body = await res.json();
        } catch {}
        if (body?.code === 'PREMIUM_TEMPLATE_REQUIRED') {
          toast.dismiss(toastId);
          setUpgradeReason(
            body.error || 'This template requires Job Hunter Pro or Career Accelerator.'
          );
          setIsUpgradeModalOpen(true);
          return;
        }
      }

      if (!res.ok) {
        let msg = `Failed to export ${format.toUpperCase()}`;
        try {
          const body = await res.json();
          if (body?.error) msg = body.error;
        } catch {}
        throw new Error(msg);
      }

      const blob = await res.blob();
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = sanitizeExportFilename(
        currentResume?.title || data.personalInfo.fullName || 'Resume',
        format
      );
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(dlUrl);

      toast.success(
        format === 'pdf' ? 'PDF downloaded successfully!' : 'Word (.docx) downloaded successfully!',
        { id: toastId }
      );
      setTimeout(() => {
        setIsCelebrationModalOpen(true);
      }, 600);
    } catch (err: any) {
      toast.error(err?.message || `Failed to export ${format.toUpperCase()}`, { id: toastId });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleATSAnalysis = async () => {
    if (!atsTargetJob.trim()) {
      toast.error("Please enter a target job title to analyze against.");
      return;
    }

    setIsAnalyzing(true);
    setAtsResult(null);

    try {
      const res = await fetch("/api/resume/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resumeData: data,
          targetJobTitle: atsTargetJob,
          jobDescription: atsJobDescription,
          resumeId: resumeId || undefined,
        }),
      });

      const responseText = await res.text();
      let responseData: any;
      try {
        responseData = JSON.parse(responseText);
      } catch {
        console.error("Server returned non-JSON response:", responseText);
        throw new Error("The server encountered an error and returned an invalid response.");
      }

      if (res.status === 503 && responseData?.code === "AI_TEMPORARILY_PAUSED") {
        toast.error(responseData.error || "ATS scanning is temporarily paused for maintenance.");
        return;
      }

      if (!res.ok) throw new Error(responseData.error || "Failed to analyze");

      setAtsResult(responseData.data);
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || "An error occurred during analysis.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleApplyAIOptimization = async () => {
    setIsAnalyzing(true);
    try {
      const response = await fetch('/api/resume/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resumeData: data,
          jobTitle: atsTargetJob,
          jobDescription: atsJobDescription,
          resumeId: resumeId || undefined,
          currentKeywordsMatched: atsResult?.keywordsMatched || [],
          currentKeywordsMissing: atsResult?.keywordsMissing || [],
        }),
      });

      const result = await response.json();
      if (response.status === 503 && result?.code === 'AI_TEMPORARILY_PAUSED') {
        toast.error(result.error || 'AI optimization is temporarily paused for maintenance.');
        return false;
      }
      if (!response.ok) throw new Error(result.error || 'Optimization failed');

      setResumeData(result.optimizedData);
      setIsATSModalOpen(false);
      setIsOptimizedForJob(true);

      const honestScore =
        typeof result.updatedScore === 'number'
          ? result.updatedScore
          : atsResult?.score ?? baselineScore;

      setAtsResult((prev) => ({
        score: honestScore,
        feedback:
          prev?.feedback ||
          'Your summary and experience bullets were strengthened using truthful, role-aligned language.',
        keywordsMatched: Array.isArray(result.keywordsMatched)
          ? result.keywordsMatched
          : prev?.keywordsMatched || [],
        keywordsMissing: Array.isArray(result.keywordsMissing)
          ? result.keywordsMissing
          : prev?.keywordsMissing || [],
        improvements:
          result.changeSummary?.summaryLines?.length > 0
            ? result.changeSummary.summaryLines
            : prev?.improvements || [],
        breakdown: result.updatedBreakdown || prev?.breakdown,
      }));

      const diffNote = result.changeSummary?.summaryLines?.[0] || 'Resume wording strengthened.';
      toast.success(`Optimized! Honest ATS score: ${honestScore}/100`, {
        description: diffNote,
        action: {
          label: 'Undo',
          onClick: () => useResumeStore.getState().undo(),
        },
        duration: 6000,
      });

      const matchJobId = searchParams.get('matchJobId');
      if (matchJobId) {
        sessionStorage.setItem(`optimized_${matchJobId}`, 'true');
      }

      return true;
    } catch (err: any) {
      console.error('Optimization Error:', err);
      toast.error(err.message || 'AI optimization failed. Please try again.');
      return false;
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAddAllMissingKeywords = () => {
    if (!atsResult?.keywordsMissing || atsResult.keywordsMissing.length === 0) {
      toast.info("No missing keywords to add!");
      return;
    }
    const currentSkills = new Set((data.skills || []).map(s => s.toLowerCase().trim()));
    const newSkillsToAdd: string[] = [];

    for (const kw of atsResult.keywordsMissing) {
      if (!currentSkills.has(kw.toLowerCase().trim())) {
        newSkillsToAdd.push(kw);
      }
    }

    if (newSkillsToAdd.length === 0) {
      toast.info("All missing keywords are already in your skills list!");
      return;
    }

    const updatedSkills = [...(data.skills || []), ...newSkillsToAdd];
    const nextResume = { ...data, skills: updatedSkills };
    updateSkills(updatedSkills);

    const nextMatched = deduplicateStrings([...(atsResult.keywordsMatched || []), ...newSkillsToAdd]);
    const recalc = computeAtsBreakdown(nextResume, nextMatched.length, 0);

    setAtsResult({
      ...atsResult,
      score: recalc.score,
      breakdown: recalc.breakdown,
      keywordsMatched: nextMatched,
      keywordsMissing: [],
    });

    toast.success(`Added ${newSkillsToAdd.length} skills! Honest score: ${recalc.score}/100`, {
      description: 'Remove any skill you do not genuinely have before applying.',
      action: { label: 'Undo', onClick: () => useResumeStore.getState().undo() },
    });
  };

  const handleAddSingleKeyword = (kw: string) => {
    const current = (data.skills || []).map(s => s.toLowerCase().trim());
    if (current.includes(kw.toLowerCase().trim())) {
      toast.info(`"${kw}" is already in your skills!`);
      return;
    }
    const updatedSkills = [...(data.skills || []), kw];
    const nextResume = { ...data, skills: updatedSkills };
    updateSkills(updatedSkills);

    if (atsResult) {
      const nextMatched = deduplicateStrings([...(atsResult.keywordsMatched || []), kw]);
      const nextMissing = atsResult.keywordsMissing.filter(
        (k) => k.toLowerCase() !== kw.toLowerCase()
      );
      const recalc = computeAtsBreakdown(nextResume, nextMatched.length, nextMissing.length);
      setAtsResult({
        ...atsResult,
        score: recalc.score,
        breakdown: recalc.breakdown,
        keywordsMatched: nextMatched,
        keywordsMissing: nextMissing,
      });
    }
    toast.success(`Added "${kw}" to your skills`, {
      action: { label: 'Undo', onClick: () => useResumeStore.getState().undo() },
    });
  };

  // Track whether we've already loaded the resume data for this session
  const hasLoadedData = useState(false);

  useEffect(() => {
    fetchSubscription();
    if (resumeId) {
      setCurrentResumeId(resumeId);
      fetchCoverLetter(resumeId);

      // Only load data from the store/DB on first mount, not on every userResumes change
      if (!hasLoadedData[0]) {
        const fillMissingPersonalInfo = async (rawContent: any) => {
          if (!rawContent?.personalInfo?.fullName || !rawContent?.personalInfo?.email) {
            try {
              const supabase = createClient();
              const { data: { user } } = await supabase.auth.getUser();
              if (user) {
                const meta = user.user_metadata || {};
                const { data: profile } = await supabase
                  .from('profiles')
                  .select('*')
                  .eq('id', user.id)
                  .maybeSingle();

                const defaultName =
                  profile?.full_name ||
                  meta.full_name ||
                  meta.name ||
                  [meta.given_name, meta.family_name].filter(Boolean).join(" ") ||
                  "";
                const defaultEmail = user.email || profile?.email || "";
                const defaultPhone = profile?.phone_number || meta.phone || "";
                const defaultPhoto = profile?.avatar_url || meta.avatar_url || meta.picture || "";

                return {
                  ...rawContent,
                  personalInfo: {
                    ...rawContent.personalInfo,
                    fullName: rawContent.personalInfo?.fullName || defaultName,
                    email: rawContent.personalInfo?.email || defaultEmail,
                    phone: rawContent.personalInfo?.phone || defaultPhone,
                    photo: rawContent.personalInfo?.photo || defaultPhoto,
                  },
                };
              }
            } catch (e) {
              // Ignore fallback errors
            }
          }
          return rawContent;
        };

        const resume = userResumes.find(r => r.id === resumeId);
        if (resume) {
          fillMissingPersonalInfo(resume.content).then(content => {
            hydrateResume(resume.id, content, resume.template_id);
            if (resume.ats_report && typeof resume.ats_report.score === 'number') {
              setAtsResult(resume.ats_report);
            }
            if (resume.ats_target_job && !searchParams.get('matchJobId')) {
              setAtsTargetJob(resume.ats_target_job);
            }
            const hasContent = (content?.experience?.length || 0) > 0 || (content?.personalInfo?.summary?.trim().length || 0) > 20;
            if (hasContent && searchParams.get('source') !== 'scratch') {
              setIsAiGeneratorOpen(false);
            }
            hasLoadedData[1](true);
          });
        } else {
          fetchUserResumes().then(async () => {
            const r = useResumeStore.getState().userResumes.find(res => res.id === resumeId);
            if (r) {
              const content = await fillMissingPersonalInfo(r.content);
              hydrateResume(r.id, content, r.template_id);
              if (r.ats_report && typeof r.ats_report.score === 'number') {
                setAtsResult(r.ats_report);
              }
              if (r.ats_target_job && !searchParams.get('matchJobId')) {
                setAtsTargetJob(r.ats_target_job);
              }
              const hasContent = (content?.experience?.length || 0) > 0 || (content?.personalInfo?.summary?.trim().length || 0) > 20;
              if (hasContent && searchParams.get('source') !== 'scratch') {
                setIsAiGeneratorOpen(false);
              }
            }
            hasLoadedData[1](true);
          });
        }
      }
    } else {
      // Fallback if accessed directly without an id query parameter
      const storeState = useResumeStore.getState();
      if (storeState.currentResumeId) {
        router.replace(`/builder/edit?id=${storeState.currentResumeId}`);
      } else {
        fetchUserResumes().then(() => {
          const resumes = useResumeStore.getState().userResumes;
          if (resumes.length > 0) {
            router.replace(`/builder/edit?id=${resumes[0].id}`);
          } else {
            router.replace('/builder');
          }
        });
      }
    }

    // Handle Job Matching from URL
    const matchJobId = searchParams.get('matchJobId');
    if (matchJobId) {
      const supabase = createClient();
      // Use .maybeSingle() to gracefully handle unsaved search-result jobs (returns null instead of PGRST116 error)
      supabase.from('saved_jobs').select('*').eq('id', matchJobId).maybeSingle().then(({ data: job, error }) => {
        if (error) {
          console.warn("Unexpected error fetching saved_jobs:", error);
        }

        // Helper to apply cached ATS result and optimization state
        const applyCachedState = () => {
          const cachedResult = sessionStorage.getItem(`ats_result_${matchJobId}`);
          if (cachedResult) {
            setAtsResult(JSON.parse(cachedResult));
          } else {
            setIsATSModalOpen(true);
          }
          const optimizedSession = sessionStorage.getItem(`optimized_${matchJobId}`);
          if (optimizedSession === 'true') {
            setIsOptimizedForJob(true);
          }
          setShowArrivalToast(true);
        };

        // Helper to hydrate matched job state from a resolved source
        const hydrateFromSource = (title: string, company: string, description: string) => {
          setMatchedJob({ title, company });
          setAtsTargetJob(title || "");
          setAtsJobDescription(description || "");
          setIsMatching(true);
          setClJobTitle(title || "");
          setClCompany(company || "");
          applyCachedState();
        };

        // ── Direct database record found (saved job) ──
        if (job) {
          hydrateFromSource(job.job_title, job.company_name, job.metadata?.description || "");
          return;
        }

        // ── Fallback 1: Zustand active selectedJob (in-memory, same SPA session) ──
        const activeSelectedJob = useJobStore.getState().selectedJob;
        if (activeSelectedJob && (activeSelectedJob.id === matchJobId || activeSelectedJob.title)) {
          console.log("Fallback: Loaded job from active selectedJob store");
          hydrateFromSource(activeSelectedJob.title, activeSelectedJob.company, activeSelectedJob.description || "");
          return;
        }

        // ── Fallback 2: sessionStorage cached metadata (survives hard refresh) ──
        const cachedMetadataStr = sessionStorage.getItem(`job_metadata_${matchJobId}`);
        if (cachedMetadataStr) {
          try {
            const cachedJob = JSON.parse(cachedMetadataStr);
            if (cachedJob && (cachedJob.title || cachedJob.company)) {
              console.log("Fallback: Loaded job from session cache");
              hydrateFromSource(cachedJob.title, cachedJob.company, cachedJob.description || "");
              return;
            }
          } catch (parseErr) {
            console.warn("Failed to parse cached job metadata:", parseErr);
          }
        }

        // ── Fallback 3: Re-fetch saved jobs list from database ──
        useJobStore.getState().fetchSavedJobs().then(() => {
          const fallbackJob = useJobStore.getState().savedJobs.find(j => j.id === matchJobId);
          if (fallbackJob) {
            console.log("Fallback: Loaded job from re-fetched savedJobs list");
            hydrateFromSource(fallbackJob.job_title, fallbackJob.company_name, fallbackJob.metadata?.description || "");
          }
        });
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeId]);

  // Auto-prefill target job from resume experience to ensure it is never empty
  useEffect(() => {
    const matchJobId = searchParams.get('matchJobId');
    const derivedTitle = deriveJobTitleFromResume(data);
    
    if (!atsTargetJob.trim() && !matchJobId) {
      setAtsTargetJob(derivedTitle);
    }
    if (!clJobTitle.trim() && !matchJobId) {
      setClJobTitle(derivedTitle);
    }
  }, [data, atsTargetJob, clJobTitle, searchParams]);

  const premium = isPremium();
  const planTier = getPlanTier();
  const liveMaxResumes = (() => {
    if (planTier === 'unlimited') return Infinity;
    const limitFromUsage = usage?.limits?.resumes;
    if (limitFromUsage === 'unlimited') return Infinity;
    if (typeof limitFromUsage === 'number' && limitFromUsage > 0) return limitFromUsage;
    return planTier === 'pro'
      ? DEFAULT_SYSTEM_QUOTAS.pro_max_resumes
      : DEFAULT_SYSTEM_QUOTAS.free_max_resumes;
  })();

  // Warn before closing tab with unsaved changes & flush pending save on unmount
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const status = useResumeStore.getState().saveStatus;
      if (status === 'dirty' || status === 'saving') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      useResumeStore.getState().flushSave();
    };
  }, []);

  // Keyboard shortcuts: Cmd/Ctrl+S (save), Cmd/Ctrl+Z (undo), Cmd/Ctrl+Shift+Z (redo)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        flushSave().then((ok) => {
          if (ok) toast.success('Saved to cloud');
        });
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        (e.target as HTMLElement | null)?.isContentEditable;
      if (isEditable) return;

      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [flushSave, undo, redo]);

  const addSkillsFromInput = (raw: string) => {
    const parsed = raw
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parsed.length === 0) return;
    const merged = deduplicateStrings([...(data.skills || []), ...parsed]);
    updateSkills(merged);
    setNewSkillInput('');
  };

  const moveEducation = (index: number, direction: 'up' | 'down') => {
    const arr = [...data.education];
    const next = direction === 'up' ? index - 1 : index + 1;
    if (next < 0 || next >= arr.length) return;
    [arr[index], arr[next]] = [arr[next], arr[index]];
    updateEducation(arr);
  };

  const moveProject = (index: number, direction: 'up' | 'down') => {
    const arr = [...(data.projects || [])];
    const next = direction === 'up' ? index - 1 : index + 1;
    if (next < 0 || next >= arr.length) return;
    [arr[index], arr[next]] = [arr[next], arr[index]];
    updateProjects(arr);
  };

  const moveCertification = (index: number, direction: 'up' | 'down') => {
    const arr = [...(data.certifications || [])];
    const next = direction === 'up' ? index - 1 : index + 1;
    if (next < 0 || next >= arr.length) return;
    [arr[index], arr[next]] = [arr[next], arr[index]];
    updateCertifications(arr);
  };

  const scrollToSection = (sectionId: string) => {
    const el = document.getElementById(sectionId);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const addExperience = () => {
    updateExperience([...data.experience, { id: uuidv4(), company: '', role: '', dates: '', bullets: [''] }]);
  };

  const removeExperience = (id: string) => {
    updateExperience(data.experience.filter(exp => exp.id !== id));
  };

  const updateExperienceItem = (id: string, field: string, value: any) => {
    updateExperience(data.experience.map(exp => exp.id === id ? { ...exp, [field]: value } : exp));
  };

  const addEducation = () => {
    updateEducation([...data.education, { id: uuidv4(), school: '', degree: '', year: '' }]);
  };
  const updateEducationItem = (id: string, field: string, value: any) => {
    updateEducation(data.education.map(edu => edu.id === id ? { ...edu, [field]: value } : edu));
  };
  const removeEducation = (id: string) => {
    updateEducation(data.education.filter(edu => edu.id !== id));
  };

  const addSkill = () => updateSkills([...data.skills, '']);
  const updateSkill = (index: number, value: string) => {
    const newSkills = [...data.skills];
    newSkills[index] = value;
    updateSkills(newSkills);
  };
  const removeSkill = (index: number) => updateSkills(data.skills.filter((_, i) => i !== index));

  const addProject = () => updateProjects([...data.projects, { id: uuidv4(), name: '', description: '', technologies: [], link: '' }]);
  const updateProjectItem = (id: string, field: string, value: any) => updateProjects(data.projects.map(p => p.id === id ? { ...p, [field]: value } : p));
  const removeProject = (id: string) => updateProjects(data.projects.filter(p => p.id !== id));

  const addCertification = () => updateCertifications([...(data.certifications || []), { id: uuidv4(), name: '', issuer: '', date: '', link: '' }]);
  const updateCertificationItem = (id: string, field: string, value: any) => updateCertifications((data.certifications || []).map(c => c.id === id ? { ...c, [field]: value } : c));
  const removeCertification = (id: string) => updateCertifications((data.certifications || []).filter(c => c.id !== id));

  const addLanguage = () => updateLanguages([...(data.languages || []), { id: uuidv4(), name: '', fluency: '' }]);
  const updateLanguageItem = (id: string, field: string, value: any) => updateLanguages((data.languages || []).map(l => l.id === id ? { ...l, [field]: value } : l));
  const removeLanguage = (id: string) => updateLanguages((data.languages || []).filter(l => l.id !== id));

  const addInterest = () => updateInterests([...(data.interests || []), '']);
  const updateInterest = (index: number, value: string) => {
    const newInterests = [...(data.interests || [])];
    newInterests[index] = value;
    updateInterests(newInterests);
  };
  const removeInterest = (index: number) => updateInterests((data.interests || []).filter((_, i) => i !== index));

  const addReference = () => updateReferences([...(data.references || []), { id: uuidv4(), name: '', position: '', company: '', contactInfo: '' }]);
  const updateReferenceItem = (id: string, field: string, value: any) => updateReferences((data.references || []).map(r => r.id === id ? { ...r, [field]: value } : r));
  const removeReference = (id: string) => updateReferences((data.references || []).filter(r => r.id !== id));

  const [isAutoFixing, setIsAutoFixing] = useState(false);

  const handleFullAutoFix = async () => {
    setIsAutoFixing(true);
    const toastId = toast.loading("✨ Polishing your summary and experience bullets truthfully...");
    try {
      const targetJob = atsTargetJob || matchedJob?.title || deriveJobTitleFromResume(data) || "Professional";
      const targetDesc = atsJobDescription || "";

      const response = await fetch('/api/resume/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resumeData: data,
          jobTitle: targetJob,
          jobDescription: targetDesc,
          resumeId: resumeId || undefined,
          currentKeywordsMatched: atsResult?.keywordsMatched || [],
          currentKeywordsMissing: atsResult?.keywordsMissing || [],
        }),
      });

      const result = await response.json();
      if (response.status === 503 && result?.code === 'AI_TEMPORARILY_PAUSED') {
        toast.error(result.error || 'AI optimization is temporarily paused for maintenance.', { id: toastId });
        return;
      }
      if (!response.ok) throw new Error(result.error || 'Optimization failed');

      if (result.optimizedData) {
        setResumeData(result.optimizedData);
        const honestScore =
          typeof result.updatedScore === 'number'
            ? result.updatedScore
            : atsResult?.score ?? baselineScore;

        setAtsResult((prev) => ({
          score: honestScore,
          feedback:
            prev?.feedback ||
            'Summary and bullets were strengthened with stronger action verbs while keeping all factual history intact.',
          keywordsMatched: Array.isArray(result.keywordsMatched)
            ? result.keywordsMatched
            : prev?.keywordsMatched || [],
          keywordsMissing: Array.isArray(result.keywordsMissing)
            ? result.keywordsMissing
            : prev?.keywordsMissing || [],
          improvements:
            result.changeSummary?.summaryLines?.length > 0
              ? result.changeSummary.summaryLines
              : prev?.improvements || [],
          breakdown: result.updatedBreakdown || prev?.breakdown,
        }));

        toast.success(`Polished! Honest ATS score: ${honestScore}/100`, {
          id: toastId,
          description: result.changeSummary?.summaryLines?.[0] || 'All companies, dates, and skills preserved.',
          action: {
            label: 'Undo',
            onClick: () => useResumeStore.getState().undo(),
          },
          duration: 6000,
        });
      }
    } catch (err: any) {
      console.error('Auto-Fix Error:', err);
      toast.error(err.message || 'Auto-fix failed. Please try again.', { id: toastId });
    } finally {
      setIsAutoFixing(false);
    }
  };

  const handleAIImprove = async (
    text: string,
    section: string,
    callback: (improved: string) => void,
    options?: { mode?: ImproveMode; role?: string; company?: string }
  ) => {
    if (!text || !text.trim()) {
      toast.info("Please enter a few words first so AI knows what to write about!");
      return;
    }
    const modeLabel =
      options?.mode === 'quantify'
        ? 'Adding impact metrics...'
        : options?.mode === 'concise'
        ? 'Tightening phrasing...'
        : options?.mode === 'draft_summary'
        ? 'Drafting executive summary...'
        : 'AI is polishing your text...';
    const toastId = toast.loading(`✨ ${modeLabel}`);
    try {
      const response = await fetch('/api/resume/improve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          section,
          mode: options?.mode || 'polish',
          role: options?.role,
          company: options?.company,
          skills: (data.skills || []).slice(0, 10),
        }),
      });

      const result = await response.json();
      if (response.status === 503 && result?.code === 'AI_TEMPORARILY_PAUSED') {
        toast.error(result.error || 'AI writing tools are temporarily paused for maintenance.', { id: toastId });
        return;
      }
      if (!response.ok) throw new Error(result.error || 'AI improvement failed');
      callback(result.improvedText);
      toast.success('✨ Updated!', {
        id: toastId,
        action: {
          label: 'Undo',
          onClick: () => useResumeStore.getState().undo(),
        },
        duration: 5000,
      });
    } catch (error: any) {
      console.error('AI Error:', error);
      toast.error(error.message || 'AI improvement failed. Please try again.', { id: toastId });
    }
  };

  const moveExperience = (index: number, direction: 'up' | 'down') => {
    const newExperience = [...data.experience];
    const newIndex = direction === 'up' ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= newExperience.length) return;
    [newExperience[index], newExperience[newIndex]] = [newExperience[newIndex], newExperience[index]];
    updateExperience(newExperience);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans">
      {/* Top Bar */}
      <header className="h-16 border-b border-slate-200/60 bg-white/90 backdrop-blur-2xl flex items-center justify-between px-4 sm:px-6 z-30 sticky top-0 shadow-sm shadow-slate-200/50 gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={async () => {
              await flushSave();
              router.push('/builder');
            }}
            className="group flex items-center gap-1.5 px-2 py-1.5 rounded-lg hover:bg-slate-50 transition-all shrink-0"
          >
            <ChevronLeft className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:-translate-x-1 transition-all" />
            <span className="text-xs font-bold text-slate-500 group-hover:text-slate-900 transition-colors">Back</span>
          </button>
          <div className="h-6 w-px bg-slate-200 shrink-0" />
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-blue-500/20 shrink-0">
              <FileText className="w-4 h-4 text-white" />
            </div>
            <div className="flex flex-col min-w-0">
              {isEditingTitle ? (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={handleCommitTitle}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCommitTitle();
                      if (e.key === 'Escape') setIsEditingTitle(false);
                    }}
                    maxLength={100}
                    autoFocus
                    className="text-xs font-black text-slate-900 bg-slate-100 border border-blue-400 rounded-md px-2 py-0.5 outline-none w-44 sm:w-56"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleCommitTitle}
                    className="p-1 rounded-md bg-blue-600 text-white"
                    aria-label="Save title"
                  >
                    <Check className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setTitleDraft(currentResume?.title || 'My Professional Resume');
                    setIsEditingTitle(true);
                  }}
                  className="group/title flex items-center gap-1.5 text-left min-w-0"
                  title="Click to rename resume"
                >
                  <span className="text-xs font-black tracking-tight text-slate-900 truncate max-w-[140px] sm:max-w-[220px]">
                    {currentResume?.title || 'Resume Editor'}
                  </span>
                  <Pencil className="w-3 h-3 text-slate-300 group-hover/title:text-blue-600 shrink-0 transition-colors" />
                </button>
              )}

              <div className="flex items-center gap-1.5">
                {saveStatus === 'error' ? (
                  <button
                    type="button"
                    onClick={() => flushSave()}
                    className="flex items-center gap-1 text-[9px] font-black text-red-600 hover:underline uppercase tracking-wider"
                    title={saveError || 'Click to retry saving'}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                    Save failed — Retry
                  </button>
                ) : saveStatus === 'saving' ? (
                  <>
                    <Loader2 className="w-2.5 h-2.5 text-blue-600 animate-spin" />
                    <span className="text-[9px] font-bold text-blue-600 uppercase tracking-widest">
                      Saving...
                    </span>
                  </>
                ) : saveStatus === 'dirty' ? (
                  <>
                    <div className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                    <span className="text-[9px] font-bold text-amber-600 uppercase tracking-widest">
                      Unsaved changes
                    </span>
                  </>
                ) : (
                  <>
                    <div className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">
                      {lastSaved ? 'Saved to cloud' : 'Cloud ready'}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Undo / Redo & Explicit Save */}
          <div className="hidden sm:flex items-center bg-slate-100 rounded-lg p-0.5 border border-slate-200/70">
            <button
              type="button"
              onClick={undo}
              disabled={historyPast.length === 0}
              className="p-1.5 rounded-md text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-30 transition-all"
              title="Undo (⌘Z)"
              aria-label="Undo"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={redo}
              disabled={historyFuture.length === 0}
              className="p-1.5 rounded-md text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-30 transition-all"
              title="Redo (⌘⇧Z)"
              aria-label="Redo"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={async () => {
              const ok = await flushSave();
              if (ok) toast.success('Resume saved to cloud');
              else toast.error(useResumeStore.getState().saveError || 'Failed to save resume');
            }}
            disabled={saveStatus === 'saving'}
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-[11px] transition-all active:scale-95 disabled:opacity-50"
            title="Save changes now (⌘S)"
          >
            <Save className="w-3.5 h-3.5 text-blue-600" />
            Save
          </button>

          {premium ? (
            <div className="hidden xl:flex px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-100 items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
              <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider">
                {planTier === 'unlimited' ? 'Accelerator' : 'Pro'}
              </span>
            </div>
          ) : (
            <div className="hidden xl:flex px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 items-center gap-1.5">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                {userResumes.length}/{liveMaxResumes === Infinity ? '∞' : liveMaxResumes} Resume{liveMaxResumes === 1 ? '' : 's'}
              </span>
            </div>
          )}
          
          {/* Traffic Light Score Pill */}
          <button
            onClick={() => handleTabSwitch('optimize')}
            className={`px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg border flex items-center gap-2 transition-all shadow-sm active:scale-95 group ${
              displayScore >= 80 
                ? 'bg-emerald-50/80 border-emerald-200 text-emerald-800 hover:bg-emerald-100 hover:border-emerald-300'
                : displayScore >= 50
                  ? 'bg-amber-50/80 border-amber-200 text-amber-800 hover:bg-amber-100 hover:border-amber-300'
                  : 'bg-rose-50/80 border-rose-200 text-rose-800 hover:bg-rose-100 hover:border-rose-300'
            }`}
            title={`Resume Score: ${displayScore}/100. Click to view checklist fixes!`}
          >
            <div className="relative flex items-center justify-center w-6 h-6 shrink-0">
              <svg className="w-full h-full transform -rotate-90">
                <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2.5" fill="transparent" className="opacity-15" />
                <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2.5" fill="transparent"
                  strokeDasharray={62.8}
                  strokeDashoffset={62.8 - (62.8 * displayScore) / 100}
                  className={`${displayScore >= 80 ? 'text-emerald-500' : displayScore >= 50 ? 'text-amber-500' : 'text-rose-500'} transition-all duration-700`}
                />
              </svg>
              <span className="absolute text-[9px] font-black">{displayScore}</span>
            </div>
            <div className="hidden md:flex flex-col text-left">
              <span className="text-[8px] font-black uppercase tracking-wider opacity-70">
                {displayScore >= 80 ? '🟢 Ready' : displayScore >= 50 ? '🟡 Almost Ready' : '🔴 Needs Fixes'}
              </span>
              <span className="text-[10px] font-black leading-tight flex items-center gap-1">
                Score: {displayScore}/100 <ArrowRight className="w-2.5 h-2.5 group-hover:translate-x-0.5 transition-transform" />
              </span>
            </div>
          </button>

          {/* Actions: Make It Perfect (Auto-Fix) + Matching Jobs + Export PDF */}
          <button
            onClick={handleFullAutoFix}
            disabled={isAutoFixing}
            className="px-3.5 py-1.5 sm:py-2 rounded-lg bg-gradient-to-r from-indigo-600 via-purple-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-extrabold text-[11px] sm:text-xs shadow-sm shadow-purple-600/20 transition-all flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
            title="AI will polish bullet points and action verbs across your whole resume in 1 click"
          >
            {isAutoFixing ? (
              <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Polishing...</>
            ) : (
              <><Sparkles className="w-3.5 h-3.5 text-amber-300" /> ✨ Make It Perfect</>
            )}
          </button>

          {!isOnboarding && (
            <button
              onClick={handleGetMatchingJobs}
              className="hidden sm:flex px-3.5 py-1.5 sm:py-2 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-500 text-white font-black text-[11px] sm:text-xs hover:from-emerald-600 hover:to-teal-600 hover:shadow-md hover:shadow-emerald-500/20 transition-all duration-300 items-center gap-1.5 active:scale-95"
            >
              <Target className="w-3.5 h-3.5" /> Find Jobs
            </button>
          )}

          {/* Export Dropdown (PDF & DOCX) */}
          <div className="relative">
            <button
              type="button"
              disabled={exportingFormat !== null}
              onClick={() => setIsExportMenuOpen((v) => !v)}
              className="px-3.5 py-1.5 sm:py-2 rounded-lg bg-slate-900 text-white font-black text-[11px] sm:text-xs hover:bg-slate-800 hover:shadow-md transition-all duration-200 flex items-center gap-1.5 active:scale-95 disabled:opacity-60"
            >
              {exportingFormat ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Exporting {exportingFormat.toUpperCase()}...</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  <span>Export</span>
                  <ChevronDown className="w-3 h-3 opacity-80" />
                </>
              )}
            </button>

            {isExportMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setIsExportMenuOpen(false)}
                />
                <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-white border border-slate-200 shadow-2xl py-1.5 z-40">
                  <button
                    type="button"
                    onClick={() => handleExportResume('pdf')}
                    className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center gap-3 transition-colors"
                  >
                    <div className="w-8 h-8 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                      <Download className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-black text-slate-900">Download PDF</div>
                      <div className="text-[10px] font-medium text-slate-500">ATS-ready formatted layout</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportResume('docx')}
                    className="w-full px-4 py-2.5 text-left hover:bg-slate-50 flex items-center gap-3 transition-colors"
                  >
                    <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-black text-slate-900">Download Word (.docx)</div>
                      <div className="text-[10px] font-medium text-slate-500">Editable for recruiters &amp; portals</div>
                    </div>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Navigation for Completed Resumes / Progress for Onboarding */}
      <div className="bg-white border-b border-slate-200/60 px-8 py-4">
        <div className="max-w-4xl mx-auto">
          {!isOnboarding ? (
            <div className="flex items-center justify-between">
              <div className="flex items-center p-1 bg-slate-100 rounded-2xl w-fit mx-auto">
                {([
                  { key: 'edit', label: 'Edit Resume', icon: <FileText className="w-4 h-4" /> },
                  { key: 'optimize', label: 'Job Match & Score', icon: <Target className="w-4 h-4" /> },
                  { key: 'cover_letter', label: 'Cover Letter', icon: <Mail className="w-4 h-4" /> },
                ] as const).map((tab) => (
                  <button
                    key={tab.key}
                    onClick={() => handleTabSwitch(tab.key)}
                    className={`flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-bold transition-all ${
                      activeTab === tab.key 
                        ? 'bg-white text-blue-600 shadow-md shadow-slate-200 ring-1 ring-slate-200' 
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {tab.icon}
                    {tab.label}
                  </button>
                ))}
              </div>
              <button
                onClick={() => setIsTemplateModalOpen(true)}
                className="hidden lg:flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black text-slate-700 hover:text-blue-600 hover:bg-blue-50/60 transition-all border border-slate-200 shadow-sm active:scale-95 shrink-0 ml-4"
                title="Browse all 10 resume designs"
              >
                <Palette className="w-3.5 h-3.5 text-blue-600" />
                <span>Templates (10)</span>
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-black text-slate-400 uppercase tracking-widest">Resume Setup</span>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setIsTemplateModalOpen(true)}
                    className="flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-blue-600 transition-colors"
                  >
                    <Palette className="w-3.5 h-3.5 text-blue-500" />
                    <span>Change Template</span>
                  </button>
                  <span className="text-slate-300">|</span>
                  <span className="text-xs font-bold text-blue-600">
                    Step {onboardingStatus === 'step_1_edit' ? '1' : onboardingStatus === 'step_2_optimize' ? '2' : '3'} of 3
                  </span>
                </div>
              </div>
              <div className="flex gap-3">
                {([
                  { key: 'step_1_edit', label: 'Edit Resume', icon: '✏️' },
                  { key: 'step_2_optimize', label: 'Job Match & Score', icon: '🎯' },
                  { key: 'step_3_cover_letter', label: 'Cover Letter', icon: '✉️' },
                ] as const).map((step, i) => {
                  const stepKeys = ['step_1_edit', 'step_2_optimize', 'step_3_cover_letter'];
                  const currentIndex = stepKeys.indexOf(onboardingStatus);
                  const isActive = step.key === onboardingStatus;
                  const isDone = i < currentIndex;
                  return (
                    <div 
                      key={step.key} 
                      className="flex-1 text-left transition-all"
                    >
                      <div className={`h-1.5 rounded-full transition-all duration-500 ${isDone ? 'bg-emerald-500' : isActive ? 'bg-blue-600' : 'bg-slate-200'}`} />
                      <div className="flex items-center gap-1.5 mt-2">
                        <span className="text-sm">{step.icon}</span>
                        <span className={`text-[10px] font-bold uppercase tracking-wider ${isActive ? 'text-blue-600' : isDone ? 'text-emerald-600' : 'text-slate-400'}`}>{step.label}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Sticky Matching Banner */}
      {isMatching && matchedJob && (
        <div className={`border-b px-8 py-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 z-20 shadow-sm backdrop-blur-md sticky top-0 transition-all duration-500 ${
          isOptimizedForJob || atsResult 
            ? 'bg-emerald-50/90 border-emerald-200/40 text-slate-900' 
            : 'bg-blue-50/90 border-blue-200/40 text-slate-900'
        }`}>
          <div className="flex items-center gap-4">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg shrink-0 relative ${
              isOptimizedForJob || atsResult
                ? 'bg-gradient-to-br from-emerald-500 to-teal-600 shadow-emerald-500/20'
                : 'bg-gradient-to-br from-blue-600 to-indigo-600 shadow-blue-500/20'
            }`}>
              {isOptimizedForJob || atsResult ? (
                <CheckCircle2 className="w-5.5 h-5.5 text-white" />
              ) : (
                <Sparkles className="w-5.5 h-5.5 text-white animate-pulse" />
              )}
              <span className="absolute -top-1 -right-1 flex h-3 w-3">
                <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  isOptimizedForJob || atsResult ? 'bg-emerald-400' : 'bg-blue-400'
                }`}></span>
                <span className={`relative inline-flex rounded-full h-3 w-3 ${
                  isOptimizedForJob || atsResult ? 'bg-emerald-500' : 'bg-blue-500'
                }`}></span>
              </span>
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                  isOptimizedForJob || atsResult
                    ? 'bg-emerald-100/80 text-emerald-800 border border-emerald-200/60'
                    : 'bg-blue-100/80 text-blue-800 border border-blue-200/60'
                }`}>
                  {isOptimizedForJob || atsResult ? '✅ Resume Tailored' : '🎯 AI Match Active'}
                </span>
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                  {isOptimizedForJob || atsResult ? 'Optimized version active' : 'Currently Tailoring Resume'}
                </span>
              </div>
              <p className="text-sm font-black text-slate-900 mt-1">
                {matchedJob.title} <span className="text-slate-400 font-medium">at</span> <span className="text-blue-600 font-black">{matchedJob.company}</span>
              </p>
            </div>
          </div>
          
          <div className="flex items-center gap-3 w-full md:w-auto justify-end">
            {atsResult ? (
              <div className="flex items-center gap-3 px-4 py-2 bg-white/80 border border-slate-200/60 rounded-2xl">
                <div className="relative w-8 h-8 flex items-center justify-center shrink-0">
                  <svg className="w-full h-full transform -rotate-90">
                    <circle cx="16" cy="16" r="13" stroke="currentColor" strokeWidth="3" fill="transparent" className="text-slate-100" />
                    <circle cx="16" cy="16" r="13" stroke="currentColor" strokeWidth="3" fill="transparent" 
                      strokeDasharray={81.6} 
                      strokeDashoffset={81.6 - (81.6 * atsResult.score) / 100}
                      className={`${atsResult.score >= 80 ? 'text-emerald-500' : atsResult.score >= 60 ? 'text-amber-500' : 'text-rose-500'} transition-all`} 
                    />
                  </svg>
                  <span className="absolute text-[9px] font-black text-slate-950">{atsResult.score}%</span>
                </div>
                <div className="text-left">
                  <p className="text-[9px] font-black text-slate-400 uppercase tracking-wider">Match Score</p>
                  <p className="text-[11px] font-bold text-slate-700">ATS compatible</p>
                </div>
              </div>
            ) : null}
            
            {!isOptimizedForJob && !atsResult && (
              <button
                onClick={() => setIsATSModalOpen(true)}
                className="px-4 py-2.5 bg-blue-600 text-white font-bold text-xs rounded-xl hover:bg-blue-700 hover:shadow-lg hover:shadow-blue-500/20 transition-all flex items-center gap-2 active:scale-95"
              >
                <Target className="w-3.5 h-3.5" /> Optimize Details
              </button>
            )}

            <button
              onClick={() => {
                setIsMatching(false);
                setMatchedJob(null);
                router.replace(`/builder/edit?id=${resumeId}`);
              }}
              className="px-4 py-2.5 bg-white border border-slate-200 text-slate-650 hover:text-slate-900 hover:bg-slate-50 font-bold text-xs rounded-xl transition-all shadow-sm active:scale-95"
            >
              Exit Match
            </button>
          </div>
        </div>
      )}

      {/* Main Split Screen */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left: Form Builder */}
        <aside className="w-full lg:w-1/2 overflow-y-auto p-8 md:p-12 border-r border-slate-200 bg-white custom-scrollbar">
          <div className="max-w-2xl mx-auto space-y-16">
            
            {/* Bold Tailored Status Alert */}
            {isMatching && matchedJob && (
              <div className={`p-6 rounded-[28px] border shadow-sm relative overflow-hidden transition-all duration-500 ${
                isOptimizedForJob || atsResult
                  ? 'bg-gradient-to-br from-emerald-50 to-teal-50/50 border-emerald-200/60 shadow-emerald-500/5'
                  : 'bg-gradient-to-br from-amber-50 to-orange-50/50 border-amber-200/60 shadow-amber-500/5'
              }`}>
                {/* Decorative background glow */}
                <div className={`absolute top-0 right-0 w-32 h-32 rounded-full -translate-y-1/2 translate-x-1/2 blur-2xl opacity-20 ${
                  isOptimizedForJob || atsResult ? 'bg-emerald-500' : 'bg-amber-500'
                }`} />
                
                <div className="relative z-10 flex gap-4">
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 shadow-md ${
                    isOptimizedForJob || atsResult
                      ? 'bg-gradient-to-br from-emerald-500 to-teal-600 shadow-emerald-500/20 text-white'
                      : 'bg-gradient-to-br from-amber-500 to-orange-600 shadow-amber-500/20 text-white'
                  }`}>
                    {isOptimizedForJob || atsResult ? (
                      <CheckCircle2 className="w-6 h-6 text-white" />
                    ) : (
                      <AlertTriangle className="w-6 h-6 text-white animate-bounce" style={{ animationDuration: '2s' }} />
                    )}
                  </div>
                  <div className="space-y-1 min-w-0">
                    <p className={`text-[10px] font-black uppercase tracking-wider ${
                      isOptimizedForJob || atsResult ? 'text-emerald-700' : 'text-amber-700'
                    }`}>
                      {isOptimizedForJob || atsResult ? '✨ AI Optimization Success' : '⚠️ Action Required'}
                    </p>
                    <h4 className="text-base font-black text-slate-900 leading-tight">
                      {isOptimizedForJob || atsResult 
                        ? 'Resume Successfully Tailored!' 
                        : 'Resume Not Yet Tailored to Job'
                      }
                    </h4>
                    <p className="text-slate-650 text-xs font-medium leading-relaxed mt-1.5">
                      {isOptimizedForJob || atsResult ? (
                        <>
                          This resume has been <span className="font-extrabold text-emerald-700">custom-aligned</span> for <span className="font-extrabold text-slate-900">{matchedJob.title}</span> at <span className="font-bold text-slate-900">{matchedJob.company}</span>. Missing keywords and skills have been incorporated to maximize your match score.
                        </>
                      ) : (
                        <>
                          You are currently editing this resume in matching mode for <span className="font-extrabold text-slate-900">{matchedJob.title}</span> at <span className="font-bold text-slate-900">{matchedJob.company}</span>, but the content has <span className="font-extrabold text-amber-750">not been optimized yet</span>.
                        </>
                      )}
                    </p>
                    
                    {!isOptimizedForJob && !atsResult && (
                      <div className="pt-3">
                        <button
                          onClick={() => setIsATSModalOpen(true)}
                          className="inline-flex items-center gap-2 px-4 py-2 bg-amber-600 text-white text-xs font-black uppercase tracking-wider rounded-xl hover:bg-amber-700 shadow-md shadow-amber-500/10 active:scale-95 transition-all"
                        >
                          <Target className="w-3.5 h-3.5" /> Optimize Now
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Step 1: Edit Resume / Completed: Full Editor */}
            {(onboardingStatus === 'step_1_edit' || (!isOnboarding && activeTab === 'edit')) && (<>
              {/* Quick-Jump Section Bar */}
              <div className="sticky top-0 z-20 -mx-2 px-2 py-2.5 bg-white/95 backdrop-blur-md border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {[
                  { id: 'section-personal', label: 'Personal' },
                  { id: 'section-experience', label: `Experience (${data.experience.length})` },
                  { id: 'section-education', label: `Education (${data.education.length})` },
                  { id: 'section-skills', label: `Skills (${data.skills.length})` },
                  { id: 'section-projects', label: `Projects (${(data.projects || []).length})` },
                  { id: 'section-certifications', label: `Certs (${(data.certifications || []).length})` },
                  { id: 'section-languages', label: `Languages (${(data.languages || []).length})` },
                  { id: 'section-interests', label: 'Interests' },
                  { id: 'section-references', label: 'References' },
                ].map((sec) => (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => scrollToSection(sec.id)}
                    className="px-3 py-1.5 rounded-full bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-700 text-[11px] font-bold whitespace-nowrap transition-colors shrink-0"
                  >
                    {sec.label}
                  </button>
                ))}
              </div>

              {/* Collapsible, Truth-Preserving AI Resume Draft Generator */}
              <div className="rounded-[28px] bg-white border-2 border-indigo-100 shadow-sm relative overflow-hidden">
                <button
                  type="button"
                  onClick={() => setIsAiGeneratorOpen((v) => !v)}
                  className="w-full px-6 py-4 flex items-center justify-between gap-4 hover:bg-indigo-50/40 transition-colors text-left"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center shrink-0">
                      <Sparkles className="w-5 h-5 text-indigo-600" />
                    </div>
                    <div>
                      <h3 className="text-base font-black text-slate-900 tracking-tight">
                        Generate Draft with AI
                      </h3>
                      <p className="text-xs text-slate-500 font-medium">
                        Describe your real background — preserves your contact info and never fabricates employers.
                      </p>
                    </div>
                  </div>
                  {isAiGeneratorOpen ? (
                    <ChevronUp className="w-5 h-5 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-5 h-5 text-slate-400 shrink-0" />
                  )}
                </button>

                {isAiGeneratorOpen && (
                  <div className="px-6 pb-6 pt-2 space-y-4 border-t border-indigo-50">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                        Starter examples:
                      </span>
                      {[
                        {
                          label: 'Software Engineer',
                          text: 'Full-stack software engineer with 4 years of experience in TypeScript, React, Node.js, and PostgreSQL. Previously worked at [Company Name] building web APIs and dashboards.',
                        },
                        {
                          label: 'Product Manager',
                          text: 'Product manager with 5 years leading B2B SaaS roadmaps, user research, A/B testing, and cross-functional engineering launches at [Company Name].',
                        },
                        {
                          label: 'Marketing Lead',
                          text: 'Growth and content marketing specialist skilled in SEO, lifecycle email, analytics, and paid acquisition with experience scaling organic traffic.',
                        },
                      ].map((starter) => (
                        <button
                          key={starter.label}
                          type="button"
                          onClick={() => setAiPrompt(starter.text)}
                          className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold transition-colors"
                        >
                          + {starter.label}
                        </button>
                      ))}
                    </div>

                    <textarea
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder="Describe your real roles, companies, years of experience, key projects, education, and skills..."
                      rows={4}
                      maxLength={4000}
                      className="w-full p-4 border border-slate-200 rounded-2xl outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all font-medium text-sm text-slate-800 placeholder:text-slate-400 resize-y"
                    />

                    {confirmOverwriteOpen ? (
                      <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="text-xs font-semibold text-amber-900">
                          <strong>Replace current resume content?</strong> Your real contact details &amp; photo will be preserved, and you can press Undo anytime.
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setConfirmOverwriteOpen(false)}
                            className="px-3.5 py-2 rounded-xl bg-white border border-amber-200 text-xs font-bold text-slate-700 hover:bg-slate-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={executeGenerateResume}
                            disabled={isGeneratingResume}
                            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black"
                          >
                            Yes, Generate Draft
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-4">
                        <button
                          type="button"
                          onClick={handleGenerateResume}
                          disabled={isGeneratingResume || aiPrompt.trim().length < 10}
                          className="px-6 py-3 bg-indigo-600 text-white rounded-xl text-sm font-bold hover:bg-indigo-700 transition-colors shadow-md disabled:opacity-50 flex items-center gap-2"
                        >
                          {isGeneratingResume ? (
                            <><Loader2 className="w-4 h-4 animate-spin" /> Generating...</>
                          ) : (
                            <><Sparkles className="w-4 h-4" /> Build Resume Draft</>
                          )}
                        </button>
                        <span className="text-[11px] font-semibold text-slate-400">
                          {aiPrompt.length} / 4,000
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Template Selection CTA */}
              <div className="mb-12 p-8 rounded-[32px] bg-gradient-to-br from-blue-600 to-indigo-700 text-white shadow-2xl shadow-blue-500/20 relative overflow-hidden group">
                <div className="absolute top-0 right-0 w-64 h-64 bg-white/10 rounded-full -translate-y-1/2 translate-x-1/2 blur-3xl group-hover:bg-white/20 transition-colors duration-700" />
                <div className="relative z-10">
                  <div className="flex items-center gap-3 mb-4">
                    <div className="w-10 h-10 rounded-xl bg-white/20 backdrop-blur-md flex items-center justify-center">
                      <Layout className="w-5 h-5 text-white" />
                    </div>
                    <span className="text-[10px] font-black uppercase tracking-[0.2em] text-blue-100">Design System</span>
                  </div>
                  <h3 className="text-2xl font-black mb-2 tracking-tight">Professional Templates</h3>
                  <p className="text-blue-100/80 text-sm font-medium mb-8 max-w-md">
                    Switch between our premium, recruiter-tested layouts instantly while keeping all your content.
                  </p>
                  <button 
                    onClick={() => setIsTemplateModalOpen(true)}
                    className="flex items-center gap-3 px-8 py-4 bg-white text-blue-600 rounded-2xl font-black text-sm hover:shadow-2xl hover:scale-105 active:scale-95 transition-all group/btn"
                  >
                    <Palette className="w-5 h-5 group-hover/btn:rotate-12 transition-transform" />
                    Change Template
                  </button>
                </div>
              </div>
            {/* Personal Info */}
            <section id="section-personal" className="space-y-8 scroll-mt-20">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-center text-xl shadow-sm">👤</div>
                <div>
                  <h2 className="text-2xl font-black text-slate-900 tracking-tight">Personal Details</h2>
                  <p className="text-slate-500 font-medium">How recruiters will contact you</p>
                </div>
              </div>

              {/* Photo Upload */}
              <div className="flex items-center gap-6 p-6 bg-slate-50 rounded-[24px] border border-slate-200">
                <div className="w-20 h-20 rounded-full bg-white border border-slate-200 shadow-sm flex items-center justify-center overflow-hidden shrink-0 relative group">
                  {data.personalInfo.photo ? (
                    <>
                      <img src={data.personalInfo.photo} alt="Profile" className="w-full h-full object-cover" />
                      <button 
                        onClick={() => updatePersonalInfo({ photo: undefined })}
                        className="absolute inset-0 bg-black/50 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                        title="Remove Photo"
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </>
                  ) : (
                    <span className="text-2xl">📸</span>
                  )}
                </div>
                <div className="space-y-1 flex-1">
                  <h3 className="font-bold text-slate-900 text-sm">Profile Photo</h3>
                  <p className="text-xs text-slate-500 font-medium mb-3">Optional. Displayed only on supported templates.</p>
                  <label className="cursor-pointer px-4 py-2 bg-white border border-slate-200 shadow-sm rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors inline-block active:scale-95">
                    Upload Image
                    <input 
                      type="file" 
                      accept="image/png, image/jpeg, image/jpg, image/webp" 
                      className="hidden" 
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        // Reset so the same file can be re-selected if needed
                        e.target.value = "";
                        if (!file) return;

                        try {
                          // Auto-compress to ≤800px and reasonable file size regardless of input size
                          const { compressProfileImage } = await import('@/utils/imageCompressor');
                          const dataUrl = await compressProfileImage(file);
                          updatePersonalInfo({ photo: dataUrl });
                        } catch (err) {
                          toast.error("Could not load image. Please try a different file.");
                        }
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-[10px] text-slate-400 font-black uppercase tracking-[0.2em] ml-1">Full Name</label>
                  <input 
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-5 py-4 focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-500/5 outline-none transition-all font-medium"
                    value={data.personalInfo.fullName}
                    onChange={(e) => updatePersonalInfo({ fullName: e.target.value })}
                    placeholder="John Doe"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] text-slate-400 font-black uppercase tracking-[0.2em] ml-1">Email Address</label>
                  <input 
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-5 py-4 focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-500/5 outline-none transition-all font-medium"
                    value={data.personalInfo.email}
                    onChange={(e) => updatePersonalInfo({ email: e.target.value })}
                    placeholder="john@example.com"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] text-slate-400 font-black uppercase tracking-[0.2em] ml-1">Phone Number</label>
                  <input 
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-5 py-4 focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-500/5 outline-none transition-all font-medium"
                    value={data.personalInfo.phone}
                    onChange={(e) => updatePersonalInfo({ phone: e.target.value })}
                    placeholder="+1 (555) 000-0000"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] text-slate-400 font-black uppercase tracking-[0.2em] ml-1">Location</label>
                  <input 
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-5 py-4 focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-500/5 outline-none transition-all font-medium"
                    value={data.personalInfo.location}
                    onChange={(e) => updatePersonalInfo({ location: e.target.value })}
                    placeholder="New York, NY"
                  />
                </div>
                <div className="space-y-2 md:col-span-2">
                  <label className="text-[10px] text-slate-400 font-black uppercase tracking-[0.2em] ml-1">Website / Portfolio / LinkedIn / GitHub</label>
                  <input 
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-5 py-4 focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-500/5 outline-none transition-all font-medium"
                    value={data.personalInfo.website || ""}
                    onChange={(e) => updatePersonalInfo({ website: e.target.value })}
                    placeholder="https://linkedin.com/in/johndoe or https://portfolio.com"
                  />
                </div>
              </div>
              
              <div className="space-y-2">
                <label className="text-[10px] text-slate-400 font-black uppercase tracking-[0.2em] ml-1">Professional Summary</label>
                <div className="relative group/field">
                  <textarea 
                    className="w-full h-40 bg-slate-50 border border-slate-200 rounded-[24px] px-5 py-4 focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-500/5 outline-none transition-all resize-none font-medium leading-relaxed"
                    value={data.personalInfo.summary}
                    onChange={(e) => updatePersonalInfo({ summary: e.target.value })}
                    placeholder="Describe your professional background and key achievements..."
                  />
                  <div className="absolute bottom-4 right-4 flex items-center gap-2">
                    {data.personalInfo.summary?.trim() && (
                      <button
                        type="button"
                        onClick={() =>
                          handleAIImprove(
                            data.personalInfo.summary,
                            'professional summary',
                            (val) => updatePersonalInfo({ summary: val }),
                            { mode: 'concise', role: deriveJobTitleFromResume(data) }
                          )
                        }
                        className="px-3 py-2 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-slate-700 transition-all shadow-sm text-[10px] font-bold uppercase tracking-wider"
                        title="Trim summary into 2-3 punchy executive sentences"
                      >
                        Shorten
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const hasSummary = Boolean(data.personalInfo.summary?.trim());
                        const textToImprove = hasSummary
                          ? data.personalInfo.summary
                          : `Draft a professional summary for a ${deriveJobTitleFromResume(data) || 'candidate'} skilled in ${(data.skills || []).slice(0, 6).join(', ') || 'their field'}.`;
                        handleAIImprove(
                          textToImprove,
                          'professional summary',
                          (val) => updatePersonalInfo({ summary: val }),
                          {
                            mode: hasSummary ? 'polish' : 'draft_summary',
                            role: deriveJobTitleFromResume(data),
                          }
                        );
                      }}
                      className="px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 rounded-xl text-white transition-all shadow-lg shadow-blue-500/20 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider hover:scale-105 active:scale-95"
                      title="AI will craft or polish your professional summary with 1 click"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-300" /> {data.personalInfo.summary?.trim() ? 'AI Polish' : 'Write Summary'}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Experience */}
            <section id="section-experience" className="space-y-8 scroll-mt-20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-center text-xl shadow-sm">💼</div>
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 tracking-tight">Work Experience</h2>
                    <p className="text-slate-500 font-medium">Your career journey so far</p>
                  </div>
                </div>
                <button 
                  onClick={addExperience}
                  className="flex items-center gap-2 px-4 py-2.5 bg-blue-50 text-blue-600 rounded-xl border border-blue-100 font-bold text-xs hover:bg-blue-100 transition-all active:scale-95"
                >
                  <Plus className="w-4 h-4" /> Add Role
                </button>
              </div>

              <div className="space-y-8">
                {data.experience.map((exp, index) => (
                  <div key={exp.id} className="p-8 rounded-[32px] bg-slate-50/50 border border-slate-200/60 space-y-6 relative group/card hover:bg-white hover:border-blue-200 hover:shadow-2xl hover:shadow-slate-200 transition-all duration-300">
                    <div className="absolute top-6 right-6 flex items-center gap-1 opacity-70 sm:opacity-0 group-hover/card:opacity-100 transition-all">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => moveExperience(index, 'up')}
                        className="p-2 hover:bg-slate-100 rounded-xl text-slate-400 hover:text-blue-600 disabled:opacity-30 transition-colors"
                        title="Move up"
                        aria-label="Move experience up"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={index === data.experience.length - 1}
                        onClick={() => moveExperience(index, 'down')}
                        className="p-2 hover:bg-slate-100 rounded-xl text-slate-400 hover:text-blue-600 disabled:opacity-30 transition-colors"
                        title="Move down"
                        aria-label="Move experience down"
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeExperience(exp.id)}
                        className="p-2 hover:bg-red-50 rounded-xl text-slate-400 hover:text-red-500 transition-colors"
                        title="Remove role"
                        aria-label="Remove experience"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Company Name</label>
                        <input 
                          placeholder="e.g. Google" 
                          className="bg-transparent text-xl font-black text-slate-900 outline-none border-b-2 border-slate-200 focus:border-blue-500 w-full transition-all pb-2"
                          value={exp.company}
                          onChange={(e) => updateExperienceItem(exp.id, 'company', e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em] text-right block">Duration</label>
                        <input 
                          placeholder="Jan 2022 — Present" 
                          className="bg-transparent text-sm font-bold text-slate-500 text-right outline-none w-full border-b-2 border-transparent focus:border-slate-200 transition-all pb-2"
                          value={exp.dates}
                          onChange={(e) => updateExperienceItem(exp.id, 'dates', e.target.value)}
                        />
                      </div>
                    </div>
                    
                    <div className="space-y-2">
                      <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Job Title</label>
                      <input 
                        placeholder="e.g. Senior Frontend Engineer" 
                        className="bg-transparent text-slate-600 font-bold outline-none w-full border-b-2 border-slate-200 focus:border-blue-500 transition-all pb-2"
                        value={exp.role}
                        onChange={(e) => updateExperienceItem(exp.id, 'role', e.target.value)}
                      />
                    </div>
                    
                    <div className="space-y-4 pt-4">
                       <div className="flex items-center justify-between">
                         <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">Key Responsibilities</label>
                         <div className="flex items-center gap-2">
                           <button 
                             type="button"
                             onClick={async () => {
                               const roleName = exp.role || deriveJobTitleFromResume(data) || 'team member';
                               const toastId = toast.loading(`✨ Generating achievements for ${roleName}...`);
                               try {
                                 const res = await fetch('/api/resume/improve', {
                                   method: 'POST',
                                   headers: { 'Content-Type': 'application/json' },
                                   body: JSON.stringify({
                                     text: `Generate 3 achievement bullet points for a ${roleName}${exp.company ? ` at ${exp.company}` : ''}.`,
                                     section: 'experience bullet points',
                                     mode: 'generate_bullets',
                                     role: exp.role || roleName,
                                     company: exp.company || undefined,
                                     skills: (data.skills || []).slice(0, 10),
                                   }),
                                 });
                                 const result = await res.json();
                                 if (res.status === 503 && result?.code === 'AI_TEMPORARILY_PAUSED') {
                                   toast.error(result.error || 'AI writing tools are temporarily paused.', { id: toastId });
                                   return;
                                 }
                                 if (!res.ok) throw new Error(result.error || 'Failed to generate');
                                 const lines: string[] = Array.isArray(result.bullets) && result.bullets.length > 0
                                   ? result.bullets
                                   : (result.improvedText || '').split('\n').map((l: string) => l.replace(/^[-•*0-9.]+\s*/, '').trim()).filter((l: string) => l.length > 5);
                                 if (lines.length > 0) {
                                   const existing = exp.bullets.filter(b => b.trim().length > 0);
                                   updateExperienceItem(exp.id, 'bullets', [...existing, ...lines]);
                                   toast.success(`✨ Added ${lines.length} role achievements!`, {
                                     id: toastId,
                                     action: { label: 'Undo', onClick: () => useResumeStore.getState().undo() },
                                   });
                                 }
                               } catch (err: any) {
                                 toast.error(err.message || 'Generation failed', { id: toastId });
                               }
                             }}
                             className="flex items-center gap-1.5 text-[10px] font-bold text-indigo-600 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1.5 rounded-lg transition-colors uppercase tracking-wider"
                             title="AI will generate 3 realistic, high-impact achievements for this job title"
                           >
                             <Sparkles className="w-3 h-3 text-indigo-500" /> Auto-Suggest Points
                           </button>
                           <button 
                             onClick={() => updateExperienceItem(exp.id, 'bullets', [...exp.bullets, ''])}
                             className="flex items-center gap-1.5 text-[10px] font-bold text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 px-2.5 py-1.5 rounded-lg transition-colors uppercase tracking-wider"
                           >
                             <Plus className="w-3.5 h-3.5" /> Add Point
                           </button>
                         </div>
                       </div>
                       <div className="space-y-3">
                         {exp.bullets.map((bullet, i) => (
                           <div key={i} className="flex gap-3 group/bullet items-start">
                             <div className="w-6 h-6 rounded-lg bg-slate-100 flex items-center justify-center text-[10px] font-bold text-slate-400 group-focus-within/bullet:bg-blue-600 group-focus-within/bullet:text-white transition-all mt-2 flex-shrink-0">
                               {i+1}
                             </div>
                             <textarea 
                               rows={1}
                               placeholder="e.g. Spearheaded project launch resulting in 25% increase in user engagement..."
                               className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-700 w-full outline-none focus:bg-white focus:border-blue-400 transition-all resize-none font-medium leading-relaxed"
                               value={bullet}
                               onChange={(e) => {
                                 const newBullets = [...exp.bullets];
                                 newBullets[i] = e.target.value;
                                 updateExperienceItem(exp.id, 'bullets', newBullets);
                               }}
                               onInput={(e) => {
                                 const target = e.target as HTMLTextAreaElement;
                                 target.style.height = 'auto';
                                 target.style.height = target.scrollHeight + 'px';
                               }}
                             />
                             <div className="flex items-center gap-1 mt-1 shrink-0">
                               <button
                                 type="button"
                                 onClick={() => {
                                   const context = bullet.trim() || `Achievement for ${exp.role || 'this position'} at ${exp.company || 'the company'}`;
                                   handleAIImprove(
                                     context,
                                     `bullet point for ${exp.role || 'role'}`,
                                     (improved) => {
                                       const newBullets = [...exp.bullets];
                                       newBullets[i] = improved;
                                       updateExperienceItem(exp.id, 'bullets', newBullets);
                                     },
                                     { mode: 'polish', role: exp.role, company: exp.company }
                                   );
                                 }}
                                 className="p-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-600 transition-all flex items-center gap-1 text-[11px] font-bold shadow-xs"
                                 title="Polish with strong action verbs"
                               >
                                 <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                                 <span className="hidden sm:inline">Polish</span>
                               </button>
                               <button
                                 type="button"
                                 onClick={() => {
                                   if (!bullet.trim()) {
                                     toast.info('Write a short bullet first, then click Quantify.');
                                     return;
                                   }
                                   handleAIImprove(
                                     bullet,
                                     `bullet point for ${exp.role || 'role'}`,
                                     (improved) => {
                                       const newBullets = [...exp.bullets];
                                       newBullets[i] = improved;
                                       updateExperienceItem(exp.id, 'bullets', newBullets);
                                     },
                                     { mode: 'quantify', role: exp.role, company: exp.company }
                                   );
                                 }}
                                 className="px-2 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 transition-all text-[11px] font-bold"
                                 title="Highlight measurable impact (adds [X%] prompts without inventing numbers)"
                               >
                                 #%
                               </button>
                               <button
                                 type="button"
                                 onClick={() => {
                                   const newBullets = exp.bullets.filter((_, idx) => idx !== i);
                                   updateExperienceItem(exp.id, 'bullets', newBullets);
                                 }}
                                 className="opacity-60 sm:opacity-0 group-hover/bullet:opacity-100 p-2 hover:bg-red-50 text-slate-300 hover:text-red-500 rounded-xl transition-all"
                                 title="Delete point"
                               >
                                 <Trash2 className="w-3.5 h-3.5" />
                               </button>
                             </div>
                           </div>
                         ))}
                       </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            
            {/* Education */}
            <section id="section-education" className="space-y-8 scroll-mt-20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-xl shadow-sm">🎓</div>
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 tracking-tight">Education</h2>
                    <p className="text-slate-500 font-medium">Your academic background</p>
                  </div>
                </div>
                <button 
                  onClick={addEducation}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-2"
                >
                  <Plus className="w-4 h-4" /> Add Degree
                </button>
              </div>

              <div className="space-y-6">
                {data.education.map((edu, index) => (
                  <div key={edu.id} className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm relative group">
                    <div className="absolute top-4 right-4 flex items-center gap-1 opacity-70 sm:opacity-0 group-hover:opacity-100 transition-all">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => moveEducation(index, 'up')}
                        className="p-1.5 rounded-lg bg-slate-50 text-slate-400 hover:text-blue-600 disabled:opacity-30"
                        title="Move up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={index === data.education.length - 1}
                        onClick={() => moveEducation(index, 'down')}
                        className="p-1.5 rounded-lg bg-slate-50 text-slate-400 hover:text-blue-600 disabled:opacity-30"
                        title="Move down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeEducation(edu.id)}
                        className="p-1.5 rounded-lg bg-slate-50 text-slate-400 hover:text-red-500 hover:bg-red-50"
                        title="Remove education"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">School</label>
                        <input 
                          placeholder="e.g. University of Example" 
                          className="bg-transparent text-lg font-black text-slate-900 outline-none border-b-2 border-slate-200 focus:border-indigo-500 w-full transition-all pb-2"
                          value={edu.school}
                          onChange={(e) => updateEducationItem(edu.id, 'school', e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em] text-right block">Year / Dates</label>
                        <input 
                          placeholder="2018 — 2022" 
                          className="bg-transparent text-sm font-bold text-slate-500 text-right outline-none w-full border-b-2 border-transparent focus:border-slate-200 transition-all pb-2"
                          value={edu.year}
                          onChange={(e) => updateEducationItem(edu.id, 'year', e.target.value)}
                        />
                      </div>
                    </div>
                    
                    <div className="space-y-2 mt-4">
                      <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Degree</label>
                      <input 
                        placeholder="e.g. Bachelor of Science in Computer Science" 
                        className="bg-transparent text-slate-600 font-bold outline-none w-full border-b-2 border-slate-200 focus:border-indigo-500 transition-all pb-2"
                        value={edu.degree}
                        onChange={(e) => updateEducationItem(edu.id, 'degree', e.target.value)}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Skills */}
            <section id="section-skills" className="space-y-6 scroll-mt-20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-100 flex items-center justify-center text-xl shadow-sm">💡</div>
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 tracking-tight">Skills</h2>
                    <p className="text-slate-500 font-medium">Type a skill or paste a comma-separated list</p>
                  </div>
                </div>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={newSkillInput}
                  onChange={(e) => setNewSkillInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addSkillsFromInput(newSkillInput);
                    }
                  }}
                  placeholder="e.g. React, TypeScript, PostgreSQL, Leadership (press Enter)"
                  className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-medium text-slate-800 outline-none focus:bg-white focus:border-teal-500 transition-all"
                />
                <button
                  type="button"
                  onClick={() => addSkillsFromInput(newSkillInput)}
                  disabled={!newSkillInput.trim()}
                  className="px-5 py-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black transition-all disabled:opacity-40 flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Add
                </button>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {data.skills.map((skill, index) => (
                  <div key={`${skill}-${index}`} className="flex items-center gap-1 bg-white border border-slate-200 rounded-full pl-3.5 pr-1 py-1 shadow-xs focus-within:border-teal-500 focus-within:ring-2 focus-within:ring-teal-500/20 transition-all">
                    <input
                      placeholder="Skill"
                      className="bg-transparent text-xs font-bold text-slate-700 outline-none w-24 focus:w-36 transition-all"
                      value={skill}
                      onChange={(e) => updateSkill(index, e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => removeSkill(index)}
                      className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-red-50 text-slate-300 hover:text-red-500 transition-colors"
                      aria-label={`Remove ${skill}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>

            {/* Projects */}
            <section id="section-projects" className="space-y-8 scroll-mt-20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-orange-50 border border-orange-100 flex items-center justify-center text-xl shadow-sm">🚀</div>
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 tracking-tight">Projects</h2>
                    <p className="text-slate-500 font-medium">Showcase your notable work</p>
                  </div>
                </div>
                <button 
                  onClick={addProject}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-2"
                >
                  <Plus className="w-4 h-4" /> Add Project
                </button>
              </div>

              <div className="space-y-6">
                {(data.projects || []).map((proj, pIndex) => (
                  <div key={proj.id} className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm relative group">
                    <div className="absolute top-4 right-4 flex items-center gap-1 opacity-70 sm:opacity-0 group-hover:opacity-100 transition-all">
                      <button
                        type="button"
                        disabled={pIndex === 0}
                        onClick={() => moveProject(pIndex, 'up')}
                        className="p-1.5 rounded-lg bg-slate-50 text-slate-400 hover:text-blue-600 disabled:opacity-30"
                        title="Move up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={pIndex === (data.projects || []).length - 1}
                        onClick={() => moveProject(pIndex, 'down')}
                        className="p-1.5 rounded-lg bg-slate-50 text-slate-400 hover:text-blue-600 disabled:opacity-30"
                        title="Move down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeProject(proj.id)}
                        className="p-1.5 rounded-lg bg-slate-50 text-slate-400 hover:text-red-500 hover:bg-red-50"
                        title="Remove project"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    
                    <div className="space-y-2 mb-4">
                      <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Project Name</label>
                      <input 
                        placeholder="e.g. E-Commerce Platform" 
                        className="bg-transparent text-lg font-black text-slate-900 outline-none border-b-2 border-slate-200 focus:border-orange-500 w-full transition-all pb-2"
                        value={proj.name}
                        onChange={(e) => updateProjectItem(proj.id, 'name', e.target.value)}
                      />
                    </div>
                    
                    <div className="space-y-2 mb-4">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Description</label>
                        <button
                          type="button"
                          onClick={() => {
                            const desc = proj.description?.trim() || `Impactful technical description for project ${proj.name || 'Application'} built with ${(proj.technologies || []).join(', ') || 'modern technologies'}.`;
                            handleAIImprove(desc, 'project description', (val) => updateProjectItem(proj.id, 'description', val));
                          }}
                          className="flex items-center gap-1 text-[10px] font-bold text-orange-600 hover:text-orange-700 bg-orange-50 hover:bg-orange-100 px-2 py-1 rounded-lg uppercase tracking-wider transition-colors"
                          title="AI will polish this project description with impactful metrics and tech details"
                        >
                          <Sparkles className="w-3 h-3 text-orange-500" /> {proj.description?.trim() ? '✨ AI Polish' : '✨ Write Description'}
                        </button>
                      </div>
                      <textarea 
                        rows={2}
                        placeholder="Built a full-stack platform processing 10k orders daily..." 
                        className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-700 w-full outline-none focus:bg-white focus:border-orange-400 transition-all resize-none font-medium"
                        value={proj.description}
                        onChange={(e) => updateProjectItem(proj.id, 'description', e.target.value)}
                      />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Project / Demo Link</label>
                        <input 
                          placeholder="e.g. https://github.com/example/project" 
                          className="bg-transparent text-sm font-bold text-slate-600 outline-none border-b-2 border-slate-200 focus:border-orange-500 w-full transition-all pb-2"
                          value={proj.link || ''}
                          onChange={(e) => updateProjectItem(proj.id, 'link', e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Technologies (comma-separated)</label>
                        <input
                          placeholder="e.g. React, TypeScript, Next.js, Tailwind"
                          className="bg-transparent text-sm font-bold text-slate-600 outline-none border-b-2 border-slate-200 focus:border-orange-500 w-full transition-all pb-2"
                          value={
                            techDrafts[proj.id] !== undefined
                              ? techDrafts[proj.id]
                              : Array.isArray(proj.technologies)
                              ? proj.technologies.join(', ')
                              : ''
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            setTechDrafts((prev) => ({ ...prev, [proj.id]: val }));
                          }}
                          onBlur={() => {
                            const raw = techDrafts[proj.id];
                            if (raw !== undefined) {
                              const arr = deduplicateStrings(
                                raw.split(',').map((s) => s.trim()).filter(Boolean)
                              );
                              updateProjectItem(proj.id, 'technologies', arr);
                              setTechDrafts((prev) => {
                                const next = { ...prev };
                                delete next[proj.id];
                                return next;
                              });
                            }
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            
            {/* Certifications */}
            <section id="section-certifications" className="space-y-8 scroll-mt-20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-xl shadow-sm">🏆</div>
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 tracking-tight">Certifications</h2>
                    <p className="text-slate-500 font-medium">Validations of your expertise</p>
                  </div>
                </div>
                <button 
                  onClick={addCertification}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-2"
                >
                  <Plus className="w-4 h-4" /> Add Cert
                </button>
              </div>

              <div className="space-y-6">
                {(data.certifications || []).map((cert, cIndex) => (
                  <div key={cert.id} className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm relative group">
                    <div className="absolute top-4 right-4 flex items-center gap-1 opacity-70 sm:opacity-0 group-hover:opacity-100 transition-all">
                      <button
                        type="button"
                        disabled={cIndex === 0}
                        onClick={() => moveCertification(cIndex, 'up')}
                        className="p-1.5 rounded-lg bg-slate-50 text-slate-400 hover:text-blue-600 disabled:opacity-30"
                        title="Move up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={cIndex === (data.certifications || []).length - 1}
                        onClick={() => moveCertification(cIndex, 'down')}
                        className="p-1.5 rounded-lg bg-slate-50 text-slate-400 hover:text-blue-600 disabled:opacity-30"
                        title="Move down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeCertification(cert.id)}
                        className="p-1.5 rounded-lg bg-slate-50 text-slate-400 hover:text-red-500 hover:bg-red-50"
                        title="Remove certification"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Certification Name</label>
                        <input 
                          placeholder="e.g. AWS Solutions Architect" 
                          className="bg-transparent text-lg font-black text-slate-900 outline-none border-b-2 border-slate-200 focus:border-emerald-500 w-full transition-all pb-2"
                          value={cert.name}
                          onChange={(e) => updateCertificationItem(cert.id, 'name', e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Issuer / Authority</label>
                        <input 
                          placeholder="e.g. Amazon Web Services" 
                          className="bg-transparent text-sm font-bold text-slate-500 outline-none w-full border-b-2 border-slate-200 focus:border-emerald-500 transition-all pb-2"
                          value={cert.issuer}
                          onChange={(e) => updateCertificationItem(cert.id, 'issuer', e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-4">
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Issue Date / Year</label>
                        <input 
                          placeholder="e.g. 2023 or Nov 2023" 
                          className="bg-transparent text-sm font-bold text-slate-500 outline-none w-full border-b-2 border-slate-200 focus:border-emerald-500 transition-all pb-2"
                          value={cert.date || ''}
                          onChange={(e) => updateCertificationItem(cert.id, 'date', e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Credential URL / Verification Link</label>
                        <input 
                          placeholder="e.g. https://www.credly.com/badges/..." 
                          className="bg-transparent text-sm font-bold text-slate-500 outline-none w-full border-b-2 border-slate-200 focus:border-emerald-500 transition-all pb-2"
                          value={cert.link || ''}
                          onChange={(e) => updateCertificationItem(cert.id, 'link', e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            
            {/* Languages */}
            <section id="section-languages" className="space-y-8 scroll-mt-20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-cyan-50 border border-cyan-100 flex items-center justify-center text-xl shadow-sm">🌍</div>
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 tracking-tight">Languages</h2>
                    <p className="text-slate-500 font-medium">What languages do you speak?</p>
                  </div>
                </div>
                <button 
                  onClick={addLanguage}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-2"
                >
                  <Plus className="w-4 h-4" /> Add Language
                </button>
              </div>

              <div className="space-y-6">
                {(data.languages || []).map((lang) => (
                  <div key={lang.id} className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm relative group">
                    <button 
                      onClick={() => removeLanguage(lang.id)}
                      className="absolute top-4 right-4 p-2 rounded-lg bg-slate-50 text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Language</label>
                        <input 
                          placeholder="e.g. Spanish" 
                          className="bg-transparent text-lg font-black text-slate-900 outline-none border-b-2 border-slate-200 focus:border-cyan-500 w-full transition-all pb-2"
                          value={lang.name}
                          onChange={(e) => updateLanguageItem(lang.id, 'name', e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Fluency</label>
                        <input 
                          placeholder="e.g. Native, Fluent" 
                          className="bg-transparent text-sm font-bold text-slate-500 outline-none w-full border-b-2 border-slate-200 focus:border-cyan-500 transition-all pb-2"
                          value={lang.fluency}
                          onChange={(e) => updateLanguageItem(lang.id, 'fluency', e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            
            {/* Interests */}
            <section id="section-interests" className="space-y-8 scroll-mt-20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-purple-50 border border-purple-100 flex items-center justify-center text-xl shadow-sm">🎨</div>
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 tracking-tight">Interests</h2>
                    <p className="text-slate-500 font-medium">Hobbies and personal interests</p>
                  </div>
                </div>
                <button 
                  onClick={addInterest}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-2"
                >
                  <Plus className="w-4 h-4" /> Add Interest
                </button>
              </div>

              <div className="flex flex-wrap gap-3">
                {(data.interests || []).map((interest, index) => (
                  <div key={index} className="flex items-center gap-1 bg-white border border-slate-200 rounded-full pl-4 pr-1 py-1 shadow-sm focus-within:border-purple-500 focus-within:ring-2 focus-within:ring-purple-500/20 transition-all">
                    <input 
                      placeholder="e.g. Photography"
                      className="bg-transparent text-sm font-bold text-slate-700 outline-none w-24 focus:w-32 transition-all"
                      value={interest}
                      onChange={(e) => updateInterest(index, e.target.value)}
                    />
                    <button 
                      onClick={() => removeInterest(index)}
                      className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-red-50 text-slate-300 hover:text-red-500 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
            
            {/* References */}
            <section id="section-references" className="space-y-8 scroll-mt-20">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-pink-50 border border-pink-100 flex items-center justify-center text-xl shadow-sm">👥</div>
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 tracking-tight">References</h2>
                    <p className="text-slate-500 font-medium">People who can vouch for you</p>
                  </div>
                </div>
                <button 
                  onClick={addReference}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-2"
                >
                  <Plus className="w-4 h-4" /> Add Reference
                </button>
              </div>

              <div className="space-y-6">
                {(data.references || []).map((ref) => (
                  <div key={ref.id} className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm relative group">
                    <button 
                      onClick={() => removeReference(ref.id)}
                      className="absolute top-4 right-4 p-2 rounded-lg bg-slate-50 text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-4">
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Name</label>
                        <input 
                          placeholder="e.g. Jane Smith" 
                          className="bg-transparent text-lg font-black text-slate-900 outline-none border-b-2 border-slate-200 focus:border-pink-500 w-full transition-all pb-2"
                          value={ref.name}
                          onChange={(e) => updateReferenceItem(ref.id, 'name', e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Position</label>
                        <input 
                          placeholder="e.g. Senior Manager" 
                          className="bg-transparent text-sm font-bold text-slate-500 outline-none w-full border-b-2 border-slate-200 focus:border-pink-500 transition-all pb-2"
                          value={ref.position}
                          onChange={(e) => updateReferenceItem(ref.id, 'position', e.target.value)}
                        />
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Company</label>
                        <input 
                          placeholder="e.g. Tech Corp" 
                          className="bg-transparent text-sm font-bold text-slate-500 outline-none w-full border-b-2 border-slate-200 focus:border-pink-500 transition-all pb-2"
                          value={ref.company}
                          onChange={(e) => updateReferenceItem(ref.id, 'company', e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-300 uppercase tracking-[0.2em]">Contact Info</label>
                        <input 
                          placeholder="e.g. jane@example.com" 
                          className="bg-transparent text-sm font-bold text-slate-500 outline-none w-full border-b-2 border-slate-200 focus:border-pink-500 transition-all pb-2"
                          value={ref.contactInfo}
                          onChange={(e) => updateReferenceItem(ref.id, 'contactInfo', e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            {/* Step 1 Navigation */}
            {((!isOnboarding && activeTab === 'edit') || (isOnboarding && onboardingStatus === 'step_1_edit')) && (
              <div className="pt-8 border-t border-slate-100 flex justify-end">
                <button
                  onClick={handleNextStep}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs sm:text-sm hover:shadow-lg hover:shadow-blue-500/20 transition-all flex items-center gap-2 active:scale-95 shadow-sm"
                >
                  <span>Next: Optimize</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}
            </>)}

            {/* Step 2: Job Match & Traffic Light Score */}
            {(onboardingStatus === 'step_2_optimize' || (!isOnboarding && activeTab === 'optimize')) && (
              <section className="space-y-8 animate-in fade-in duration-300">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/25">
                    <Target className="w-7 h-7 text-white" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 tracking-tight">Job Match & Score</h2>
                    <p className="text-slate-500 font-medium">The friendly traffic light scanner that shows how recruiters and AI score your resume</p>
                  </div>
                </div>

                {/* Big Visual Traffic Light Score Card */}
                <div className={`p-8 rounded-[32px] border transition-all duration-500 relative overflow-hidden shadow-xl ${
                  displayScore >= 80 
                    ? 'bg-gradient-to-br from-emerald-50 via-teal-50/40 to-white border-emerald-200/80 shadow-emerald-500/10'
                    : displayScore >= 50
                      ? 'bg-gradient-to-br from-amber-50 via-yellow-50/40 to-white border-amber-200/80 shadow-amber-500/10'
                      : 'bg-gradient-to-br from-rose-50 via-red-50/40 to-white border-rose-200/80 shadow-rose-500/10'
                }`}>
                  <div className="flex flex-col md:flex-row items-center gap-8 relative z-10">
                    {/* Big Visual Circle Gauge */}
                    <div className="relative flex items-center justify-center w-36 h-36 shrink-0">
                      <svg className="w-full h-full transform -rotate-90">
                        <circle cx="72" cy="72" r="58" stroke="currentColor" strokeWidth="12" fill="transparent" className="text-slate-200/50" />
                        <circle cx="72" cy="72" r="58" stroke="currentColor" strokeWidth="12" fill="transparent"
                          strokeDasharray={364.42}
                          strokeDashoffset={364.42 - (364.42 * displayScore) / 100}
                          strokeLinecap="round"
                          className={`${
                            displayScore >= 80 ? 'text-emerald-500' : displayScore >= 50 ? 'text-amber-500' : 'text-rose-500'
                          } transition-all duration-1000 ease-out`}
                        />
                      </svg>
                      <div className="absolute flex flex-col items-center justify-center">
                        <span className="text-4xl font-black text-slate-900 tracking-tight">{displayScore}</span>
                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">out of 100</span>
                      </div>
                    </div>

                    {/* Status & Feedback */}
                    <div className="flex-1 text-center md:text-left space-y-2">
                      <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-black uppercase tracking-wider shadow-sm"
                        style={{
                          backgroundColor: displayScore >= 80 ? '#d1fae5' : displayScore >= 50 ? '#fef3c7' : '#ffe4e6',
                          color: displayScore >= 80 ? '#065f46' : displayScore >= 50 ? '#92400e' : '#9f1239',
                        }}
                      >
                        <span>{displayScore >= 80 ? '🟢' : displayScore >= 50 ? '🟡' : '🔴'}</span>
                        <span>{displayScore >= 80 ? 'Ready to Apply!' : displayScore >= 50 ? 'Almost There — Quick Fixes Available' : 'Needs A Little Love — Click Below to Fix'}</span>
                      </div>
                      <h3 className="text-xl font-black text-slate-900 leading-tight">
                        {atsResult 
                          ? (displayScore >= 80 ? 'Your resume is a top match!' : 'Good foundation! Let\'s boost it to 90+')
                          : 'Live Resume Completeness & Health'
                        }
                      </h3>
                      <p className="text-sm text-slate-600 font-medium leading-relaxed">
                        {atsResult?.feedback || (
                          displayScore >= 80
                            ? 'Your resume has all the core sections recruiters look for: complete contact info, achievements, professional summary, and key skills.'
                            : displayScore >= 50
                              ? 'You have a great start! Polishing your bullet points or adding missing skills below will push your score above 90.'
                              : 'Complete your job experience, add 5 skills, and craft a 3-sentence summary using the 1-click tools below.'
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Target Job Quick Scan Bar */}
                  <div className="mt-8 pt-6 border-t border-slate-200/60 flex flex-col sm:flex-row gap-3">
                    <div className="flex-1 relative">
                      <input
                        type="text"
                        className="w-full bg-white border border-slate-200 rounded-2xl px-5 py-3.5 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 outline-none transition-all font-bold text-slate-900 text-sm placeholder:font-normal placeholder:text-slate-400"
                        placeholder="Target job title (e.g. Senior Frontend Developer)..."
                        value={atsTargetJob}
                        onChange={(e) => setAtsTargetJob(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleATSAnalysis()}
                      />
                    </div>
                    <button
                      onClick={handleATSAnalysis}
                      disabled={isAnalyzing}
                      className="px-6 py-3.5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm transition-all shadow-md disabled:opacity-50 flex items-center justify-center gap-2 active:scale-95 shrink-0"
                    >
                      {isAnalyzing ? <><Loader2 className="w-4 h-4 animate-spin" /> Scanning...</> : <><Target className="w-4 h-4 text-emerald-400" /> Match Against Job</>}
                    </button>
                  </div>
                </div>

                {/* 1-Tap Action Checklist Cards */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-black text-slate-900 tracking-tight flex items-center gap-2">
                      <Zap className="w-5 h-5 text-amber-500" /> 1-Tap Improvement Checklist
                    </h3>
                    <span className="text-xs font-bold text-slate-400">Click any card to boost your score</span>
                  </div>

                  {/* 4-Pillar Honest ATS Breakdown */}
                  {atsResult?.breakdown && (
                    <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-3">
                      <h4 className="text-xs font-black uppercase tracking-widest text-slate-500">
                        4-Pillar ATS Score Breakdown
                      </h4>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {[
                          { label: 'Keywords', val: atsResult.breakdown.keywordScore },
                          { label: 'Impact', val: atsResult.breakdown.impactScore },
                          { label: 'Completeness', val: atsResult.breakdown.completenessScore },
                          { label: 'Clarity', val: atsResult.breakdown.clarityScore },
                        ].map((pillar) => (
                          <div key={pillar.label} className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] font-bold">
                              <span className="text-slate-500">{pillar.label}</span>
                              <span className={pillar.val >= 80 ? 'text-emerald-600' : pillar.val >= 55 ? 'text-amber-600' : 'text-rose-600'}>
                                {pillar.val}%
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${pillar.val >= 80 ? 'bg-emerald-500' : pillar.val >= 55 ? 'bg-amber-500' : 'bg-rose-500'}`}
                                style={{ width: `${pillar.val}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Card 1: Missing & Matched Keywords */}
                  <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4 hover:border-indigo-200 transition-all">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full ${atsResult?.keywordsMissing && atsResult.keywordsMissing.length > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                          <h4 className="font-extrabold text-slate-900 text-base">Key Skills & Industry Terms</h4>
                        </div>
                        <p className="text-xs text-slate-500 font-medium">
                          {atsResult?.keywordsMissing && atsResult.keywordsMissing.length > 0
                            ? `Found ${atsResult.keywordsMissing.length} missing keywords for ${atsTargetJob || 'this role'}. Tap only skills you genuinely have experience with.`
                            : `You currently have ${(data.skills || []).length} skills listed on your resume.`}
                        </p>
                      </div>

                      {atsResult?.keywordsMissing && atsResult.keywordsMissing.length > 0 && (
                        <button
                          type="button"
                          onClick={handleAddAllMissingKeywords}
                          className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white font-black text-xs shadow-md shadow-amber-500/20 transition-all flex items-center gap-1.5 active:scale-95 shrink-0"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Add All Matching Skills
                        </button>
                      )}
                    </div>

                    {atsResult?.keywordsMatched && atsResult.keywordsMatched.length > 0 && (
                      <div className="space-y-2 pt-1">
                        <p className="text-[10px] font-black uppercase tracking-widest text-emerald-700">
                          Matched in Your Resume ({atsResult.keywordsMatched.length})
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {atsResult.keywordsMatched.map((kw, i) => (
                            <span
                              key={`m-${i}`}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800"
                            >
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              {kw}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {atsResult?.keywordsMissing && atsResult.keywordsMissing.length > 0 ? (
                      <div className="flex flex-wrap gap-2 pt-2">
                        {atsResult.keywordsMissing.map((kw, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => handleAddSingleKeyword(kw)}
                            className="px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-xs font-bold text-amber-800 transition-all flex items-center gap-1.5 active:scale-95 group/kw"
                            title={`Click to add "${kw}" to your skills`}
                          >
                            <Plus className="w-3.5 h-3.5 text-amber-600 group-hover/kw:rotate-90 transition-transform" />
                            <span>{kw}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 text-xs font-bold text-emerald-600 bg-emerald-50 px-3.5 py-2 rounded-xl w-fit">
                        <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                        <span>Core skills verified and up to date!</span>
                      </div>
                    )}
                  </div>

                  {/* Card 2: Bullet Points Action Polish */}
                  <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4 hover:border-indigo-200 transition-all">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full ${displayScore >= 90 ? 'bg-emerald-500' : 'bg-blue-500'}`} />
                          <h4 className="font-extrabold text-slate-900 text-base">Achievement Strength & Action Verbs</h4>
                        </div>
                        <p className="text-xs text-slate-500 font-medium">
                          Elevate ordinary job duties with action verbs (Spearheaded, Accelerated, Delivered) and measurable impact.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={handleFullAutoFix}
                        disabled={isAutoFixing}
                        className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white font-black text-xs shadow-md shadow-indigo-500/20 transition-all flex items-center gap-1.5 active:scale-95 disabled:opacity-50 shrink-0"
                      >
                        {isAutoFixing ? (
                          <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Polishing...</>
                        ) : (
                          <><Sparkles className="w-3.5 h-3.5 text-amber-300" /> Polish All Points (+20 pts)</>
                        )}
                      </button>
                    </div>

                    {atsResult?.improvements && atsResult.improvements.length > 0 && (
                      <ul className="space-y-2 pt-2 border-t border-slate-100">
                        {atsResult.improvements.map((imp, i) => (
                          <li key={i} className="flex items-start gap-2 text-xs font-medium text-slate-600">
                            <div className="w-1.5 h-1.5 rounded-full bg-indigo-400 mt-1.5 shrink-0" />
                            <span>{imp}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Card 3: Professional Summary */}
                  <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4 hover:border-indigo-200 transition-all">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full ${data.personalInfo.summary && data.personalInfo.summary.length >= 40 ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                          <h4 className="font-extrabold text-slate-900 text-base">Professional Summary</h4>
                        </div>
                        <p className="text-xs text-slate-500 font-medium">
                          {data.personalInfo.summary && data.personalInfo.summary.length >= 40
                            ? 'Your summary is active and concise.'
                            : 'Recruiters read this first. A strong 3-sentence summary increases interview callbacks.'}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          const textToImprove = data.personalInfo.summary?.trim() || 
                            `Write an executive professional summary for a ${deriveJobTitleFromResume(data) || 'skilled professional'} with core strengths in ${(data.skills || []).slice(0, 5).join(', ') || 'modern industry standards'}.`;
                          handleAIImprove(textToImprove, 'professional summary', (val) => updatePersonalInfo({ summary: val }));
                        }}
                        className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-teal-600 hover:from-blue-700 hover:to-teal-700 text-white font-black text-xs shadow-md shadow-blue-500/20 transition-all flex items-center gap-1.5 active:scale-95 shrink-0"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                        {data.personalInfo.summary?.trim() ? '✨ Polish Summary (+10 pts)' : '✨ Write Summary (+15 pts)'}
                      </button>
                    </div>
                  </div>
                </div>
                {((!isOnboarding && activeTab === 'optimize') || (isOnboarding && onboardingStatus === 'step_2_optimize')) && (
                  <div className="pt-8 border-t border-slate-100 flex items-center justify-between gap-3">
                    {isOnboarding ? (
                      <>
                        <button
                          onClick={() => advanceStep('step_3_cover_letter')}
                          className="px-4 py-2.5 bg-slate-100 text-slate-600 hover:text-slate-900 rounded-xl font-bold text-xs hover:bg-slate-200 transition-all flex items-center gap-1.5 active:scale-95"
                        >
                          <span>Skip</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={async () => {
                            if (!atsTargetJob.trim()) {
                              toast.error("Please enter a target job title to optimize against.");
                              return;
                            }
                            const success = await handleApplyAIOptimization();
                            if (success) advanceStep('step_3_cover_letter');
                          }}
                          disabled={isAnalyzing || !atsResult}
                          className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center gap-2 shadow-md shadow-blue-500/20 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {isAnalyzing ? (
                            <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Optimizing...</>
                          ) : (
                            <><span>Optimize & Continue</span> <ArrowRight className="w-3.5 h-3.5" /></>
                          )}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={() => setActiveTab('edit')}
                          className="px-4 py-2.5 bg-slate-100 text-slate-600 hover:text-slate-900 rounded-xl font-bold text-xs hover:bg-slate-200 transition-all flex items-center gap-1.5 active:scale-95"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                          <span>Back to Edit</span>
                        </button>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={async () => {
                              if (!atsTargetJob.trim()) {
                                toast.error("Please enter a target job title to optimize against.");
                                return;
                              }
                              const success = await handleApplyAIOptimization();
                              if (success) toast.success("Resume optimized successfully!");
                            }}
                            disabled={isAnalyzing || !atsResult}
                            className="px-4 py-2.5 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-xl font-bold text-xs transition-all flex items-center gap-1.5 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed border border-indigo-100"
                          >
                            {isAnalyzing ? (
                              <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Optimizing...</>
                            ) : (
                              <><span>Apply Fixes</span> <Sparkles className="w-3.5 h-3.5 text-indigo-500" /></>
                            )}
                          </button>
                          <button
                            onClick={() => setActiveTab('cover_letter')}
                            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center gap-2 shadow-md shadow-blue-500/20 active:scale-95"
                          >
                            <span>Next: Cover Letter</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Step 3: Cover Letter Generator */}
            {(onboardingStatus === 'step_3_cover_letter' || (!isOnboarding && activeTab === 'cover_letter')) && (
              <section className="space-y-8">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/25">
                      <Mail className="w-7 h-7 text-white" />
                    </div>
                    <div>
                      <h2 className="text-2xl font-black text-slate-900 tracking-tight">Cover Letter Studio</h2>
                      <p className="text-slate-500 font-medium">Grounded in your resume achievements &amp; target job description</p>
                    </div>
                  </div>
                  <Link
                    href={clId ? `/cover-letter/builder?id=${clId}` : `/cover-letter/builder${resumeId ? `?resumeId=${resumeId}` : ''}`}
                    className="text-xs font-bold text-emerald-700 hover:text-emerald-800 px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 transition-colors"
                  >
                    Open Full Studio →
                  </Link>
                </div>

                <div className="p-6 sm:p-8 rounded-3xl bg-gradient-to-br from-emerald-50 to-teal-50 border border-emerald-100 space-y-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-[10px] text-slate-500 font-black uppercase tracking-[0.2em]">Target Job Title</label>
                      <input
                        type="text"
                        className="w-full bg-white border border-slate-200 rounded-2xl px-4 py-3 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 outline-none transition-all font-medium text-sm"
                        placeholder="e.g. Product Manager"
                        value={clJobTitle}
                        onChange={(e) => setClJobTitle(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[10px] text-slate-500 font-black uppercase tracking-[0.2em]">Company Name (Optional)</label>
                      <input
                        type="text"
                        className="w-full bg-white border border-slate-200 rounded-2xl px-4 py-3 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 outline-none transition-all font-medium text-sm"
                        placeholder="e.g. Stripe"
                        value={clCompany}
                        onChange={(e) => setClCompany(e.target.value)}
                      />
                    </div>
                  </div>

                  {/* Tone Selector Pills */}
                  <div className="space-y-1.5">
                    <label className="text-[10px] text-slate-500 font-black uppercase tracking-[0.2em]">Tone &amp; Voice</label>
                    <div className="grid grid-cols-2 gap-2">
                      {COVER_LETTER_TONES.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setClTone(t)}
                          className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all text-left ${
                            clTone === t
                              ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                              : 'bg-white border-slate-200 text-slate-600 hover:border-emerald-300'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Collapsible Job Description & Recipient */}
                  <div className="rounded-2xl bg-white/80 border border-emerald-200/70 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setIsClJdOpen((v) => !v)}
                      className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-600 hover:text-slate-900"
                    >
                      <span>Job Description &amp; Hiring Manager (Optional)</span>
                      {isClJdOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                    {isClJdOpen && (
                      <div className="px-4 pb-4 space-y-3 border-t border-emerald-100 pt-3">
                        <input
                          type="text"
                          value={clRecipient}
                          onChange={(e) => setClRecipient(e.target.value)}
                          placeholder="Hiring manager name (optional)"
                          className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500"
                        />
                        <textarea
                          rows={4}
                          value={clJobDescription || atsJobDescription}
                          onChange={(e) => setClJobDescription(e.target.value)}
                          placeholder="Paste the job posting so AI matches your achievements to the role..."
                          className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 resize-y"
                        />
                      </div>
                    )}
                  </div>

                  <button
                    onClick={handleGenerateCoverLetter}
                    disabled={isGeneratingCL || Boolean(rewritingCLMode) || !clJobTitle.trim()}
                    className="w-full py-3.5 rounded-xl bg-emerald-600 text-white font-bold text-xs sm:text-sm hover:bg-emerald-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2 active:scale-[0.98] shadow-md shadow-emerald-600/20"
                  >
                    {isGeneratingCL ? <><Loader2 className="w-4 h-4 animate-spin" /> Generating...</> : <><Sparkles className="w-4 h-4" /> {clContent.trim() ? 'Regenerate Cover Letter' : 'Generate Cover Letter'}</>}
                  </button>
                  {isMatching && (
                    <p className="text-xs font-semibold text-emerald-700 animate-pulse flex items-center gap-1.5 justify-center mt-2">
                      <Sparkles className="w-3.5 h-3.5" /> Automatically tailoring your target job specifications.
                    </p>
                  )}
                </div>

                {clContent !== undefined && clContent !== null && clContent !== '' && (() => {
                  const clStats = computeCoverLetterStats(clContent);
                  return (
                    <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h3 className="font-bold text-slate-900 flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-emerald-500" /> Your Cover Letter
                          </h3>
                          <p className="text-[11px] font-bold text-slate-400 mt-0.5">
                            {clStats.wordCount} words • ~{clStats.readingSeconds}s read
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSaveCoverLetter(clContent)}
                            disabled={isSavingCL}
                            className="text-xs font-bold text-emerald-700 hover:bg-emerald-50 px-2.5 py-1.5 rounded-lg border border-emerald-200 flex items-center gap-1 disabled:opacity-50"
                          >
                            {isSavingCL ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(clContent);
                              toast.success("Cover letter copied to clipboard!");
                            }}
                            className="text-xs font-bold text-blue-600 hover:bg-blue-50 px-2.5 py-1.5 rounded-lg border border-blue-200"
                          >
                            Copy
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportCoverLetter('pdf')}
                            disabled={Boolean(exportingCLFormat)}
                            className="text-xs font-bold text-slate-700 hover:bg-slate-100 px-2.5 py-1.5 rounded-lg border border-slate-200 flex items-center gap-1 disabled:opacity-50"
                          >
                            {exportingCLFormat === 'pdf' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                            PDF
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportCoverLetter('docx')}
                            disabled={Boolean(exportingCLFormat)}
                            className="text-xs font-bold text-slate-700 hover:bg-slate-100 px-2.5 py-1.5 rounded-lg border border-slate-200 flex items-center gap-1 disabled:opacity-50"
                          >
                            {exportingCLFormat === 'docx' ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                            DOCX
                          </button>
                        </div>
                      </div>

                      {/* AI Rewrite Quick Actions */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {clPrevContent !== null && (
                          <button
                            type="button"
                            onClick={() => {
                              const prev = clPrevContent;
                              setClPrevContent(clContent);
                              setClContent(prev);
                              toast.info('Reverted cover letter.');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center gap-1"
                          >
                            <Undo2 className="w-3 h-3" /> Undo
                          </button>
                        )}
                        {(['polish', 'shorter', 'stronger'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => handleRewriteCoverLetter(m)}
                            disabled={Boolean(rewritingCLMode) || isGeneratingCL}
                            className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs flex items-center gap-1 disabled:opacity-50 capitalize"
                          >
                            {rewritingCLMode === m ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                            {m}
                          </button>
                        ))}
                      </div>

                      <textarea
                        value={clContent}
                        onChange={(e) => setClContent(e.target.value)}
                        placeholder="Your cover letter content will appear here..."
                        rows={15}
                        className="w-full p-5 border border-slate-200 rounded-2xl outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 transition-all font-serif leading-relaxed text-base text-slate-800 placeholder:text-slate-300 resize-y"
                      />
                    </div>
                  );
                })()}

                {((!isOnboarding && activeTab === 'cover_letter') || (isOnboarding && onboardingStatus === 'step_3_cover_letter')) && (
                  <div className="pt-8 border-t border-slate-100 flex items-center justify-between gap-3">
                    <button
                      onClick={() => isOnboarding ? advanceStep('step_2_optimize') : setActiveTab('optimize')}
                      className="px-4 py-2.5 bg-slate-100 text-slate-600 hover:text-slate-900 rounded-xl font-bold text-xs hover:bg-slate-200 transition-all flex items-center gap-1.5 active:scale-95"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Back</span>
                    </button>
                    <button
                      onClick={() => {
                        if (isOnboarding) {
                          advanceStep('completed');
                        }
                        setIsCelebrationModalOpen(true);
                      }}
                      disabled={isGeneratingCL || !clContent}
                      className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center gap-2 shadow-md shadow-emerald-500/20 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <span>Finish & Match Jobs 🎉</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </section>
            )}
            
          </div>
        </aside>

        {/* Right: Live Preview Studio */}
        <section className="hidden lg:flex lg:w-1/2 bg-slate-100/50 flex-col h-full relative overflow-hidden border-l border-slate-200">
          {/* Subtle Grid Pattern */}
          <div className="absolute inset-0 bg-[radial-gradient(#e2e8f0_1px,transparent_1px)] [background-size:20px_20px] opacity-40 pointer-events-none" />

          {/* Unified Pinned Studio Toolbar */}
          <div className="relative z-20 shrink-0 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs">
            {/* Top Toolbar Row: Mode Switcher + Template Badge + Action */}
            <div className="px-6 py-3 flex items-center justify-between gap-3">
              {/* Left: Mode Switcher */}
              <div className="flex items-center gap-3">
                <div className="flex bg-slate-100 p-1 rounded-xl">
                  <button 
                    onClick={() => setIsPreviewMode('live')}
                    className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                      isPreviewMode === 'live' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Live Preview
                  </button>
                  <button 
                    onClick={() => setIsPreviewMode('pdf')}
                    className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                      isPreviewMode === 'pdf' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    PDF
                  </button>
                </div>

                <div className="hidden xl:flex items-center gap-1.5 text-[11px] font-bold text-slate-400">
                  <span className={`w-2 h-2 rounded-full ${isPreviewMode === 'live' ? 'bg-emerald-500 animate-pulse' : 'bg-blue-600'}`} />
                  <span>{isPreviewMode === 'live' ? 'Real-time' : 'High-Fidelity'}</span>
                </div>
              </div>

              {/* Right: Template Gallery Shortcut & Action Button */}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsTemplateModalOpen(true)}
                  className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 hover:border-slate-300 rounded-xl text-xs font-bold text-slate-700 hover:text-blue-600 transition-all shadow-2xs flex items-center gap-1.5 active:scale-95"
                  title="Browse full design gallery with high-res previews"
                >
                  <Palette className="w-3.5 h-3.5 text-blue-600" />
                  <span className="capitalize font-black text-slate-900">{templateId.replace('_', ' ')}</span>
                  <ChevronDown className="w-3 h-3 text-slate-400" />
                </button>

                {!isOnboarding && (
                  <button 
                    onClick={handleGetMatchingJobs}
                    className="px-3.5 py-1.5 bg-gradient-to-r from-emerald-500 to-teal-500 text-white rounded-xl text-xs font-black hover:shadow-md hover:shadow-emerald-500/20 hover:scale-[1.02] transition-all shadow-2xs flex items-center gap-1.5 active:scale-95 shrink-0"
                  >
                    <Target className="w-3.5 h-3.5" /> <span className="hidden xl:inline">Find Jobs</span>
                  </button>
                )}
              </div>
            </div>

            {/* Bottom Toolbar Row: Live Template Switcher Carousel */}
            <div className="px-6 py-2 bg-slate-50/80 border-t border-slate-100 w-full min-w-0 overflow-hidden">
              <LiveTemplateBar
                currentTemplateId={templateId}
                isPremium={premium}
                onUpgradeRequired={handleTemplateUpgradeRequired}
                onSelectTemplate={(id) => setTemplateId(id)}
                onOpenFullGallery={() => setIsTemplateModalOpen(true)}
              />
            </div>
          </div>

          {/* Canvas Scroll Area */}
          <div className="flex-1 w-full relative z-10 flex items-start justify-center p-8 overflow-y-auto custom-scrollbar">
            <div 
              className={`transition-all duration-300 ease-in-out ${isPreviewMode === 'live' ? 'opacity-100' : 'opacity-0 absolute pointer-events-none'}`}
              style={{ 
                width: `calc(210mm * ${zoomScale})`,
                minHeight: `calc(297mm * ${zoomScale})`
              }}
            >
              <HTMLPreview 
                data={data} 
                templateId={templateId} 
                scale={zoomScale} 
                editable={true} 
                onUpdate={setResumeData} 
              />
            </div>

            {isPreviewMode === 'pdf' && (
              <div className="w-full max-w-[850px] aspect-[1/1.41] shadow-[0_30px_60px_-15px_rgba(0,0,0,0.15)] rounded-sm overflow-hidden border border-slate-200 bg-white animate-in fade-in zoom-in duration-300">
                <Suspense fallback={
                  <div className="w-full h-full flex items-center justify-center bg-slate-50">
                    <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
                  </div>
                }>
                  <PDFPreview data={data} templateId={templateId} />
                </Suspense>
              </div>
            )}
          </div>
          
          {/* Zoom Controls Overlay (Live Preview only — PDF viewer has built-in zoom) */}
          {isPreviewMode === 'live' && (
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-4 bg-white/95 backdrop-blur-md border border-slate-200/90 px-6 py-2 rounded-full z-20 shadow-xl shadow-slate-900/10">
             <button 
               onClick={() => setZoomScale(prev => Math.max(0.4, prev - 0.05))}
               className="text-slate-400 hover:text-blue-600 transition-all p-1 hover:scale-110 active:scale-90 cursor-pointer"
               title="Zoom Out"
             >
               <ZoomOut className="w-4 h-4" />
             </button>
             <div className="h-4 w-px bg-slate-200" />
             <span className="text-[11px] font-black text-slate-600 uppercase tracking-wider min-w-[48px] text-center">
               {Math.round(zoomScale * 100)}%
             </span>
             <div className="h-4 w-px bg-slate-200" />
             <button 
               onClick={() => setZoomScale(prev => Math.min(1, prev + 0.05))}
               className="text-slate-400 hover:text-blue-600 transition-all p-1 hover:scale-110 active:scale-90 cursor-pointer"
               title="Zoom In"
             >
               <ZoomIn className="w-4 h-4" />
             </button>
          </div>
          )}
        </section>
      </div>

      <UpgradeModal 
        isOpen={isUpgradeModalOpen} 
        onClose={() => setIsUpgradeModalOpen(false)} 
        reason={upgradeReason}
      />

      {/* ATS Scan Modal */}
      {isATSModalOpen && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl animate-in fade-in zoom-in duration-200">
            <div className="p-8 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-indigo-50 flex items-center justify-center">
                  <Sparkles className="w-6 h-6 text-indigo-600" />
                </div>
                <div>
                  <h3 className="text-2xl font-black text-slate-900">ATS Optimizer Scan</h3>
                  <p className="text-slate-500 font-medium mt-1">Analyze your resume against a target job title</p>
                </div>
              </div>
              <button 
                onClick={() => setIsATSModalOpen(false)}
                className="w-10 h-10 rounded-xl bg-slate-50 flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-8 bg-slate-50 overflow-y-auto flex-1">
              <div className="space-y-6 mb-8">
                <div className="space-y-2">
                  <label className="text-sm font-black text-slate-700 uppercase tracking-widest flex items-center gap-2">
                    <Target className="w-4 h-4 text-indigo-500" /> Target Job Title
                  </label>
                  <input 
                    type="text" 
                    placeholder="e.g. Senior Frontend Developer" 
                    className="w-full px-5 py-4 rounded-2xl bg-white border border-slate-200 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 outline-none transition-all font-bold text-slate-900"
                    value={atsTargetJob}
                    onChange={(e) => setAtsTargetJob(e.target.value)}
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-black text-slate-700 uppercase tracking-widest flex items-center gap-2">
                    <FileText className="w-4 h-4 text-indigo-500" /> Job Description
                  </label>
                  <textarea 
                    placeholder="Paste the full job description here for deeper analysis..." 
                    className="w-full h-40 px-5 py-4 rounded-2xl bg-white border border-slate-200 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 outline-none transition-all font-medium text-slate-600 resize-none"
                    value={atsJobDescription}
                    onChange={(e) => setAtsJobDescription(e.target.value)}
                  />
                </div>

                <button 
                  onClick={handleATSAnalysis}
                  disabled={isAnalyzing}
                  className="w-full p-5 rounded-2xl bg-slate-900 text-white font-black hover:bg-slate-800 transition-all shadow-xl shadow-slate-900/20 disabled:opacity-50 flex items-center justify-center gap-3 active:scale-[0.98] group"
                >
                  {isAnalyzing ? (
                    <><Loader2 className="w-5 h-5 animate-spin" /> Analyzing requirements...</>
                  ) : (
                    <><Wand2 className="w-5 h-5 group-hover:rotate-12 transition-transform" /> Scan for ATS Compatibility</>
                  )}
                </button>
              </div>

              {atsResult && (
                <div className="space-y-6 animate-in slide-in-from-bottom-4">
                  <div className="flex items-center gap-6 p-6 bg-white rounded-2xl border border-slate-200 shadow-sm">
                    <div className="relative flex items-center justify-center w-24 h-24">
                      <svg className="w-full h-full transform -rotate-90">
                        <circle cx="48" cy="48" r="40" stroke="currentColor" strokeWidth="8" fill="transparent" className="text-slate-100" />
                        <circle cx="48" cy="48" r="40" stroke="currentColor" strokeWidth="8" fill="transparent" 
                          strokeDasharray={251.2} 
                          strokeDashoffset={251.2 - (251.2 * atsResult.score) / 100}
                          className={`${atsResult.score >= 80 ? 'text-emerald-500' : atsResult.score >= 60 ? 'text-amber-500' : 'text-red-500'} transition-all duration-1000`} 
                        />
                      </svg>
                      <span className="absolute text-2xl font-black text-slate-900">{atsResult.score}</span>
                    </div>
                    <div>
                      <h4 className="text-lg font-bold text-slate-900">Match Score</h4>
                      <p className="text-slate-600 text-sm mt-1">{atsResult.feedback}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="p-6 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-4">
                      <div className="flex items-center justify-between">
                        <h4 className="font-bold text-slate-900 flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-500" /> Missing Keywords
                        </h4>
                        {atsResult.keywordsMissing.length > 0 && (
                          <button
                            type="button"
                            onClick={handleAddAllMissingKeywords}
                            className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-[10px] uppercase tracking-wider transition-colors"
                          >
                            + Add All
                          </button>
                        )}
                      </div>
                      {atsResult.keywordsMissing.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {atsResult.keywordsMissing.map((kw, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => handleAddSingleKeyword(kw)}
                              className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-xs font-bold text-amber-800 transition-all flex items-center gap-1.5 active:scale-95 group/kw"
                              title={`Click to add "${kw}" to skills`}
                            >
                              <Plus className="w-3.5 h-3.5 text-amber-600 group-hover/kw:rotate-90 transition-transform" />
                              <span>{kw}</span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 text-xs font-bold text-emerald-600 bg-emerald-50 px-3 py-2 rounded-xl">
                          <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                          <span>All missing skills added to resume!</span>
                        </div>
                      )}
                    </div>

                    <div className="p-6 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-4">
                      <h4 className="font-bold text-slate-900 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-500" /> Actionable Improvements
                      </h4>
                      <ul className="space-y-3">
                        {atsResult.improvements.map((imp, i) => (
                          <li key={i} className="flex items-start gap-2 text-sm text-slate-600">
                            <div className="w-1.5 h-1.5 rounded-full bg-emerald-400 mt-1.5 shrink-0" /> 
                            <span>{imp}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <div className="pt-6 border-t border-slate-200">
                    <button 
                      onClick={handleApplyAIOptimization}
                      disabled={isAnalyzing}
                      className="w-full p-6 rounded-[24px] bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-black hover:from-blue-700 hover:to-indigo-700 transition-all shadow-2xl shadow-blue-900/20 flex items-center justify-center gap-3 relative overflow-hidden group"
                    >
                       <div className="absolute inset-0 bg-white/10 translate-x-[-100%] group-hover:translate-x-[100%] transition-transform duration-1000" />
                       <Sparkles className="w-6 h-6" />
                       Apply AI Optimizations
                    </button>
                    <p className="text-center text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-4">
                      This will intelligently rewrite sections of your resume for this specific job
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Template Selection Modal */}
      {isTemplateModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-5">
          <div 
            className="absolute inset-0 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-200" 
            onClick={() => setIsTemplateModalOpen(false)}
          />
          <div className="relative w-full max-w-7xl h-[92vh] max-h-[95vh] bg-white rounded-[32px] shadow-2xl overflow-hidden animate-in zoom-in-95 duration-250 flex flex-col">
            <TemplateGallery
              onClose={() => setIsTemplateModalOpen(false)}
              onUpgradeRequired={handleTemplateUpgradeRequired}
            />
          </div>
        </div>
      )}

      {/* Bold Tailored Success / Warning Arrival Dialog */}
      {showArrivalToast && matchedJob && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-in fade-in duration-300">
          <div className="bg-white rounded-[36px] max-w-lg w-full border border-slate-200 shadow-2xl p-8 relative overflow-hidden animate-in zoom-in-95 duration-350">
            {/* Decorative background gradients */}
            <div className={`absolute top-0 inset-x-0 h-2 bg-gradient-to-r ${
              isOptimizedForJob || atsResult ? 'from-emerald-500 to-teal-500' : 'from-amber-500 to-orange-500'
            }`} />
            
            <div className="absolute top-4 right-4">
              <button 
                onClick={() => setShowArrivalToast(false)}
                className="w-8 h-8 rounded-full bg-slate-50 hover:bg-slate-100 flex items-center justify-center border border-slate-200/60 text-slate-400 hover:text-slate-900 transition-all active:scale-90"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-center space-y-6 pt-4">
              <div className={`w-20 h-20 mx-auto rounded-3xl flex items-center justify-center shadow-xl ${
                isOptimizedForJob || atsResult
                  ? 'bg-gradient-to-br from-emerald-500 to-teal-600 shadow-emerald-500/20 text-white'
                  : 'bg-gradient-to-br from-amber-500 to-orange-600 shadow-amber-500/20 text-white'
              }`}>
                {isOptimizedForJob || atsResult ? (
                  <CheckCircle2 className="w-10 h-10 text-white" />
                ) : (
                  <AlertTriangle className="w-10 h-10 text-white" />
                )}
              </div>

              <div className="space-y-2">
                <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                  isOptimizedForJob || atsResult
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200/50'
                    : 'bg-amber-50 text-amber-800 border border-amber-200/50'
                }`}>
                  {isOptimizedForJob || atsResult ? '✨ AI Optimization Active' : '🚨 Tailoring Required'}
                </span>
                <h3 className="text-2xl font-black text-slate-900 tracking-tight leading-tight mt-2">
                  {isOptimizedForJob || atsResult 
                    ? 'Resume Successfully Tailored!' 
                    : 'Resume Not Yet Tailored to Job'
                  }
                </h3>
                <p className="text-slate-650 text-sm font-medium mt-1 leading-relaxed max-w-sm mx-auto">
                  {isOptimizedForJob || atsResult ? (
                    <>
                      We've aligned your skills, bullets, and target title perfectly to match <span className="font-extrabold text-slate-900">{matchedJob.title}</span> at <span className="font-bold text-slate-900">{matchedJob.company}</span>.
                    </>
                  ) : (
                    <>
                      You have entered matching mode for <span className="font-extrabold text-slate-900">{matchedJob.title}</span> at <span className="font-bold text-slate-900">{matchedJob.company}</span>, but the contents are not tailored yet.
                    </>
                  )}
                </p>
              </div>

              <div className="pt-2 flex flex-col gap-2">
                {isOptimizedForJob || atsResult ? (
                  <button
                    onClick={() => setShowArrivalToast(false)}
                    className="w-full py-4 bg-slate-900 hover:bg-slate-800 text-white font-black text-xs uppercase tracking-widest rounded-2xl shadow-lg hover:shadow-slate-900/10 transition-all active:scale-[0.98]"
                  >
                    Start Editing Tailored Resume
                  </button>
                ) : (
                  <>
                    <button
                      onClick={() => {
                        setShowArrivalToast(false);
                        setIsATSModalOpen(true);
                      }}
                      className="w-full py-4 bg-gradient-to-r from-blue-600 to-indigo-650 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-xs uppercase tracking-widest rounded-2xl shadow-xl shadow-blue-500/20 transition-all active:scale-[0.98]"
                    >
                      Optimize Resume Now
                    </button>
                    <button
                      onClick={() => setShowArrivalToast(false)}
                      className="w-full py-3.5 bg-slate-50 hover:bg-slate-100 text-slate-505 hover:text-slate-800 font-bold text-xs uppercase tracking-wider rounded-2xl transition-all active:scale-[0.98]"
                    >
                      Edit Manually First
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Validation Error Toast */}
      {showValidationToast && validationErrors.length > 0 && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-50 w-full max-w-md animate-in slide-in-from-bottom-4">
          <div className="bg-white border border-rose-200 rounded-2xl shadow-2xl shadow-rose-500/10 p-5 relative">
            <button 
              onClick={() => setShowValidationToast(false)}
              className="absolute top-3 right-3 p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-500" />
              </div>
              <div>
                <p className="text-sm font-black text-slate-900 mb-2">Please fix the following before exporting:</p>
                <ul className="space-y-1">
                  {validationErrors.map((err, i) => (
                    <li key={i} className="text-xs font-bold text-rose-500 flex items-center gap-1.5">
                      <span className="w-1 h-1 rounded-full bg-rose-400 shrink-0" />
                      {err}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Floating Live Preview Trigger on Mobile (< lg) */}
      <div className="lg:hidden fixed bottom-6 right-6 z-40">
        <button
          onClick={() => setShowMobilePreview(true)}
          className="px-5 py-3.5 rounded-full bg-slate-900 text-white font-bold text-xs shadow-2xl flex items-center gap-2 hover:bg-black transition-all active:scale-95 border border-slate-700"
        >
          <Eye className="w-4 h-4 text-emerald-400" />
          <span>Live Preview</span>
        </button>
      </div>

      {/* Mobile Live Preview Modal */}
      {showMobilePreview && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex flex-col p-4 animate-in fade-in duration-200">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800 text-white">
            <div className="flex items-center gap-2">
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
              <span className="text-xs font-black uppercase tracking-wider">Live Resume Preview</span>
            </div>
            <button
              onClick={() => setShowMobilePreview(false)}
              className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Mobile Live Template Switcher */}
          <div className="py-2.5 border-b border-slate-800/80 overflow-x-auto bg-slate-900/60 -mx-4 px-4 flex items-center justify-start">
            <LiveTemplateBar
              currentTemplateId={templateId}
              onSelectTemplate={(id) => setTemplateId(id)}
              onOpenFullGallery={() => {
                setShowMobilePreview(false);
                setIsTemplateModalOpen(true);
              }}
              compact={true}
            />
          </div>

          <div className="flex-1 overflow-auto py-4 flex items-start justify-center">
            <div className="bg-white rounded-lg shadow-2xl overflow-hidden max-w-full">
              <HTMLPreview 
                data={data} 
                templateId={templateId} 
                autoScale={true} 
                editable={true} 
                onUpdate={setResumeData} 
              />
            </div>
          </div>
        </div>
      )}

      {/* Celebration & Next Steps Modal */}
      <CelebrationModal
        isOpen={isCelebrationModalOpen}
        onClose={() => setIsCelebrationModalOpen(false)}
        score={displayScore}
        resumeId={resumeId}
        targetJobTitle={atsTargetJob || matchedJob?.title || deriveJobTitleFromResume(data) || "Professional"}
        onExportPDF={() => handleExportResume('pdf')}
      />
    </div>
  );
}

export default function BuilderEditPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-16 h-16 rounded-3xl bg-white shadow-xl flex items-center justify-center">
            <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
          </div>
          <p className="text-sm font-bold text-slate-500 animate-pulse">Initializing Editor...</p>
        </div>
      </div>
    }>
      <BuilderEditContent />
    </Suspense>
  );
}
