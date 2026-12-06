import React from 'react';
import { Document, Page, Text, View, StyleSheet, Image } from '@react-pdf/renderer';
import { ResumeData } from '@/store/useResumeStore';
import { isSafePdfPhotoSrc } from '@/utils/exportHelpers';

const getStyles = (templateId: string) => {
  const baseStyles = {
    page: { padding: 38, fontSize: 10, color: '#334155', fontFamily: 'Helvetica', backgroundColor: '#ffffff' },
    section: { marginBottom: 14 },
    sectionTitle: {
      fontSize: 10.5,
      fontWeight: 'bold' as const,
      borderBottomWidth: 1,
      borderBottomColor: '#e2e8f0',
      paddingBottom: 3,
      marginBottom: 7,
      textTransform: 'uppercase' as const,
      letterSpacing: 1,
    },
    entry: { marginBottom: 9 },
    entryHeader: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, marginBottom: 2, gap: 8 },
    entryTitle: { fontWeight: 'bold' as const, color: '#0f172a', fontSize: 10.5 },
    entrySubtitle: { color: '#64748b', fontSize: 9.5, fontWeight: 'bold' as const },
    bullet: { flexDirection: 'row' as const, marginBottom: 2, paddingLeft: 6 },
    bulletDot: { width: 10, fontSize: 9.5, color: '#475569' },
    bulletText: { flex: 1, fontSize: 9.2, color: '#475569', lineHeight: 1.42 },
  };

  switch (templateId) {
    case 'executive':
      return StyleSheet.create({
        ...baseStyles,
        page: { ...baseStyles.page, fontFamily: 'Times-Roman', padding: 46 },
        header: { marginBottom: 20, textAlign: 'center', borderBottomWidth: 2, borderBottomColor: '#b45309', paddingBottom: 12 },
        name: { fontSize: 26, fontWeight: 'bold', color: '#0f172a', textTransform: 'uppercase', letterSpacing: 1.2 },
        contact: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, color: '#b45309', marginTop: 7, fontSize: 8.8, fontWeight: 'bold' },
        sectionTitle: { ...baseStyles.sectionTitle, color: '#b45309', borderBottomColor: '#b45309', fontSize: 11.5 },
      });

    case 'elegant':
      return StyleSheet.create({
        ...baseStyles,
        page: { ...baseStyles.page, fontFamily: 'Times-Roman', padding: 48, backgroundColor: '#fffdfb' },
        header: { marginBottom: 22, textAlign: 'center', borderBottomWidth: 1.5, borderBottomColor: '#be123c', paddingBottom: 14 },
        name: { fontSize: 27, fontWeight: 'bold', color: '#1c1917', letterSpacing: 0.6 },
        contact: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, color: '#881337', marginTop: 8, fontSize: 8.8 },
        sectionTitle: { ...baseStyles.sectionTitle, color: '#be123c', borderBottomColor: '#fecdd3', borderBottomWidth: 1.5, fontSize: 11, letterSpacing: 1.8 },
      });

    case 'creative':
      return StyleSheet.create({
        ...baseStyles,
        page: { ...baseStyles.page, padding: 0, flexDirection: 'row' },
        sidebar: { width: '31%', backgroundColor: '#1e1b4b', color: '#ffffff', padding: 26 },
        main: { width: '69%', padding: 34, backgroundColor: '#ffffff' },
        name: { fontSize: 20, fontWeight: 'bold', color: '#ffffff', marginBottom: 16, textTransform: 'uppercase', letterSpacing: 0.5 },
        sidebarSection: { marginBottom: 20 },
        sidebarTitle: { fontSize: 9.5, fontWeight: 'bold', color: '#a5b4fc', borderBottomWidth: 1, borderBottomColor: '#312e81', paddingBottom: 4, marginBottom: 8, textTransform: 'uppercase', letterSpacing: 1 },
        mainSectionTitle: { fontSize: 12, fontWeight: 'bold', color: '#1e1b4b', borderBottomWidth: 2, borderBottomColor: '#6366f1', paddingBottom: 4, marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.8 },
        contactText: { fontSize: 8.5, color: '#e2e8f0', marginBottom: 5, lineHeight: 1.35 },
      });

    case 'bold':
      return StyleSheet.create({
        ...baseStyles,
        page: { ...baseStyles.page, padding: 0, flexDirection: 'row' },
        sidebar: { width: '32%', backgroundColor: '#18181b', color: '#ffffff', padding: 26, borderRightWidth: 4, borderRightColor: '#ea580c' },
        main: { width: '68%', padding: 34, backgroundColor: '#ffffff' },
        name: { fontSize: 21, fontWeight: 'bold', color: '#ffffff', marginBottom: 16, textTransform: 'uppercase', letterSpacing: 0.8 },
        sidebarSection: { marginBottom: 20 },
        sidebarTitle: { fontSize: 9.5, fontWeight: 'bold', color: '#fb923c', borderBottomWidth: 1.5, borderBottomColor: '#ea580c', paddingBottom: 4, marginBottom: 8, textTransform: 'uppercase', letterSpacing: 1.2 },
        mainSectionTitle: { fontSize: 12.5, fontWeight: 'bold', color: '#18181b', borderLeftWidth: 4, borderLeftColor: '#ea580c', paddingLeft: 8, marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.8 },
        contactText: { fontSize: 8.5, color: '#f4f4f5', marginBottom: 5, lineHeight: 1.35 },
      });

    case 'minimalist':
      return StyleSheet.create({
        ...baseStyles,
        page: { ...baseStyles.page, padding: 50 },
        header: { marginBottom: 28, borderBottomWidth: 1, borderBottomColor: '#e2e8f0', paddingBottom: 14 },
        name: { fontSize: 21, fontWeight: 'normal', color: '#0f172a', letterSpacing: 3, textTransform: 'uppercase' },
        contact: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, color: '#64748b', fontSize: 8.2, marginTop: 10, textTransform: 'uppercase', letterSpacing: 0.6 },
        sectionTitle: { ...baseStyles.sectionTitle, fontSize: 9.5, color: '#0f172a', borderBottomColor: '#e2e8f0', letterSpacing: 3 },
      });

    case 'clean':
      return StyleSheet.create({
        ...baseStyles,
        page: { ...baseStyles.page, padding: 48 },
        header: { marginBottom: 24, borderLeftWidth: 3.5, borderLeftColor: '#059669', paddingLeft: 14 },
        name: { fontSize: 24, fontWeight: 'bold', color: '#0f172a', letterSpacing: -0.2 },
        contact: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, color: '#475569', fontSize: 8.8, marginTop: 6 },
        sectionTitle: { ...baseStyles.sectionTitle, fontSize: 10, color: '#059669', borderBottomColor: '#d1fae5', borderBottomWidth: 1.5, letterSpacing: 1.4 },
      });

    case 'corporate':
      return StyleSheet.create({
        ...baseStyles,
        page: { ...baseStyles.page, padding: 42 },
        header: { marginBottom: 18, borderBottomWidth: 2.5, borderBottomColor: '#0f766e', paddingBottom: 12 },
        name: { fontSize: 24, fontWeight: 'bold', color: '#11253e', marginBottom: 4 },
        contact: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, color: '#334155', fontSize: 8.8 },
        sectionTitle: { ...baseStyles.sectionTitle, color: '#0f766e', borderBottomColor: '#0f766e', borderBottomWidth: 1.5 },
      });

    case 'techpro':
      return StyleSheet.create({
        ...baseStyles,
        page: { ...baseStyles.page, fontFamily: 'Courier', backgroundColor: '#fafafa', padding: 36 },
        header: { marginBottom: 18, borderBottomWidth: 1.5, borderBottomColor: '#0284c7', paddingBottom: 12 },
        name: { fontSize: 20, fontWeight: 'bold', color: '#0f172a', marginBottom: 5 },
        contact: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, color: '#0284c7', fontSize: 8.5 },
        sectionTitle: { ...baseStyles.sectionTitle, color: '#0284c7', borderBottomWidth: 0, borderLeftWidth: 4, borderLeftColor: '#0284c7', paddingLeft: 8 },
      });

    case 'professional_dark':
      return StyleSheet.create({
        ...baseStyles,
        header: { backgroundColor: '#0f172a', padding: 32, marginTop: -38, marginLeft: -38, marginRight: -38, marginBottom: 26, color: '#ffffff' },
        name: { fontSize: 24, fontWeight: 'bold', color: '#ffffff', marginBottom: 6 },
        contact: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, color: '#cbd5e1', fontSize: 8.8 },
        sectionTitle: { ...baseStyles.sectionTitle, color: '#0f172a', borderLeftWidth: 4, borderLeftColor: '#38bdf8', paddingLeft: 8, borderBottomWidth: 0 },
      });

    default: // modern
      return StyleSheet.create({
        ...baseStyles,
        header: { marginBottom: 18, borderBottomWidth: 2.5, borderBottomColor: '#2563eb', paddingBottom: 12 },
        name: { fontSize: 26, fontWeight: 'bold', color: '#0f172a', marginBottom: 5 },
        contact: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, color: '#475569', fontSize: 8.8 },
        sectionTitle: { ...baseStyles.sectionTitle, color: '#2563eb', borderBottomColor: '#bfdbfe' },
      });
  }
};

