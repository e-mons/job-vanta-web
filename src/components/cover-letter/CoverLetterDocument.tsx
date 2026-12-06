import React from "react";
import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import {
  type CoverLetterLetterhead,
  splitCoverLetterParagraphs,
} from "@/utils/coverLetterHelpers";

interface CoverLetterDocumentProps {
  letterhead: CoverLetterLetterhead;
  content: string;
}

const styles = StyleSheet.create({
  page: {
    paddingTop: 52,
    paddingBottom: 52,
    paddingHorizontal: 56,
    fontFamily: "Helvetica",
    fontSize: 10.5,
    lineHeight: 1.55,
    color: "#1e293b",
    backgroundColor: "#ffffff",
  },
  header: {
    borderBottomWidth: 1.5,
    borderBottomColor: "#2563eb",
    paddingBottom: 14,
    marginBottom: 22,
  },
  candidateName: {
    fontSize: 20,
    fontFamily: "Helvetica-Bold",
    color: "#0f172a",
    marginBottom: 5,
    letterSpacing: -0.2,
  },
  contactRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    fontSize: 9.5,
    color: "#475569",
  },
  contactItem: {
    fontSize: 9.5,
    color: "#475569",
  },
  metaBlock: {
    marginBottom: 18,
  },
  dateText: {
    fontSize: 10,
    color: "#64748b",
    marginBottom: 8,
  },
  recipientText: {
    fontSize: 10.5,
    fontFamily: "Helvetica-Bold",
    color: "#0f172a",
    marginBottom: 2,
  },
  roleSubject: {
    fontSize: 10,
    color: "#334155",
  },
  body: {
    gap: 11,
  },
  paragraph: {
    fontSize: 10.5,
    lineHeight: 1.6,
    color: "#1e293b",
    textAlign: "left",
  },
});

export function CoverLetterDocument({
  letterhead,
  content,
}: CoverLetterDocumentProps) {
  const contactParts = [
    letterhead.email,
    letterhead.phone,
    letterhead.location,
    letterhead.website,
  ].filter(Boolean);

  const paragraphs = splitCoverLetterParagraphs(content);

  return (
    <Document
      title={`Cover Letter${letterhead.targetJobTitle ? ` - ${letterhead.targetJobTitle}` : ""}`}
      author={letterhead.candidateName || "JobVanta Candidate"}
    >
      <Page size="A4" style={styles.page}>
        {/* Candidate Letterhead */}
        {(letterhead.candidateName || contactParts.length > 0) && (
          <View style={styles.header}>
            {letterhead.candidateName ? (
              <Text style={styles.candidateName}>{letterhead.candidateName}</Text>
            ) : null}
            {contactParts.length > 0 ? (
              <View style={styles.contactRow}>
                <Text style={styles.contactItem}>{contactParts.join("  •  ")}</Text>
              </View>
            ) : null}
          </View>
        )}

        {/* Date & Recipient Metadata */}
        <View style={styles.metaBlock}>
          <Text style={styles.dateText}>{letterhead.dateLabel}</Text>
          {letterhead.recipientName ? (
            <Text style={styles.recipientText}>{letterhead.recipientName}</Text>
          ) : null}
          {letterhead.companyName ? (
            <Text style={styles.recipientText}>{letterhead.companyName}</Text>
          ) : null}
          {letterhead.targetJobTitle ? (
            <Text style={styles.roleSubject}>
              Re: Application for {letterhead.targetJobTitle}
            </Text>
          ) : null}
        </View>

        {/* Letter Body */}
        <View style={styles.body}>
          {paragraphs.map((para, idx) => (
            <Text key={idx} style={styles.paragraph}>
              {para}
            </Text>
          ))}
        </View>
      </Page>
    </Document>
  );
}
