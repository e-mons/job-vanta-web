"use client";

import { useEffect, useState, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";

function isSafeMobileDeepLink(raw: string | null): raw is string {
  if (!raw || typeof raw !== "string") return false;
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("jobvanta://")) return true;
  if (process.env.NODE_ENV !== "production" && lower.startsWith("exp://")) return true;
  return false;
}

function PaymentCallbackContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [redirectUrl, setRedirectUrl] = useState<string | null>(null);
  const [isPortalReturn, setIsPortalReturn] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>(
    "Verifying your payment and updating your account..."
  );

  useEffect(() => {
    let isMounted = true;
    let mobileTimer: ReturnType<typeof setTimeout> | null = null;

    const rawMobileLink = searchParams.get("redirect_to_mobile");
    const mobileLink = isSafeMobileDeepLink(rawMobileLink) ? rawMobileLink.trim() : null;
    const portalReturn = searchParams.get("portal_return") === "1";
    const webRedirect = searchParams.get("redirect");
    const paymentId = searchParams.get("payment_id");
    const subscriptionId = searchParams.get("subscription_id");

    setIsPortalReturn(portalReturn);

    const processCallback = async () => {
      // 1. Mobile deep-link bounce: hand payment/subscription IDs cleanly back to the authenticated mobile app
      //    so mobile verifies with its Bearer JWT instead of relying on cookie-less in-app browser sessions.
      if (mobileLink) {
        let finalMobileUrl = mobileLink;
        if (paymentId && !finalMobileUrl.includes("payment_id=")) {
          const sep = finalMobileUrl.includes("?") ? "&" : "?";
          finalMobileUrl = `${finalMobileUrl}${sep}payment_id=${encodeURIComponent(paymentId)}`;
        }
        if (subscriptionId && !finalMobileUrl.includes("subscription_id=")) {
          const sep = finalMobileUrl.includes("?") ? "&" : "?";
          finalMobileUrl = `${finalMobileUrl}${sep}subscription_id=${encodeURIComponent(subscriptionId)}`;
        }
        if (portalReturn && !finalMobileUrl.includes("portal_return=")) {
          const sep = finalMobileUrl.includes("?") ? "&" : "?";
          finalMobileUrl = `${finalMobileUrl}${sep}portal_return=1`;
        }

        if (!isMounted) return;
        setRedirectUrl(finalMobileUrl);
        setStatusMessage(
          portalReturn
            ? "Returning to the JobVanta app to refresh your billing status..."
            : "Returning to the JobVanta app to confirm and activate your subscription..."
        );

        mobileTimer = setTimeout(() => {
          window.location.replace(finalMobileUrl);
        }, 900);
        return;
      }

      // 2. Web checkout verification (authenticated via session cookies)
      let verifiedStatus: string | null = null;
      if (!portalReturn) {
        try {
          const res = await fetch("/api/dodopayments/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              paymentId: paymentId || undefined,
              subscriptionId: subscriptionId || undefined,
            }),
          });
          if (res.ok) {
            const data = await res.json().catch(() => ({}));
            verifiedStatus = data?.status || null;
          }

          if (typeof window !== "undefined") {
            const { useSubscriptionStore } = await import("@/store/useSubscription");
            await useSubscriptionStore.getState().fetchSubscription();
            await useSubscriptionStore.getState().fetchUsage();
          }
        } catch (err) {
          console.warn("[PaymentCallback] Verification check completed:", err);
        }
      }

      if (!isMounted) return;

      // 3. Handle web redirection with strict open-redirect defense
      let target = webRedirect || "/dashboard/billing";
      if (!target.startsWith("/") || target.startsWith("//") || target.includes("\\")) {
        target = "/dashboard/billing";
      }

      if (portalReturn) {
        router.replace(target);
        return;
      }

      const separator = target.includes("?") ? "&" : "?";
      const isConfirmed =
        verifiedStatus === "synced" || verifiedStatus === "already_active";
      const flag = isConfirmed ? "payment=success" : "payment=pending";
      const finalUrl = `${target}${separator}${flag}`;

      setStatusMessage(
        isConfirmed
          ? "Subscription confirmed! Returning to your workspace..."
          : "Payment verification is still syncing. Returning to your billing dashboard..."
      );
      router.replace(finalUrl);
    };

    processCallback();

    return () => {
      isMounted = false;
      if (mobileTimer) clearTimeout(mobileTimer);
    };
  }, [searchParams, router]);

  const handleManualOpen = () => {
    if (redirectUrl && isSafeMobileDeepLink(redirectUrl)) {
      window.location.replace(redirectUrl);
    }
  };

  if (!redirectUrl) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-white selection:bg-blue-600 p-6">
        <div className="relative w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900/60 p-8 text-center backdrop-blur-xl shadow-2xl">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-blue-500 border-t-transparent mx-auto"></div>
          <h2 className="mt-5 text-xl font-bold text-white">Verifying Subscription</h2>
          <p className="mt-2 text-slate-400 text-sm font-medium">{statusMessage}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 p-6 text-white selection:bg-blue-600">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(37,99,235,0.08),transparent_50%)]"></div>

      <div className="relative w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900/60 p-8 text-center backdrop-blur-xl shadow-2xl">
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-2xl bg-blue-500/10 border border-blue-500/20 text-blue-500 mb-6">
          <svg
            className="h-10 w-10"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2.5"
              d="M5 13l4 4L19 7"
            ></path>
          </svg>
        </div>

        <h1 className="text-2xl font-black tracking-tight text-white mb-2">
          {isPortalReturn ? "Return to JobVanta" : "Finalizing Your Subscription"}
        </h1>

        <p className="text-slate-400 text-sm font-medium leading-relaxed mb-8 px-4">
          {isPortalReturn
            ? "We are returning you to the JobVanta mobile app to refresh your billing status."
            : "We are returning you to the JobVanta mobile app to confirm your payment and activate your subscription."}
        </p>

        <button
          onClick={handleManualOpen}
          className="group relative flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-blue-600 to-blue-500 py-4 px-6 text-sm font-bold text-white transition-all duration-300 hover:from-blue-500 hover:to-blue-600 hover:shadow-[0_0_20px_rgba(37,99,235,0.4)] active:scale-[0.98]"
        >
          <span>Open JobVanta App</span>
          <svg
            className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2.5"
              d="M9 5l7 7-7 7"
            ></path>
          </svg>
        </button>

        <p className="mt-4 text-xs text-slate-500 font-medium">
          If the app does not open automatically, click the button above.
        </p>
      </div>
    </div>
  );
}

export default function PaymentCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-900 text-white">
          <div className="text-center">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-500 border-t-transparent mx-auto"></div>
            <p className="mt-4 text-slate-400 font-medium">Processing your return...</p>
          </div>
        </div>
      }
    >
      <PaymentCallbackContent />
    </Suspense>
  );
}