export const ResumeDocument = ({
  data,
  templateId = 'modern',
}: {
  data: Partial<ResumeData> | null | undefined;
  templateId?: string;
}) => {
  const styles = getStyles(templateId);
  const isSidebarLayout = templateId === 'creative' || templateId === 'bold';

  const personal = data?.personalInfo || {
    fullName: '',
    email: '',
    phone: '',
    location: '',
    summary: '',
    website: '',
    photo: '',
  };
  const experience = Array.isArray(data?.experience) ? data!.experience : [];
  const education = Array.isArray(data?.education) ? data!.education : [];
  const skills = Array.isArray(data?.skills) ? data!.skills.filter(Boolean) : [];
  const projects = Array.isArray(data?.projects) ? data!.projects : [];
  const certifications = Array.isArray(data?.certifications) ? data!.certifications : [];
  const languages = Array.isArray(data?.languages) ? data!.languages : [];
  const interests = Array.isArray(data?.interests) ? data!.interests.filter(Boolean) : [];
  const references = Array.isArray(data?.references) ? data!.references : [];

  const safePhoto = isSafePdfPhotoSrc(personal.photo) ? personal.photo : null;
  const headingStyle = isSidebarLayout ? (styles as any).mainSectionTitle : styles.sectionTitle;

  const contactItems = [
    personal.email?.trim(),
    personal.phone?.trim(),
    personal.location?.trim(),
    personal.website?.trim(),
  ].filter(Boolean) as string[];

  const MainContent = () => (
    <>
      {Boolean(personal.summary?.trim()) && (
        <View style={styles.section}>
          <Text style={headingStyle}>
            {templateId === 'executive' ? 'Executive Profile' : 'Professional Summary'}
          </Text>
          <Text style={{ fontSize: 9.3, lineHeight: 1.48, color: '#475569' }}>
            {personal.summary}
          </Text>
        </View>
      )}

      {experience.length > 0 && (
        <View style={styles.section}>
          <Text style={headingStyle}>Experience</Text>
          {experience.map((exp, idx) => (
            <View key={exp.id || idx} style={styles.entry} wrap={false}>
              <View style={styles.entryHeader}>
                <Text style={styles.entryTitle}>{exp.role}</Text>
                {Boolean(exp.dates) && (
                  <Text style={{ fontSize: 8.5, color: '#64748b', fontWeight: 'bold' }}>
                    {exp.dates}
                  </Text>
                )}
              </View>
              {Boolean(exp.company) && <Text style={styles.entrySubtitle}>{exp.company}</Text>}
              {(exp.bullets || []).filter(Boolean).map((bullet, i) => (
                <View key={i} style={styles.bullet}>
                  <Text style={styles.bulletDot}>•</Text>
                  <Text style={styles.bulletText}>{bullet}</Text>
                </View>
              ))}
            </View>
          ))}
        </View>
      )}

      {projects.length > 0 && (
        <View style={styles.section}>
          <Text style={headingStyle}>Key Projects</Text>
          {projects.map((proj, idx) => (
            <View key={proj.id || idx} style={styles.entry} wrap={false}>
              <View style={styles.entryHeader}>
                <Text style={styles.entryTitle}>{proj.name}</Text>
                {Boolean(proj.link) && (
                  <Text style={{ fontSize: 7.8, color: '#2563eb' }}>{proj.link}</Text>
                )}
              </View>
              {Boolean(proj.description) && (
                <Text style={{ fontSize: 9, color: '#475569', marginBottom: 3, lineHeight: 1.4 }}>
                  {proj.description}
                </Text>
              )}
              {Array.isArray(proj.technologies) && proj.technologies.length > 0 && (
                <Text style={{ fontSize: 8.2, color: '#2563eb' }}>
                  Technologies: {proj.technologies.join(', ')}
                </Text>
              )}
            </View>
          ))}
        </View>
      )}

      {education.length > 0 && (
        <View style={styles.section}>
          <Text style={headingStyle}>Education</Text>
          {education.map((edu, idx) => (
            <View key={edu.id || idx} style={styles.entry} wrap={false}>
              <View style={styles.entryHeader}>
                <Text style={styles.entryTitle}>{edu.degree}</Text>
                {Boolean(edu.year) && (
                  <Text style={{ fontSize: 8.5, color: '#64748b' }}>{edu.year}</Text>
                )}
              </View>
              {Boolean(edu.school) && <Text style={styles.entrySubtitle}>{edu.school}</Text>}
            </View>
          ))}
        </View>
      )}

      {certifications.length > 0 && (
        <View style={styles.section}>
          <Text style={headingStyle}>Certifications</Text>
          {certifications.map((cert, idx) => (
            <View key={cert.id || idx} style={styles.entry} wrap={false}>
              <View style={styles.entryHeader}>
                <Text style={styles.entryTitle}>{cert.name}</Text>
                {Boolean(cert.date) && (
                  <Text style={{ fontSize: 8.5, color: '#64748b' }}>{cert.date}</Text>
                )}
              </View>
              {Boolean(cert.issuer) && <Text style={styles.entrySubtitle}>{cert.issuer}</Text>}
              {Boolean(cert.link) && (
                <Text style={{ fontSize: 7.8, color: '#2563eb', marginTop: 1 }}>{cert.link}</Text>
              )}
            </View>
          ))}
        </View>
      )}

      {!isSidebarLayout && skills.length > 0 && (
        <View style={styles.section}>
          <Text style={headingStyle}>Skills & Competencies</Text>
          <Text style={{ fontSize: 9, color: '#475569', lineHeight: 1.55 }}>
            {skills.join('  •  ')}
          </Text>
        </View>
      )}

      {!isSidebarLayout && languages.length > 0 && (
        <View style={styles.section}>
          <Text style={headingStyle}>Languages</Text>
          <Text style={{ fontSize: 9, color: '#475569' }}>
            {languages.map((l) => (l.fluency ? `${l.name} (${l.fluency})` : l.name)).join('  |  ')}
          </Text>
        </View>
      )}

      {!isSidebarLayout && interests.length > 0 && (
        <View style={styles.section}>
          <Text style={headingStyle}>Interests</Text>
          <Text style={{ fontSize: 9, color: '#475569', lineHeight: 1.5 }}>
            {interests.join('  •  ')}
          </Text>
        </View>
      )}

      {references.length > 0 && (
        <View style={styles.section}>
          <Text style={headingStyle}>References</Text>
          {references.map((ref, idx) => (
            <View key={ref.id || idx} style={{ marginBottom: 6 }} wrap={false}>
              <Text style={styles.entryTitle}>
                {ref.name}
                {ref.position || ref.company
                  ? ` — ${[ref.position, ref.company].filter(Boolean).join(', ')}`
                  : ''}
              </Text>
              {Boolean(ref.contactInfo) && (
                <Text style={{ fontSize: 8.5, color: '#64748b' }}>{ref.contactInfo}</Text>
              )}
            </View>
          ))}
        </View>
      )}
    </>
  );

  if (isSidebarLayout) {
    return (
      <Document title={personal.fullName ? `${personal.fullName} - Resume` : 'Resume'}>
        <Page size="A4" style={styles.page}>
          <View style={(styles as any).sidebar}>
            {safePhoto && (
              <Image
                src={safePhoto}
                style={{
                  width: 76,
                  height: 76,
                  borderRadius: 38,
                  marginBottom: 16,
                  alignSelf: 'center' as const,
                  objectFit: 'cover',
                  borderWidth: 2,
                  borderColor: '#ffffff',
                }}
              />
            )}
            <Text style={(styles as any).name}>{personal.fullName || 'Your Name'}</Text>

            {contactItems.length > 0 && (
              <View style={(styles as any).sidebarSection}>
                <Text style={(styles as any).sidebarTitle}>Contact</Text>
                {contactItems.map((item, i) => (
                  <Text key={i} style={(styles as any).contactText}>
                    {item}
                  </Text>
                ))}
              </View>
            )}

            {skills.length > 0 && (
              <View style={(styles as any).sidebarSection}>
                <Text style={(styles as any).sidebarTitle}>Expertise</Text>
                {skills.map((skill, i) => (
                  <Text key={i} style={(styles as any).contactText}>
                    • {skill}
                  </Text>
                ))}
              </View>
            )}

            {languages.length > 0 && (
              <View style={(styles as any).sidebarSection}>
                <Text style={(styles as any).sidebarTitle}>Languages</Text>
                {languages.map((lang, i) => (
                  <Text key={lang.id || i} style={(styles as any).contactText}>
                    {lang.name}
                    {lang.fluency ? ` (${lang.fluency})` : ''}
                  </Text>
                ))}
              </View>
            )}

            {interests.length > 0 && (
              <View style={(styles as any).sidebarSection}>
                <Text style={(styles as any).sidebarTitle}>Interests</Text>
                <Text style={(styles as any).contactText}>{interests.join(', ')}</Text>
              </View>
            )}
          </View>

          <View style={(styles as any).main}>
            <MainContent />
          </View>
        </Page>
      </Document>
    );
  }

  return (
    <Document title={personal.fullName ? `${personal.fullName} - Resume` : 'Resume'}>
      <Page size="A4" style={styles.page}>
        <View
          style={[
            (styles as any).header,
            safePhoto
              ? {
                  flexDirection: 'row' as const,
                  alignItems: 'center' as const,
                  justifyContent: 'space-between' as const,
                  gap: 12,
                }
              : {},
          ]}
        >
          <View style={{ flex: 1 }}>
            <Text style={(styles as any).name}>{personal.fullName || 'Your Name'}</Text>
            {contactItems.length > 0 && (
              <View style={(styles as any).contact}>
                {contactItems.map((item, i) => (
                  <Text key={i}>{i > 0 ? `•  ${item}` : item}</Text>
                ))}
              </View>
            )}
          </View>
          {safePhoto && (
            <Image
              src={safePhoto}
              style={{ width: 58, height: 58, borderRadius: 29, objectFit: 'cover' }}
            />
          )}
        </View>

        <MainContent />
      </Page>
    </Document>
  );
};
