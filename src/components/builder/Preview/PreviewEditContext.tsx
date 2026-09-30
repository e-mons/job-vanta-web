"use client";

import React, { createContext, useContext, useRef, useEffect, useState, useCallback } from 'react';
import { ResumeData, useResumeStore } from '@/store/useResumeStore';

export interface PreviewEditContextType {
  data: ResumeData;
  editable: boolean;
  updatePersonalInfo: (field: keyof ResumeData['personalInfo'], value: string) => void;
  updateExperienceField: (id: string, field: 'company' | 'role' | 'dates', value: string) => void;
  updateExperienceBullet: (id: string, bulletIndex: number, value: string) => void;
  updateEducationField: (id: string, field: 'school' | 'degree' | 'year', value: string) => void;
  updateSkillsString: (skillsStr: string) => void;
  updateSkillItem: (index: number, value: string) => void;
  updateProjectField: (id: string, field: 'name' | 'description' | 'link', value: string) => void;
  updateCertificationField: (id: string, field: 'name' | 'issuer' | 'date', value: string) => void;
  updateLanguageField: (id: string, field: 'name' | 'fluency', value: string) => void;
}

const PreviewEditContext = createContext<PreviewEditContextType | null>(null);

export function usePreviewEdit(): PreviewEditContextType {
  const ctx = useContext(PreviewEditContext);
  if (!ctx) {
    throw new Error('usePreviewEdit must be used within a PreviewEditProvider');
  }
  return ctx;
}

interface ProviderProps {
  children: React.ReactNode;
  initialData: ResumeData;
  editable?: boolean;
  onUpdate?: (data: ResumeData) => void;
  isWebView?: boolean;
}

