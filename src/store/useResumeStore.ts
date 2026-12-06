import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useSubscriptionStore } from '@/store/useSubscription';
import { DEFAULT_SYSTEM_QUOTAS } from '@/config/planCatalog';
import { deduplicateStrings, parseResumeQuotaError } from '@/utils/resumeHelpers';
import { pushUndoSnapshot } from '@/utils/resumeEditorAi';
import debounce from 'lodash.debounce';
import { createClient } from '@/utils/supabase/client';
import { notifyResumeCreated } from '@/store/useNotificationStore';

export interface ResumeData {
  personalInfo: {
    fullName: string;
    email: string;
    phone: string;
    location: string;
    summary: string;
    website?: string;
    photo?: string;
  };
  experience: {
    id: string;
    company: string;
    role: string;
    dates: string;
    bullets: string[];
  }[];
  education: {
    id: string;
    school: string;
    degree: string;
    year: string;
  }[];
  skills: string[];
  projects: {
    id: string;
    name: string;
    description: string;
    technologies: string[];
    link?: string;
  }[];
  certifications: {
    id: string;
    name: string;
    issuer: string;
    date: string;
    link?: string;
  }[];
  languages: {
    id: string;
    name: string;
    fluency: string;
  }[];
  interests: string[];
  references: {
    id: string;
    name: string;
    position: string;
    company: string;
    contactInfo: string;
  }[];
}

export type OnboardingStatus = 'step_1_edit' | 'step_2_optimize' | 'step_3_cover_letter' | 'completed';
export type ResumeSourceType = 'scratch' | 'imported' | 'duplicated';
export type ResumeSaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

export interface CreateResumeOptions {
  templateId?: string;
  sourceType?: ResumeSourceType;
  sourceFilePath?: string | null;
  sourceFileName?: string | null;
}

export interface UserResume {
  id: string;
  user_id: string;
  title: string;
  content: ResumeData;
  is_public: boolean;
  is_primary?: boolean;
  source_type?: ResumeSourceType;
  source_file_path?: string | null;
  source_file_name?: string | null;
  ats_score?: number | null;
  ats_target_job?: string | null;
  ats_report?: any | null;
  ats_last_scanned_at?: string | null;
  onboarding_status: OnboardingStatus;
  template_id?: string;
  created_at: string;
  updated_at: string;
}

interface ResumeState {
  data: ResumeData;
  templateId: string;
  lastSaved: Date | null;
  saveStatus: ResumeSaveStatus;
  saveError: string | null;
  historyPast: ResumeData[];
  historyFuture: ResumeData[];
  userResumes: UserResume[];
  isLoading: boolean;
  error: string | null;
  currentResumeId: string | null;

  updatePersonalInfo: (info: Partial<ResumeData['personalInfo']>) => void;
  updateExperience: (experience: ResumeData['experience']) => void;
  updateEducation: (education: ResumeData['education']) => void;
  updateSkills: (skills: string[]) => void;
  updateProjects: (projects: ResumeData['projects']) => void;
  updateCertifications: (certifications: ResumeData['certifications']) => void;
  updateLanguages: (languages: ResumeData['languages']) => void;
  updateInterests: (interests: ResumeData['interests']) => void;
  updateReferences: (references: ResumeData['references']) => void;
  setTemplateId: (id: string) => void;
  setResumeData: (data: ResumeData, options?: { recordHistory?: boolean; skipSave?: boolean }) => void;
  hydrateResume: (resumeId: string, data: ResumeData, templateId?: string) => void;
  undo: () => void;
  redo: () => void;
  flushSave: () => Promise<boolean>;

