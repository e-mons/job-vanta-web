import React from "react";
import { createClient } from "@/utils/supabase/server";
import HTMLPreview from "@/components/builder/Preview/HTMLPreview";

export const dynamic = "force-dynamic";

export default async function PreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ templateId?: string }>;
}) {
  const resolvedParams = await params;
  const resolvedSearchParams = await searchParams;

  // Uses authenticated session (Web cookies OR Mobile Authorization: Bearer JWT).
  // RLS on `public.resumes` permits reading ONLY when:
  //   1. `user_id = auth.uid()` (owner), OR
  //   2. `is_public = true` (explicitly shared public link).
  // Private resumes are never exposed to unauthenticated callers.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: resume, error } = await supabase
    .from("resumes")
    .select("id, user_id, content, template_id, is_public")
    .eq("id", resolvedParams.id)
    .maybeSingle();

  const isAuthorized =
    Boolean(resume) &&
    (resume!.is_public === true || (Boolean(user) && resume!.user_id === user!.id));

  if (error || !resume || !isAuthorized) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-slate-50 text-slate-500 font-medium px-6 text-center gap-2">
        <p className="text-slate-900 font-bold text-base">
          Resume preview unavailable
        </p>
        <p className="text-sm text-slate-500 max-w-md">
          This resume is private or no longer exists. Sign in as the owner to view it.
        </p>
      </div>
    );
  }

  const templateId =
    resolvedSearchParams.templateId || resume.template_id || "modern";
  const isOwner = Boolean(user && resume.user_id === user.id);

  return (
    <div className="min-h-screen bg-transparent w-full p-0 m-0 overflow-y-auto overflow-x-hidden">
      <style
        dangerouslySetInnerHTML={{
          __html: `
        body { background: transparent !important; margin: 0; padding: 0; overflow-y: auto; overflow-x: hidden; }
        ::-webkit-scrollbar { display: none; }
      `,
        }}
      />
      <HTMLPreview
        data={resume.content}
        templateId={templateId}
        autoScale={true}
        editable={isOwner}
        isWebView={true}
      />
    </div>
  );
}
