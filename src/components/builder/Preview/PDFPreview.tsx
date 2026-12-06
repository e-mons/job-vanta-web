"use client";

import React, { useEffect, useState } from 'react';
import { PDFViewer } from '@react-pdf/renderer';
import { ResumeData } from '@/store/useResumeStore';
import { ResumeDocument } from './ResumeDocument';

interface PDFPreviewProps {
  data: ResumeData;
  templateId?: string;
}

export default function PDFPreview({ data, templateId }: PDFPreviewProps) {
  const [debouncedData, setDebouncedData] = useState<ResumeData>(data);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedData(data);
    }, 350);
    return () => clearTimeout(timer);
  }, [data]);

  return (
    <div className="w-full h-full rounded-xl overflow-hidden shadow-2xl bg-white">
      <PDFViewer className="w-full h-full" showToolbar={false}>
        <ResumeDocument data={debouncedData} templateId={templateId} />
      </PDFViewer>
    </div>
  );
}
