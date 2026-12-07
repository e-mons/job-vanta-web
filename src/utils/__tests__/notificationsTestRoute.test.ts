import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockGetUser = vi.fn();
const mockAdminFrom = vi.fn();

vi.mock("@/utils/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: mockGetUser,
    },
  })),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    from: mockAdminFrom,
  })),
}));

import { POST } from "../../app/api/notifications/test/route";

describe("POST /api/notifications/test", () => {
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
    mockGetUser.mockReset();
    mockAdminFrom.mockReset();
  });

  afterEach(() => {
    if (originalSupabaseUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;

    if (originalServiceRoleKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceRoleKey;
  });

  it("delivers a cloud-synced test in-app alert when channel is 'in_app'", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-in-app-1", email: "tester@example.com" } },
      error: null,
    });

    const insertedPayloads: any[] = [];
    mockAdminFrom.mockImplementation((table: string) => {
      if (table === "push_notification_logs") {
        return {
          insert: (row: any) => {
            insertedPayloads.push(row);
            return {
              select: () => ({
                maybeSingle: async () => ({ data: { id: "abc-999" }, error: null }),
              }),
            };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const req = new NextRequest("http://localhost:3000/api/notifications/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "in_app" }),
    });

    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.channel).toBe("in_app");
    expect(json.notificationId).toBe("cloud_abc-999");
    expect(insertedPayloads).toHaveLength(1);
    expect(insertedPayloads[0]).toMatchObject({
      user_id: "user-in-app-1",
      notification_type: "test",
      status: "in_app",
      deep_link: "/dashboard/notifications",
    });
  });

  it("returns 503 for in_app test if service role key is missing", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-in-app-no-key", email: "tester@example.com" } },
      error: null,
    });

    const req = new NextRequest("http://localhost:3000/api/notifications/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "in_app" }),
    });

    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(503);
    expect(json.success).toBe(false);
    expect(json.reason).toBe("service_role_not_configured");
  });

  it("returns clear human-friendly guidance when push test has no connected mobile device", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-no-device-1", email: "tester@example.com" } },
      error: null,
    });

    mockAdminFrom.mockImplementation((table: string) => {
      if (table === "user_push_tokens") {
        return {
          select: () => ({
            eq: () => ({
              eq: async () => ({ data: [], error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const req = new NextRequest("http://localhost:3000/api/notifications/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "push" }),
    });

    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.success).toBe(false);
    expect(json.reason).toBe("no_active_device_tokens");
    expect(json.error).toContain("No mobile device is connected yet");
    expect(json.error).not.toContain("push token");
  });
});
