"use client";

import { useEffect, useState, Suspense } from 'react';
import { useResumeStore, OnboardingStatus } from '@/store/useResumeStore';
import { useSubscriptionStore } from '@/store/useSubscription';
import dynamic from 'next/dynamic';
import { Plus, Trash2, Wand2, GripVertical, ChevronLeft, ChevronRight, ChevronDown, Save, Sparkles, ShieldCheck, Crown, FileText, Download, ZoomIn, ZoomOut, CheckCircle2, AlertTriangle, X, ArrowRight, ArrowLeft, Loader2, Mail, Target, Layout, Palette, Eye, Award, Zap } from 'lucide-react';
import Link from 'next/link';
import { v4 as uuidv4 } from 'uuid';
import { useSearchParams, useRouter } from 'next/navigation';
import { useJobStore } from '@/store/useJobStore';
import UpgradeModal from '@/components/shared/UpgradeModal';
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
  const { data, updatePersonalInfo, updateExperience, updateEducation, updateSkills, updateProjects, updateCertifications, updateLanguages, updateInterests, updateReferences, lastSaved, setCurrentResumeId, fetchUserResumes, userResumes, setResumeData, templateId, setTemplateId, updateOnboardingStatus } = useResumeStore();
  const { isPremium, fetchSubscription } = useSubscriptionStore();
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [upgradeReason, setUpgradeReason] = useState("");
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [showValidationToast, setShowValidationToast] = useState(false);

  // ATS Scan State
  const [isATSModalOpen, setIsATSModalOpen] = useState(false);
  const [atsTargetJob, setAtsTargetJob] = useState("");
  const [atsJobDescription, setAtsJobDescription] = useState("");
  const [atsResult, setAtsResult] = useState<{ score: number, feedback: string, keywordsMissing: string[], improvements: string[] } | null>(null);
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
  const [clJobTitle, setClJobTitle] = useState('');
  const [clCompany, setClCompany] = useState('');
  const [clContent, setClContent] = useState('');
  const [isGeneratingCL, setIsGeneratingCL] = useState(false);
  const [isSavingCL, setIsSavingCL] = useState(false);

  // AI Resume Generator State
  const [aiPrompt, setAiPrompt] = useState("I am a marketing manager with 6 years of experience. I previously worked at Tech Innovators and Global Solutions. I am skilled in SEO, content strategy, and team leadership. Generate a professional resume for me.");
  const [isGeneratingResume, setIsGeneratingResume] = useState(false);

  // Active Tab for completed mode
  const initialTab = searchParams.get('tab') as 'edit' | 'optimize' | 'cover_letter';
  const [activeTab, setActiveTab] = useState<'edit' | 'optimize' | 'cover_letter'>(initialTab || 'edit');

  // Preview state
  const [isPreviewMode, setIsPreviewMode] = useState<'live' | 'pdf'>('live');
  const [zoomScale, setZoomScale] = useState(0.6);
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  const [showMobilePreview, setShowMobilePreview] = useState(false);
  const [isCelebrationModalOpen, setIsCelebrationModalOpen] = useState(false);

  const fetchCoverLetter = async (rId: string) => {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('cover_letters')
        .select('*')
        .eq('resume_id', rId)
        .maybeSingle();

      if (error) {
        console.error("Error fetching cover letter:", error);
        return;
      }

      if (data) {
        setClJobTitle(data.target_job_title || '');
        setClCompany(data.company_name || '');
        if (data.content && typeof data.content === 'object') {
          setClContent((data.content as any).text || '');
        }
      }
    } catch (err) {
      console.error("Failed to load cover letter:", err);
    }
  };

  const handleSaveCoverLetter = async (customContent?: string) => {
    if (!resumeId) return;
    const contentToSave = customContent !== undefined ? customContent : clContent;
    if (!contentToSave) return;

    setIsSavingCL(true);
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      const clData = {
        resume_id: resumeId,
        user_id: user.id,
        title: `Cover Letter - ${clJobTitle || 'Untitled'}`,
        target_job_title: clJobTitle,
        company_name: clCompany,
        content: { text: contentToSave },
        updated_at: new Date().toISOString()
      };

      const { error } = await supabase
        .from('cover_letters')
        .upsert(clData, { onConflict: 'resume_id' });

      if (error) throw error;
      toast.success("Cover letter saved successfully!");
    } catch (err: any) {
      console.error("Failed to save cover letter:", err);
      toast.error("Failed to save cover letter.");
    } finally {
      setIsSavingCL(false);
    }
  };

  const handleGenerateCoverLetter = async () => {
    if (!clJobTitle.trim()) return;
    setIsGeneratingCL(true);
    try {
      const res = await fetch('/api/cover-letter/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resumeData: data, jobTitle: clJobTitle, company: clCompany }),
      });
      const result = await res.json();
      if (result.content) {
        setClContent(result.content);
        // Automatically save the newly generated cover letter to the database
        await handleSaveCoverLetter(result.content);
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

  const handleGenerateResume = async () => {
    if (!aiPrompt.trim()) {
      toast.error("Please explain the resume you want to build.");
      return;
    }
    setIsGeneratingResume(true);
    try {
      const res = await fetch("/api/resume/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: aiPrompt }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "Generation failed");
      
      setResumeData(result.data);
      if (resumeId && result.data?.personalInfo?.fullName) {
        const supabase = createClient();
        const newTitle = `${result.data.personalInfo.fullName}'s Resume`;
        supabase.from('resumes').update({ title: newTitle }).eq('id', resumeId).then(() => {
          fetchUserResumes();
        });
      }
      toast.success("Resume generated successfully!");
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || "Failed to generate resume");
    } finally {
      setIsGeneratingResume(false);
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
        const errors = result.error.issues.map(e => e.message);
        setValidationErrors(errors);
        setShowValidationToast(true);
        setTimeout(() => setShowValidationToast(false), 6000);
        toast.error("Please fill in all required fields before navigating.");
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      setValidationErrors([]);
      setShowValidationToast(false);
    }
    setActiveTab(targetTab);
  };

  const handleGetMatchingJobs = () => {
    setIsCelebrationModalOpen(true);
  };

  const handleExportPDF = () => {
    const result = resumeSchema.safeParse(data);
    if (!result.success) {
      const errors = result.error.issues.map(e => e.message);
      setValidationErrors(errors);
      setShowValidationToast(true);
      // Auto-dismiss after 6 seconds
      setTimeout(() => setShowValidationToast(false), 6000);
      return;
    }
    setValidationErrors([]);
    setShowValidationToast(false);
    // Trigger the actual PDF download via the PDFPreview component
    window.print();
    setTimeout(() => {
      setIsCelebrationModalOpen(true);
    }, 1200);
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
          jobDescription: atsJobDescription
        }),
      });

      const responseText = await res.text();
      let responseData;
      try {
        responseData = JSON.parse(responseText);
      } catch (e) {
        console.error("Server returned non-JSON response:", responseText);
        throw new Error("The server encountered an error and returned an invalid response. Please check the server logs.");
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
        body: JSON.stringify({ resumeData: data, jobTitle: atsTargetJob, jobDescription: atsJobDescription }),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Optimization failed');
      setResumeData(result.optimizedData);
      setIsATSModalOpen(false);
      setIsOptimizedForJob(true);
      if (atsResult) {
        setAtsResult({
          ...atsResult,
          score: Math.max(95, atsResult.score),
          improvements: ["All bullet points polished with strong action verbs and metrics."],
        });
      }
      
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

    updateSkills([...(data.skills || []), ...newSkillsToAdd]);
    
    setAtsResult({
      ...atsResult,
      score: Math.min(98, atsResult.score + Math.min(15, newSkillsToAdd.length * 3)),
      keywordsMissing: [],
    });
    
    toast.success(`✨ Added ${newSkillsToAdd.length} missing skills to your resume! Score boosted!`);
  };

  const handleAddSingleKeyword = (kw: string) => {
    const current = (data.skills || []).map(s => s.toLowerCase().trim());
    if (current.includes(kw.toLowerCase().trim())) {
      toast.info(`"${kw}" is already in your skills!`);
      return;
    }
    updateSkills([...(data.skills || []), kw]);
    if (atsResult) {
      setAtsResult({
        ...atsResult,
        score: Math.min(99, atsResult.score + 3),
        keywordsMissing: atsResult.keywordsMissing.filter(k => k.toLowerCase() !== kw.toLowerCase())
      });
    }
    toast.success(`✨ Added "${kw}" to your skills!`);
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
            setResumeData(content);
            if (resume.template_id) useResumeStore.getState().setTemplateId(resume.template_id);
            hasLoadedData[1](true);
          });
        } else {
          fetchUserResumes().then(async () => {
            const r = useResumeStore.getState().userResumes.find(res => res.id === resumeId);
            if (r) {
              const content = await fillMissingPersonalInfo(r.content);
              setResumeData(content);
              if (r.template_id) useResumeStore.getState().setTemplateId(r.template_id);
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
    const toastId = toast.loading("✨ Polishing your entire resume with high-impact action verbs...");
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
        }),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Optimization failed');
      
      if (result.optimizedData) {
        setResumeData(result.optimizedData);
        if (atsResult) {
          setAtsResult({
            ...atsResult,
            score: Math.max(95, atsResult.score),
            improvements: ["All bullet points polished with strong action verbs and metrics."],
          });
        }
        toast.success("✨ Your entire resume has been polished to perfection!", { id: toastId });
      }
    } catch (err: any) {
      console.error('Auto-Fix Error:', err);
      toast.error(err.message || 'Auto-fix failed. Please try again.', { id: toastId });
    } finally {
      setIsAutoFixing(false);
    }
  };

  const handleAIImprove = async (text: string, section: string, callback: (improved: string) => void) => {
    if (!text || !text.trim()) {
      toast.info("Please enter a few words first so AI knows what to write about!");
      return;
    }
    const toastId = toast.loading("✨ AI is polishing your text...");
    try {
      const response = await fetch('/api/resume/improve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, section }),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'AI improvement failed');
      callback(result.improvedText);
      toast.success("✨ Polished to perfection!", { id: toastId });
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
      <header className="h-16 border-b border-slate-200/60 bg-white/90 backdrop-blur-2xl flex items-center justify-between px-6 z-30 sticky top-0 shadow-sm shadow-slate-200/50">
        <div className="flex items-center gap-4">
          <Link href="/builder" className="group flex items-center gap-1.5 px-2 py-1.5 rounded-lg hover:bg-slate-50 transition-all">
            <ChevronLeft className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:-translate-x-1 transition-all" />
            <span className="text-xs font-bold text-slate-500 group-hover:text-slate-900 transition-colors">Back</span>
          </Link>
          <div className="h-6 w-px bg-slate-200" />
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-blue-500/20">
              <FileText className="w-4 h-4 text-white" />
            </div>
            <div className="flex flex-col">
              <span className="text-xs font-black tracking-tight flex items-center gap-1">
                JobVanta <span className="text-slate-400 font-medium">|</span> <span className="text-slate-500 font-bold">Resume Editor</span>
              </span>
              <div className="flex items-center gap-1.5">
                <div className={`w-1 h-1 rounded-full ${lastSaved ? 'bg-emerald-500' : 'bg-orange-500 animate-pulse'}`} />
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">
                  {lastSaved ? 'Saved to cloud' : 'Syncing changes...'}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {premium ? (
            <div className="px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-100 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
              <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider">Premium</span>
            </div>
          ) : (
            <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">{userResumes.length}/2 Resumes</span>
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
            <>
              <button 
                onClick={handleGetMatchingJobs}
                className="px-3.5 py-1.5 sm:py-2 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-500 text-white font-black text-[11px] sm:text-xs hover:from-emerald-600 hover:to-teal-600 hover:shadow-md hover:shadow-emerald-500/20 transition-all duration-300 flex items-center gap-1.5 active:scale-95"
              >
                <Target className="w-3.5 h-3.5" /> Find Matching Jobs
              </button>
              <button 
                onClick={handleExportPDF}
                className="px-3.5 py-1.5 sm:py-2 rounded-lg bg-slate-900 text-white font-black text-[11px] sm:text-xs hover:bg-slate-800 hover:shadow-md transition-all duration-300 flex items-center gap-1.5 active:scale-95"
              >
                <Download className="w-3.5 h-3.5" /> Export PDF
              </button>
            </>
          )}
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
              {/* AI Resume Generator (Always Available) */}
                <div className="mb-12 p-8 rounded-[32px] bg-white border-2 border-indigo-100 shadow-xl relative overflow-hidden group">
                  <div className="absolute top-0 right-0 w-64 h-64 bg-indigo-50/50 rounded-full -translate-y-1/2 translate-x-1/2 blur-3xl pointer-events-none" />
                  <div className="relative z-10 space-y-6">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-2xl bg-indigo-100 flex items-center justify-center">
                        <Sparkles className="w-6 h-6 text-indigo-600" />
                      </div>
                      <div>
                        <h3 className="text-2xl font-black text-slate-900 tracking-tight">Generate with AI</h3>
                        <p className="text-slate-500 font-medium">Explain your background and let AI build your complete resume instantly.</p>
                      </div>
                    </div>
                    
                    <textarea
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder="e.g. I am a marketing manager with 6 years of experience. I previously worked at Tech Innovators and Global Solutions. I am skilled in SEO, content strategy, and team leadership. Generate a professional resume for me."
                      rows={4}
                      className="w-full p-4 border border-slate-200 rounded-2xl outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all font-medium text-slate-800 placeholder:text-slate-400 resize-y"
                    />
                    
                    <div className="flex items-center gap-4">
                      <button
                        onClick={handleGenerateResume}
                        disabled={isGeneratingResume}
                        className="px-6 py-3 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-colors shadow-md disabled:opacity-50 flex items-center gap-2"
                      >
                        {isGeneratingResume ? (
                          <><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Generating...</>
                        ) : (
                          <><Sparkles className="w-4 h-4" /> Build Resume</>
                        )}
                      </button>
                    </div>
                  </div>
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
            <section className="space-y-8">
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
                  <button 
                    type="button"
                    onClick={() => {
                      const textToImprove = data.personalInfo.summary?.trim() || 
                        `Write an executive professional summary for a ${deriveJobTitleFromResume(data) || 'skilled professional'} with core strengths in ${(data.skills || []).slice(0, 5).join(', ') || 'modern industry standards'}.`;
                      handleAIImprove(textToImprove, 'professional summary', (val) => updatePersonalInfo({ summary: val }));
                    }}
                    className="absolute bottom-4 right-4 px-4 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 rounded-xl text-white transition-all shadow-lg shadow-blue-500/20 flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider hover:scale-105 active:scale-95"
                    title="AI will craft or polish your professional summary with 1 click"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" /> {data.personalInfo.summary?.trim() ? '✨ AI Polish' : '✨ Write Summary'}
                  </button>
                </div>
              </div>
            </section>

            {/* Experience */}
            <section className="space-y-8">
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
                    <div className="absolute top-6 right-6 flex items-center gap-2 opacity-0 group-hover/card:opacity-100 transition-all">
                      <button onClick={() => moveExperience(index, 'up')} className="p-2 hover:bg-slate-100 rounded-xl text-slate-400 hover:text-blue-600 transition-colors"><GripVertical className="w-4 h-4" /></button>
                      <button onClick={() => removeExperience(exp.id)} className="p-2 hover:bg-red-50 rounded-xl text-slate-400 hover:text-red-500 transition-colors"><Trash2 className="w-4 h-4" /></button>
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
                                     text: `Generate 3 strong, measurable achievements for a ${roleName} at ${exp.company || 'the company'}.`,
                                     section: 'experience bullet points'
                                   }),
                                 });
                                 const result = await res.json();
                                 if (!res.ok) throw new Error(result.error || 'Failed to generate');
                                 const lines = (result.improvedText || '').split('\n').map((l: string) => l.replace(/^[-•*0-9.]+\s*/, '').trim()).filter((l: string) => l.length > 5);
                                 if (lines.length > 0) {
                                   const existing = exp.bullets.filter(b => b.trim().length > 0);
                                   updateExperienceItem(exp.id, 'bullets', [...existing, ...lines]);
                                   toast.success("✨ Added 3 role achievements!", { id: toastId });
                                 } else if (result.improvedText) {
                                   updateExperienceItem(exp.id, 'bullets', [...exp.bullets.filter(b => b.trim().length > 0), result.improvedText]);
                                   toast.success("✨ Added role achievement!", { id: toastId });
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
                                   handleAIImprove(context, `bullet point for ${exp.role || 'role'}`, (improved) => {
                                     const newBullets = [...exp.bullets];
                                     newBullets[i] = improved;
                                     updateExperienceItem(exp.id, 'bullets', newBullets);
                                   });
                                 }}
                                 className="p-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-600 transition-all flex items-center gap-1 text-[11px] font-bold shadow-sm"
                                 title="✨ Polish this point with strong action verbs and metrics"
                               >
                                 <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                                 <span className="hidden sm:inline">Polish</span>
                               </button>
                               <button 
                                 onClick={() => {
                                   const newBullets = exp.bullets.filter((_, idx) => idx !== i);
                                   updateExperienceItem(exp.id, 'bullets', newBullets);
                                 }}
                                 className="opacity-0 group-hover/bullet:opacity-100 p-2 hover:bg-red-50 text-slate-300 hover:text-red-500 rounded-xl transition-all"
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
            <section className="space-y-8">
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
                    <button 
                      onClick={() => removeEducation(edu.id)}
                      className="absolute top-4 right-4 p-2 rounded-lg bg-slate-50 text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    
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
            <section className="space-y-8">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-100 flex items-center justify-center text-xl shadow-sm">💡</div>
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 tracking-tight">Skills</h2>
                    <p className="text-slate-500 font-medium">Highlight your core competencies</p>
                  </div>
                </div>
                <button 
                  onClick={addSkill}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-2"
                >
                  <Plus className="w-4 h-4" /> Add Skill
                </button>
              </div>

              <div className="flex flex-wrap gap-3">
                {data.skills.map((skill, index) => (
                  <div key={index} className="flex items-center gap-1 bg-white border border-slate-200 rounded-full pl-4 pr-1 py-1 shadow-sm focus-within:border-teal-500 focus-within:ring-2 focus-within:ring-teal-500/20 transition-all">
                    <input 
                      placeholder="e.g. React"
                      className="bg-transparent text-sm font-bold text-slate-700 outline-none w-24 focus:w-32 transition-all"
                      value={skill}
                      onChange={(e) => updateSkill(index, e.target.value)}
                    />
                    <button 
                      onClick={() => removeSkill(index)}
                      className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-red-50 text-slate-300 hover:text-red-500 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
            
            {/* Projects */}
            <section className="space-y-8">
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
                {(data.projects || []).map((proj) => (
                  <div key={proj.id} className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm relative group">
                    <button 
                      onClick={() => removeProject(proj.id)}
                      className="absolute top-4 right-4 p-2 rounded-lg bg-slate-50 text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    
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
                          value={Array.isArray(proj.technologies) ? proj.technologies.join(', ') : (proj.technologies || '')}
                          onChange={(e) => {
                            const val = e.target.value;
                            const arr = val.split(',').map(s => s.trim());
                            updateProjectItem(proj.id, 'technologies', arr);
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            
            {/* Certifications */}
            <section className="space-y-8">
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
                {(data.certifications || []).map((cert) => (
                  <div key={cert.id} className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm relative group">
                    <button 
                      onClick={() => removeCertification(cert.id)}
                      className="absolute top-4 right-4 p-2 rounded-lg bg-slate-50 text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    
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
            <section className="space-y-8">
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
            <section className="space-y-8">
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
            <section className="space-y-8">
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

                  {/* Card 1: Missing Skills / Keywords */}
                  <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4 hover:border-indigo-200 transition-all">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full ${atsResult?.keywordsMissing && atsResult.keywordsMissing.length > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                          <h4 className="font-extrabold text-slate-900 text-base">Key Skills & Industry Terms</h4>
                        </div>
                        <p className="text-xs text-slate-500 font-medium">
                          {atsResult?.keywordsMissing && atsResult.keywordsMissing.length > 0
                            ? `Found ${atsResult.keywordsMissing.length} skills frequently requested for ${atsTargetJob || 'this role'}.`
                            : `You currently have ${(data.skills || []).length} skills listed on your resume.`}
                        </p>
                      </div>

                      {atsResult?.keywordsMissing && atsResult.keywordsMissing.length > 0 && (
                        <button
                          type="button"
                          onClick={handleAddAllMissingKeywords}
                          className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white font-black text-xs shadow-md shadow-amber-500/20 transition-all flex items-center gap-1.5 active:scale-95 shrink-0"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Add All Missing Skills (+15 pts)
                        </button>
                      )}
                    </div>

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
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/25">
                    <Mail className="w-7 h-7 text-white" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 tracking-tight">Cover Letter Generator</h2>
                    <p className="text-slate-500 font-medium">AI-powered cover letter tailored to your target role</p>
                  </div>
                </div>

                <div className="p-8 rounded-3xl bg-gradient-to-br from-emerald-50 to-teal-50 border border-emerald-100 space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-[10px] text-slate-500 font-black uppercase tracking-[0.2em]">Target Job Title</label>
                      <input
                        type="text"
                        className="w-full bg-white border border-slate-200 rounded-2xl px-5 py-4 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 outline-none transition-all font-medium"
                        placeholder="e.g. Product Manager"
                        value={clJobTitle}
                        onChange={(e) => setClJobTitle(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-[10px] text-slate-500 font-black uppercase tracking-[0.2em]">Company Name</label>
                      <input
                        type="text"
                        className="w-full bg-white border border-slate-200 rounded-2xl px-5 py-4 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 outline-none transition-all font-medium"
                        placeholder="e.g. Google"
                        value={clCompany}
                        onChange={(e) => setClCompany(e.target.value)}
                      />
                    </div>
                  </div>
                  <button
                    onClick={handleGenerateCoverLetter}
                    disabled={isGeneratingCL || !clJobTitle.trim()}
                    className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold text-xs sm:text-sm hover:bg-emerald-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2 active:scale-[0.98] shadow-md shadow-emerald-600/20"
                  >
                    {isGeneratingCL ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Generating...</> : <><Sparkles className="w-3.5 h-3.5" /> Generate Cover Letter</>}
                  </button>
                  {isMatching && (
                    <p className="text-xs font-semibold text-emerald-700 animate-pulse flex items-center gap-1.5 justify-center mt-2">
                      <Sparkles className="w-3.5 h-3.5" /> Automatically tailoring your target job specifications.
                    </p>
                  )}
                </div>

                {clContent !== undefined && clContent !== null && clContent !== '' && (
                  <div className="p-8 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold text-slate-900 flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-emerald-500" /> Your Cover Letter</h3>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleSaveCoverLetter(clContent)}
                          disabled={isSavingCL}
                          className="text-xs font-bold text-emerald-600 hover:text-emerald-700 transition-colors px-3 py-1.5 rounded-lg hover:bg-emerald-50 border border-emerald-100 flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {isSavingCL ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Save className="w-3.5 h-3.5" />
                          )}
                          Save Changes
                        </button>
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText(clContent);
                            toast.success("Cover letter copied to clipboard!");
                          }}
                          className="text-xs font-bold text-blue-600 hover:text-blue-700 transition-colors px-3 py-1.5 rounded-lg hover:bg-blue-50 border border-blue-100 flex items-center gap-1.5"
                        >
                          Copy
                        </button>
                      </div>
                    </div>
                    <textarea
                      value={clContent}
                      onChange={(e) => setClContent(e.target.value)}
                      placeholder="Your cover letter content will appear here..."
                      rows={15}
                      className="w-full p-6 border border-slate-200 rounded-2xl outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 transition-all font-serif leading-relaxed text-base text-slate-800 placeholder:text-slate-300 resize-y"
                    />
                  </div>
                )}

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
          
          {/* Zoom Controls Overlay */}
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
            <TemplateGallery onClose={() => setIsTemplateModalOpen(false)} />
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
        onExportPDF={handleExportPDF}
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
