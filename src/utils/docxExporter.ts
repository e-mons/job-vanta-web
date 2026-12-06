import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  TabStopPosition,
  TabStopType,
  TextRun,
} from "docx";
import type { ResumeData } from "@/store/useResumeStore";

interface DocxTemplateTheme {
  accentHex: string;
  headingFont: string;
  bodyFont: string;
  centeredHeader?: boolean;
}

const DOCX_THEMES: Record<string, DocxTemplateTheme> = {
  modern: { accentHex: "2563EB", headingFont: "Calibri", bodyFont: "Calibri" },
  corporate: { accentHex: "0F766E", headingFont: "Calibri", bodyFont: "Calibri" },
  executive: {
    accentHex: "B45309",
    headingFont: "Georgia",
    bodyFont: "Georgia",
    centeredHeader: true,
  },
  elegant: {
    accentHex: "BE123C",
    headingFont: "Georgia",
    bodyFont: "Georgia",
    centeredHeader: true,
  },
  creative: { accentHex: "4F46E5", headingFont: "Calibri", bodyFont: "Calibri" },
  bold: { accentHex: "EA580C", headingFont: "Calibri", bodyFont: "Calibri" },
  minimalist: { accentHex: "0F172A", headingFont: "Calibri", bodyFont: "Calibri" },
  clean: { accentHex: "059669", headingFont: "Calibri", bodyFont: "Calibri" },
  techpro: { accentHex: "0284C7", headingFont: "Consolas", bodyFont: "Calibri" },
  professional_dark: {
    accentHex: "0F172A",
    headingFont: "Calibri",
    bodyFont: "Calibri",
  },
};

function makeSectionHeader(title: string, theme: DocxTemplateTheme): Paragraph {
  return new Paragraph({
    spacing: { before: 220, after: 80 },
    border: {
      bottom: {
        color: theme.accentHex,
        space: 4,
        style: BorderStyle.SINGLE,
        size: 8,
      },
    },
    children: [
      new TextRun({
        text: title.toUpperCase(),
        bold: true,
        size: 22, // 11pt
        color: theme.accentHex,
        font: theme.headingFont,
      }),
    ],
  });
}

/**
 * Generates an ATS-clean, single-column Word (.docx) resume Buffer preserving
 * all 9 resume sections, clean headings, right-aligned dates, and template color accents.
 */