  fetchUserResumes: () => Promise<void>;
  saveToDatabase: (resumeId: string, data: ResumeData) => Promise<boolean>;
  createResume: (title: string, data: ResumeData, options?: CreateResumeOptions) => Promise<string | null>;
  renameResume: (id: string, newTitle: string) => Promise<boolean>;
  setPrimaryResume: (id: string) => Promise<boolean>;
  getResumeLinkedCounts: (id: string) => Promise<{ coverLetters: number; applications: number }>;
  deleteResume: (id: string) => Promise<void>;
  duplicateResume: (id: string, newTitle: string) => Promise<string | null>;
  setCurrentResumeId: (id: string | null) => void;
  updateOnboardingStatus: (resumeId: string, status: OnboardingStatus) => Promise<void>;
  getOnboardingStatus: () => OnboardingStatus;
  reset: () => void;
}

const initialData: ResumeData = {
  personalInfo: {
    fullName: '',
    email: '',
    phone: '',
    location: '',
    summary: '',
    website: '',
    photo: '',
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

export const normalizeResumeData = (data: any): ResumeData => {
  if (!data) return initialData;

  const ensureUniqueId = (id: string | undefined, seenSet: Set<string>) => {
    let finalId = id || Math.random().toString(36).substring(2, 9);
    if (seenSet.has(finalId)) {
      finalId = Math.random().toString(36).substring(2, 9) + Math.random().toString(36).substring(2, 5);
    }
    seenSet.add(finalId);
    return finalId;
  };

  const seenExp = new Set<string>();
  const seenEdu = new Set<string>();
  const seenProj = new Set<string>();
  const seenCert = new Set<string>();
  const seenLang = new Set<string>();
  const seenRef = new Set<string>();

  const rawSkills = Array.isArray(data.skills)
    ? data.skills
    : typeof data.skills === 'string'
    ? data.skills.split(',').map((s: string) => s.trim()).filter(Boolean)
    : [];

  return {
    personalInfo: {
      fullName: data.personalInfo?.fullName || '',
      email: data.personalInfo?.email || '',
      phone: data.personalInfo?.phone || '',
      location: data.personalInfo?.location || '',
      summary: data.personalInfo?.summary || '',
      website: data.personalInfo?.website || '',
      photo: data.personalInfo?.photo || '',
    },
    experience: (data.experience || []).map((exp: any) => ({
      id: ensureUniqueId(exp.id, seenExp),
      company: exp.company || '',
      role: exp.role || '',
      dates: exp.dates || '',
      bullets: Array.isArray(exp.bullets) ? exp.bullets : [],
    })),
    education: (data.education || []).map((edu: any) => ({
      id: ensureUniqueId(edu.id, seenEdu),
      school: edu.school || '',
      degree: edu.degree || '',
      year: edu.year || edu.dates || '',
    })),
    skills: deduplicateStrings(rawSkills),
    projects: (data.projects || []).map((proj: any) => ({
      id: ensureUniqueId(proj.id, seenProj),
      name: proj.name || '',
      description: proj.description || '',
      technologies: deduplicateStrings(
        Array.isArray(proj.technologies)
          ? proj.technologies
          : typeof proj.technologies === 'string'
          ? proj.technologies.split(',').map((t: string) => t.trim()).filter(Boolean)
          : []
      ),
      link: proj.link || proj.url || '',
    })),
    certifications: (data.certifications || []).map((cert: any) => ({
      id: ensureUniqueId(cert.id, seenCert),
      name: cert.name || '',
      issuer: cert.issuer || '',
      date: cert.date || cert.year || '',
      link: cert.link || cert.url || '',
    })),
    languages: (data.languages || []).map((lang: any) => ({
      id: ensureUniqueId(lang.id, seenLang),
      name: lang.name || '',
      fluency: lang.fluency || '',
    })),
    interests: deduplicateStrings(Array.isArray(data.interests) ? data.interests : []),
    references: (data.references || []).map((ref: any) => ({
      id: ensureUniqueId(ref.id, seenRef),
      name: ref.name || '',
      position: ref.position || '',
      company: ref.company || '',
      contactInfo: ref.contactInfo || '',
    })),
  };
};

function getLiveMaxResumes(): number {
  const subState = useSubscriptionStore.getState();
  const tier = subState.getPlanTier();
  if (tier === 'unlimited') return Infinity;

  const limitFromUsage = subState.usage?.limits?.resumes;
  if (limitFromUsage === 'unlimited') return Infinity;
  if (typeof limitFromUsage === 'number' && limitFromUsage > 0) return limitFromUsage;

  return tier === 'pro'
    ? DEFAULT_SYSTEM_QUOTAS.pro_max_resumes
    : DEFAULT_SYSTEM_QUOTAS.free_max_resumes;
}

export const useResumeStore = create<ResumeState>()(
  persist(
    (set, get) => {
      let lastHistoryPushAt = 0;

      const debouncedSave = debounce(async (resumeId: string, data: ResumeData) => {
        const { saveToDatabase } = get();
        await saveToDatabase(resumeId, data);
      }, 2000);

      const applyEdit = (newData: ResumeData, forceSnapshot = false) => {
        const state = get();
        const now = Date.now();
        const shouldSnapshot = forceSnapshot || now - lastHistoryPushAt > 1200;
        const nextPast = shouldSnapshot
          ? pushUndoSnapshot(state.historyPast, state.data)
          : state.historyPast;
        if (shouldSnapshot) lastHistoryPushAt = now;

        set({
          data: newData,
          historyPast: nextPast,
          historyFuture: [],
          saveStatus: state.currentResumeId ? 'dirty' : state.saveStatus,
          saveError: null,
        });
        if (state.currentResumeId) debouncedSave(state.currentResumeId, newData);
      };

      return {
        data: initialData,
        templateId: 'modern',
        lastSaved: null,
        saveStatus: 'idle',
        saveError: null,
        historyPast: [],
        historyFuture: [],
        userResumes: [],
        isLoading: false,
        error: null,
        currentResumeId: null,

        updatePersonalInfo: (info) => {
          const state = get();
          applyEdit({
            ...state.data,
            personalInfo: { ...state.data.personalInfo, ...info },
          });
        },

        updateExperience: (experience) => {
          const state = get();
          applyEdit({ ...state.data, experience });
        },

        updateEducation: (education) => {
          const state = get();
          applyEdit({ ...state.data, education });
        },

        updateSkills: (skills) => {
          const state = get();
          applyEdit({ ...state.data, skills });
        },

        updateProjects: (projects) => {
          const state = get();
          applyEdit({ ...state.data, projects });
        },

        updateCertifications: (certifications) => {
          const state = get();
          applyEdit({ ...state.data, certifications });
        },

        updateLanguages: (languages) => {
          const state = get();
          applyEdit({ ...state.data, languages });
        },

        updateInterests: (interests) => {
          const state = get();
          applyEdit({ ...state.data, interests });
        },

        updateReferences: (references) => {
          const state = get();
          applyEdit({ ...state.data, references });
        },

        setTemplateId: (id) => {
          const state = get();
          set({
            templateId: id,
            saveStatus: state.currentResumeId ? 'dirty' : state.saveStatus,
            saveError: null,
          });
          if (state.currentResumeId) debouncedSave(state.currentResumeId, state.data);
        },

        setResumeData: (data, options) => {
          const normalizedData = normalizeResumeData(data);
          const state = get();
          if (options?.skipSave) {
            set({ data: normalizedData });
            return;
          }
          const shouldRecord = options?.recordHistory !== false;
          if (shouldRecord) {
            applyEdit(normalizedData, true);
          } else {
            set({
              data: normalizedData,
              saveStatus: state.currentResumeId ? 'dirty' : state.saveStatus,
              saveError: null,
            });
            if (state.currentResumeId) debouncedSave(state.currentResumeId, normalizedData);
          }
        },

        hydrateResume: (resumeId, data, templateId) => {
          debouncedSave.cancel();
          const normalizedData = normalizeResumeData(data);
          set({
            currentResumeId: resumeId,
            data: normalizedData,
            templateId: templateId || get().templateId || 'modern',
            historyPast: [],
            historyFuture: [],
            saveStatus: 'saved',
            saveError: null,
            lastSaved: new Date(),
          });
        },

        undo: () => {
          const state = get();
          if (state.historyPast.length === 0) return;
          const previous = state.historyPast[state.historyPast.length - 1];
          const nextPast = state.historyPast.slice(0, -1);
          const nextFuture = pushUndoSnapshot(state.historyFuture, state.data);
          lastHistoryPushAt = 0;
          set({
            data: previous,
            historyPast: nextPast,
            historyFuture: nextFuture,
            saveStatus: state.currentResumeId ? 'dirty' : state.saveStatus,
            saveError: null,
          });
          if (state.currentResumeId) debouncedSave(state.currentResumeId, previous);
        },

        redo: () => {
          const state = get();
          if (state.historyFuture.length === 0) return;
          const next = state.historyFuture[state.historyFuture.length - 1];
          const nextFuture = state.historyFuture.slice(0, -1);
          const nextPast = pushUndoSnapshot(state.historyPast, state.data);
          lastHistoryPushAt = 0;
          set({
            data: next,
            historyPast: nextPast,
            historyFuture: nextFuture,
            saveStatus: state.currentResumeId ? 'dirty' : state.saveStatus,
            saveError: null,
          });
          if (state.currentResumeId) debouncedSave(state.currentResumeId, next);
        },

        flushSave: async () => {
          debouncedSave.cancel();
          const state = get();
          if (!state.currentResumeId) return true;
          if (state.saveStatus !== 'dirty' && state.saveStatus !== 'error') {
            return true;
          }
          return state.saveToDatabase(state.currentResumeId, state.data);
        },

        setCurrentResumeId: (id) => set({ currentResumeId: id }),

        fetchUserResumes: async () => {
          set({ isLoading: true, error: null });
          const supabase = createClient();
          try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('Not authenticated');

            const { data, error } = await supabase
              .from('resumes')
              .select('*')
              .eq('user_id', user.id)
              .order('is_primary', { ascending: false })
              .order('updated_at', { ascending: false });

            if (error) throw error;
            const normalized = (data || []).map((r: any) => ({
              ...r,
              content: normalizeResumeData(r.content),
            })) as UserResume[];
            set({ userResumes: normalized, isLoading: false });
          } catch (err: any) {
            set({ error: err.message, isLoading: false });
          }
        },

        saveToDatabase: async (resumeId, data) => {
          const supabase = createClient();
          set({ saveStatus: 'saving', saveError: null });
          try {
            const payloadSize = new Blob([JSON.stringify(data)]).size;
            console.log(`Syncing resume ${resumeId} (${(payloadSize / 1024).toFixed(2)} KB)`);

            const now = new Date().toISOString();
            const { error } = await supabase
              .from('resumes')
              .update({
                content: data,
                template_id: get().templateId,
                updated_at: now,
              })
              .eq('id', resumeId);

            if (error) {
              console.error('Supabase update error:', error);
              throw error;
            }

            set((state) => ({
              lastSaved: new Date(),
              saveStatus: 'saved',
              saveError: null,
              userResumes: state.userResumes.map((r) =>
                r.id === resumeId
                  ? { ...r, content: data, template_id: get().templateId, updated_at: now }
                  : r
              ),
            }));
            return true;
          } catch (err: any) {
            console.error('CRITICAL: Save operation failed:', err);
            const message =
              err?.name === 'TypeError' && err?.message === 'Failed to fetch'
                ? 'Network error saving resume. Check your connection or try a smaller photo.'
                : err?.message || 'Failed to save changes.';
            set({ saveStatus: 'error', saveError: message });
            return false;
          }
        },

        createResume: async (title, data, options) => {
          set({ isLoading: true, error: null });
          const supabase = createClient();
          try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('Not authenticated');

            const planTier = useSubscriptionStore.getState().getPlanTier();
            const maxResumes = getLiveMaxResumes();
            if (get().userResumes.length >= maxResumes) {
              throw new Error(planTier === 'free' ? 'PLAN_LIMIT_REACHED_PRO' : 'PLAN_LIMIT_REACHED_UNLIMITED');
            }

            const finalTitle = title?.trim() || 'My Professional Resume';
            const normalizedData = normalizeResumeData(data);
            const chosenTemplateId = options?.templateId || get().templateId || 'modern';

            const { data: newResume, error } = await supabase
              .from('resumes')
              .insert({
                user_id: user.id,
                title: finalTitle,
                content: normalizedData,
                template_id: chosenTemplateId,
                onboarding_status: 'step_1_edit',
                source_type: options?.sourceType || 'scratch',
                source_file_path: options?.sourceFilePath || null,
                source_file_name: options?.sourceFileName || null,
              })
              .select()
              .single();

            if (error) {
              const quotaParsed = parseResumeQuotaError(error.message);
              if (quotaParsed.isQuotaError) {
                throw new Error(
                  quotaParsed.tier === 'free' ? 'PLAN_LIMIT_REACHED_PRO' : 'PLAN_LIMIT_REACHED_UNLIMITED'
                );
              }
              throw error;
            }

            set((state) => ({
              currentResumeId: newResume.id,
              templateId: chosenTemplateId,
              data: normalizedData,
              userResumes: [newResume as UserResume, ...state.userResumes],
              isLoading: false,
            }));

            notifyResumeCreated(finalTitle);
            return newResume.id;
          } catch (err: any) {
            set({ error: err.message, isLoading: false });
            return null;
          }
        },

        renameResume: async (id, newTitle) => {
          const trimmed = newTitle.trim();
          if (!trimmed) return false;
          const supabase = createClient();
          const now = new Date().toISOString();
          try {
            const { error } = await supabase
              .from('resumes')
              .update({ title: trimmed, updated_at: now })
              .eq('id', id);

            if (error) throw error;

            set((state) => ({
              userResumes: state.userResumes.map((r) =>
                r.id === id ? { ...r, title: trimmed, updated_at: now } : r
              ),
            }));
            return true;
          } catch (err: any) {
            console.error('Failed to rename resume:', err.message);
            set({ error: err.message });
            return false;
          }
        },

        setPrimaryResume: async (id) => {
          const supabase = createClient();
          try {
            const { data: ok, error } = await supabase.rpc('set_primary_resume', {
              p_resume_id: id,
            });
            if (error || !ok) {
              throw error || new Error('Could not set primary resume');
            }

            set((state) => {
              const updated = state.userResumes.map((r) => ({
                ...r,
                is_primary: r.id === id,
              }));
              updated.sort((a, b) => {
                if (Boolean(b.is_primary) !== Boolean(a.is_primary)) {
                  return b.is_primary ? 1 : -1;
                }
                return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
              });
              return { userResumes: updated };
            });
            return true;
          } catch (err: any) {
            console.error('Failed to set primary resume:', err.message);
            set({ error: err.message });
            return false;
          }
        },

        getResumeLinkedCounts: async (id) => {
          const supabase = createClient();
          const [{ count: clCount }, { count: appCount }] = await Promise.all([
            supabase
              .from('cover_letters')
              .select('id', { count: 'exact', head: true })
              .eq('resume_id', id),
            supabase
              .from('job_applications')
              .select('id', { count: 'exact', head: true })
              .eq('resume_id', id),
          ]);
          return {
            coverLetters: clCount || 0,
            applications: appCount || 0,
          };
        },

        deleteResume: async (id) => {
          const supabase = createClient();
          const targetResume = get().userResumes.find((r) => r.id === id);

          try {
            const { error } = await supabase
              .from('resumes')
              .delete()
              .eq('id', id);

            if (error) throw error;

            // Clean up archived source upload from Storage so files never orphan
            if (targetResume?.source_file_path) {
              supabase.storage
                .from('resumes')
                .remove([targetResume.source_file_path])
                .catch((err) =>
                  console.warn('[Resume Delete] Storage file cleanup skipped:', err?.message)
                );
            }

            // Re-sync local state (and reflect DB trigger's automatic next-primary promotion)
            set((state) => {
              const remaining = state.userResumes.filter((r) => r.id !== id);
              if (targetResume?.is_primary && remaining.length > 0 && !remaining.some((r) => r.is_primary)) {
                remaining[0] = { ...remaining[0], is_primary: true };
              }
              return {
                userResumes: remaining,
                currentResumeId: state.currentResumeId === id ? null : state.currentResumeId,
              };
            });
          } catch (err: any) {
            console.error('Failed to delete resume:', err.message);
            throw err;
          }
        },

        duplicateResume: async (id, newTitle) => {
          set({ isLoading: true, error: null });
          const supabase = createClient();
          try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('Not authenticated');

            const state = get();
            const sourceResume = state.userResumes.find((r) => r.id === id);
            if (!sourceResume) throw new Error('Source resume not found');

            const planTier = useSubscriptionStore.getState().getPlanTier();
            const maxResumes = getLiveMaxResumes();
            if (state.userResumes.length >= maxResumes) {
              throw new Error(planTier === 'free' ? 'PLAN_LIMIT_REACHED_PRO' : 'PLAN_LIMIT_REACHED_UNLIMITED');
            }

            const { data: newResume, error } = await supabase
              .from('resumes')
              .insert({
                user_id: user.id,
                title: newTitle.trim() || `${sourceResume.title} (Copy)`,
                content: sourceResume.content,
                template_id: sourceResume.template_id || 'modern',
                onboarding_status: sourceResume.onboarding_status || 'step_1_edit',
                source_type: 'duplicated',
              })
              .select()
              .single();

            if (error) {
              const quotaParsed = parseResumeQuotaError(error.message);
              if (quotaParsed.isQuotaError) {
                throw new Error(
                  quotaParsed.tier === 'free' ? 'PLAN_LIMIT_REACHED_PRO' : 'PLAN_LIMIT_REACHED_UNLIMITED'
                );
              }
              throw error;
            }

            set((s) => ({
              userResumes: [newResume as UserResume, ...s.userResumes],
              isLoading: false,
            }));
            return newResume.id;
          } catch (err: any) {
            set({ error: err.message, isLoading: false });
            return null;
          }
        },

        updateOnboardingStatus: async (resumeId, status) => {
          const supabase = createClient();
          try {
            const { error } = await supabase
              .from('resumes')
              .update({ onboarding_status: status, updated_at: new Date().toISOString() })
              .eq('id', resumeId);
            if (error) throw error;
            set((state) => ({
              userResumes: state.userResumes.map((r) =>
                r.id === resumeId ? { ...r, onboarding_status: status } : r
              ),
            }));
          } catch (err: any) {
            console.error('Failed to update onboarding status:', err.message);
          }
        },

        getOnboardingStatus: () => {
          const state = get();
          const currentResume = state.userResumes.find((r) => r.id === state.currentResumeId);
          return currentResume?.onboarding_status || 'completed';
        },

        reset: () => {
          debouncedSave.cancel();
          set({
            data: initialData,
            userResumes: [],
            currentResumeId: null,
            lastSaved: null,
            saveStatus: 'idle',
            saveError: null,
            historyPast: [],
            historyFuture: [],
            error: null,
          });
        },
      };
    },
    {
      name: 'resume-storage',
      partialize: (state) => ({
        data: state.data,
        templateId: state.templateId,
        currentResumeId: state.currentResumeId,
      }),
    }
  )
);
