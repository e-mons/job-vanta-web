'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';

/**
 * Catches hash fragments (e.g. #access_token=...&refresh_token=...) on the client side
 * in case Supabase OAuth redirects to web root with implicit flow tokens.
 */
export default function AuthHashHandler() {
  const router = useRouter();

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const hash = window.location.hash;
    if (!hash || !hash.includes('access_token=')) return;

    const processHashTokens = async () => {
      try {
        const cleanHash = hash.startsWith('#') ? hash.substring(1) : hash;
        const params = new URLSearchParams(cleanHash);
        const accessToken = params.get('access_token');
        const refreshToken = params.get('refresh_token');

        if (accessToken && refreshToken) {
          const supabase = createClient();
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });

          if (!error) {
            // Clean up the URL hash
            window.history.replaceState(null, '', window.location.pathname);
            router.push('/dashboard');
            router.refresh();
          }
        }
      } catch (err) {
        console.warn('[AuthHashHandler] Error handling token hash:', err);
      }
    };

    processHashTokens();
  }, [router]);

  return null;
}