export async function buildResumeDocxBuffer(
  rawData: Partial<ResumeData> | null | undefined,
  templateId = "modern"
): Promise<Buffer> {
  const theme = DOCX_THEMES[templateId] || DOCX_THEMES.modern;
  const personal = rawData?.personalInfo || {
    fullName: "",
    email: "",
    phone: "",
    location: "",
    summary: "",
    website: "",
  };
  const experience = Array.isArray(rawData?.experience) ? rawData!.experience : [];
  const education = Array.isArray(rawData?.education) ? rawData!.education : [];
  const skills = Array.isArray(rawData?.skills)
    ? rawData!.skills.filter((s) => String(s || "").trim().length > 0)
    : [];
  const projects = Array.isArray(rawData?.projects) ? rawData!.projects : [];
  const certifications = Array.isArray(rawData?.certifications)
    ? rawData!.certifications
    : [];
  const languages = Array.isArray(rawData?.languages) ? rawData!.languages : [];
  const interests = Array.isArray(rawData?.interests)
    ? rawData!.interests.filter((i) => String(i || "").trim().length > 0)
    : [];
  const references = Array.isArray(rawData?.references) ? rawData!.references : [];

  const children: Paragraph[] = [];

  // 1. Header: Full Name + Contact Line (including website)
  children.push(
    new Paragraph({
      alignment: theme.centeredHeader ? AlignmentType.CENTER : AlignmentType.LEFT,
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: personal.fullName?.trim() || "Your Name",
          bold: true,
          size: 44, // 22pt
          color: "0F172A",
          font: theme.headingFont,
        }),
      ],
    })
  );

  const contactParts = [
    personal.email?.trim(),
    personal.phone?.trim(),
    personal.location?.trim(),
    personal.website?.trim(),
  ].filter(Boolean) as string[];

  if (contactParts.length > 0) {
    children.push(
      new Paragraph({
        alignment: theme.centeredHeader ? AlignmentType.CENTER : AlignmentType.LEFT,
        spacing: { after: 140 },
        border: {
          bottom: {
            color: theme.accentHex,
            space: 8,
            style: BorderStyle.SINGLE,
            size: 12,
          },
        },
        children: [
          new TextRun({
            text: contactParts.join("  •  "),
            size: 19, // 9.5pt
            color: "475569",
            font: theme.bodyFont,
          }),
        ],
      })
    );
  }

  // 2. Professional Summary
  if (personal.summary?.trim()) {
    children.push(
      makeSectionHeader(
        templateId === "executive" ? "Executive Profile" : "Professional Summary",
        theme
      )
    );
    children.push(
      new Paragraph({
        spacing: { after: 100, line: 276 },
        children: [
          new TextRun({
            text: personal.summary.trim(),
            size: 20, // 10pt
            color: "334155",
            font: theme.bodyFont,
          }),
        ],
      })
    );
  }

  // 3. Work Experience
  if (experience.length > 0) {
    children.push(makeSectionHeader("Work Experience", theme));
    for (const exp of experience) {
      children.push(
        new Paragraph({
          spacing: { before: 100, after: 20 },
          tabStops: [{ type: TabStopType.RIGHT, position: TabStopPosition.MAX }],
          children: [
            new TextRun({
              text: exp.role?.trim() || "Role",
              bold: true,
              size: 21, // 10.5pt
              color: "0F172A",
              font: theme.bodyFont,
            }),
            ...(exp.dates?.trim()
              ? [
                  new TextRun({
                    text: `\t${exp.dates.trim()}`,
                    bold: true,
                    size: 18,
                    color: "64748B",
                    font: theme.bodyFont,
                  }),
                ]
              : []),
          ],
        })
      );

      if (exp.company?.trim()) {
        children.push(
          new Paragraph({
            spacing: { after: 50 },
            children: [
              new TextRun({
                text: exp.company.trim(),
                italics: true,
                bold: true,
                size: 19,
                color: theme.accentHex,
                font: theme.bodyFont,
              }),
            ],
          })
        );
      }

      const bullets = Array.isArray(exp.bullets)
        ? exp.bullets.filter((b) => String(b || "").trim().length > 0)
        : [];
      for (const bullet of bullets) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 40, line: 260 },
            children: [
              new TextRun({
                text: bullet.trim(),
                size: 19,
                color: "334155",
                font: theme.bodyFont,
              }),
            ],
          })
        );
      }
    }
  }

  // 4. Key Projects
  if (projects.length > 0) {
    children.push(makeSectionHeader("Projects", theme));
    for (const proj of projects) {
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 20 },
          tabStops: [{ type: TabStopType.RIGHT, position: TabStopPosition.MAX }],
          children: [
            new TextRun({
              text: proj.name?.trim() || "Project",
              bold: true,
              size: 20,
              color: "0F172A",
              font: theme.bodyFont,
            }),
            ...(proj.link?.trim()
              ? [
                  new TextRun({
                    text: `\t${proj.link.trim()}`,
                    size: 17,
                    color: theme.accentHex,
                    font: theme.bodyFont,
                  }),
                ]
              : []),
          ],
        })
      );

      if (proj.description?.trim()) {
        children.push(
          new Paragraph({
            spacing: { after: 30, line: 250 },
            children: [
              new TextRun({
                text: proj.description.trim(),
                size: 19,
                color: "475569",
                font: theme.bodyFont,
              }),
            ],
          })
        );
      }

      const techList = Array.isArray(proj.technologies)
        ? proj.technologies.filter(Boolean)
        : [];
      if (techList.length > 0) {
        children.push(
          new Paragraph({
            spacing: { after: 60 },
            children: [
              new TextRun({
                text: "Technologies: ",
                bold: true,
                size: 18,
                color: "475569",
                font: theme.bodyFont,
              }),
              new TextRun({
                text: techList.join(", "),
                size: 18,
                color: theme.accentHex,
                font: theme.bodyFont,
              }),
            ],
          })
        );
      }
    }
  }

  // 5. Education
  if (education.length > 0) {
    children.push(makeSectionHeader("Education", theme));
    for (const edu of education) {
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 20 },
          tabStops: [{ type: TabStopType.RIGHT, position: TabStopPosition.MAX }],
          children: [
            new TextRun({
              text: edu.degree?.trim() || "Degree",
              bold: true,
              size: 20,
              color: "0F172A",
              font: theme.bodyFont,
            }),
            ...(edu.year?.trim()
              ? [
                  new TextRun({
                    text: `\t${edu.year.trim()}`,
                    size: 18,
                    color: "64748B",
                    font: theme.bodyFont,
                  }),
                ]
              : []),
          ],
        })
      );
      if (edu.school?.trim()) {
        children.push(
          new Paragraph({
            spacing: { after: 50 },
            children: [
              new TextRun({
                text: edu.school.trim(),
                size: 19,
                color: "475569",
                font: theme.bodyFont,
              }),
            ],
          })
        );
      }
    }
  }

  // 6. Skills
  if (skills.length > 0) {
    children.push(makeSectionHeader("Skills & Competencies", theme));
    children.push(
      new Paragraph({
        spacing: { after: 80, line: 260 },
        children: [
          new TextRun({
            text: skills.join("  •  "),
            size: 19,
            color: "334155",
            font: theme.bodyFont,
          }),
        ],
      })
    );
  }

  // 7. Certifications
  if (certifications.length > 0) {
    children.push(makeSectionHeader("Certifications", theme));
    for (const cert of certifications) {
      children.push(
        new Paragraph({
          spacing: { before: 60, after: 20 },
          tabStops: [{ type: TabStopType.RIGHT, position: TabStopPosition.MAX }],
          children: [
            new TextRun({
              text: cert.name?.trim() || "Certification",
              bold: true,
              size: 20,
              color: "0F172A",
              font: theme.bodyFont,
            }),
            ...(cert.date?.trim()
              ? [
                  new TextRun({
                    text: `\t${cert.date.trim()}`,
                    size: 18,
                    color: "64748B",
                    font: theme.bodyFont,
                  }),
                ]
              : []),
          ],
        })
      );
      const subParts = [cert.issuer?.trim(), cert.link?.trim()].filter(Boolean);
      if (subParts.length > 0) {
        children.push(
          new Paragraph({
            spacing: { after: 40 },
            children: [
              new TextRun({
                text: subParts.join("  •  "),
                size: 18,
                color: "475569",
                font: theme.bodyFont,
              }),
            ],
          })
        );
      }
    }
  }

  // 8. Languages
  if (languages.length > 0) {
    children.push(makeSectionHeader("Languages", theme));
    children.push(
      new Paragraph({
        spacing: { after: 80 },
        children: [
          new TextRun({
            text: languages
              .map((l) => (l.fluency ? `${l.name} (${l.fluency})` : l.name))
              .filter(Boolean)
              .join("  |  "),
            size: 19,
            color: "334155",
            font: theme.bodyFont,
          }),
        ],
      })
    );
  }

  // 9. Interests
  if (interests.length > 0) {
    children.push(makeSectionHeader("Interests", theme));
    children.push(
      new Paragraph({
        spacing: { after: 80 },
        children: [
          new TextRun({
            text: interests.join("  •  "),
            size: 19,
            color: "334155",
            font: theme.bodyFont,
          }),
        ],
      })
    );
  }

  // 10. References
  if (references.length > 0) {
    children.push(makeSectionHeader("References", theme));
    for (const ref of references) {
      const headline = [ref.name?.trim(), ref.position?.trim(), ref.company?.trim()]
        .filter(Boolean)
        .join(" — ");
      children.push(
        new Paragraph({
          spacing: { before: 50, after: 20 },
          children: [
            new TextRun({
              text: headline,
              bold: true,
              size: 19,
              color: "0F172A",
              font: theme.bodyFont,
            }),
          ],
        })
      );
      if (ref.contactInfo?.trim()) {
        children.push(
          new Paragraph({
            spacing: { after: 40 },
            children: [
              new TextRun({
                text: ref.contactInfo.trim(),
                size: 18,
                color: "475569",
                font: theme.bodyFont,
              }),
            ],
          })
        );
      }
    }
  }

  const doc = new Document({
    creator: "JobVanta",
    title: personal.fullName ? `${personal.fullName} - Resume` : "Resume",
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 720, // 0.5 inch
              right: 720,
              bottom: 720,
              left: 720,
            },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}