export function PreviewEditProvider({
  children,
  initialData,
  editable = true,
  onUpdate,
  isWebView = false,
}: ProviderProps) {
  const [data, setData] = useState<ResumeData>(initialData);
  const dataRef = useRef<ResumeData>(initialData);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  const pendingBroadcastRef = useRef<ResumeData | null>(null);
  const isBroadcastingRef = useRef(false);

  // Sync when prop changes from outside (e.g. form inputs)
  useEffect(() => {
    setData(initialData);
    dataRef.current = initialData;
  }, [initialData]);

  // Listen for real-time mobile WebView sync messages
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      try {
        const payload = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (payload?.type === 'SYNC_RESUME_DATA' && payload.data) {
          dataRef.current = payload.data;
          setData(payload.data);
        }
      } catch {}
    };

    window.addEventListener('message', handleMessage);
    // iOS / Android WebView
    document.addEventListener('message', handleMessage as any);

    // Notify React Native that preview is mounted and ready for synchronization
    if (typeof window !== 'undefined' && (window as any).ReactNativeWebView) {
      (window as any).ReactNativeWebView.postMessage(
        JSON.stringify({ type: 'PREVIEW_READY' })
      );
    }

    return () => {
      window.removeEventListener('message', handleMessage);
      document.removeEventListener('message', handleMessage as any);
    };
  }, []);

  const broadcastUpdate = useCallback((updated: ResumeData) => {
    pendingBroadcastRef.current = updated;
    if (!isBroadcastingRef.current) {
      isBroadcastingRef.current = true;
      // Schedule external synchronization outside of the current React render cycle
      queueMicrotask(() => {
        isBroadcastingRef.current = false;
        const dataToBroadcast = pendingBroadcastRef.current;
        if (!dataToBroadcast) return;
        pendingBroadcastRef.current = null;

        // 1. Notify direct callback if supplied
        if (onUpdateRef.current) {
          onUpdateRef.current(dataToBroadcast);
        } else {
          // 2. Sync to Web Zustand store if active on web builder
          try {
            const store = useResumeStore.getState();
            if (store?.setResumeData) {
              store.setResumeData(dataToBroadcast);
            }
          } catch {}
        }

        // 3. Post to Mobile React Native WebView if running inside mobile
        if (typeof window !== 'undefined' && (window as any).ReactNativeWebView) {
          (window as any).ReactNativeWebView.postMessage(
            JSON.stringify({
              type: 'RESUME_CONTENT_CHANGE',
              data: dataToBroadcast,
            })
          );
        }

        // 4. Also post to parent iframe if embedded
        if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
          try {
            window.parent.postMessage(
              JSON.stringify({
                type: 'RESUME_CONTENT_CHANGE',
                data: dataToBroadcast,
              }),
              '*'
            );
          } catch {}
        }
      });
    }
  }, []);

  const updateData = useCallback(
    (updater: (prev: ResumeData) => ResumeData) => {
      const next = updater(dataRef.current);
      dataRef.current = next;
      setData(next);
      broadcastUpdate(next);
    },
    [broadcastUpdate]
  );

  const updatePersonalInfo = useCallback(
    (field: keyof ResumeData['personalInfo'], value: string) => {
      updateData((prev) => ({
        ...prev,
        personalInfo: {
          ...prev.personalInfo,
          [field]: value,
        },
      }));
    },
    [updateData]
  );

  const updateExperienceField = useCallback(
    (id: string, field: 'company' | 'role' | 'dates', value: string) => {
      updateData((prev) => ({
        ...prev,
        experience: (prev.experience || []).map((exp) =>
          exp.id === id ? { ...exp, [field]: value } : exp
        ),
      }));
    },
    [updateData]
  );

  const updateExperienceBullet = useCallback(
    (id: string, bulletIndex: number, value: string) => {
      updateData((prev) => ({
        ...prev,
        experience: (prev.experience || []).map((exp) => {
          if (exp.id !== id) return exp;
          const newBullets = [...(exp.bullets || [])];
          newBullets[bulletIndex] = value;
          return { ...exp, bullets: newBullets };
        }),
      }));
    },
    [updateData]
  );

  const updateEducationField = useCallback(
    (id: string, field: 'school' | 'degree' | 'year', value: string) => {
      updateData((prev) => ({
        ...prev,
        education: (prev.education || []).map((edu) =>
          edu.id === id ? { ...edu, [field]: value } : edu
        ),
      }));
    },
    [updateData]
  );

  const updateSkillsString = useCallback(
    (skillsStr: string) => {
      updateData((prev) => {
        const newSkills = skillsStr
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        return {
          ...prev,
          skills: newSkills,
        };
      });
    },
    [updateData]
  );

  const updateSkillItem = useCallback(
    (index: number, value: string) => {
      updateData((prev) => {
        const newSkills = [...(prev.skills || [])];
        newSkills[index] = value;
        return {
          ...prev,
          skills: newSkills,
        };
      });
    },
    [updateData]
  );

  const updateProjectField = useCallback(
    (id: string, field: 'name' | 'description' | 'link', value: string) => {
      updateData((prev) => ({
        ...prev,
        projects: (prev.projects || []).map((p) =>
          p.id === id ? { ...p, [field]: value } : p
        ),
      }));
    },
    [updateData]
  );

  const updateCertificationField = useCallback(
    (id: string, field: 'name' | 'issuer' | 'date', value: string) => {
      updateData((prev) => ({
        ...prev,
        certifications: (prev.certifications || []).map((c) =>
          c.id === id ? { ...c, [field]: value } : c
        ),
      }));
    },
    [updateData]
  );

  const updateLanguageField = useCallback(
    (id: string, field: 'name' | 'fluency', value: string) => {
      updateData((prev) => ({
        ...prev,
        languages: (prev.languages || []).map((l) =>
          l.id === id ? { ...l, [field]: value } : l
        ),
      }));
    },
    [updateData]
  );

  const value = {
    data,
    editable,
    updatePersonalInfo,
    updateExperienceField,
    updateExperienceBullet,
    updateEducationField,
    updateSkillsString,
    updateSkillItem,
    updateProjectField,
    updateCertificationField,
    updateLanguageField,
  };

  return (
    <PreviewEditContext.Provider value={value}>
      {children}
    </PreviewEditContext.Provider>
  );
}

// ---------------------------------------------------------
// Specialized Inline Editable UI Components
// ---------------------------------------------------------

interface EditableTextProps {
  value?: string;
  placeholder?: string;
  className?: string;
  multiline?: boolean;
  onSave: (val: string) => void;
  as?: React.ElementType;
  style?: React.CSSProperties;
  title?: string;
  editable?: boolean;
}

// ---------------------------------------------------------
// Helpers for Robust Caret & Selection Preservation
// ---------------------------------------------------------

