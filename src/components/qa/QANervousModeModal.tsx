"use client";

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Heart, Sparkles, CheckCircle2, ArrowRight, Wind } from "lucide-react";
import type { NervousModePayload } from "@shared/types/qa";

interface QANervousModeModalProps {
  isOpen: boolean;
  onClose: () => void;
  data: NervousModePayload | null;
  onStartPractice?: (questionId?: string) => void;
}

const BREATH_PHASES = [
  { label: "Breathe in slowly", duration: 4, hint: "Through your nose" },
  { label: "Hold gently", duration: 4, hint: "Relax your shoulders" },
  { label: "Exhale slowly", duration: 6, hint: "Release the tension" },
] as const;

export default function QANervousModeModal({
  isOpen,
  onClose,
  data,
  onStartPractice,
}: QANervousModeModalProps) {
  const [breathingActive, setBreathingActive] = useState(false);
  const [phaseIdx, setPhaseIdx] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState<number>(BREATH_PHASES[0].duration);
  const [cyclesDone, setCyclesDone] = useState(0);

  useEffect(() => {
    if (!isOpen) {
      setBreathingActive(false);
      setPhaseIdx(0);
      setSecondsLeft(BREATH_PHASES[0].duration);
      setCyclesDone(0);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!breathingActive) return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev > 1) return prev - 1;
        setPhaseIdx((currPhase) => {
          const next = (currPhase + 1) % BREATH_PHASES.length;
          if (next === 0) {
            setCyclesDone((c) => c + 1);
          }
          setSecondsLeft(BREATH_PHASES[next].duration);
          return next;
        });
        return prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [breathingActive]);

  if (!isOpen || !data) return null;

  const currentPhase = BREATH_PHASES[phaseIdx];

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="bg-white rounded-[36px] shadow-2xl border border-slate-100 w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh]"
        >
          {/* Header */}
          <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-teal-50/80 to-blue-50/50">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-teal-600 text-white flex items-center justify-center shadow-md shadow-teal-600/20">
                <Heart className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-black text-slate-900 text-lg">Take a Breath</h3>
                <p className="text-xs text-slate-500 font-medium">
                  Ground yourself in 60 seconds before speaking with {data.companyName}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl hover:bg-white/80 text-slate-400 hover:text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body Content */}
          <div className="p-6 sm:p-8 overflow-y-auto space-y-6 flex-1 text-left">
            {/* Calm Guided Breathing Pacer (4-4-6) */}
            <div className="p-4 rounded-2xl bg-gradient-to-r from-teal-50 to-cyan-50/70 border border-teal-200/80 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center font-black text-sm transition-all ${
                    breathingActive
                      ? "bg-teal-600 text-white scale-105 shadow-md shadow-teal-600/25"
                      : "bg-white text-teal-700 border border-teal-200"
                  }`}
                >
                  {breathingActive ? `${secondsLeft}s` : <Wind className="w-5 h-5" />}
                </div>
                <div>
                  <p className="text-xs font-black text-teal-950">
                    {breathingActive ? currentPhase.label : "4-4-6 Calm Breathing Pacer"}
                  </p>
                  <p className="text-[11px] text-teal-700 font-medium">
                    {breathingActive
                      ? `${currentPhase.hint}${cyclesDone > 0 ? ` • ${cyclesDone} cycle${cyclesDone > 1 ? "s" : ""} done` : ""}`
                      : "Inhale 4s, hold 4s, exhale 6s to steady your voice."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (breathingActive) {
                    setBreathingActive(false);
                  } else {
                    setPhaseIdx(0);
                    setSecondsLeft(BREATH_PHASES[0].duration);
                    setBreathingActive(true);
                  }
                }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
                  breathingActive
                    ? "bg-white text-teal-800 border border-teal-200 hover:bg-teal-50"
                    : "bg-teal-600 hover:bg-teal-700 text-white shadow-xs"
                }`}
              >
                {breathingActive ? "Pause" : "Start"}
              </button>
            </div>

            {/* 3 Things to Remember */}
            <div className="space-y-3">
              <span className="text-[10px] font-black uppercase tracking-widest text-teal-800 block">
                Remember These 3 Truths
              </span>

              <div className="space-y-2.5">
                {(data.threeThingsToRemember || []).map((fact, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-2xl bg-teal-50/50 border border-teal-100 flex items-start gap-3"
                  >
                    <CheckCircle2 className="w-4 h-4 text-teal-600 mt-0.5 shrink-0" />
                    <p className="text-xs sm:text-sm text-teal-950 font-medium leading-relaxed">
                      {fact}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Strongest Example */}
            {data.strongestExample && (
              <div className="p-5 rounded-3xl bg-slate-50 border border-slate-100 space-y-1.5">
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block">
                  Your Go-To Career Story
                </span>
                <p className="text-xs sm:text-sm text-slate-800 font-bold">
                  {data.strongestExample.role}
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {data.strongestExample.story}
                </p>
              </div>
            )}

            {/* Main Role Objective */}
            <div className="p-4 rounded-2xl bg-blue-50/40 border border-blue-100 text-xs text-blue-950 space-y-1">
              <span className="font-bold text-blue-900 block">
                What {data.companyName} needs most:
              </span>
              <p className="text-slate-700">{data.employerTopNeed}</p>
            </div>

            {/* First Question Warm-Up Preview */}
            {data.firstQuestion?.question_text && (
              <div className="p-4 rounded-2xl bg-slate-900 text-white space-y-1">
                <span className="text-[10px] font-black uppercase tracking-widest text-teal-300 block">
                  Warm-Up First Question
                </span>
                <p className="text-xs sm:text-sm font-bold leading-snug">
                  &ldquo;{data.firstQuestion.question_text}&rdquo;
                </p>
              </div>
            )}
          </div>

          {/* Footer with Practice Trigger */}
          <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Close
            </button>

            {onStartPractice && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartPractice(data.firstQuestion?.id);
                }}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl font-bold text-xs shadow-md shadow-teal-600/20 transition-all cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                Practise First Question
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
