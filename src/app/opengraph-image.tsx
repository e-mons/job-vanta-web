import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "JobVanta — AI-Powered Career Success Platform";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: "linear-gradient(135deg, #020617 0%, #0f172a 55%, #1e3a8a 100%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
          <div
            style={{
              width: "56px",
              height: "56px",
              borderRadius: "16px",
              background: "linear-gradient(135deg, #2563eb, #4f46e5)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "28px",
              fontWeight: 900,
              color: "#ffffff",
            }}
          >
            JV
          </div>
          <div style={{ fontSize: "34px", fontWeight: 900, letterSpacing: "-0.02em" }}>
            JobVanta
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px", maxWidth: "960px" }}>
          <div
            style={{
              display: "flex",
              fontSize: "64px",
              fontWeight: 900,
              lineHeight: 1.05,
              letterSpacing: "-0.03em",
            }}
          >
            Land your dream job faster with AI.
          </div>
          <div
            style={{
              display: "flex",
              fontSize: "28px",
              fontWeight: 500,
              color: "#cbd5e1",
              lineHeight: 1.4,
            }}
          >
            ATS Resume Builder • 1-Tap Auto-Apply • Prepare Me Interview Coach • Voice Mock Studio
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid rgba(255,255,255,0.14)",
            paddingTop: "24px",
            fontSize: "22px",
            color: "#93c5fd",
            fontWeight: 700,
          }}
        >
          <span>Start Free — No Credit Card Required</span>
          <span>jobvanta.ai</span>
        </div>
      </div>
    ),
    { ...size }
  );
}
