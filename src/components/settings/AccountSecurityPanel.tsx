"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Lock,
  Shield,
  ShieldCheck,
  Smartphone,
  KeyRound,
  Download,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  X,
  Eye,
  EyeOff,
  Mail,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { createClient } from "@/utils/supabase/client";
import {
  evaluatePasswordStrength,
  MIN_NEW_PASSWORD_LENGTH,
} from "@/utils/passwordStrength";

interface AccountSecurityPanelProps {
  user: any;
  onFallbackEmailReset: () => Promise<void>;
  isSendingReset: boolean;
}

interface EnrolledFactor {
  id: string;
  friendly_name?: string;
  status: string;
  created_at?: string;
}

export function AccountSecurityPanel({
  user,
  onFallbackEmailReset,
  isSendingReset,
}: AccountSecurityPanelProps) {
  const router = useRouter();

  // MFA state
  const [mfaLoading, setMfaLoading] = useState(true);
  const [verifiedFactors, setVerifiedFactors] = useState<EnrolledFactor[]>([]);
  const [enrollModalOpen, setEnrollModalOpen] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [pendingFactorId, setPendingFactorId] = useState<string | null>(null);
  const [qrCodeSvg, setQrCodeSvg] = useState<string | null>(null);
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [verifyingMfa, setVerifyingMfa] = useState(false);
  const [disablingMfa, setDisablingMfa] = useState(false);
  const [secretCopied, setSecretCopied] = useState(false);

  // In-app password change modal state
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [savingPwd, setSavingPwd] = useState(false);

  // Data export state
  const [exportingData, setExportingData] = useState(false);

  // Account deletion modal state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);

  const identities: Array<{ provider: string }> = user?.identities || [];
  const hasEmailProvider = identities.some((i) => i.provider === "email");
  const hasGoogleProvider = identities.some((i) => i.provider === "google");
  const hasAppleProvider = identities.some((i) => i.provider === "apple");
  const isOAuthOnly = !hasEmailProvider && (hasGoogleProvider || hasAppleProvider);

  const pwdStrength = evaluatePasswordStrength(newPassword);

  const loadMfaFactors = useCallback(async () => {
    setMfaLoading(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) throw error;
      const totpVerified = (data?.totp || []).filter((f) => f.status === "verified");
      setVerifiedFactors(totpVerified);
    } catch (err: any) {
      console.warn("[MFA] Could not list factors:", err?.message);
      setVerifiedFactors([]);
    } finally {
      setMfaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      loadMfaFactors();
    }
  }, [user, loadMfaFactors]);

  // --- MFA Enrollment ---
  const handleStartMfaEnroll = async () => {
    setEnrolling(true);
    try {
      const supabase = createClient();
      // Clean up any stale unverified TOTP factors first so enrollment never conflicts
      const { data: existing } = await supabase.auth.mfa.listFactors();
      const stale = (existing?.all || []).filter(
        (f: any) => f.factor_type === "totp" && f.status !== "verified"
      );
      for (const f of stale) {
        await supabase.auth.mfa.unenroll({ factorId: f.id }).catch(() => {});
      }

      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "JobVanta Authenticator",
      });

      if (error || !data) {
        throw error || new Error("Could not initialize authenticator setup.");
      }

      setPendingFactorId(data.id);
      setQrCodeSvg(data.totp.qr_code);
      setTotpSecret(data.totp.secret);
      setTotpCode("");
      setEnrollModalOpen(true);
    } catch (err: any) {
      toast.error(err?.message || "Failed to start 2FA setup.");
    } finally {
      setEnrolling(false);
    }
  };

  const handleVerifyMfaEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingFactorId || !/^\d{6}$/.test(totpCode.trim())) {
      toast.error("Enter the 6-digit code from your authenticator app.");
      return;
    }

    setVerifyingMfa(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: pendingFactorId,
        code: totpCode.trim(),
      });
      if (error) throw error;

      toast.success("Two-Factor Authentication is now active on your account!");
      setEnrollModalOpen(false);
      setPendingFactorId(null);
      setQrCodeSvg(null);
      setTotpSecret(null);
      setTotpCode("");
      await loadMfaFactors();
    } catch (err: any) {
      toast.error(err?.message || "Invalid 6-digit code. Please try again.");
    } finally {
      setVerifyingMfa(false);
    }
  };

  const handleDisableMfa = async () => {
    if (verifiedFactors.length === 0) return;
    setDisablingMfa(true);
    try {
      const supabase = createClient();
      for (const factor of verifiedFactors) {
        const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
        if (error) throw error;
      }
      toast.success("Two-Factor Authentication has been disabled.");
      await loadMfaFactors();
    } catch (err: any) {
      toast.error(err?.message || "Could not disable 2FA.");
    } finally {
      setDisablingMfa(false);
    }
  };

  const handleCopySecret = async () => {
    if (!totpSecret) return;
    try {
      await navigator.clipboard.writeText(totpSecret);
      setSecretCopied(true);
      setTimeout(() => setSecretCopied(false), 2000);
    } catch {
      toast.error("Could not copy setup key.");
    }
  };

  // --- In-App Password Change ---
  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < MIN_NEW_PASSWORD_LENGTH) {
      toast.error(`Password must be at least ${MIN_NEW_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match.");
      return;
    }

    setSavingPwd(true);
    try {
      const supabase = createClient();

      // Verify current password first for email/password accounts
      if (!isOAuthOnly) {
        if (!currentPassword) {
          toast.error("Please enter your current password.");
          setSavingPwd(false);
          return;
        }
        const { error: verifyErr } = await supabase.auth.signInWithPassword({
          email: user.email,
          password: currentPassword,
        });
        if (verifyErr) {
          toast.error("Current password is incorrect.");
          setSavingPwd(false);
          return;
        }
      }

      const { error: updateErr } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (updateErr) throw updateErr;

      toast.success(
        isOAuthOnly
          ? "Password set! You can now sign in with email & password too."
          : "Password updated successfully!"
      );
      setPwdModalOpen(false);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err: any) {
      toast.error(err?.message || "Failed to update password.");
    } finally {
      setSavingPwd(false);
    }
  };

  // --- 1-Click Data Export ---
  const handleDownloadData = async () => {
    setExportingData(true);
    try {
      const res = await fetch("/api/user/export-data");
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || "Failed to export data.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const dateStamp = new Date().toISOString().split("T")[0];
      const a = document.createElement("a");
      a.href = url;
      a.download = `jobvanta-data-export-${dateStamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Your JobVanta data archive has been downloaded.");
    } catch (err: any) {
      toast.error(err?.message || "Could not export your data.");
    } finally {
      setExportingData(false);
    }
  };

  // --- Real Permanent Account Deletion ---
  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deleteConfirmText.trim() !== "DELETE") {
      toast.error('Please type "DELETE" in all caps to confirm.');
      return;
    }

    setDeletingAccount(true);
    try {
      const res = await fetch("/api/user/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: "DELETE" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || "Failed to delete account.");
      }

      const supabase = createClient();
      await supabase.auth.signOut().catch(() => {});
      toast.success("Your account and data have been permanently deleted.");
      router.replace("/login");
    } catch (err: any) {
      toast.error(err?.message || "Could not delete account.");
      setDeletingAccount(false);
    }
  };

  const isMfaEnabled = verifiedFactors.length > 0;
  const strengthColors = [
    "bg-slate-200",
    "bg-rose-500",
    "bg-amber-500",
    "bg-blue-500",
    "bg-emerald-500",
  ];

  return (
    <div className="space-y-8">
      <div className="p-8 sm:p-10 rounded-[3rem] bg-white border border-slate-200/60 shadow-2xl shadow-slate-200/50 space-y-6">
        <div className="flex items-center gap-4 pb-4 border-b border-slate-100">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center shadow-sm">
            <Lock className="w-6 h-6 text-rose-500" />
          </div>
          <div>
            <h3 className="text-xl font-black text-slate-900 tracking-tight">
              Security & Privacy
            </h3>
            <p className="text-sm font-medium text-slate-500">
              Protect your account with real authenticator 2FA, manage passwords, and control your data.
            </p>
          </div>
        </div>

        {/* Connected Sign-In Methods */}
        <div className="p-6 rounded-[24px] bg-slate-50 border border-slate-200/70 space-y-3">
          <p className="text-[11px] font-black uppercase tracking-widest text-slate-400">
            Connected Sign-In Methods
          </p>
          <div className="flex flex-wrap gap-2.5">
            {hasEmailProvider && (
              <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700">
                <Mail className="w-3.5 h-3.5 text-blue-600" /> Email & Password
              </span>
            )}
            {hasGoogleProvider && (
              <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Google Connected
              </span>
            )}
            {hasAppleProvider && (
              <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700">
                <CheckCircle2 className="w-3.5 h-3.5 text-slate-900" /> Apple Connected
              </span>
            )}
          </div>
        </div>

        {/* Password Management */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-6 rounded-[24px] bg-slate-50 border border-slate-200/70">
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-blue-600 shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-black text-slate-900">
                {isOAuthOnly ? "Set an Account Password" : "Change Password"}
              </p>
              <p className="text-xs font-medium text-slate-500 mt-0.5">
                {isOAuthOnly
                  ? "Add a password so you can also sign in directly with your email."
                  : "Update your password right here without signing out."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPwdModalOpen(true)}
            className="px-5 py-2.5 rounded-xl bg-white hover:bg-slate-900 hover:text-white border border-slate-200 text-slate-900 font-black text-xs transition-all shrink-0"
          >
            {isOAuthOnly ? "Set Password" : "Update Password"}
          </button>
        </div>

        {/* Real Supabase TOTP 2FA */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-6 rounded-[24px] bg-slate-50 border border-slate-200/70">
          <div className="flex items-center gap-4">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                isMfaEnabled
                  ? "bg-emerald-50 border-emerald-200 text-emerald-600"
                  : "bg-white border-slate-200 text-slate-500"
              }`}
            >
              {isMfaEnabled ? (
                <ShieldCheck className="w-5 h-5" />
              ) : (
                <Smartphone className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <p className="text-sm font-black text-slate-900">
                  Two-Factor Authentication (Authenticator App)
                </p>
                {!mfaLoading && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                      isMfaEnabled
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-slate-200 text-slate-600"
                    }`}
                  >
                    {isMfaEnabled ? "Protected" : "Off"}
                  </span>
                )}
              </div>
              <p className="text-xs font-medium text-slate-500 mt-0.5">
                {isMfaEnabled
                  ? "Your account requires a 6-digit TOTP code from Google Authenticator, 1Password, or Authy at sign-in."
                  : "Add a real 6-digit authenticator code check to protect your career data."}
              </p>
            </div>
          </div>
          {mfaLoading ? (
            <Loader2 className="w-5 h-5 text-slate-400 animate-spin shrink-0" />
          ) : isMfaEnabled ? (
            <button
              type="button"
              onClick={handleDisableMfa}
              disabled={disablingMfa}
              className="px-5 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-black text-xs transition-all shrink-0 disabled:opacity-50"
            >
              {disablingMfa ? "Disabling..." : "Disable 2FA"}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartMfaEnroll}
              disabled={enrolling}
              className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs transition-all shrink-0 disabled:opacity-50"
            >
              {enrolling ? "Preparing..." : "Set Up 2FA"}
            </button>
          )}
        </div>

        {/* 1-Click GDPR Data Export */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-6 rounded-[24px] bg-slate-50 border border-slate-200/70">
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-indigo-600 shrink-0">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-black text-slate-900">Download Your Data</p>
              <p className="text-xs font-medium text-slate-500 mt-0.5">
                Export a complete JSON archive of your profile, resumes, cover letters, applications, and stories.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDownloadData}
            disabled={exportingData}
            className="px-5 py-2.5 rounded-xl bg-white hover:bg-indigo-50 border border-slate-200 text-slate-800 font-black text-xs transition-all shrink-0 flex items-center gap-2 disabled:opacity-50"
          >
            {exportingData ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            {exportingData ? "Exporting..." : "Export JSON"}
          </button>
        </div>

        {/* Danger Zone — Real Permanent Account Deletion */}
        <div className="pt-6 border-t border-slate-100">
          <div className="p-6 rounded-[24px] bg-rose-50/70 border border-rose-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-black text-rose-900">Delete Account Permanently</p>
                <p className="text-xs font-medium text-rose-700/90 mt-0.5 leading-relaxed">
                  Permanently removes your account, resumes, applications, interview history, and uploaded files, and cancels any active subscription.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setDeleteConfirmText("");
                setDeleteModalOpen(true);
              }}
              className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs transition-all shrink-0 flex items-center gap-2"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete Account
            </button>
          </div>
        </div>
      </div>

      {/* Modal 1: TOTP 2FA Enrollment */}
      {enrollModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-[2rem] max-w-md w-full p-7 shadow-2xl border border-slate-200 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Shield className="w-5 h-5 text-blue-600" />
                <h4 className="text-lg font-black text-slate-900">Set Up Authenticator App</h4>
              </div>
              <button
                type="button"
                onClick={() => setEnrollModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs font-medium text-slate-500 leading-relaxed">
              Scan this QR code with Google Authenticator, 1Password, Apple Passwords, or Authy, then enter the 6-digit code below.
            </p>

            {qrCodeSvg && (
              <div className="flex justify-center p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <img
                  src={qrCodeSvg}
                  alt="Authenticator QR Code"
                  className="w-44 h-44"
                />
              </div>
            )}

            {totpSecret && (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                    Manual Setup Key
                  </p>
                  <p className="text-xs font-mono font-bold text-slate-800 truncate">
                    {totpSecret}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCopySecret}
                  className="p-2 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-blue-600 shrink-0"
                  title="Copy setup key"
                >
                  {secretCopied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            )}

            <form onSubmit={handleVerifyMfaEnroll} className="space-y-4">
              <div>
                <label className="text-[11px] font-black uppercase tracking-wider text-slate-500 block mb-1.5">
                  6-Digit Verification Code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="000000"
                  className="w-full px-4 py-3.5 rounded-xl bg-slate-50 border border-slate-200 text-center text-xl font-mono font-black tracking-[0.4em] text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
                />
              </div>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setEnrollModalOpen(false)}
                  className="flex-1 py-3 rounded-xl border border-slate-200 text-slate-600 font-bold text-sm hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={verifyingMfa || totpCode.length !== 6}
                  className="flex-1 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-sm disabled:opacity-50"
                >
                  {verifyingMfa ? "Verifying..." : "Activate 2FA"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: In-App Change / Set Password */}
      {pwdModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-[2rem] max-w-md w-full p-7 shadow-2xl border border-slate-200 space-y-5">
            <div className="flex items-center justify-between">
              <h4 className="text-lg font-black text-slate-900">
                {isOAuthOnly ? "Set Account Password" : "Change Password"}
              </h4>
              <button
                type="button"
                onClick={() => setPwdModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              {!isOAuthOnly && (
                <div>
                  <label className="text-[11px] font-black uppercase tracking-wider text-slate-500 block mb-1.5">
                    Current Password
                  </label>
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter current password"
                    className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 font-semibold text-sm text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
                  />
                </div>
              )}

              <div>
                <label className="text-[11px] font-black uppercase tracking-wider text-slate-500 block mb-1.5">
                  New Password (min {MIN_NEW_PASSWORD_LENGTH} characters)
                </label>
                <div className="relative">
                  <input
                    type={showNewPwd ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Create a strong password"
                    className="w-full px-4 pr-11 py-3 rounded-xl bg-slate-50 border border-slate-200 font-semibold text-sm text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPwd((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showNewPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {newPassword.length > 0 && (
                  <div className="mt-2.5 space-y-1.5">
                    <div className="flex gap-1.5">
                      {[1, 2, 3, 4].map((seg) => (
                        <div
                          key={seg}
                          className={`h-1.5 flex-1 rounded-full transition-colors ${
                            pwdStrength.score >= seg
                              ? strengthColors[pwdStrength.score]
                              : "bg-slate-200"
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-[11px] font-bold text-slate-500">
                      Strength: <span className="text-slate-800">{pwdStrength.label}</span>
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label className="text-[11px] font-black uppercase tracking-wider text-slate-500 block mb-1.5">
                  Confirm New Password
                </label>
                <input
                  type={showNewPwd ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 font-semibold text-sm text-slate-900 focus:bg-white focus:border-blue-500 outline-none"
                />
              </div>

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setPwdModalOpen(false)}
                  className="flex-1 py-3 rounded-xl border border-slate-200 text-slate-600 font-bold text-sm hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPwd || !pwdStrength.meetsMinimum}
                  className="flex-1 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-sm disabled:opacity-50"
                >
                  {savingPwd ? "Saving..." : "Save Password"}
                </button>
              </div>

              {!isOAuthOnly && (
                <button
                  type="button"
                  disabled={isSendingReset}
                  onClick={() => {
                    setPwdModalOpen(false);
                    onFallbackEmailReset();
                  }}
                  className="w-full text-center text-xs font-bold text-blue-600 hover:underline pt-1"
                >
                  Forgot current password? Send a 6-digit email reset code instead
                </button>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Permanent Account Deletion */}
      {deleteModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-[2rem] max-w-md w-full p-7 shadow-2xl border border-rose-200 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 text-rose-600">
                <AlertTriangle className="w-5 h-5" />
                <h4 className="text-lg font-black text-slate-900">Delete Account Permanently?</h4>
              </div>
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-100 text-xs font-medium text-rose-900 space-y-1.5">
              <p className="font-black">This action cannot be undone. Deleting your account will:</p>
              <ul className="list-disc pl-4 space-y-1 text-rose-800">
                <li>Cancel any active Pro or Accelerator subscription immediately.</li>
                <li>Permanently delete all resumes, cover letters, saved jobs, and applications.</li>
                <li>Erase your interview prep workspaces, voice practice, and AI Career Coach history.</li>
                <li>Delete all uploaded avatars, resumes, and attachments from storage.</li>
              </ul>
            </div>

            <form onSubmit={handleDeleteAccount} className="space-y-4">
              <div>
                <label className="text-[11px] font-black uppercase tracking-wider text-slate-500 block mb-1.5">
                  Type <span className="text-rose-600">DELETE</span> to confirm
                </label>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-rose-200 font-mono font-black text-sm text-slate-900 focus:bg-white focus:border-rose-500 outline-none"
                />
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setDeleteModalOpen(false)}
                  className="flex-1 py-3 rounded-xl border border-slate-200 text-slate-600 font-bold text-sm hover:bg-slate-50"
                >
                  Keep Account
                </button>
                <button
                  type="submit"
                  disabled={deletingAccount || deleteConfirmText.trim() !== "DELETE"}
                  className="flex-1 py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-sm disabled:opacity-50"
                >
                  {deletingAccount ? "Deleting..." : "Delete Forever"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