export const EditableText: React.FC<EditableTextProps> = ({
  value = '',
  placeholder = 'Click to edit...',
  className = '',
  multiline = false,
  onSave,
  as: Component = 'span',
  style,
  title = 'Click to edit directly',
  editable = true,
}) => {
  const ref = useRef<HTMLElement>(null);
  const isFocusedRef = useRef(false);

  // Sync external changes into DOM ONLY when NOT actively focused
  useEffect(() => {
    if (!ref.current) return;
    if (!isFocusedRef.current) {
      const targetText = value || '';
      const expectedText = targetText || (!editable ? '' : placeholder);
      if (ref.current.innerText !== expectedText) {
        ref.current.innerText = expectedText;
      }
    }
  }, [value, editable, placeholder]);

  if (!editable) {
    if (!value) return null;
    return (
      <Component className={className} style={style}>
        {value}
      </Component>
    );
  }

  const isEmpty = !value || value.trim() === '';

  const handleInput = () => {
    if (!ref.current) return;
    const current = ref.current.innerText;
    onSave(current);
  };

  const handleBlur = () => {
    isFocusedRef.current = false;
    if (!ref.current) return;
    const current = ref.current.innerText.trim();
    if (!current) {
      ref.current.innerText = placeholder;
      onSave('');
    } else {
      onSave(current);
    }
  };

  const handleFocus = () => {
    isFocusedRef.current = true;
    if (ref.current && isEmpty) {
      ref.current.innerText = '';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!multiline && e.key === 'Enter') {
      e.preventDefault();
      ref.current?.blur();
    }
  };

  return (
    <Component
      ref={ref}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      onFocus={handleFocus}
      onBlur={handleBlur}
      onInput={handleInput}
      onKeyDown={handleKeyDown}
      title={title}
      className={`editable-preview-field ${className} outline-none transition-all duration-150 rounded-[2px] ${
        isEmpty ? 'opacity-40 italic' : ''
      }`}
      style={{
        cursor: 'text',
        minWidth: '1ch',
        ...style,
      }}
      data-placeholder={placeholder}
    />
  );
};

export function EditablePersonal({
  field,
  as,
  className,
  placeholder,
  multiline,
  style,
}: {
  field: keyof ResumeData['personalInfo'];
  as?: React.ElementType;
  className?: string;
  placeholder?: string;
  multiline?: boolean;
  style?: React.CSSProperties;
}) {
  const { data, editable, updatePersonalInfo } = usePreviewEdit();
  const value = data.personalInfo[field] || '';

  if (!editable && !value) return null;

  return (
    <EditableText
      as={as}
      className={className}
      value={value}
      placeholder={placeholder}
      multiline={multiline}
      editable={editable}
      style={style}
      onSave={(val) => updatePersonalInfo(field, val)}
    />
  );
}

export function EditableExperience({
  expId,
  field,
  as,
  className,
  placeholder,
  multiline,
  style,
}: {
  expId: string;
  field: 'company' | 'role' | 'dates';
  as?: React.ElementType;
  className?: string;
  placeholder?: string;
  multiline?: boolean;
  style?: React.CSSProperties;
}) {
  const { data, editable, updateExperienceField } = usePreviewEdit();
  const exp = (data.experience || []).find((e) => e.id === expId);
  const value = exp ? exp[field] || '' : '';

  if (!editable && !value) return null;

  return (
    <EditableText
      as={as}
      className={className}
      value={value}
      placeholder={placeholder}
      multiline={multiline}
      editable={editable}
      style={style}
      onSave={(val) => updateExperienceField(expId, field, val)}
    />
  );
}

export function EditableBullet({
  expId,
  index,
  as,
  className,
  placeholder = 'Describe your key achievement...',
  style,
}: {
  expId: string;
  index: number;
  as?: React.ElementType;
  className?: string;
  placeholder?: string;
  style?: React.CSSProperties;
}) {
  const { data, editable, updateExperienceBullet } = usePreviewEdit();
  const exp = (data.experience || []).find((e) => e.id === expId);
  const value = exp && exp.bullets ? exp.bullets[index] || '' : '';

  if (!editable && !value) return null;

  return (
    <EditableText
      as={as}
      className={className}
      value={value}
      placeholder={placeholder}
      multiline={true}
      editable={editable}
      style={style}
      onSave={(val) => updateExperienceBullet(expId, index, val)}
    />
  );
}

