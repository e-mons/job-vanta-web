"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ShieldCheck,
  Sparkles,
  ArrowLeft,
  LogOut,
  Sliders,
  Users,
  Headphones,
  LayoutDashboard,
  CreditCard,
  Tag,
  Cpu,
  UserCheck,
  Menu,
  X,
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { adminSignOut } from "../login/actions";
import {
  canAccessAdminSection,
  type AdminSectionKey,
} from "@/utils/adminRbac";
import {
  evaluatePasswordStrength,
  MIN_NEW_PASSWORD_LENGTH,
} from "@/utils/passwordStrength";
import type { AdminRole } from "@shared/types/adminQa";

interface AdminClientLayoutProps {
  adminUserId: string;
  adminEmail: string;
  adminRole: AdminRole;
  children: React.ReactNode;
}

interface NavItem {
  sectionKey: AdminSectionKey;
  icon: React.ReactNode;
  label: string;
  href: string;
  exact?: boolean;
}

export default function AdminClientLayout({
  adminEmail,
  adminRole,
  children,
}: AdminClientLayoutProps) {
  const pathname = usePathname();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Password change state
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const rawNavSections: Array<{ title: string; items: NavItem[] }> = [
    {
      title: "Commercial & Revenue",
      items: [
        {
          sectionKey: "overview",
          icon: <LayoutDashboard className="w-4 h-4" />,
          label: "Executive Overview",
          href: "/admin",
          exact: true,
        },
        {
          sectionKey: "billing",
          icon: <CreditCard className="w-4 h-4" />,
          label: "Subscriptions & Billing",
          href: "/admin/billing",
        },
        {
          sectionKey: "promos",
          icon: <Tag className="w-4 h-4" />,
          label: "Promo Codes & Discounts",
          href: "/admin/promos",
        },
      ],
    },
    {
      title: "Operations & Intelligence",
      items: [
        {
          sectionKey: "users",
          icon: <Users className="w-4 h-4" />,
          label: "Candidate Directory",
          href: "/admin/users",
        },
        {
          sectionKey: "ai_costs",
          icon: <Cpu className="w-4 h-4" />,
          label: "AI Margin & Quotas",
          href: "/admin/ai-costs",
        },
        {
          sectionKey: "staff",
          icon: <UserCheck className="w-4 h-4" />,
          label: "Staff & Team Roster",
          href: "/admin/staff",
        },
      ],
    },
    {
      title: "Service & Quality",
      items: [
        {
          sectionKey: "support",
          icon: <Headphones className="w-4 h-4" />,
          label: "Live Customer Support",
          href: "/admin/support",
        },
        {
          sectionKey: "qa",
          icon: <Sparkles className="w-4 h-4" />,
          label: "AI Q&A Operations",
          href: "/admin/qa",
        },
      ],
    },
  ];

  // Filter sections strictly by the active staff role
  const navSections = rawNavSections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) =>
        canAccessAdminSection(adminRole, item.sectionKey)
      ),
    }))
    .filter((section) => section.items.length > 0);

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await adminSignOut();
    } catch {
      // Next.js redirect throws NEXT_REDIRECT; fallback to login if network error
      setSigningOut(false);
    }
  };

  const passwordStrength = evaluatePasswordStrength(newPassword);

  const renderSidebarInner = (closeDrawer?: () => void) => (
    <div className="p-6 flex flex-col h-full overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-6 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-blue-500/20 shrink-0">
            <ShieldCheck className="w-6 h-6 text-white" />
          </div>
          <div className="min-w-0">
            <span className="text-base font-black tracking-tight block truncate">
              JobVanta Operations
            </span>
            <span className="text-[11px] font-semibold text-blue-400 uppercase tracking-wider block truncate">
              {adminRole === "super_admin" ? "Executive Control Suite" : adminRole.replace(/_/g, " ")}
            </span>
          </div>
        </div>
        {closeDrawer && (
          <button
            type="button"
            onClick={closeDrawer}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 lg:hidden cursor-pointer"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Navigation */}
      <nav className="space-y-5 flex-1">
        {navSections.map((section, sIdx) => (
          <div key={sIdx} className="space-y-1">
            <p className="px-4 text-[10px] font-bold uppercase tracking-wider text-slate-400/80 mb-2">
              {section.title}
            </p>
            {section.items.map((item) => {
              const active = item.exact
                ? pathname === item.href
                : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={closeDrawer}
                  className={`flex items-center gap-3 px-4 py-2.5 rounded-xl font-semibold text-xs transition-all ${
                    active
                      ? "bg-blue-600 text-white shadow-lg shadow-blue-600/30"
                      : "text-slate-400 hover:text-white hover:bg-slate-800/60"
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Footer Navigation */}
      <div className="pt-4 border-t border-slate-800/80 space-y-2">
        <Link
          href="/dashboard"
          onClick={closeDrawer}
          className="flex items-center gap-3 px-4 py-2.5 rounded-xl font-semibold text-sm text-slate-400 hover:text-white hover:bg-slate-800/60 transition-all"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to App</span>
        </Link>

        {/* Admin Badge, Password Change & Sign Out */}
        <div className="p-3 bg-slate-800/40 rounded-xl border border-slate-800/60 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-blue-600/20 text-blue-400 flex items-center justify-center font-bold text-xs uppercase shrink-0">
                {adminEmail?.[0] || "A"}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-white truncate">{adminEmail}</p>
                <p className="text-[10px] text-emerald-400 font-medium capitalize">
                  {adminRole?.replace(/_/g, " ")}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  closeDrawer?.();
                  setIsPasswordModalOpen(true);
                }}
                title="Change Staff Password"
                className="p-1.5 text-slate-400 hover:text-blue-400 hover:bg-slate-700/50 rounded-lg transition-colors cursor-pointer shrink-0"
              >
                <Sliders className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={signingOut}
                onClick={handleSignOut}
                title="Sign out of Operations Portal"
                className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-700/50 rounded-lg transition-colors cursor-pointer shrink-0 disabled:opacity-50"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Admin Sidebar */}
      <aside className="w-72 bg-[#0d1b2e] text-white hidden lg:flex flex-col fixed inset-y-0 left-0 z-50 border-r border-slate-800">
        {renderSidebarInner()}
      </aside>

      {/* Mobile / Tablet Admin Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#0d1b2e] text-white flex flex-col z-10 border-r border-slate-800 shadow-2xl">
            {renderSidebarInner(() => setMobileNavOpen(false))}
          </aside>
        </div>
      )}

      {/* Staff Password Change Modal */}
      {isPasswordModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-slate-800 rounded-3xl p-6 max-w-sm w-full shadow-2xl text-white space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">Change Staff Password</h3>
              <button
                type="button"
                onClick={() => {
                  setIsPasswordModalOpen(false);
                  setPasswordMsg(null);
                  setNewPassword("");
                }}
                className="text-slate-400 hover:text-white text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            {passwordMsg && (
              <div
                className={`p-3 rounded-xl text-xs font-semibold ${
                  passwordMsg.type === "success"
                    ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                    : "bg-red-500/10 text-red-400 border border-red-500/20"
                }`}
              >
                {passwordMsg.text}
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setPasswordLoading(true);
                setPasswordMsg(null);
                if (newPassword.length < MIN_NEW_PASSWORD_LENGTH) {
                  setPasswordMsg({
                    type: "error",
                    text: `Password must be at least ${MIN_NEW_PASSWORD_LENGTH} characters.`,
                  });
                  setPasswordLoading(false);
                  return;
                }
                const supabase = createClient();
                const { error } = await supabase.auth.updateUser({ password: newPassword });
                if (error) {
                  setPasswordMsg({ type: "error", text: error.message });
                } else {
                  setPasswordMsg({ type: "success", text: "Password updated successfully!" });
                  setNewPassword("");
                  setTimeout(() => setIsPasswordModalOpen(false), 1800);
                }
                setPasswordLoading(false);
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={MIN_NEW_PASSWORD_LENGTH}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={`Min ${MIN_NEW_PASSWORD_LENGTH} characters`}
                  className="w-full h-10 bg-slate-900 border border-slate-700 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-blue-500"
                />
                {newPassword.length > 0 && (
                  <p className="text-[11px] text-slate-400 mt-1.5">
                    Strength: <span className="font-bold text-white">{passwordStrength.label}</span>
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={passwordLoading || newPassword.length < MIN_NEW_PASSWORD_LENGTH}
                className="w-full h-10 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs cursor-pointer transition-all disabled:opacity-50"
              >
                {passwordLoading ? "Updating..." : "Save New Password"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-72 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200/80 flex items-center justify-between px-4 sm:px-6 lg:px-10 sticky top-0 z-40">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 lg:hidden cursor-pointer"
              aria-label="Open admin navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400 hidden sm:inline">
              Administration
            </span>
            <span className="text-slate-300 hidden sm:inline">/</span>
            <h1 className="text-sm font-bold text-slate-800 truncate">
              {pathname === "/admin"
                ? "Executive Command & Financial Hub"
                : pathname.includes("/billing")
                ? "Subscriptions & Revenue Ledger"
                : pathname.includes("/promos")
                ? "Promo Codes & Discount Engine"
                : pathname.includes("/users")
                ? "Candidate User Directory & Usage"
                : pathname.includes("/ai-costs")
                ? "AI Margin Defense & Dynamic Quotas"
                : pathname.includes("/support")
                ? "Live Customer Support & Queue"
                : pathname.includes("/staff")
                ? "Staff & Operations Roster"
                : "Job-Specific AI Q&A Governance"}
            </h1>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span className="hidden sm:inline">Verified Staff Session</span>
              <span className="sm:hidden">Verified</span>
            </div>
          </div>
        </header>

        <main className="flex-1 p-6 lg:p-10 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
