import { NextRequest, NextResponse } from "next/server";
import { createClient } from '@/utils/supabase/server';
import { callGeminiWithFallback } from "@/utils/gemini";

const apiKey = process.env.GEMINI_API_KEY;

export async function POST(req: NextRequest) {
  try {
    if (!apiKey) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is not configured" },
        { status: 500 }
      );
    }

    const { text, section } = await req.json();

    if (!text || !section) {
      return NextResponse.json({ error: "Missing text or section" }, { status: 400 });
    }

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const prompt = `
      You are an elite resume writer and career strategist.
      Improve or generate content for the following section: "${section}".
      
      Input:
      "${text}"
      
      Rules:
      - Make it impactful, concise, and executive-ready
      - Use strong action verbs (e.g., Spearheaded, Orchestrated, Optimized, Accelerated)
      - Quantify achievements where appropriate (percentages, efficiencies, metrics)
      - Keep all underlying facts, dates, and truths realistic and accurate
      - If generating multiple points or ideas, output clean bullet points separated by newlines without introductory text
      - Return ONLY the refined text itself, nothing else — no surrounding quotes, no markdown headers, no conversational filler
    `;

    const improvedText = await callGeminiWithFallback(prompt);

    return NextResponse.json({ improvedText: improvedText.trim() });
  } catch (error: any) {
    console.error("AI improve error:", error);
    return NextResponse.json({ error: error.message || "Failed to improve content" }, { status: 500 });
  }
}
