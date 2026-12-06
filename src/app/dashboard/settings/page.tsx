"use client";

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { 
  User, 
  Shield, 
  CreditCard, 
  Bell, 
  ChevronRight, 
  Star,
  CheckCircle2,
  Lock,
  Mail,
  Smartphone,
  Globe,
  Camera,
  LogOut,
  Save,
  Loader2,
  Sparkles
} from "lucide-react";
import Link from "next/link";
import DashboardLayout from "@/components/layouts/DashboardLayout";
import { createClient } from "@/utils/supabase/client";
import { PLANS } from "@/config/plans";
import { useSubscriptionStore } from "@/store/useSubscription";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import ApplicationInformationSection from "@/components/jobs/ApplicationInformationSection";
import { AccountSecurityPanel } from "@/components/settings/AccountSecurityPanel";

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<'profile' | 'subscription' | 'security' | 'notifications'>('profile');
  const [user, setUser] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);
  const { status: subStatus, planId, currentPeriodEnd, fetchSubscription, getPlanTier } = useSubscriptionStore();
  const router = useRouter();

  // Form states
  const [profileForm, setProfileForm] = useState({
    fullName: "",
    email: "",
    phone: "",
    location: "",
    bio: "",
    avatarUrl: ""
  });

  useEffect(() => {
    async function getProfile() {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        setUser(user);
        const { data: profile } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', user.id)
          .maybeSingle();

        const meta = user.user_metadata || {};
        const resolvedName =
          profile?.full_name ||
          meta.full_name ||
          meta.name ||
          [meta.given_name, meta.family_name].filter(Boolean).join(" ") ||
          "";

        const resolvedAvatar =
          profile?.avatar_url ||
          meta.avatar_url ||
          meta.picture ||
          "";

        const resolvedPhone =
          profile?.phone_number ||
          meta.phone ||
          meta.phone_number ||
          "";

        setProfileForm({
          fullName: resolvedName,
          email: user.email || profile?.email || "",
          phone: resolvedPhone,
          location: meta.location || "",
          bio: meta.bio || "",
          avatarUrl: resolvedAvatar
        });
      }
      setIsLoading(false);
    }
    getProfile();
    fetchSubscription();
  }, [fetchSubscription]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user?.id) return;

    const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
    const MAX_BYTES = 5 * 1024 * 1024; // 5MB
    if (!ALLOWED_TYPES.includes(file.type)) {
      toast.error("Please upload a JPG, PNG, or WebP image.");
      return;
    }
    if (file.size > MAX_BYTES) {
      toast.error("Avatar image must be 5 MB or smaller.");
      return;
    }

    setIsSaving(true);
    const supabase = createClient();
    const previousUrl = profileForm.avatarUrl;

    // 1. Upload to Supabase Storage under `{user.id}/...`
    const fileExt = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const fileName = `${user.id}/avatar-${Date.now()}.${fileExt}`;
    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(fileName, file, { contentType: file.type, upsert: true });

    if (uploadError) {
      toast.error(uploadError.message || "Error uploading image.");
      setIsSaving(false);
      return;
    }

    // 2. Get Public URL
    const { data: { publicUrl } } = supabase.storage
      .from('avatars')
      .getPublicUrl(fileName);

    // 3. Update User Metadata & Profiles Table
    const { error: updateError } = await supabase.auth.updateUser({
      data: { avatar_url: publicUrl }
    });

    await supabase.from('profiles').update({
      avatar_url: publicUrl,
      updated_at: new Date().toISOString(),
    }).eq('id', user.id);

    // 4. Clean up previous avatar object in our bucket to prevent storage leaks
    if (previousUrl && previousUrl.includes('/storage/v1/object/public/avatars/')) {
      const oldPath = decodeURIComponent(
        previousUrl.split('/storage/v1/object/public/avatars/')[1]?.split('?')[0] || ''
      );
      if (oldPath && oldPath !== fileName) {
        supabase.storage.from('avatars').remove([oldPath]).catch(() => {});
      }
    }

    if (updateError) {
      toast.error(updateError.message);
    } else {
      setProfileForm(prev => ({ ...prev, avatarUrl: publicUrl }));
      toast.success("Avatar updated successfully!");
    }
    setIsSaving(false);
  };

  const handleUpdateProfile = async () => {
    setIsSaving(true);
    const supabase = createClient();
    const { error } = await supabase.auth.updateUser({
      data: {
        full_name: profileForm.fullName,
        phone: profileForm.phone,
        location: profileForm.location,
        bio: profileForm.bio,
        avatar_url: profileForm.avatarUrl
      }
    });

    if (user?.id) {
      await supabase.from('profiles').update({
        full_name: profileForm.fullName.trim(),
        phone_number: profileForm.phone.trim() || null,
        avatar_url: profileForm.avatarUrl || null,
        updated_at: new Date().toISOString(),
      }).eq('id', user.id);
    }

    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Profile updated successfully!");
    }
    setIsSaving(false);
  };

  const handleChangePassword = async () => {
    if (!user?.email || isSendingReset) return;
    setIsSendingReset(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.resetPasswordForEmail(user.email);
      if (error) {
        const isRateLimit =
          error.status === 429 ||
          error.code === "over_email_send_rate_limit" ||
          (error.message || "").toLowerCase().includes("rate") ||
          (error.message || "").toLowerCase().includes("after");
        if (isRateLimit) {
          const match = (error.message || "").match(/(\d+)\s*seconds?/i);
          const secs = match ? match[1] : "60";
          toast.info("A reset code was already sent recently. Enter it on the next screen.");
          router.push(
            `/forgot-password?email=${encodeURIComponent(user.email)}&step=enter_code&cooldown=${secs}`
          );
          return;
        }
        toast.error(error.message);
      } else {
        toast.success("A 6-digit password reset code has been sent to your email!");
        router.push(
          `/forgot-password?email=${encodeURIComponent(user.email)}&step=enter_code&cooldown=60`
        );
      }
    } finally {
      setIsSendingReset(false);
    }
  };

  const [alertPrefs, setAlertPrefs] = useState<any>({
    push_enabled: true,
    job_matches_enabled: true,
    application_updates_enabled: true,
    interview_reminders_enabled: true,
    email_digest_enabled: true,
    marketing_emails_enabled: false,
    min_match_score: 75,
    frequency: "daily",
    target_roles: [],
    target_keywords: [],
    preferred_locations: [],
    remote_only: false,
    quiet_hours_start: "22:00",
    quiet_hours_end: "08:00",
    timezone: "UTC",
  });
  const [activePushDevices, setActivePushDevices] = useState(0);

  useEffect(() => {
    if (user) {
      fetch("/api/notifications/preferences")
        .then((r) => r.json())
        .then((data) => {
          if (data?.success && data.preferences) {
            setAlertPrefs(data.preferences);
            setActivePushDevices(data.activeDevicesCount || 0);
          }
        })
        .catch(() => {});
    }
  }, [user]);

  const handleSaveNotifications = async () => {
    setIsSaving(true);
    try {
      const prefRes = await fetch("/api/notifications/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(alertPrefs),
      });

      if (!prefRes.ok) {
        const errData = await prefRes.json().catch(() => ({}));
        toast.error(errData?.error || "Failed to sync notification preferences.");
      } else {
        const savedData = await prefRes.json().catch(() => ({}));
        if (savedData?.preferences) {
          setAlertPrefs(savedData.preferences);
        }
        toast.success("Notification preferences saved & synced with Mobile!");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to save notification preferences.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleManageBilling = async () => {
    try {
      const response = await fetch('/api/dodopayments/portal', {
        method: 'POST',
      });
      const data = await response.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        throw new Error(data.error || "No URL returned");
      }
    } catch (err: any) {
      console.error("Portal error:", err);
      toast.error(err.message || "Failed to open billing portal.");
    }
  };

  const tabs = [
    { id: 'profile', label: 'Profile', icon: <User className="w-5 h-5" /> },
    { id: 'subscription', label: 'Subscription', icon: <CreditCard className="w-5 h-5" /> },
    { id: 'security', label: 'Security', icon: <Lock className="w-5 h-5" /> },
    { id: 'notifications', label: 'Notifications', icon: <Bell className="w-5 h-5" /> },
  ];

  return (
    <DashboardLayout>
      <div className="p-4 sm:p-8 lg:p-12 pb-24 lg:pb-12 max-w-6xl mx-auto">
        {/* Header */}
        <div className="mb-12">
          <h1 className="text-4xl font-black text-slate-900 tracking-tight mb-2">Account <span className="text-blue-600">Settings</span></h1>
          <p className="text-slate-500 font-medium text-lg">Manage your personal information, subscription, and security preferences.</p>
        </div>

        <div className="flex flex-col lg:flex-row gap-12">
          {/* Sidebar Tabs */}
          <aside className="lg:w-72 shrink-0">
            <div className="p-2 bg-slate-200/50 rounded-[2.5rem] flex lg:flex-col gap-2 shadow-inner border border-slate-200/60">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`flex items-center gap-4 px-6 py-4 rounded-[2rem] text-sm font-black transition-all ${
                    activeTab === tab.id 
                      ? 'bg-white text-blue-600 shadow-xl shadow-slate-200/60 border border-white' 
                      : 'text-slate-500 hover:text-slate-900 hover:bg-white/50'
                  }`}
                >
                  <div className={`p-2 rounded-xl ${activeTab === tab.id ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-500'} transition-colors`}>
                    {tab.icon}
                  </div>
                  <span className="flex-1 text-left tracking-tight">{tab.label}</span>
                </button>
              ))}
            </div>
          </aside>

          {/* Content Area */}
          <main className="flex-1">
            <AnimatePresence mode="wait">
              {activeTab === 'profile' && (
                <motion.div
                  key="profile"
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className="space-y-8"
                >
                  {/* Profile Header Card */}
                  <div className="p-10 rounded-[3rem] bg-white border border-slate-200 shadow-xl shadow-slate-200/30 relative overflow-hidden group">
                    <div className="absolute top-0 right-0 w-64 h-64 bg-blue-500/5 rounded-full -translate-y-1/2 translate-x-1/2 blur-3xl" />
                    <div className="relative z-10 flex flex-col md:flex-row items-center gap-8">
                      <div className="relative">
                        <div className="w-32 h-32 rounded-[2.5rem] bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center text-white text-4xl font-black shadow-2xl shadow-blue-500/30 overflow-hidden">
                          {profileForm.avatarUrl ? (
                            <img src={profileForm.avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                          ) : (
                            user?.email?.[0].toUpperCase()
                          )}
                        </div>
                        <label className="absolute -bottom-2 -right-2 w-10 h-10 bg-white rounded-xl shadow-xl border border-slate-100 flex items-center justify-center text-slate-500 hover:text-blue-600 transition-all hover:scale-110 active:scale-95 cursor-pointer">
                          <Camera className="w-5 h-5" />
                          <input type="file" className="hidden" accept="image/*" onChange={handleAvatarUpload} />
                        </label>
                      </div>
                      <div className="text-center md:text-left">
                        <h2 className="text-2xl font-black text-slate-900 tracking-tight">{profileForm.fullName || user?.email?.split('@')[0]}</h2>
                        <p className="text-slate-500 font-medium mb-4">{user?.email}</p>
                        <div className="flex flex-wrap justify-center md:justify-start gap-3">
                          <span className={`px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-wider border flex items-center gap-2 ${getPlanTier() === 'free' ? 'bg-slate-50 text-slate-500 border-slate-100' : 'bg-blue-50 text-blue-600 border-blue-100'}`}>
                            {getPlanTier() !== 'free' && <Star className="w-3 h-3 fill-blue-600" />}
                            {PLANS.find(p => p.id === getPlanTier())?.name} Plan
                          </span>
                          <span className="px-4 py-1.5 rounded-full bg-emerald-50 text-emerald-600 text-[10px] font-black uppercase tracking-wider border border-emerald-100 flex items-center gap-2">
                            <CheckCircle2 className="w-3 h-3" /> Verified Account
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Profile Form */}
                  <div className="p-10 rounded-[3rem] bg-white border border-slate-200 shadow-xl shadow-slate-200/30 space-y-10">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-[0.25em] ml-1">Full Name</label>
                        <div className="relative group">
                          <User className="absolute left-5 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-blue-600 transition-colors" />
                          <input 
                            className="w-full pl-14 pr-6 py-5 bg-slate-50 border border-slate-200 rounded-[20px] focus:bg-white focus:border-blue-500 outline-none transition-all font-bold text-slate-900"
                            value={profileForm.fullName}
                            onChange={(e) => setProfileForm({...profileForm, fullName: e.target.value})}
                            placeholder="Your name"
                          />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.25em] ml-1">Email Address</label>
                        <div className="relative group">
                          <Mail className="absolute left-5 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-300 transition-colors" />
                          <input 
                            className="w-full pl-14 pr-6 py-5 bg-slate-50/50 border border-slate-100 rounded-[20px] text-slate-400 font-bold outline-none cursor-not-allowed"
                            value={profileForm.email}
                            disabled
                          />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.25em] ml-1">Phone Number</label>
                        <div className="relative group">
                          <Smartphone className="absolute left-5 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-blue-600 transition-colors" />
                          <input 
                            className="w-full pl-14 pr-6 py-5 bg-slate-50 border border-slate-200 rounded-[20px] focus:bg-white focus:border-blue-500 outline-none transition-all font-bold text-slate-900"
                            value={profileForm.phone}
                            onChange={(e) => setProfileForm({...profileForm, phone: e.target.value})}
                            placeholder="+1 (555) 000-0000"
                          />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.25em] ml-1">Location</label>
                        <div className="relative group">
                          <Globe className="absolute left-5 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-blue-600 transition-colors" />
                          <input 
                            className="w-full pl-14 pr-6 py-5 bg-slate-50 border border-slate-200 rounded-[20px] focus:bg-white focus:border-blue-500 outline-none transition-all font-bold text-slate-900"
                            value={profileForm.location}
                            onChange={(e) => setProfileForm({...profileForm, location: e.target.value})}
                            placeholder="San Francisco, CA"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-[0.25em] ml-1">Professional Bio</label>
                      <textarea 
                        className="w-full px-6 py-5 bg-slate-50 border border-slate-200 rounded-[32px] focus:bg-white focus:border-blue-500 outline-none transition-all font-bold text-slate-900 min-h-[160px] resize-none"
                        value={profileForm.bio}
                        onChange={(e) => setProfileForm({...profileForm, bio: e.target.value})}
                        placeholder="Tell us about yourself..."
                      />
                    </div>

                    <div className="pt-6 border-t border-slate-100 flex justify-end">
                      <button 
                        onClick={handleUpdateProfile}
                        disabled={isSaving}
                        className="flex items-center gap-3 px-10 py-5 bg-blue-600 text-white rounded-[20px] font-black text-sm hover:bg-blue-700 shadow-2xl shadow-blue-500/30 transition-all active:scale-95 disabled:opacity-50"
                      >
                        {isSaving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
                        Save Changes
                      </button>
                    </div>
                  </div>

                  {/* Auto Apply Reusable Application Details */}
                  <ApplicationInformationSection />
                </motion.div>
              )}

              {activeTab === 'subscription' && (
                <motion.div
                  key="subscription"
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className="space-y-8"
                >
                  <div className="p-10 rounded-[3rem] bg-gradient-to-br from-slate-900 to-slate-800 text-white shadow-2xl relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-blue-600/20 rounded-full blur-[120px] -translate-y-1/2 translate-x-1/2" />
                    <div className="relative z-10">
                      <div className="flex items-center gap-4 mb-8">
                        <div className="w-12 h-12 rounded-2xl bg-white/10 backdrop-blur-md flex items-center justify-center">
                          <Star className="w-6 h-6 text-blue-400 fill-blue-400" />
                        </div>
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-[0.3em] text-blue-400 leading-tight">Current Plan</p>
                          <h2 className="text-3xl font-black tracking-tight leading-tight">
                            {PLANS.find(p => p.id === getPlanTier())?.name} Plan
                          </h2>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-12">
                         {[
                          { label: 'Status', value: subStatus === 'none' ? 'FREE' : subStatus?.toUpperCase(), color: subStatus === 'none' ? 'text-slate-400' : 'text-emerald-400' },
                          { label: 'Next Billing', value: currentPeriodEnd ? new Date(currentPeriodEnd).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '—', color: 'text-white' },
                          { label: 'Amount', value: getPlanTier() === 'free' ? '$0.00' : `$${PLANS.find(p => p.id === getPlanTier())?.price || '19'}.00 / mo`, color: 'text-white' },
                        ].map((stat, i) => (
                          <div key={i} className="p-6 rounded-3xl bg-white/5 border border-white/10 backdrop-blur-sm">
                            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">{stat.label}</p>
                            <p className={`text-xl font-black ${stat.color}`}>{stat.value}</p>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-col sm:flex-row gap-4">
                        {subStatus === 'none' ? (
                          <button 
                            onClick={() => router.push('/pricing')}
                            className="px-8 py-4 bg-blue-600 text-white rounded-[20px] font-black text-sm hover:bg-blue-700 transition-all flex items-center justify-center gap-2 shadow-xl shadow-blue-500/20"
                          >
                            <Star className="w-5 h-5 fill-white" /> Upgrade to Pro
                          </button>
                        ) : (
                          <button 
                            onClick={handleManageBilling}
                            className="px-8 py-4 bg-white text-slate-900 rounded-[20px] font-black text-sm hover:bg-slate-100 transition-all flex items-center justify-center gap-2"
                          >
                            <CreditCard className="w-5 h-5" /> Manage Billing
                          </button>
                        )}
                        <button 
                          onClick={() => router.push('/dashboard/billing')}
                          className="px-8 py-4 bg-white/10 hover:bg-white/20 text-white rounded-[20px] font-black text-sm transition-all border border-white/10 flex items-center justify-center gap-2"
                        >
                          <CreditCard className="w-4 h-4" /> View Usage & Plans
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="p-10 rounded-[3rem] bg-white border border-slate-200/60 shadow-2xl shadow-slate-200/50">
                    <h3 className="text-xl font-black text-slate-900 mb-8 tracking-tight">Plan Features</h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {(PLANS.find(p => p.id === getPlanTier())?.features || []).map((feature, i) => (
                        <div key={i} className="flex items-center gap-3">
                          <div className="w-6 h-6 rounded-full bg-emerald-50 flex items-center justify-center shrink-0">
                            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                          </div>
                          <span className="text-sm font-bold text-slate-600">{feature}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </motion.div>
              )}

              {activeTab === 'security' && (
                <motion.div
                  key="security"
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                >
                  <AccountSecurityPanel
                    user={user}
                    onFallbackEmailReset={handleChangePassword}
                    isSendingReset={isSendingReset}
                  />
                </motion.div>
              )}

              {activeTab === 'notifications' && (
                <motion.div
                  key="notifications"
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className="space-y-8"
                >
                  <div className="p-10 rounded-[3rem] bg-white border border-slate-200/60 shadow-2xl shadow-slate-200/50">
                    <div className="flex items-center gap-4 mb-10">
                      <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center shadow-sm">
                        <Bell className="w-6 h-6 text-blue-600" />
                      </div>
                      <div>
                        <h3 className="text-xl font-black text-slate-900 tracking-tight">Notification Preferences</h3>
                        <p className="text-sm font-medium text-slate-500">Control how and when you want to be notified.</p>
                      </div>
                    </div>

                    <Link
                      href="/dashboard/notifications?tab=settings"
                      className="mb-6 p-5 rounded-3xl bg-indigo-50 hover:bg-indigo-100/80 border border-indigo-200 flex items-center justify-between gap-4 transition-colors"
                    >
                      <div className="flex items-center gap-3.5">
                        <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                          <Sparkles className="w-5 h-5" />
                        </div>
                        <div>
                          <p className="text-sm font-black text-indigo-950">
                            Personalised Job Match Alert Settings
                          </p>
                          <p className="text-xs font-semibold text-indigo-700 mt-0.5">
                            Min match {alertPrefs.min_match_score || 75}%+ • {alertPrefs.frequency || "daily"} •{" "}
                            {activePushDevices > 0
                              ? `${activePushDevices} mobile device(s) connected`
                              : "Configure target roles, quiet hours & test push"}
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="w-5 h-5 text-indigo-600 shrink-0" />
                    </Link>

                    <div className="space-y-4">
                      {[
                        {
                          title: "Master Push Notifications",
                          desc: "Enable native push alerts on your iOS and Android JobVanta apps.",
                          checked: Boolean(alertPrefs.push_enabled),
                          onChange: (v: boolean) => setAlertPrefs({ ...alertPrefs, push_enabled: v }),
                        },
                        {
                          title: "Personalised Job Match Alerts",
                          desc: `Get notified for verified roles scoring ${alertPrefs.min_match_score || 75}%+ against your resume.`,
                          checked: Boolean(alertPrefs.job_matches_enabled),
                          disabled: !alertPrefs.push_enabled,
                          onChange: (v: boolean) => setAlertPrefs({ ...alertPrefs, job_matches_enabled: v }),
                        },
                        {
                          title: "Application Status Updates (Email & Push)",
                          desc: "Real-time email & push alerts when automated applications start, complete, need input, or fail.",
                          checked: Boolean(alertPrefs.application_updates_enabled),
                          onChange: (v: boolean) => setAlertPrefs({ ...alertPrefs, application_updates_enabled: v }),
                        },
                        {
                          title: "Interview Prep Reminders",
                          desc: "Timely reminders to review STAR answers and voice mock interviews.",
                          checked: Boolean(alertPrefs.interview_reminders_enabled),
                          disabled: !alertPrefs.push_enabled,
                          onChange: (v: boolean) => setAlertPrefs({ ...alertPrefs, interview_reminders_enabled: v }),
                        },
                        {
                          title: "Email Job Match & Interview Digests",
                          desc: "Receive curated job match digests and upcoming interview reminders via email.",
                          checked: Boolean(alertPrefs.email_digest_enabled),
                          onChange: (v: boolean) =>
                            setAlertPrefs({ ...alertPrefs, email_digest_enabled: v }),
                        },
                        {
                          title: "Product Updates & Career Tips",
                          desc: "Stay updated with new JobVanta features and career playbooks.",
                          checked: Boolean(alertPrefs.marketing_emails_enabled),
                          onChange: (v: boolean) =>
                            setAlertPrefs({ ...alertPrefs, marketing_emails_enabled: v }),
                        },
                      ].map((item) => (
                        <div
                          key={item.title}
                          className={`flex items-center justify-between p-6 rounded-[24px] bg-slate-50 border border-transparent transition-all ${
                            item.disabled ? "opacity-50" : ""
                          }`}
                        >
                          <div className="flex-1">
                            <p className="text-sm font-black text-slate-900 mb-1">{item.title}</p>
                            <p className="text-xs font-bold text-slate-400 leading-relaxed">{item.desc}</p>
                          </div>
                          <div className="ml-6">
                            <label className="relative inline-flex items-center cursor-pointer">
                              <input
                                type="checkbox"
                                className="sr-only peer"
                                checked={item.checked}
                                disabled={item.disabled}
                                onChange={(e) => item.onChange(e.target.checked)}
                              />
                              <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                            </label>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="pt-10 border-t border-slate-100 mt-10 flex justify-end">
                      <button 
                        onClick={handleSaveNotifications}
                        disabled={isSaving}
                        className="flex items-center gap-3 px-10 py-5 bg-blue-600 text-white rounded-[20px] font-black text-sm hover:bg-blue-700 shadow-2xl shadow-blue-500/30 transition-all active:scale-95 disabled:opacity-50"
                      >
                        {isSaving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
                        Save Preferences
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </main>
        </div>
      </div>
    </DashboardLayout>
  );
}
