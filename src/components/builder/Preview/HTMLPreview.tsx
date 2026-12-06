"use client";

import React, { useState, useEffect, useRef } from 'react';
import { ResumeData, useResumeStore } from '@/store/useResumeStore';
import { Mail, Phone, MapPin, Globe, Award, GraduationCap, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import {
  PreviewEditProvider,
  usePreviewEdit,
  EditablePersonal,
  EditableExperience,
  EditableBullet,
  EditableEducation,
  EditableSkills,
  EditableSkillItem,
  EditableProject,
  EditableCertification,
  EditableLanguage,
} from './PreviewEditContext';

interface HTMLPreviewProps {
  data: ResumeData;
  templateId?: string;
  scale?: number;
  autoScale?: boolean;
  editable?: boolean;
  onUpdate?: (updatedData: ResumeData) => void;
  isWebView?: boolean;
}

export default function HTMLPreview({
  data,
  templateId = 'modern',
  scale = 1,
  autoScale = false,
  editable = false,
  onUpdate,
  isWebView = false,
}: HTMLPreviewProps) {
  return (
    <PreviewEditProvider
      initialData={data}
      editable={editable}
      onUpdate={onUpdate}
      isWebView={isWebView}
    >
      <PreviewInner
        templateId={templateId}
        scale={scale}
        autoScale={autoScale}
        editable={editable}
      />
    </PreviewEditProvider>
  );
}

function PreviewInner({
  templateId,
  scale,
  autoScale,
  editable,
}: {
  templateId: string;
  scale: number;
  autoScale: boolean;
  editable: boolean;
}) {
  const { data } = usePreviewEdit();
  const [dynamicScale, setDynamicScale] = useState(scale);
  const [contentHeight, setContentHeight] = useState(1123); // Default A4 height (297mm @ 96dpi)
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const adjustScale = () => {
      const width = window.innerWidth;
      const newScale = autoScale ? width / 794 : scale;
      setDynamicScale(newScale);

      if (containerRef.current) {
        setContentHeight(containerRef.current.scrollHeight);
      }
    };

    adjustScale();

    window.addEventListener('resize', adjustScale);
    return () => {
      window.removeEventListener('resize', adjustScale);
    };
  }, [autoScale, scale, templateId]);

  useEffect(() => {
    if (!containerRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target) {
          setContentHeight(entry.target.scrollHeight);
        }
      }
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  const renderTemplate = () => {
    switch (templateId) {
      case 'modern':
        return <ModernTemplate data={data} />;
      case 'executive':
        return <ExecutiveTemplate data={data} />;
      case 'creative':
        return <CreativeTemplate data={data} />;
      case 'minimalist':
        return <MinimalistTemplate data={data} />;
      case 'corporate':
        return <CorporateTemplate data={data} />;
      case 'techpro':
        return <TechProTemplate data={data} />;
      case 'elegant':
        return <ElegantTemplate data={data} />;
      case 'bold':
        return <BoldTemplate data={data} />;
      case 'clean':
        return <CleanTemplate data={data} />;
      case 'professional_dark':
        return <ProfessionalDarkTemplate data={data} />;
      default:
        return <ModernTemplate data={data} />;
    }
  };

  return (
    <div
      className="overflow-hidden relative"
      style={{
        width: autoScale ? '100%' : 'auto',
        height: autoScale ? `${contentHeight * dynamicScale}px` : 'auto',
      }}
    >
      <style dangerouslySetInnerHTML={{
        __html: `
          .editable-preview-field {
            transition: background-color 0.15s ease, outline 0.15s ease;
          }
          .editable-preview-field:hover {
            outline: 1.5px dashed #3b82f6 !important;
            background-color: rgba(59, 130, 246, 0.08) !important;
            border-radius: 2px !important;
          }
          .editable-preview-field:focus {
            outline: 2px solid #2563eb !important;
            background-color: rgba(59, 130, 246, 0.14) !important;
            box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15) !important;
            border-radius: 3px !important;
          }
          @media print {
            .editable-preview-field:hover,
            .editable-preview-field:focus {
              outline: none !important;
              background-color: transparent !important;
              box-shadow: none !important;
            }
          }
        `
      }} />

      <div
        ref={containerRef}
        className="bg-white shadow-2xl origin-top-left transition-transform duration-300 ease-out overflow-hidden"
        style={{
          width: '210mm',
          minHeight: '297mm',
          transform: `scale(${dynamicScale})`,
          flexShrink: 0,
        }}
      >
        <div key={templateId} className="w-full h-full animate-in fade-in zoom-in-[0.99] duration-300">
          {renderTemplate()}
          {((data.interests && data.interests.filter(Boolean).length > 0) ||
            (data.references && data.references.filter((r) => r.name?.trim()).length > 0)) && (
            <div className="px-10 pb-8 pt-2 border-t border-slate-100 space-y-4 bg-white text-slate-700">
              {data.interests && data.interests.filter(Boolean).length > 0 && (
                <div>
                  <h4 className="text-[11px] font-black uppercase tracking-widest text-slate-400 mb-1.5">
                    Interests
                  </h4>
                  <p className="text-xs font-medium text-slate-600 leading-relaxed">
                    {data.interests.filter(Boolean).join('  •  ')}
                  </p>
                </div>
              )}
              {data.references && data.references.filter((r) => r.name?.trim()).length > 0 && (
                <div>
                  <h4 className="text-[11px] font-black uppercase tracking-widest text-slate-400 mb-2">
                    References
                  </h4>
                  <div className="grid grid-cols-2 gap-3">
                    {data.references
                      .filter((r) => r.name?.trim())
                      .map((ref) => (
                        <div key={ref.id} className="text-xs">
                          <div className="font-bold text-slate-900">{ref.name}</div>
                          {(ref.position || ref.company) && (
                            <div className="text-slate-600 font-medium">
                              {[ref.position, ref.company].filter(Boolean).join(' — ')}
                            </div>
                          )}
                          {ref.contactInfo && (
                            <div className="text-slate-400 text-[11px]">{ref.contactInfo}</div>
                          )}
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const PhotoUploadWrapper = ({ children }: { children: React.ReactNode }) => {
  const { updatePersonalInfo } = usePreviewEdit();

  return (
    <label
      className="relative group cursor-pointer block w-full h-full"
      onClick={(e) => {
        if (typeof window !== 'undefined' && (window as any).ReactNativeWebView) {
          e.preventDefault();
          (window as any).ReactNativeWebView.postMessage(JSON.stringify({ type: 'UPLOAD_PHOTO' }));
        }
      }}
    >
      {children}
      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center transition-opacity rounded-full z-10 backdrop-blur-sm">
        <span className="text-white text-[10px] font-bold uppercase tracking-wider text-center px-2">Change<br/>Photo</span>
      </div>
      <input
        type="file"
        accept="image/png, image/jpeg, image/jpg, image/webp"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;

          try {
            const { compressProfileImage } = await import('@/utils/imageCompressor');
            const dataUrl = await compressProfileImage(file);
            updatePersonalInfo('photo', dataUrl);
          } catch {
            toast.error("Could not load image. Please try a different file.");
          }
        }}
      />
    </label>
  );
};

// 1. MODERN TEMPLATE
const ModernTemplate = ({ data }: { data: ResumeData }) => (
  <div className="flex min-h-[297mm] bg-white font-sans text-slate-800">
    <aside className="w-[70mm] bg-[#c1daeb] p-8 space-y-8">
      <div className="flex justify-center mb-6">
        <div className="w-40 h-40 rounded-full bg-slate-300 overflow-hidden flex items-center justify-center border-4 border-white shadow-lg relative">
          <PhotoUploadWrapper>
            {data.personalInfo.photo ? (
              <img src={data.personalInfo.photo} alt="Profile" className="w-full h-full object-cover" />
            ) : (
              <span className="text-slate-400 font-bold text-lg flex items-center justify-center h-full w-full">PHOTO</span>
            )}
          </PhotoUploadWrapper>
        </div>
      </div>
      <section>
        <h2 className="text-base font-bold text-[#1f375b] uppercase tracking-widest mb-4 border-b border-[#1f375b]/20 pb-1">Contact Info</h2>
        <div className="space-y-3 text-sm text-slate-800 font-medium">
          <div className="flex items-center gap-2"><Mail className="w-4 h-4 shrink-0 text-[#1f375b]" /> <EditablePersonal field="email" placeholder="your.email@example.com" /></div>
          <div className="flex items-center gap-2"><Phone className="w-4 h-4 shrink-0 text-[#1f375b]" /> <EditablePersonal field="phone" placeholder="+1 (555) 000-0000" /></div>
          <div className="flex items-center gap-2"><Globe className="w-4 h-4 shrink-0 text-[#1f375b]" /> <EditablePersonal field="website" placeholder="portfolio or linkedin" /></div>
          <div className="flex items-start gap-2"><MapPin className="w-4 h-4 shrink-0 mt-0.5 text-[#1f375b]" /> <EditablePersonal field="location" placeholder="City, Country" /></div>
        </div>
      </section>
      <section>
        <h2 className="text-base font-bold text-[#1f375b] uppercase tracking-widest mb-4 border-b border-[#1f375b]/20 pb-1">Skills</h2>
        <div className="text-sm font-bold text-slate-800 mb-1">Technical Skills:</div>
        <EditableSkills as="p" className="text-sm text-slate-700 leading-relaxed mb-4" placeholder="Click to add skills (comma separated)..." />
      </section>
    </aside>
    <main className="flex-1 p-10 pt-16">
      <header className="mb-10">
        <EditablePersonal field="fullName" as="h1" className="text-5xl font-black text-slate-700 uppercase tracking-wide leading-tight mb-2" placeholder="YOUR NAME" />
      </header>
      <div className="space-y-8">
        <section>
          <h2 className="text-xl font-bold text-[#1f375b] uppercase tracking-widest border-b-2 border-[#1f375b] pb-2 mb-4">Professional Summary</h2>
          <EditablePersonal field="summary" as="p" multiline className="text-sm text-slate-700 leading-relaxed font-medium" placeholder="Click to add professional summary..." />
        </section>
        {data.experience.length > 0 && (
          <section>
            <h2 className="text-xl font-bold text-[#1f375b] uppercase tracking-widest border-b-2 border-[#1f375b] pb-2 mb-6">Professional Experience</h2>
            <div className="space-y-6">
              {data.experience.map((exp) => (
                <div key={exp.id}>
                  <div className="flex justify-between items-baseline mb-1">
                    <EditableExperience expId={exp.id} field="company" as="h3" className="text-base font-bold text-slate-900 uppercase" placeholder="Company Name" />
                    <EditableExperience expId={exp.id} field="dates" as="span" className="text-sm font-bold text-slate-600 italic" placeholder="Dates" />
                  </div>
                  <EditableExperience expId={exp.id} field="role" as="div" className="text-sm font-bold text-slate-700 italic mb-2" placeholder="Job Title" />
                  <ul className="list-disc ml-5 space-y-1">
                    {exp.bullets.map((b, i) => (
                      <li key={i} className="text-sm text-slate-700">
                        <EditableBullet expId={exp.id} index={i} as="span" placeholder="Key achievement or duty..." />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}
        {data.education.length > 0 && (
          <section>
            <h2 className="text-xl font-bold text-[#1f375b] uppercase tracking-widest border-b-2 border-[#1f375b] pb-2 mb-6">Education</h2>
            <div className="space-y-4">
              {data.education.map((edu) => (
                <div key={edu.id}>
                  <EditableEducation eduId={edu.id} field="school" as="h3" className="text-base font-bold text-slate-900" placeholder="School Name" />
                  <div className="text-sm text-slate-700 flex items-center gap-1.5">
                    <EditableEducation eduId={edu.id} field="degree" as="span" placeholder="Degree" />
                    <span>|</span>
                    <EditableEducation eduId={edu.id} field="year" as="span" placeholder="Year" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
        {data.projects && data.projects.length > 0 && (
          <section>
            <h2 className="text-xl font-bold text-[#1f375b] uppercase tracking-widest border-b-2 border-[#1f375b] pb-2 mb-6">Key Projects</h2>
            <div className="space-y-4">
              {data.projects.map((proj) => (
                <div key={proj.id}>
                  <div className="flex justify-between items-baseline mb-1">
                    <EditableProject projId={proj.id} field="name" as="h3" className="text-base font-bold text-slate-900" placeholder="Project Name" />
                    <EditableProject projId={proj.id} field="link" as="span" className="text-xs text-blue-600 truncate max-w-[200px]" placeholder="Project URL" />
                  </div>
                  <EditableProject projId={proj.id} field="description" as="p" multiline className="text-sm text-slate-700 leading-relaxed mb-1" placeholder="Project description..." />
                </div>
              ))}
            </div>
          </section>
        )}
        {data.certifications && data.certifications.length > 0 && (
          <section>
            <h2 className="text-xl font-bold text-[#1f375b] uppercase tracking-widest border-b-2 border-[#1f375b] pb-2 mb-6 flex items-center gap-2">
              <Award className="w-5 h-5 text-[#1f375b]" /> Certifications
            </h2>
            <div className="space-y-3">
              {data.certifications.map((cert) => (
                <div key={cert.id} className="flex justify-between items-start border-l-2 border-[#1f375b]/30 pl-3">
                  <div>
                    <EditableCertification certId={cert.id} field="name" as="h4" className="text-sm font-bold text-slate-900" placeholder="Certificate" />
                    <EditableCertification certId={cert.id} field="issuer" as="div" className="text-xs text-slate-600" placeholder="Issuer" />
                  </div>
                  <EditableCertification certId={cert.id} field="date" as="span" className="text-sm text-slate-600" placeholder="Date" />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  </div>
);

// 2. EXECUTIVE TEMPLATE
const ExecutiveTemplate = ({ data }: { data: ResumeData }) => (
  <div className="p-[20mm] text-slate-900 font-serif leading-relaxed bg-[#fbfbf9] min-h-[297mm]">
    <header className="text-center mb-8">
      <EditablePersonal field="fullName" as="h1" className="text-5xl font-black text-[#0f2847] uppercase tracking-wide mb-4" placeholder="YOUR NAME" />
      <div className="flex justify-center items-center flex-wrap gap-2 text-sm font-bold text-slate-800 mb-6">
        <EditablePersonal field="location" placeholder="Location" />
        <span>|</span>
        <EditablePersonal field="phone" placeholder="Phone" />
        <span>|</span>
        <EditablePersonal field="email" placeholder="Email" />
      </div>
      <div className="h-1 bg-[#c6a365]" />
    </header>
    <div className="space-y-8">
      <section>
        <div className="flex items-center gap-4 mb-4">
          <h2 className="text-xl font-bold text-[#0f2847] uppercase tracking-widest">Executive Summary</h2>
          <div className="w-10 h-1.5 bg-[#4c72a8]" />
        </div>
        <EditablePersonal field="summary" as="p" multiline className="text-sm text-slate-800 leading-relaxed font-medium text-justify" placeholder="Executive summary highlighting career highlights and leadership..." />
      </section>
      {data.experience.length > 0 && (
        <section>
          <h2 className="text-xl font-bold text-[#0f2847] uppercase tracking-widest border-b border-[#c6a365] pb-1 mb-6">Professional Experience</h2>
          <div className="space-y-6">
            {data.experience.map(exp => (
              <div key={exp.id}>
                <div className="text-base font-bold text-slate-900 uppercase tracking-wide mb-2 flex items-center gap-1.5 flex-wrap">
                  <EditableExperience expId={exp.id} field="role" as="span" placeholder="Role" />
                  <span>|</span>
                  <EditableExperience expId={exp.id} field="company" as="span" placeholder="Company" />
                  <span>|</span>
                  <EditableExperience expId={exp.id} field="dates" as="span" placeholder="Dates" />
                </div>
                <ul className="space-y-1.5 pl-4">
                  {exp.bullets.map((b, i) => (
                    <li key={i} className="text-sm text-slate-800 flex gap-3">
                      <span className="text-[#c6a365] mt-1.5 shrink-0 w-1.5 h-1.5 rounded-full bg-[#c6a365]" />
                      <EditableBullet expId={exp.id} index={i} as="span" className="font-medium flex-1" placeholder="Key achievement or executive milestone..." />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
      {data.education.length > 0 && (
        <section>
          <h2 className="text-xl font-bold text-[#0f2847] uppercase tracking-widest border-b border-[#c6a365] pb-1 mb-4">Education</h2>
          <ul className="space-y-1.5 pl-4">
            {data.education.map((edu, i) => (
              <li key={i} className="text-sm text-slate-800 flex gap-3">
                <span className="text-[#c6a365] mt-1.5 shrink-0 w-1.5 h-1.5 rounded-full bg-[#c6a365]" />
                <span className="font-bold flex items-center gap-1.5 flex-wrap">
                  <EditableEducation eduId={edu.id} field="degree" as="span" placeholder="Degree" />
                  <span>|</span>
                  <EditableEducation eduId={edu.id} field="school" as="span" placeholder="School" />
                  <span>|</span>
                  <EditableEducation eduId={edu.id} field="year" as="span" placeholder="Year" />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.projects && data.projects.length > 0 && (
        <section>
          <h2 className="text-xl font-bold text-[#0f2847] uppercase tracking-widest border-b border-[#c6a365] pb-1 mb-4">Key Projects</h2>
          <div className="space-y-4 pl-4">
            {data.projects.map((proj) => (
              <div key={proj.id}>
                <EditableProject projId={proj.id} field="name" as="div" className="text-base font-bold text-slate-900" placeholder="Project Name" />
                <EditableProject projId={proj.id} field="description" as="p" multiline className="text-sm text-slate-800 font-medium leading-relaxed mb-1" placeholder="Project overview..." />
              </div>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2 className="text-xl font-bold text-[#0f2847] uppercase tracking-widest border-b border-[#c6a365] pb-1 mb-4">Core Competencies</h2>
        <EditableSkills as="p" className="text-sm text-slate-800 font-medium leading-relaxed" placeholder="List competencies (comma separated)..." />
      </section>
    </div>
  </div>
);

// 3. CREATIVE TEMPLATE
const CreativeTemplate = ({ data }: { data: ResumeData }) => (
  <div className="flex min-h-[297mm] bg-white font-sans text-slate-800">
    <aside className="w-[75mm] bg-[#00427a] text-white p-8 space-y-8 pb-[50mm]">
      <div className="flex justify-center mb-4">
        <div className="w-32 h-32 rounded-full overflow-hidden border-4 border-white bg-slate-300 relative">
          <PhotoUploadWrapper>
            {data.personalInfo.photo ? (
              <img src={data.personalInfo.photo} alt="Profile" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-slate-500 font-bold">PHOTO</div>
            )}
          </PhotoUploadWrapper>
        </div>
      </div>
      <div className="text-center">
        <EditablePersonal field="fullName" as="h1" className="text-3xl font-black uppercase tracking-widest mb-1" placeholder="YOUR NAME" />
      </div>
      <div className="space-y-3 text-xs text-blue-100 font-medium">
        <div className="flex items-center gap-3"><Phone className="w-4 h-4 shrink-0" /> <EditablePersonal field="phone" placeholder="Phone" /></div>
        <div className="flex items-center gap-3"><Mail className="w-4 h-4 shrink-0" /> <EditablePersonal field="email" placeholder="Email" /></div>
        <div className="flex items-start gap-3"><MapPin className="w-4 h-4 shrink-0 mt-0.5" /> <EditablePersonal field="location" placeholder="Location" /></div>
      </div>
      <section>
        <div className="bg-[#003366] -mx-8 px-8 py-3 mb-4"><h2 className="text-lg font-bold uppercase tracking-widest">About Me</h2></div>
        <EditablePersonal field="summary" as="p" multiline className="text-xs text-blue-100 leading-relaxed text-justify" placeholder="Write a creative introduction..." />
      </section>
      {data.skills.length > 0 && (
        <section>
          <div className="bg-[#003366] -mx-8 px-8 py-3 mb-4 mt-8"><h2 className="text-lg font-bold uppercase tracking-widest">Skills</h2></div>
          <div className="space-y-4">
            {data.skills.slice(0, 7).map((skill, i) => (
              <div key={i}>
                <div className="flex justify-between text-xs mb-1">
                  <EditableSkillItem index={i} as="span" placeholder="Skill" />
                  <span>{95 - (i * 5)}%</span>
                </div>
                <div className="h-1.5 w-full bg-[#003366] rounded-full overflow-hidden"><div className="h-full bg-[#41a2e1]" style={{ width: `${95 - (i * 5)}%` }} /></div>
              </div>
            ))}
          </div>
        </section>
      )}
    </aside>
    <main className="flex-1 p-10 space-y-10 relative">
      {data.experience.length > 0 && (
        <section>
          <h2 className="text-xl font-bold text-[#00427a] uppercase tracking-widest border-b border-[#00427a] pb-2 mb-6">Professional Experience</h2>
          <div className="relative border-l-2 border-[#00427a] ml-3 pl-6 space-y-8">
            {data.experience.map(exp => (
              <div key={exp.id} className="relative">
                <div className="absolute w-4 h-4 bg-[#00427a] rounded-full -left-[33px] top-1" />
                <EditableExperience expId={exp.id} field="role" as="h3" className="text-base font-bold text-slate-900" placeholder="Role" />
                <div className="text-sm font-medium text-slate-600 mb-2 flex items-center gap-1.5">
                  <EditableExperience expId={exp.id} field="company" as="span" placeholder="Company" />
                  <span>|</span>
                  <EditableExperience expId={exp.id} field="dates" as="span" placeholder="Dates" />
                </div>
                <ul className="list-disc ml-5 space-y-1">
                  {exp.bullets.map((b, i) => (
                    <li key={i} className="text-sm text-slate-700">
                      <EditableBullet expId={exp.id} index={i} as="span" placeholder="Achievement bullet..." />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
      {data.education.length > 0 && (
        <section>
          <h2 className="text-xl font-bold text-[#00427a] uppercase tracking-widest border-b border-[#00427a] pb-2 mb-6 flex items-center gap-3">
            <GraduationCap className="w-6 h-6" /> Education
          </h2>
          <div className="relative border-l-2 border-[#00427a] ml-3 pl-6 space-y-6">
            {data.education.map(edu => (
              <div key={edu.id} className="relative flex justify-between items-start">
                <div className="absolute w-4 h-4 bg-[#00427a] rounded-full -left-[33px] top-1" />
                <div>
                  <EditableEducation eduId={edu.id} field="degree" as="h3" className="text-base font-bold text-slate-900" placeholder="Degree" />
                  <EditableEducation eduId={edu.id} field="school" as="div" className="text-sm text-slate-600" placeholder="School" />
                </div>
                <EditableEducation eduId={edu.id} field="year" as="div" className="text-sm font-medium text-slate-600" placeholder="Year" />
              </div>
            ))}
          </div>
        </section>
      )}
      {data.projects && data.projects.length > 0 && (
        <section>
          <h2 className="text-xl font-bold text-[#00427a] uppercase tracking-widest border-b border-[#00427a] pb-2 mb-6">Key Projects</h2>
          <div className="relative border-l-2 border-[#00427a] ml-3 pl-6 space-y-6">
            {data.projects.map(proj => (
              <div key={proj.id} className="relative">
                <div className="absolute w-4 h-4 bg-[#00427a] rounded-full -left-[33px] top-1" />
                <EditableProject projId={proj.id} field="name" as="h3" className="text-base font-bold text-slate-900" placeholder="Project Name" />
                <EditableProject projId={proj.id} field="description" as="p" multiline className="text-sm text-slate-700 mt-1" placeholder="Project details..." />
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  </div>
);

// 4. MINIMALIST TEMPLATE
const MinimalistTemplate = ({ data }: { data: ResumeData }) => (
  <div className="p-[25mm] text-slate-900 font-sans leading-relaxed bg-white min-h-[297mm]">
    <header className="mb-12">
      <EditablePersonal field="fullName" as="h1" className="text-4xl font-bold text-[#1f2937] mb-2" placeholder="YOUR NAME" />
      <div className="w-full h-0.5 bg-[#3b82f6] mb-4" />
      <div className="flex flex-wrap gap-4 text-sm text-slate-600">
        <EditablePersonal field="email" placeholder="Email" />
        <span>•</span>
        <EditablePersonal field="phone" placeholder="Phone" />
        <span>•</span>
        <EditablePersonal field="location" placeholder="Location" />
        <span>•</span>
        <EditablePersonal field="website" placeholder="Website" />
      </div>
    </header>
    <div className="space-y-10">
      <section>
        <h2 className="text-lg font-bold text-[#1f2937] uppercase tracking-widest border-b border-slate-200 pb-2 mb-4">Summary</h2>
        <EditablePersonal field="summary" as="p" multiline className="text-sm text-slate-700 leading-relaxed font-medium" placeholder="Concise professional summary..." />
      </section>
      {data.experience.length > 0 && (
        <section>
          <h2 className="text-lg font-bold text-[#1f2937] uppercase tracking-widest border-b border-slate-200 pb-2 mb-6">Experience</h2>
          <div className="space-y-6">
            {data.experience.map((exp) => (
              <div key={exp.id}>
                <div className="flex justify-between items-baseline mb-1">
                  <EditableExperience expId={exp.id} field="role" as="h3" className="text-base font-bold text-slate-900" placeholder="Role" />
                  <EditableExperience expId={exp.id} field="dates" as="span" className="text-sm text-slate-500" placeholder="Dates" />
                </div>
                <EditableExperience expId={exp.id} field="company" as="div" className="text-sm font-semibold text-slate-600 mb-2" placeholder="Company" />
                <ul className="list-disc ml-5 space-y-1.5">
                  {exp.bullets.map((b, i) => (
                    <li key={i} className="text-sm text-slate-700">
                      <EditableBullet expId={exp.id} index={i} as="span" placeholder="Action-oriented achievement..." />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
      {data.education.length > 0 && (
        <section>
          <h2 className="text-lg font-bold text-[#1f2937] uppercase tracking-widest border-b border-slate-200 pb-2 mb-6">Education</h2>
          <div className="space-y-4">
            {data.education.map((edu) => (
              <div key={edu.id} className="flex justify-between items-baseline">
                <div>
                  <EditableEducation eduId={edu.id} field="degree" as="h3" className="text-base font-bold text-slate-900" placeholder="Degree" />
                  <EditableEducation eduId={edu.id} field="school" as="div" className="text-sm text-slate-600" placeholder="School" />
                </div>
                <EditableEducation eduId={edu.id} field="year" as="span" className="text-sm text-slate-500" placeholder="Year" />
              </div>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2 className="text-lg font-bold text-[#1f2937] uppercase tracking-widest border-b border-slate-200 pb-2 mb-4">Skills</h2>
        <EditableSkills as="p" className="text-sm text-slate-700 leading-relaxed" placeholder="Add skills (comma separated)..." />
      </section>
    </div>
  </div>
);

// 5. CORPORATE TEMPLATE
const CorporateTemplate = ({ data }: { data: ResumeData }) => (
  <div className="flex min-h-[297mm] bg-white font-sans text-slate-800">
    <aside className="w-[75mm] bg-[#f1f5f9] p-8 space-y-8 pt-40">
      <section>
        <h2 className="text-base font-bold text-slate-900 uppercase border-b border-slate-300 pb-1 mb-4">Contact Information</h2>
        <div className="space-y-3 text-sm text-slate-700 font-medium">
          <div><div className="font-bold text-slate-900">Email</div><EditablePersonal field="email" placeholder="email@company.com" /></div>
          <div><div className="font-bold text-slate-900">Phone</div><EditablePersonal field="phone" placeholder="+1 (555) 000-0000" /></div>
          <div><div className="font-bold text-slate-900">LinkedIn</div><EditablePersonal field="website" placeholder="linkedin.com/in/..." /></div>
        </div>
      </section>
      <section>
        <h2 className="text-base font-bold text-slate-900 uppercase border-b border-slate-300 pb-1 mb-4">Skills</h2>
        <EditableSkills as="p" className="text-sm text-slate-700 leading-relaxed" placeholder="Skills (comma separated)..." />
      </section>
    </aside>
    <main className="flex-1">
      <header className="bg-[#1e293b] text-white p-10 py-12 mb-8">
        <EditablePersonal field="fullName" as="h1" className="text-5xl font-serif text-white tracking-wide mb-2" placeholder="YOUR NAME" />
        <EditablePersonal field="summary" as="p" multiline className="text-sm text-slate-300 mt-4 leading-relaxed font-normal" placeholder="Professional summary outlining executive scope and industry background..." />
      </header>
      <div className="p-10 pt-0 space-y-8">
        {data.experience.length > 0 && (
          <section>
            <h2 className="text-xl font-bold text-[#1e293b] uppercase tracking-widest border-b border-[#1e293b] pb-1 mb-6">Professional Experience</h2>
            <div className="space-y-6">
              {data.experience.map((exp) => (
                <div key={exp.id}>
                  <EditableExperience expId={exp.id} field="company" as="div" className="text-base font-bold text-slate-900" placeholder="Company" />
                  <div className="text-sm font-bold text-slate-700 italic mb-2 flex items-center gap-1.5">
                    <EditableExperience expId={exp.id} field="role" as="span" placeholder="Role" />
                    <span>|</span>
                    <EditableExperience expId={exp.id} field="dates" as="span" placeholder="Dates" />
                  </div>
                  <ul className="list-disc ml-5 space-y-1">
                    {exp.bullets.map((b, i) => (
                      <li key={i} className="text-sm text-slate-700">
                        <EditableBullet expId={exp.id} index={i} as="span" placeholder="Key achievement or metric..." />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}
        {data.education.length > 0 && (
          <section>
            <h2 className="text-xl font-bold text-[#1e293b] uppercase tracking-widest border-b border-[#1e293b] pb-1 mb-6">Education</h2>
            <div className="space-y-4">
              {data.education.map((edu) => (
                <div key={edu.id}>
                  <EditableEducation eduId={edu.id} field="degree" as="div" className="text-base font-bold text-slate-900" placeholder="Degree" />
                  <div className="text-sm text-slate-700 italic flex items-center gap-1.5">
                    <EditableEducation eduId={edu.id} field="school" as="span" placeholder="School" />
                    <span>|</span>
                    <EditableEducation eduId={edu.id} field="year" as="span" placeholder="Year" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  </div>
);

// 6. TECHPRO TEMPLATE
const TechProTemplate = ({ data }: { data: ResumeData }) => (
  <div className="flex min-h-[297mm] bg-white font-sans text-slate-800">
    <aside className="w-[75mm] bg-[#0096a6] text-white p-8 space-y-8">
      <div className="flex justify-center mb-6">
        <div className="w-32 h-32 rounded-full bg-white flex items-center justify-center border-4 border-white shadow-md">
          <span className="text-[#0096a6] font-black text-4xl">
            {(data.personalInfo.fullName || 'Dev').substring(0, 2).toUpperCase()}
          </span>
        </div>
      </div>
      <EditablePersonal field="fullName" as="h1" className="text-4xl font-black uppercase text-center leading-tight mb-8" placeholder="YOUR NAME" />
      <div className="space-y-3 text-xs font-medium">
        <div className="flex items-center gap-3"><Mail className="w-4 h-4 shrink-0" /> <EditablePersonal field="email" placeholder="Email" /></div>
        <div className="flex items-center gap-3"><Phone className="w-4 h-4 shrink-0" /> <EditablePersonal field="phone" placeholder="Phone" /></div>
        <div className="flex items-center gap-3"><Globe className="w-4 h-4 shrink-0" /> <EditablePersonal field="website" placeholder="GitHub / Website" /></div>
        <div className="flex items-start gap-3"><MapPin className="w-4 h-4 shrink-0 mt-0.5" /> <EditablePersonal field="location" placeholder="Location" /></div>
      </div>
      {data.skills.length > 0 && (
        <section>
          <h2 className="text-lg font-bold uppercase tracking-widest mb-4 border-b border-white/20 pb-1 mt-8">Skills</h2>
          <div className="space-y-4">
            {data.skills.slice(0, 7).map((skill, i) => (
              <div key={i}>
                <div className="flex justify-between text-xs mb-1">
                  <EditableSkillItem index={i} as="span" placeholder="Skill" />
                  <span>{95 - (i * 5)}%</span>
                </div>
                <div className="h-1.5 w-full bg-[#007a87] rounded-full overflow-hidden"><div className="h-full bg-white" style={{ width: `${95 - (i * 5)}%` }} /></div>
              </div>
            ))}
          </div>
        </section>
      )}
    </aside>
    <main className="flex-1 p-10 space-y-10">
      <header className="mb-10 border-b-2 border-slate-100 pb-8">
        <EditablePersonal field="fullName" as="h1" className="text-5xl font-black text-slate-800 uppercase tracking-tighter mb-2" placeholder="YOUR NAME" />
        <EditablePersonal field="summary" as="p" multiline className="text-sm text-slate-600 mt-3 leading-relaxed" placeholder="Engineering background and tech stack summary..." />
      </header>
      {data.experience.length > 0 && (
        <section>
          <h2 className="text-xl font-bold text-slate-900 uppercase tracking-widest mb-6">Professional Experience</h2>
          <div className="space-y-6">
            {data.experience.map((exp) => (
              <div key={exp.id}>
                <EditableExperience expId={exp.id} field="company" as="h3" className="text-base font-bold text-slate-900 uppercase" placeholder="Company" />
                <div className="text-sm font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                  <EditableExperience expId={exp.id} field="role" as="span" placeholder="Role" />
                  <span>(</span><EditableExperience expId={exp.id} field="dates" as="span" placeholder="Dates" /><span>)</span>
                </div>
                <ul className="list-disc ml-5 space-y-1 text-sm text-slate-700">
                  {exp.bullets.map((b, i) => (
                    <li key={i}>
                      <EditableBullet expId={exp.id} index={i} as="span" placeholder="Architecture, feature, or optimization bullet..." />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
      {data.education.length > 0 && (
        <section>
          <h2 className="text-xl font-bold text-slate-900 uppercase tracking-widest mb-6">Education</h2>
          <div className="space-y-4">
            {data.education.map((edu) => (
              <div key={edu.id}>
                <EditableEducation eduId={edu.id} field="school" as="h3" className="text-base font-bold text-slate-900 uppercase" placeholder="School" />
                <div className="text-sm text-slate-700 flex items-center gap-1.5">
                  <EditableEducation eduId={edu.id} field="degree" as="span" placeholder="Degree" />
                  <span>(</span><EditableEducation eduId={edu.id} field="year" as="span" placeholder="Year" /><span>)</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {data.projects && data.projects.length > 0 && (
        <section>
          <h2 className="text-xl font-bold text-slate-900 uppercase tracking-widest mb-6">Key Projects</h2>
          <div className="space-y-4">
            {data.projects.map((proj) => (
              <div key={proj.id}>
                <div className="flex justify-between items-baseline mb-1">
                  <EditableProject projId={proj.id} field="name" as="h3" className="text-base font-bold text-slate-900" placeholder="Project Name" />
                  <EditableProject projId={proj.id} field="link" as="span" className="text-xs text-[#0096a6] truncate max-w-[200px]" placeholder="Link" />
                </div>
                <EditableProject projId={proj.id} field="description" as="p" multiline className="text-sm text-slate-700 leading-relaxed mb-1" placeholder="Project tech details..." />
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  </div>
);

// 7. ELEGANT TEMPLATE
const ElegantTemplate = ({ data }: { data: ResumeData }) => (
  <div className="p-[15mm] min-h-[297mm] bg-[#fdfcf8]">
    <div className="border-[3px] border-[#5a1f24] p-10 h-full min-h-[267mm]">
      <header className="text-center mb-8 border-b-2 border-[#5a1f24] pb-6">
        <EditablePersonal field="fullName" as="h1" className="text-4xl font-serif text-slate-900 uppercase tracking-widest mb-4" placeholder="YOUR NAME" />
        <div className="text-sm font-serif text-slate-700 flex justify-center items-center gap-2 flex-wrap">
          <EditablePersonal field="location" placeholder="Location" />
          <span>|</span>
          <EditablePersonal field="phone" placeholder="Phone" />
          <span>|</span>
          <EditablePersonal field="email" placeholder="Email" />
        </div>
      </header>
      <div className="space-y-8">
        <section>
          <h2 className="text-center text-lg font-serif font-bold text-[#5a1f24] uppercase tracking-widest mb-4 border-y border-[#5a1f24] py-1">Profile Summary</h2>
          <EditablePersonal field="summary" as="p" multiline className="text-sm text-slate-800 leading-relaxed text-justify font-medium" placeholder="Executive summary..." />
        </section>
        {data.experience.length > 0 && (
          <section>
            <h2 className="text-center text-lg font-serif font-bold text-[#5a1f24] uppercase tracking-widest mb-6 border-y border-[#5a1f24] py-1">Professional Experience</h2>
            <div className="space-y-6">
              {data.experience.map(exp => (
                <div key={exp.id}>
                  <div className="text-base font-bold text-slate-900 uppercase mb-2 flex items-center gap-1.5 flex-wrap">
                    <EditableExperience expId={exp.id} field="role" as="span" placeholder="Role" />
                    <span>|</span>
                    <EditableExperience expId={exp.id} field="company" as="span" className="font-normal text-slate-700" placeholder="Company" />
                    <span>|</span>
                    <EditableExperience expId={exp.id} field="dates" as="span" className="font-normal text-slate-700" placeholder="Dates" />
                  </div>
                  <ul className="list-disc ml-5 space-y-1">
                    {exp.bullets.map((b, i) => (
                      <li key={i} className="text-sm text-slate-800">
                        <EditableBullet expId={exp.id} index={i} as="span" placeholder="Key achievement..." />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}
        {data.education.length > 0 && (
          <section>
            <h2 className="text-center text-lg font-serif font-bold text-[#5a1f24] uppercase tracking-widest mb-6 border-y border-[#5a1f24] py-1">Education</h2>
            <div className="space-y-3">
              {data.education.map((edu) => (
                <div key={edu.id} className="text-sm font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                  <EditableEducation eduId={edu.id} field="degree" as="span" placeholder="Degree" />
                  <span>|</span>
                  <EditableEducation eduId={edu.id} field="school" as="span" className="font-normal text-slate-700" placeholder="School" />
                  <span>,</span>
                  <EditableEducation eduId={edu.id} field="year" as="span" className="font-normal text-slate-700" placeholder="Year" />
                </div>
              ))}
            </div>
          </section>
        )}
        <section>
          <h2 className="text-center text-lg font-serif font-bold text-[#5a1f24] uppercase tracking-widest mb-4 border-y border-[#5a1f24] py-1">Skills &amp; Expertise</h2>
          <EditableSkills as="p" className="text-sm text-slate-800 leading-relaxed font-serif text-center" placeholder="List competencies (comma separated)..." />
        </section>
      </div>
    </div>
  </div>
);

// 8. BOLD TEMPLATE
const BoldTemplate = ({ data }: { data: ResumeData }) => (
  <div className="flex flex-col min-h-[297mm] bg-white font-sans text-slate-800">
    <header className="flex h-[35mm]">
      <div className="w-[10mm] bg-[#ff7b00] h-full" />
      <div className="flex-1 bg-[#2a2a2a] p-8 text-white flex flex-col justify-center">
        <EditablePersonal field="fullName" as="h1" className="text-5xl font-black uppercase tracking-wide mb-2" placeholder="YOUR NAME" />
        <div className="text-sm font-medium text-slate-300 flex items-center gap-2">
          Phone: <EditablePersonal field="phone" placeholder="Phone" /> | Email: <EditablePersonal field="email" placeholder="Email" />
        </div>
      </div>
    </header>
    <div className="flex flex-1">
      <aside className="w-[85mm] p-8 space-y-8 bg-slate-50 border-r border-slate-200">
        {data.skills.length > 0 && (
          <section>
            <h2 className="text-lg font-black text-[#ff7b00] uppercase mb-4">Core Skills</h2>
            <ul className="space-y-2">
              {data.skills.map((skill, i) => (
                <li key={i} className="flex items-center gap-3 text-sm font-bold text-slate-800">
                  <span className="w-2 h-2 rounded-full bg-[#ff7b00] shrink-0" />
                  <EditableSkillItem index={i} as="span" placeholder="Skill" />
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>
      <main className="flex-1 p-10 pt-8 space-y-8">
        <section>
          <h2 className="text-xl font-black text-slate-900 uppercase mb-4">Career Highlights</h2>
          <EditablePersonal field="summary" as="p" multiline className="text-sm text-slate-700 leading-relaxed font-medium" placeholder="Key career summary..." />
        </section>
        {data.experience.length > 0 && (
          <section>
            <h2 className="text-xl font-black text-slate-900 uppercase mb-6">Professional Experience</h2>
            <div className="space-y-6">
              {data.experience.map((exp) => (
                <div key={exp.id}>
                  <EditableExperience expId={exp.id} field="role" as="h3" className="text-base font-black text-slate-900 uppercase" placeholder="Role" />
                  <div className="text-sm font-medium text-slate-600 mb-2 flex items-center gap-1.5">
                    <EditableExperience expId={exp.id} field="company" as="span" placeholder="Company" />
                    <span>|</span>
                    <EditableExperience expId={exp.id} field="dates" as="span" placeholder="Dates" />
                  </div>
                  <ul className="list-disc ml-5 space-y-1 text-sm text-slate-700">
                    {exp.bullets.map((b, i) => (
                      <li key={i}>
                        <EditableBullet expId={exp.id} index={i} as="span" placeholder="Impact achievement..." />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}
        {data.education.length > 0 && (
          <section>
            <h2 className="text-xl font-black text-slate-900 uppercase mb-6">Education</h2>
            <div className="space-y-4">
              {data.education.map((edu) => (
                <div key={edu.id}>
                  <EditableEducation eduId={edu.id} field="degree" as="h3" className="text-base font-black text-slate-900 uppercase" placeholder="Degree" />
                  <div className="text-sm text-slate-700 flex items-center gap-1.5">
                    <EditableEducation eduId={edu.id} field="school" as="span" placeholder="School" />
                    <span>|</span>
                    <EditableEducation eduId={edu.id} field="year" as="span" placeholder="Year" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  </div>
);

// 9. CLEAN TEMPLATE
const CleanTemplate = ({ data }: { data: ResumeData }) => (
  <div className="p-[25mm] min-h-[297mm] bg-white font-sans text-slate-800">
    <header className="mb-10 border-b border-slate-200 pb-6">
      <EditablePersonal field="fullName" as="h1" className="text-5xl font-light text-slate-900 tracking-wide mb-2" placeholder="YOUR NAME" />
      <div className="flex flex-wrap gap-4 text-sm text-slate-600 mt-2">
        <EditablePersonal field="email" placeholder="Email" />
        <span>•</span>
        <EditablePersonal field="phone" placeholder="Phone" />
        <span>•</span>
        <EditablePersonal field="location" placeholder="Location" />
      </div>
    </header>
    <div className="space-y-10">
      <section>
        <h2 className="text-lg font-bold text-slate-500 uppercase tracking-widest mb-4 flex items-center gap-3">
          <span className="w-3 h-3 rounded-full bg-[#7bae6a]" /> About Me
        </h2>
        <EditablePersonal field="summary" as="p" multiline className="text-sm text-slate-700 leading-relaxed" placeholder="Short bio or summary..." />
      </section>
      {data.experience.length > 0 && (
        <section>
          <h2 className="text-lg font-bold text-slate-500 uppercase tracking-widest mb-6 flex items-center gap-3">
            <span className="w-3 h-3 rounded-full bg-[#7bae6a]" /> Experience
          </h2>
          <div className="space-y-6">
            {data.experience.map((exp) => (
              <div key={exp.id}>
                <div className="flex justify-between items-baseline mb-1">
                  <EditableExperience expId={exp.id} field="role" as="h3" className="text-base font-bold text-slate-900" placeholder="Role" />
                  <EditableExperience expId={exp.id} field="dates" as="span" className="text-sm text-slate-600" placeholder="Dates" />
                </div>
                <EditableExperience expId={exp.id} field="company" as="div" className="text-sm text-slate-700 mb-2" placeholder="Company" />
                <ul className="list-disc ml-5 space-y-1 text-sm text-slate-700">
                  {exp.bullets.map((b, i) => (
                    <li key={i}>
                      <EditableBullet expId={exp.id} index={i} as="span" placeholder="Responsibility or achievement..." />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2 className="text-lg font-bold text-slate-500 uppercase tracking-widest mb-6 flex items-center gap-3">
          <span className="w-3 h-3 rounded-full bg-[#7bae6a]" /> Skills
        </h2>
        <div className="flex flex-wrap gap-2">
          {data.skills.map((skill, i) => (
            <span key={i} className="px-3 py-1.5 bg-slate-100 text-slate-700 text-xs font-medium rounded-md border border-slate-200">
              <EditableSkillItem index={i} as="span" placeholder="Skill" />
            </span>
          ))}
        </div>
      </section>
      {data.education.length > 0 && (
        <section>
          <h2 className="text-lg font-bold text-slate-500 uppercase tracking-widest mb-6 flex items-center gap-3">
            <span className="w-3 h-3 rounded-full bg-[#7bae6a]" /> Education
          </h2>
          <div className="space-y-4">
            {data.education.map((edu) => (
              <div key={edu.id} className="flex justify-between items-baseline">
                <EditableEducation eduId={edu.id} field="degree" as="h3" className="text-base font-bold text-slate-900" placeholder="Degree" />
                <EditableEducation eduId={edu.id} field="year" as="span" className="text-sm text-slate-600" placeholder="Year" />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  </div>
);

// 10. PROFESSIONAL DARK TEMPLATE
const ProfessionalDarkTemplate = ({ data }: { data: ResumeData }) => (
  <div className="flex flex-col min-h-[297mm] bg-white font-sans text-slate-800">
    <header className="bg-[#2a3b4c] text-white p-12 pb-10 flex gap-10 items-center">
      <div className="w-32 h-32 rounded-full border-4 border-[#50667c] bg-slate-300 shrink-0 overflow-hidden flex items-center justify-center relative">
        <PhotoUploadWrapper>
          {data.personalInfo.photo ? (
            <img src={data.personalInfo.photo} alt="Profile" className="w-full h-full object-cover" />
          ) : (
            <span className="text-slate-400 font-bold text-lg">PHOTO</span>
          )}
        </PhotoUploadWrapper>
      </div>
      <div>
        <EditablePersonal field="fullName" as="h1" className="text-4xl font-black uppercase tracking-wide mb-2" placeholder="YOUR NAME" />
        <div className="flex flex-wrap gap-4 text-sm font-medium text-slate-300 mt-4">
          <div className="flex items-center gap-2"><Phone className="w-4 h-4 shrink-0 text-[#50667c]" /> <EditablePersonal field="phone" placeholder="Phone" /></div>
          <div className="flex items-center gap-2"><Mail className="w-4 h-4 shrink-0 text-[#50667c]" /> <EditablePersonal field="email" placeholder="Email" /></div>
        </div>
      </div>
    </header>
    <div className="flex flex-1">
      <aside className="w-[85mm] p-8 space-y-8 bg-slate-50 border-r border-slate-200">
        <section>
          <h2 className="text-lg font-black text-slate-900 uppercase tracking-widest mb-4">Contact</h2>
          <div className="space-y-3 text-sm font-bold text-slate-700">
            <EditablePersonal field="phone" placeholder="Phone" as="div" />
            <EditablePersonal field="email" placeholder="Email" as="div" />
            <EditablePersonal field="website" placeholder="Website" as="div" />
            <EditablePersonal field="location" placeholder="Location" as="div" />
          </div>
        </section>
        {data.skills.length > 0 && (
          <section>
            <h2 className="text-lg font-black text-slate-900 uppercase tracking-widest mb-4">Core Competencies</h2>
            <div className="flex flex-wrap gap-2">
              {data.skills.map((skill, i) => (
                <span key={i} className="px-3 py-1 bg-[#50667c] text-white text-[10px] font-bold rounded-full uppercase tracking-wider">
                  <EditableSkillItem index={i} as="span" placeholder="Skill" />
                </span>
              ))}
            </div>
          </section>
        )}
      </aside>
      <main className="flex-1 p-10 pt-8 space-y-8">
        <section>
          <h2 className="text-xl font-bold text-slate-900 uppercase tracking-widest mb-4">Professional Summary</h2>
          <EditablePersonal field="summary" as="p" multiline className="text-sm text-slate-700 leading-relaxed font-medium" placeholder="Professional Summary..." />
        </section>
        {data.experience.length > 0 && (
          <section>
            <h2 className="text-xl font-bold text-slate-900 uppercase tracking-widest mb-6">Work Experience</h2>
            <div className="space-y-6">
              {data.experience.map((exp) => (
                <div key={exp.id}>
                  <EditableExperience expId={exp.id} field="company" as="h3" className="text-base font-bold text-slate-900 uppercase" placeholder="Company" />
                  <div className="text-sm font-medium text-slate-600 mb-2 flex justify-between">
                    <EditableExperience expId={exp.id} field="role" as="span" placeholder="Role" />
                    <EditableExperience expId={exp.id} field="dates" as="span" placeholder="Dates" />
                  </div>
                  <ul className="list-disc ml-5 space-y-1 text-sm text-slate-700">
                    {exp.bullets.map((b, i) => (
                      <li key={i}>
                        <EditableBullet expId={exp.id} index={i} as="span" placeholder="Accomplishment bullet..." />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}
        {data.education.length > 0 && (
          <section>
            <h2 className="text-xl font-bold text-slate-900 uppercase tracking-widest mb-6">Education</h2>
            <div className="space-y-4">
              {data.education.map((edu) => (
                <div key={edu.id}>
                  <EditableEducation eduId={edu.id} field="school" as="h3" className="text-base font-bold text-slate-900" placeholder="School" />
                  <div className="text-sm text-slate-700 flex items-center gap-1.5">
                    <EditableEducation eduId={edu.id} field="degree" as="span" placeholder="Degree" />
                    <span>|</span>
                    <EditableEducation eduId={edu.id} field="year" as="span" placeholder="Year" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  </div>
);