export function EditableEducation({
  eduId,
  field,
  as,
  className,
  placeholder,
  style,
}: {
  eduId: string;
  field: 'school' | 'degree' | 'year';
  as?: React.ElementType;
  className?: string;
  placeholder?: string;
  style?: React.CSSProperties;
}) {
  const { data, editable, updateEducationField } = usePreviewEdit();
  const edu = (data.education || []).find((e) => e.id === eduId);
  const value = edu ? edu[field] || '' : '';

  if (!editable && !value) return null;

  return (
    <EditableText
      as={as}
      className={className}
      value={value}
      placeholder={placeholder}
      editable={editable}
      style={style}
      onSave={(val) => updateEducationField(eduId, field, val)}
    />
  );
}

export function EditableSkills({
  as,
  className,
  placeholder = 'Add skills (comma separated)...',
  style,
}: {
  as?: React.ElementType;
  className?: string;
  placeholder?: string;
  style?: React.CSSProperties;
}) {
  const { data, editable, updateSkillsString } = usePreviewEdit();
  const value = (data.skills || []).join(', ');

  if (!editable && !value) return null;

  return (
    <EditableText
      as={as}
      className={className}
      value={value}
      placeholder={placeholder}
      multiline={true}
      editable={editable}
      style={style}
      onSave={(val) => updateSkillsString(val)}
    />
  );
}

export function EditableSkillItem({
  index,
  as,
  className,
  placeholder = 'Skill',
  style,
}: {
  index: number;
  as?: React.ElementType;
  className?: string;
  placeholder?: string;
  style?: React.CSSProperties;
}) {
  const { data, editable, updateSkillItem } = usePreviewEdit();
  const value = (data.skills || [])[index] || '';

  if (!editable && !value) return null;

  return (
    <EditableText
      as={as}
      className={className}
      value={value}
      placeholder={placeholder}
      editable={editable}
      style={style}
      onSave={(val) => updateSkillItem(index, val)}
    />
  );
}

export function EditableProject({
  projId,
  field,
  as,
  className,
  placeholder,
  multiline,
  style,
}: {
  projId: string;
  field: 'name' | 'description' | 'link';
  as?: React.ElementType;
  className?: string;
  placeholder?: string;
  multiline?: boolean;
  style?: React.CSSProperties;
}) {
  const { data, editable, updateProjectField } = usePreviewEdit();
  const proj = (data.projects || []).find((p) => p.id === projId);
  const value = proj ? proj[field] || '' : '';

  if (!editable && !value) return null;

  return (
    <EditableText
      as={as}
      className={className}
      value={value}
      placeholder={placeholder}
      multiline={multiline}
      editable={editable}
      style={style}
      onSave={(val) => updateProjectField(projId, field, val)}
    />
  );
}

export function EditableCertification({
  certId,
  field,
  as,
  className,
  placeholder,
  style,
}: {
  certId: string;
  field: 'name' | 'issuer' | 'date';
  as?: React.ElementType;
  className?: string;
  placeholder?: string;
  style?: React.CSSProperties;
}) {
  const { data, editable, updateCertificationField } = usePreviewEdit();
  const cert = (data.certifications || []).find((c) => c.id === certId);
  const value = cert ? cert[field] || '' : '';

  if (!editable && !value) return null;

  return (
    <EditableText
      as={as}
      className={className}
      value={value}
      placeholder={placeholder}
      editable={editable}
      style={style}
      onSave={(val) => updateCertificationField(certId, field, val)}
    />
  );
}

export function EditableLanguage({
  langId,
  field,
  as,
  className,
  placeholder,
  style,
}: {
  langId: string;
  field: 'name' | 'fluency';
  as?: React.ElementType;
  className?: string;
  placeholder?: string;
  style?: React.CSSProperties;
}) {
  const { data, editable, updateLanguageField } = usePreviewEdit();
  const lang = (data.languages || []).find((l) => l.id === langId);
  const value = lang ? lang[field] || '' : '';

  if (!editable && !value) return null;

  return (
    <EditableText
      as={as}
      className={className}
      value={value}
      placeholder={placeholder}
      editable={editable}
      style={style}
      onSave={(val) => updateLanguageField(langId, field, val)}
    />
  );
}
