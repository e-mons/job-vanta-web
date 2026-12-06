"use client";

import { motion } from "framer-motion";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import Link from "next/link";
import {
  Mail,
  Clock,
  Globe,
  Headphones,
  MessageSquare,
  Send,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import Navbar from "@/components/landing/Navbar";
import Footer from "@/components/landing/Footer";
import {
  CONTACT_SUBJECTS,
  contactSubmissionSchema,
  type ContactSubmissionInput,
} from "@/utils/marketingHelpers";

export default function ContactPage() {
  const [submitStatus, setSubmitStatus] = useState<"idle" | "success" | "error">("idle");
  const [submitError, setSubmitError] = useState("");

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ContactSubmissionInput>({
    resolver: zodResolver(contactSubmissionSchema),
    defaultValues: {
      subject: "General Inquiry",
      website: "",
    },
  });

  const onSubmit = async (data: ContactSubmissionInput) => {
    try {
      setSubmitStatus("idle");
      setSubmitError("");

      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to send message. Please try again.");
      }

      setSubmitStatus("success");
      reset({ name: "", email: "", subject: "General Inquiry", message: "", website: "" });
    } catch (err: any) {
      console.error("Contact form error:", err);
      setSubmitError(err?.message || "Failed to send message. Please try again.");
      setSubmitStatus("error");
    }
  };

  return (
    <main className="min-h-screen bg-white">
      <Navbar isDark={true} />

      <section className="pt-40 pb-24 relative overflow-hidden">
        {/* Background Decor */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-6xl h-full bg-[radial-gradient(circle_at_50%_50%,rgba(59,130,246,0.03),transparent_70%)] pointer-events-none" />

        <div className="max-w-7xl mx-auto px-4 sm:px-8 lg:px-16 relative z-10">
          <div className="grid lg:grid-cols-2 gap-16 lg:gap-20">
            {/* Left Content */}
            <div>
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-blue-100 bg-blue-50 text-blue-600 mb-6"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span className="text-[10px] font-black uppercase tracking-widest">Get In Touch</span>
              </motion.div>

              <h1 className="text-4xl sm:text-5xl md:text-6xl font-black tracking-tight text-slate-900 mb-8 leading-tight">
                Let&apos;s start a <br className="sm:hidden" />
                <span className="text-blue-600">Conversation.</span>
              </h1>

              <p className="text-lg text-slate-500 font-medium leading-relaxed mb-12 max-w-lg">
                Have questions about our AI resume tools, Prepare Me interview coach, or billing plans? Our team is here to support you every step of the way.
              </p>

              <div className="space-y-8">
                <a
                  href="mailto:support@jobvanta.ai"
                  className="flex items-start gap-6 group"
                >
                  <div className="w-14 h-14 rounded-2xl bg-blue-50 flex items-center justify-center shrink-0 group-hover:bg-blue-600 transition-colors">
                    <Mail className="w-6 h-6 text-blue-600 group-hover:text-white transition-colors" />
                  </div>
                  <div>
                    <p className="text-xs font-black text-slate-400 uppercase tracking-widest mb-1">
                      Email Support
                    </p>
                    <p className="text-xl font-bold text-slate-900 group-hover:text-blue-600 transition-colors">
                      support@jobvanta.ai
                    </p>
                    <p className="text-xs font-medium text-slate-500 mt-0.5">
                      For account, billing, and partnership inquiries
                    </p>
                  </div>
                </a>

                <div className="flex items-start gap-6 group">
                  <div className="w-14 h-14 rounded-2xl bg-blue-50 flex items-center justify-center shrink-0">
                    <Clock className="w-6 h-6 text-blue-600" />
                  </div>
                  <div>
                    <p className="text-xs font-black text-slate-400 uppercase tracking-widest mb-1">
                      Support Hours &amp; Response Time
                    </p>
                    <p className="text-xl font-bold text-slate-900">Within 24 Hours</p>
                    <p className="text-xs font-medium text-slate-500 mt-0.5">
                      Mon–Fri, 9:00 AM – 6:00 PM EST • Priority SLA for Pro &amp; Accelerator
                    </p>
                  </div>
                </div>

                <Link
                  href="/dashboard/support"
                  className="flex items-start gap-6 group"
                >
                  <div className="w-14 h-14 rounded-2xl bg-blue-50 flex items-center justify-center shrink-0 group-hover:bg-blue-600 transition-colors">
                    <Headphones className="w-6 h-6 text-blue-600 group-hover:text-white transition-colors" />
                  </div>
                  <div>
                    <p className="text-xs font-black text-slate-400 uppercase tracking-widest mb-1">
                      Already Have an Account?
                    </p>
                    <p className="text-xl font-bold text-slate-900 group-hover:text-blue-600 transition-colors inline-flex items-center gap-2">
                      Open Live Support Hub
                      <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                    </p>
                    <p className="text-xs font-medium text-slate-500 mt-0.5">
                      Chat live with a human specialist with your resume context attached
                    </p>
                  </div>
                </Link>

                <div className="flex items-start gap-6">
                  <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center shrink-0">
                    <Globe className="w-6 h-6 text-slate-600" />
                  </div>
                  <div>
                    <p className="text-xs font-black text-slate-400 uppercase tracking-widest mb-1">
                      Operations
                    </p>
                    <p className="text-lg font-bold text-slate-900">
                      Global Remote-First Team • jobvanta.ai
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Form Card */}
            <motion.div
              initial={{ opacity: 0, x: 50 }}
              animate={{ opacity: 1, x: 0 }}
              className="bg-white p-6 sm:p-10 md:p-12 rounded-[2rem] sm:rounded-[3.5rem] shadow-2xl shadow-blue-900/10 border border-slate-100 relative"
            >
              <div className="absolute -top-10 -right-10 w-40 h-40 bg-blue-400/5 rounded-full -z-10 animate-float" />
              <div
                className="absolute -bottom-10 -left-10 w-32 h-32 bg-blue-400/5 rounded-full -z-10 animate-float"
                style={{ animationDelay: "1s" }}
              />

              <form className="space-y-6" onSubmit={handleSubmit(onSubmit)} noValidate>
                {/* Hidden anti-spam honeypot field */}
                <div className="hidden" aria-hidden="true">
                  <label htmlFor="contact-website">Website</label>
                  <input
                    id="contact-website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    {...register("website")}
                  />
                </div>

                <div className="grid md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-900 uppercase tracking-widest ml-1">
                      Full Name
                    </label>
                    <input
                      {...register("name")}
                      type="text"
                      placeholder="Alex Morgan"
                      className={`w-full px-6 py-4 rounded-2xl bg-slate-50 border-none ${
                        errors.name
                          ? "ring-2 ring-rose-500 bg-rose-50/50"
                          : "focus:ring-2 focus:ring-blue-600"
                      } font-medium transition-all`}
                    />
                    {errors.name && (
                      <span className="text-xs font-bold text-rose-500 ml-1">
                        {errors.name.message}
                      </span>
                    )}
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-black text-slate-900 uppercase tracking-widest ml-1">
                      Email Address
                    </label>
                    <input
                      {...register("email")}
                      type="email"
                      placeholder="alex@example.com"
                      className={`w-full px-6 py-4 rounded-2xl bg-slate-50 border-none ${
                        errors.email
                          ? "ring-2 ring-rose-500 bg-rose-50/50"
                          : "focus:ring-2 focus:ring-blue-600"
                      } font-medium transition-all`}
                    />
                    {errors.email && (
                      <span className="text-xs font-bold text-rose-500 ml-1">
                        {errors.email.message}
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-black text-slate-900 uppercase tracking-widest ml-1">
                    Subject
                  </label>
                  <select
                    {...register("subject")}
                    className={`w-full px-6 py-4 rounded-2xl bg-slate-50 border-none ${
                      errors.subject
                        ? "ring-2 ring-rose-500 bg-rose-50/50"
                        : "focus:ring-2 focus:ring-blue-600"
                    } font-medium transition-all appearance-none`}
                  >
                    {CONTACT_SUBJECTS.map((subj) => (
                      <option key={subj} value={subj}>
                        {subj}
                      </option>
                    ))}
                  </select>
                  {errors.subject && (
                    <span className="text-xs font-bold text-rose-500 ml-1">
                      {errors.subject.message}
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-black text-slate-900 uppercase tracking-widest ml-1">
                    Message
                  </label>
                  <textarea
                    {...register("message")}
                    rows={4}
                    placeholder="How can we help you?"
                    className={`w-full px-6 py-4 rounded-2xl bg-slate-50 border-none ${
                      errors.message
                        ? "ring-2 ring-rose-500 bg-rose-50/50"
                        : "focus:ring-2 focus:ring-blue-600"
                    } font-medium transition-all resize-none`}
                  />
                  {errors.message && (
                    <span className="text-xs font-bold text-rose-500 ml-1">
                      {errors.message.message}
                    </span>
                  )}
                </div>

                {submitStatus === "success" && (
                  <div className="p-4 rounded-2xl bg-emerald-50 text-emerald-600 text-sm font-bold text-center border border-emerald-100 flex items-center justify-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Your message has been received! Our team will respond within 24 hours.</span>
                  </div>
                )}

                {submitStatus === "error" && (
                  <div className="p-4 rounded-2xl bg-rose-50 text-rose-600 text-sm font-bold text-center border border-rose-100 flex items-center justify-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{submitError}</span>
                  </div>
                )}

                <button
                  disabled={isSubmitting}
                  type="submit"
                  className="w-full py-5 rounded-2xl bg-blue-600 text-white font-black flex items-center justify-center gap-3 shadow-lg shadow-blue-600/30 hover:bg-blue-700 hover:-translate-y-1 transition-all disabled:opacity-70 disabled:hover:translate-y-0 disabled:cursor-not-allowed cursor-pointer"
                >
                  <span>{isSubmitting ? "Sending..." : "Send Message"}</span>
                  <Send className="w-5 h-5" />
                </button>
              </form>
            </motion.div>
          </div>
        </div>
      </section>

      <Footer />
    </main>
  );
}
