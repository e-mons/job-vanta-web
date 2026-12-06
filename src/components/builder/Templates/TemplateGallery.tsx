"use client";

import React, { useState } from 'react';
import { useResumeStore } from '@/store/useResumeStore';
import { useSubscriptionStore } from '@/store/useSubscription';
import { Check, Crown, Layout, Palette, Zap, X, Sparkles, ShieldCheck } from 'lucide-react';
import { TEMPLATES, CATEGORIES } from '@/constants/templates';
import Image from 'next/image';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';

export default function TemplateGallery({
  onClose,
  onUpgradeRequired,
}: {
  onClose?: () => void;
  onUpgradeRequired?: (templateName: string) => void;
}) {
  const { templateId, setTemplateId } = useResumeStore();
  const { isPremium } = useSubscriptionStore();
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const hasPremium = isPremium();

  const filteredTemplates = activeCategory === 'All'
    ? TEMPLATES
    : TEMPLATES.filter(t => t.category === activeCategory);

  return (
    <div className="flex flex-col h-full bg-slate-50">
      {/* Compact Header */}
      <div className="px-6 py-4 bg-white border-b border-slate-200 flex items-center justify-between shrink-0 sticky top-0 z-20 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center shadow-md shadow-blue-600/20 text-white shrink-0">
            <Layout className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                Switch <span className="text-blue-600">Template</span>
              </h2>
              <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase tracking-wider border border-emerald-200">
                <ShieldCheck className="w-3 h-3 text-emerald-500" />
                Content Safe & Preserved
              </span>
            </div>
            <p className="text-xs font-medium text-slate-500">
              Click any design to transform your resume instantly. Zero data loss.
            </p>
          </div>
        </div>

        {onClose && (
          <button 
            onClick={onClose}
            className="p-2 hover:bg-slate-100 rounded-xl transition-colors text-slate-400 hover:text-slate-700 cursor-pointer"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Slim Category Filter Bar */}
      <div className="px-6 py-2.5 bg-slate-50/95 backdrop-blur-md border-b border-slate-200/80 sticky top-[65px] z-10 flex items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              onClick={() => setActiveCategory(cat)}
              className={`px-3.5 py-1 rounded-full text-xs font-black transition-all cursor-pointer ${
                activeCategory === cat
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                  : 'bg-white text-slate-600 border border-slate-200 hover:border-slate-300 hover:text-slate-900'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <span className="text-[11px] font-bold text-slate-400 shrink-0 hidden sm:inline">
          {filteredTemplates.length} Designs
        </span>
      </div>

      {/* Main Template Grid Area: Expanded view displaying quite a number of templates at a glance */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 sm:gap-5 pb-8">
          <AnimatePresence mode="popLayout">
            {filteredTemplates.map((t, index) => {
              const isSelected = templateId === t.id;
              
              return (
                <motion.div
                  key={t.id}
                  layout
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ duration: 0.2, delay: index * 0.02 }}
                  className="space-y-2 flex flex-col"
                >
                  <button
                    onClick={() => {
                      if (t.premium && !hasPremium) {
                        if (onUpgradeRequired) {
                          onUpgradeRequired(t.name);
                        } else {
                          toast.info(`"${t.name}" is a Pro template. Upgrade to unlock all 10 templates.`);
                        }
                        return;
                      }
                      setTemplateId(t.id);
                      toast.success(`Switched to ${t.name} template`, { duration: 1800, icon: '🎨' });
                      if (onClose) setTimeout(onClose, 250);
                    }}
                    className={`group relative w-full aspect-[1/1.4] rounded-2xl border-3 transition-all duration-300 overflow-hidden shadow-lg cursor-pointer ${
                      isSelected 
                        ? 'border-blue-600 ring-4 ring-blue-500/20 scale-[1.02]' 
                        : 'border-white hover:border-blue-400 hover:scale-[1.02] hover:shadow-xl'
                    }`}
                  >
                    {/* Image Preview */}
                    <div className="absolute inset-0 transition-transform duration-500 group-hover:scale-105">
                      <Image 
                        src={t.image} 
                        alt={t.name}
                        fill
                        sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 20vw"
                        className="object-cover"
                      />
                    </div>

                    {/* Hover Overlay */}
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-900/30 to-transparent opacity-0 group-hover:opacity-100 transition-all duration-200 flex flex-col items-center justify-end p-3">
                      <div className="px-3.5 py-1.5 rounded-xl bg-white text-slate-900 font-black shadow-xl text-[11px] flex items-center gap-1.5 active:scale-95">
                        <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                        Apply Design
                      </div>
                    </div>

                    {/* Selection Overlay */}
                    {isSelected && (
                      <div className="absolute inset-0 bg-blue-600/15 backdrop-blur-[1px] flex items-center justify-center">
                        <div className="w-12 h-12 rounded-full bg-blue-600 flex items-center justify-center shadow-xl animate-in zoom-in duration-200">
                          <Check className="w-6 h-6 text-white" />
                        </div>
                      </div>
                    )}

                    {/* Premium Tag */}
                    {t.premium && (
                      <div className="absolute top-2.5 left-2.5">
                        <div className="px-2 py-0.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 text-white text-[9px] font-black flex items-center gap-1 shadow-md border border-white/20">
                          <Crown className="w-2.5 h-2.5" /> PRO
                        </div>
                      </div>
                    )}
                  </button>
                  
                  {/* Template Meta */}
                  <div className="px-1 flex items-center justify-between">
                    <div className="min-w-0 pr-1">
                      <h3 className="font-extrabold text-slate-900 truncate text-xs">
                        {t.name}
                      </h3>
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        {t.category}
                      </p>
                    </div>

                    {t.tag && (
                      <span className="shrink-0 text-[9px] font-black text-blue-600 uppercase tracking-wider bg-blue-50 px-1.5 py-0.5 rounded border border-blue-100">
                        {t.tag}
                      </span>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
