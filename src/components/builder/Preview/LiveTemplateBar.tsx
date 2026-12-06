"use client";

import React, { useRef, useState, useEffect } from "react";
import { 
  Palette, 
  Check, 
  ChevronLeft, 
  ChevronRight, 
  Sparkles, 
  Layout, 
  Crown,
  Briefcase,
  Code2,
  Feather,
  Zap,
  Moon,
  SunMedium
} from "lucide-react";
import { TEMPLATES } from "@/constants/templates";
import { toast } from "sonner";

interface LiveTemplateBarProps {
  currentTemplateId: string;
  onSelectTemplate: (templateId: string) => void;
  onOpenFullGallery: () => void;
  isPremium?: boolean;
  onUpgradeRequired?: (templateName: string) => void;
  className?: string;
  compact?: boolean;
}

const TEMPLATE_META: Record<string, { label: string; color: string; bg: string; icon: React.ElementType }> = {
  modern: { label: "Modern", color: "#2563eb", bg: "bg-blue-500", icon: Briefcase },
  executive: { label: "Executive", color: "#b45309", bg: "bg-amber-600", icon: Crown },
  creative: { label: "Creative", color: "#7c3aed", bg: "bg-purple-600", icon: Palette },
  minimalist: { label: "Minimalist", color: "#475569", bg: "bg-slate-600", icon: Feather },
  corporate: { label: "Corporate", color: "#0f766e", bg: "bg-teal-600", icon: Briefcase },
  techpro: { label: "Tech Pro", color: "#0284c7", bg: "bg-sky-600", icon: Code2 },
  elegant: { label: "Elegant", color: "#be123c", bg: "bg-rose-600", icon: Sparkles },
  bold: { label: "Bold", color: "#ea580c", bg: "bg-orange-600", icon: Zap },
  clean: { label: "Clean", color: "#059669", bg: "bg-emerald-600", icon: SunMedium },
  professional_dark: { label: "Dark", color: "#0f172a", bg: "bg-slate-900", icon: Moon },
};

export default function LiveTemplateBar({
  currentTemplateId,
  onSelectTemplate,
  onOpenFullGallery,
  isPremium = true,
  onUpgradeRequired,
  className = "",
  compact = false,
}: LiveTemplateBarProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const checkScroll = () => {
    if (scrollContainerRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollContainerRef.current;
      setCanScrollLeft(scrollLeft > 4);
      setCanScrollRight(scrollLeft < scrollWidth - clientWidth - 4);
    }
  };

  useEffect(() => {
    checkScroll();
    window.addEventListener("resize", checkScroll);
    return () => window.removeEventListener("resize", checkScroll);
  }, []);

  const scroll = (direction: "left" | "right") => {
    if (scrollContainerRef.current) {
      const offset = direction === "left" ? -180 : 180;
      scrollContainerRef.current.scrollBy({ left: offset, behavior: "smooth" });
      setTimeout(checkScroll, 250);
    }
  };

  const handleSelect = (id: string, name: string, premiumTemplate: boolean) => {
    if (premiumTemplate && !isPremium) {
      if (onUpgradeRequired) {
        onUpgradeRequired(name);
      } else {
        toast.info(`"${name}" requires Job Hunter Pro or Career Accelerator.`);
      }
      return;
    }
    if (id === currentTemplateId) return;
    onSelectTemplate(id);
    toast.success(`Switched to ${name} template`, {
      duration: 1800,
      icon: "🎨",
    });
  };

  return (
    <div className={`w-full min-w-0 max-w-full flex items-center gap-1.5 ${className}`}>
      {/* Scroll Left Button */}
      {!compact && (
        <button
          onClick={() => scroll("left")}
          disabled={!canScrollLeft}
          className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center transition-all ${
            canScrollLeft
              ? "bg-white hover:bg-slate-100 text-slate-700 shadow-xs border border-slate-200 active:scale-95 cursor-pointer"
              : "opacity-30 cursor-not-allowed text-slate-400"
          }`}
          title="Scroll templates left"
          aria-label="Scroll left"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Scrollable Templates Pill Strip */}
      <div
        ref={scrollContainerRef}
        onScroll={checkScroll}
        className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-smooth py-0.5 px-0.5"
        style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
      >
        {TEMPLATES.map((tmpl) => {
          const isSelected = tmpl.id === currentTemplateId;
          const meta = TEMPLATE_META[tmpl.id] || {
            label: tmpl.name,
            color: "#2563eb",
            bg: "bg-blue-600",
            icon: Palette,
          };

          return (
            <button
              key={tmpl.id}
              onClick={() => handleSelect(tmpl.id, tmpl.name, tmpl.premium)}
              className={`group relative flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-all duration-150 shrink-0 select-none ${
                isSelected
                  ? "bg-slate-900 text-white shadow-sm ring-2 ring-blue-500 ring-offset-1"
                  : "bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 border border-slate-200 shadow-2xs"
              }`}
              title={`${tmpl.name} (${tmpl.category})${tmpl.premium ? " — Pro" : ""}`}
            >
              {/* Color Dot */}
              <span
                className={`w-2 h-2 rounded-full shrink-0 transition-transform ${
                  isSelected ? "bg-emerald-400 ring-1 ring-emerald-300" : meta.bg
                }`}
              />

              {/* Template Label */}
              <span className="whitespace-nowrap tracking-tight text-[11px]">
                {meta.label}
              </span>

              {tmpl.premium && !isSelected && (
                <Crown className="w-2.5 h-2.5 text-amber-500 shrink-0" />
              )}

              {/* Checkmark for Selected */}
              {isSelected && (
                <Check className="w-3 h-3 text-emerald-400 shrink-0 ml-0.5" />
              )}
            </button>
          );
        })}
      </div>

      {/* Scroll Right Button */}
      {!compact && (
        <button
          onClick={() => scroll("right")}
          disabled={!canScrollRight}
          className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center transition-all ${
            canScrollRight
              ? "bg-white hover:bg-slate-100 text-slate-700 shadow-xs border border-slate-200 active:scale-95 cursor-pointer"
              : "opacity-30 cursor-not-allowed text-slate-400"
          }`}
          title="Scroll templates right"
          aria-label="Scroll right"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      )}

      {/* All Templates Full Gallery Button */}
      <button
        onClick={onOpenFullGallery}
        className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-black transition-all active:scale-95 shadow-2xs ml-0.5"
        title="Open full design gallery modal with preview images"
      >
        <Layout className="w-3 h-3 text-blue-600" />
        <span className="whitespace-nowrap">Gallery</span>
      </button>
    </div>
  );
}
