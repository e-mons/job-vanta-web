"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { 
  LayoutDashboard, 
  FileText, 
  Search, 
  Briefcase, 
  Clock, 
  Mail, 
  LogOut,
  Plus,
  Bell,
  Settings,
  Bookmark,
  CreditCard,
  Headphones,
  Sparkles
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { useJobStore } from "@/store/useJobStore";
import { useResumeStore } from "@/store/useResumeStore";
import { useSubscriptionStore } from "@/store/useSubscription";
import { getPlanDisplayName } from "@/config/planCatalog";
import { useNotificationStore } from "@/store/useNotificationStore";
import { useAgentTrackerStore } from "@/store/useAgentTrackerStore";
import { toast } from "sonner";

export default function DashboardSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { savedJobs, fetchSavedJobs, reset: resetJobs } = useJobStore();
  const { reset: resetResumes } = useResumeStore();
  const { getPlanTier } = useSubscriptionStore();
  const planTier = getPlanTier();
  const planName = getPlanDisplayName(planTier);
  const unreadCount = useNotificationStore((s) => s.unreadCount);
  const agentStatus = useAgentTrackerStore((s) => s.status);
  const isAgentActive = agentStatus === "queued" || agentStatus === "checking" || agentStatus === "applying" || agentStatus === "needs_info" || agentStatus === "action_required";

  useEffect(() => {
    fetchSavedJobs();
  }, [fetchSavedJobs]);

  const handleSignOut = async () => {
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
      resetJobs();
      resetResumes();
      useNotificationStore.getState().resetLocalOnly();
      useSubscriptionStore.getState().reset();
      toast.success("Signed out successfully");
      window.location.href = "/";
    } catch (err) {
      console.error("Sign out error:", err);
      window.location.href = "/";
    }
  };

  const menuItems = [
    { icon: <LayoutDashboard className="w-5 h-5" />, label: "Dashboard", href: "/dashboard" },
    { icon: <FileText className="w-5 h-5" />, label: "My Resumes", href: "/builder" },
    { icon: <Mail className="w-5 h-5" />, label: "Cover Letters", href: "/cover-letter" },
    { icon: <Search className="w-5 h-5" />, label: "Job Search", href: "/jobs" },
    { icon: <Bookmark className="w-5 h-5" />, label: "Saved Jobs", href: "/jobs/saved", badge: savedJobs.length },
    { 
      icon: <Clock className="w-5 h-5" />, 
      label: "Applications", 
      href: "/applications",
      isLive: isAgentActive,
    },
    { icon: <Sparkles className="w-5 h-5" />, label: "AI Career Coach", href: "/dashboard/coach" },
    { icon: <CreditCard className="w-5 h-5" />, label: "Billing & Plans", href: "/dashboard/billing" },
    { icon: <Bell className="w-5 h-5" />, label: "Notifications", href: "/dashboard/notifications" },
    { icon: <Headphones className="w-5 h-5" />, label: "Help & Support", href: "/dashboard/support" },
    { icon: <Settings className="w-5 h-5" />, label: "Settings", href: "/dashboard/settings" }
  ];

  const isActive = (href: string) => {
    if (href === '/dashboard') return pathname === '/dashboard';
    if (href === '/dashboard/coach') return pathname.startsWith('/dashboard/coach');
    if (href === '/dashboard/billing') return pathname.startsWith('/dashboard/billing');
    if (href === '/dashboard/support') return pathname.startsWith('/dashboard/support');
    if (href === '/jobs/saved') return pathname === '/jobs/saved';
    if (href === '/applications') return pathname.startsWith('/applications') || pathname.startsWith('/jobs/history');
    if (href === '/jobs') {
      return pathname === '/jobs' || (pathname.startsWith('/jobs/') && !pathname.startsWith('/jobs/saved') && !pathname.startsWith('/jobs/history'));
    }
    return pathname.startsWith(href);
  };

  return (
    <aside className="w-72 bg-white border-r border-slate-100 hidden lg:flex flex-col fixed inset-y-0 left-0 z-50">
      <div className="flex flex-col h-full p-8 overflow-y-auto premium-scrollbar">
      <Link href="/" className="flex items-center gap-3 mb-12">
        <img src="/logo.png" alt="JobVanta Logo" className="w-10 h-10 rounded-xl object-cover shadow-sm" />
        <span className="text-xl font-black text-[#11253E] tracking-tight">JobVanta</span>
      </Link>

      <nav className="space-y-2 flex-1">
        {menuItems.map((item, i) => {
          const active = isActive(item.href);
          return (
            <Link 
              key={i}
              href={item.href}
              className={`flex items-center gap-4 px-4 py-3 rounded-2xl font-bold transition-all ${
                active 
                  ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20' 
                  : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'
              }`}
            >
              {item.icon}
              <span className="flex-1">{item.label}</span>
              {item.isLive && (
                <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-emerald-500 text-white animate-pulse flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                  AI Active
                </span>
              )}
              {item.label === "Saved Jobs" && typeof item.badge === "number" && item.badge > 0 && (
                <span className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-black flex items-center justify-center ${
                  active ? 'bg-white text-blue-600' : 'bg-blue-50 text-blue-600 border border-blue-100'
                }`}>
                  {item.badge}
                </span>
              )}
              {item.label === "Notifications" && unreadCount > 0 && (
                <span className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-black flex items-center justify-center ${
                  active ? 'bg-white text-blue-600' : 'bg-red-500 text-white animate-pulse'
                }`}>
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </Link>
          );
        })}
        
        <button 
          onClick={handleSignOut}
          className="w-full flex items-center gap-4 px-4 py-3 rounded-2xl font-bold transition-all text-slate-400 hover:text-red-500 hover:bg-red-50 mt-4"
        >
          <LogOut className="w-5 h-5" />
          <span>Sign Out</span>
        </button>
      </nav>

      <div className="mt-auto pt-8">
        <div className="glass p-6 rounded-[2rem] border border-blue-100 bg-blue-50/50">
          <p className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] mb-1">Your Plan</p>
          <p className="text-sm font-black text-slate-900 leading-tight mb-4">
            {planName} Plan
          </p>
          <p className="text-sm font-bold text-slate-900 mb-4">
            {planTier !== 'free'
              ? 'You have full access to AI features'
              : 'Upgrade to unlock AI resume optimization'}
          </p>
          <Link href={planTier !== 'free' ? "/dashboard/billing" : "/pricing"} className="text-xs font-black text-blue-600 underline">
            {planTier !== 'free' ? 'Manage Plan & Quotas' : 'Upgrade Now'}
          </Link>
        </div>
      </div>
      </div>
    </aside>
  );
}
