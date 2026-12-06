import {
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import {
  type CoverLetterLetterhead,
  splitCoverLetterParagraphs,
} from "@/utils/coverLetterHelpers";

/**
 * Generates an ATS-clean, business-letterhead Word (.docx) Buffer for a cover letter.
 */
export async function buildCoverLetterDocxBuffer(
  letterhead: CoverLetterLetterhead,
  content: string
): Promise<Buffer> {
  const children: Paragraph[] = [];

  const contactParts = [
    letterhead.email,
    letterhead.phone,
    letterhead.location,
    letterhead.website,
  ].filter(Boolean);

  if (letterhead.candidateName) {
    children.push(
      new Paragraph({
        spacing: { after: 60 },
        children: [
          new TextRun({
            text: letterhead.candidateName,
            bold: true,
            size: 36, // 18pt
            color: "0F172A",
            font: "Calibri",
          }),
        ],
      })
    );
  }

  if (contactParts.length > 0) {
    children.push(
      new Paragraph({
        spacing: { after: 220 },
        border: {
          bottom: {
            color: "2563EB",
            space: 8,
            style: BorderStyle.SINGLE,
            size: 10,
          },
        },
        children: [
          new TextRun({
            text: contactParts.join("  •  "),
            size: 20, // 10pt
            color: "475569",
            font: "Calibri",
          }),
        ],
      })
    );
  }

  children.push(
    new Paragraph({
      spacing: { before: 120, after: 140 },
      children: [
        new TextRun({
          text: letterhead.dateLabel,
          size: 21,
          color: "64748B",
          font: "Calibri",
        }),
      ],
    })
  );

  if (letterhead.recipientName) {
    children.push(
      new Paragraph({
        spacing: { after: 40 },
        children: [
          new TextRun({
            text: letterhead.recipientName,
            bold: true,
            size: 22,
            color: "0F172A",
            font: "Calibri",
          }),
        ],
      })
    );
  }

  if (letterhead.companyName) {
    children.push(
      new Paragraph({
        spacing: { after: 40 },
        children: [
          new TextRun({
            text: letterhead.companyName,
            bold: true,
            size: 22,
            color: "0F172A",
            font: "Calibri",
          }),
        ],
      })
    );
  }

  if (letterhead.targetJobTitle) {
    children.push(
      new Paragraph({
        spacing: { after: 200 },
        children: [
          new TextRun({
            text: `Re: Application for ${letterhead.targetJobTitle}`,
            italics: true,
            size: 21,
            color: "334155",
            font: "Calibri",
          }),
        ],
      })
    );
  }

  const paragraphs = splitCoverLetterParagraphs(content);
  for (const para of paragraphs) {
    const lines = para.split("\n");
    const runs: TextRun[] = [];
    lines.forEach((line, idx) => {
      runs.push(
        new TextRun({
          text: line,
          size: 22, // 11pt
          color: "1E293B",
          font: "Calibri",
          break: idx > 0 ? 1 : undefined,
        })
      );
    });

    children.push(
      new Paragraph({
        spacing: { after: 180, line: 300 },
        children: runs,
      })
    );
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1080,
              right: 1152,
              bottom: 1080,
              left: 1152,
            },
          },
        },
        children,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
