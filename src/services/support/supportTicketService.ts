import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import {
  buildJobApplicationContextSummary,
  sanitizeOpsSearchTerm,
} from "@/utils/adminOpsHelpers";
import type {
  SupportTicket,
  SupportMessage,
  SupportContextSnapshot,
  SupportTicketStatus,
  SupportTicketPriority,
  SupportCannedResponse,
} from "@shared/types";

export class SupportTicketError extends Error {
  code: "TICKET_CLOSED" | "TICKET_NOT_FOUND" | "VALIDATION_ERROR";

  constructor(
    code: "TICKET_CLOSED" | "TICKET_NOT_FOUND" | "VALIDATION_ERROR",
    message: string
  ) {
    super(message);
    this.name = "SupportTicketError";
    this.code = code;
  }
}

export class SupportTicketService {
  /**
   * Creates a new support ticket escalated from the AI Assistant or direct help.
   */
  static async createTicket(params: {
    userId: string;
    subject: string;
    category?: string;
    priority?: SupportTicketPriority;
    source?: 'ai_assistant_handoff' | 'direct_help_button' | 'application_issue';
    contextSnapshot: SupportContextSnapshot;
    initialMessage?: string;
  }): Promise<{ ticket: SupportTicket; firstMessage?: SupportMessage }> {
    const adminClient = createAdminClient();

    // Check if user already has an active open ticket
    const { data: existingTicket } = await adminClient
      .from("support_tickets")
      .select("*")
      .eq("user_id", params.userId)
      .in("status", ["open", "in_progress", "waiting_user"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingTicket) {
      // If active ticket already exists, post new message into it and bump updated_at
      if (params.initialMessage) {
        const nowIso = new Date().toISOString();
        const { data: msg } = await adminClient
          .from("support_messages")
          .insert({
            ticket_id: existingTicket.id,
            sender_id: params.userId,
            sender_type: "user",
            content: params.initialMessage,
            is_internal_note: false,
          })
          .select("*")
          .single();

        await adminClient
          .from("support_tickets")
          .update({
            updated_at: nowIso,
            ...(existingTicket.status === "waiting_user" ? { status: "in_progress" } : {}),
          })
          .eq("id", existingTicket.id);

        return { ticket: existingTicket as SupportTicket, firstMessage: msg as SupportMessage };
      }
      return { ticket: existingTicket as SupportTicket };
    }

    // 1. Insert new ticket
    const { data: ticket, error: ticketError } = await adminClient
      .from("support_tickets")
      .insert({
        user_id: params.userId,
        subject: params.subject || "Need help from a support specialist",
        category: params.category || "general",
        priority: params.priority || "normal",
        source: params.source || "ai_assistant_handoff",
        context_snapshot: params.contextSnapshot || {},
        status: "open",
      })
      .select("*")
      .single();

    if (ticketError || !ticket) {
      throw new Error(`Failed to create support ticket: ${ticketError?.message}`);
    }

    // 2. Insert initial message from user or AI handoff context
    let firstMessage: SupportMessage | undefined;
    const messageContent = params.initialMessage || 
      (params.contextSnapshot.aiAssistantSummary 
        ? `[Transferred from Jobvanta AI Assistant]: ${params.contextSnapshot.aiAssistantSummary}`
        : "Hello, I would like to speak with a human support specialist.");

    const { data: msgData, error: msgError } = await adminClient
      .from("support_messages")
      .insert({
        ticket_id: ticket.id,
        sender_id: params.userId,
        sender_type: "user",
        content: messageContent,
        is_internal_note: false,
      })
      .select("*")
      .single();

    if (!msgError && msgData) {
      firstMessage = msgData as SupportMessage;
    }

    // 3. Post friendly system welcome message
    await adminClient
      .from("support_messages")
      .insert({
        ticket_id: ticket.id,
        sender_id: params.userId,
        sender_type: "system",
        content: "👋 Welcome to JobVanta Live Support! A specialist has received your request along with your career details and will be with you momentarily.",
        is_internal_note: false,
      });

    return { ticket: ticket as SupportTicket, firstMessage };
  }

  /**
   * Retrieves the current user's active ticket and its message history.
   */
  static async getActiveUserTicket(userId: string): Promise<{
    ticket: SupportTicket | null;
    messages: SupportMessage[];
  }> {
    const adminClient = createAdminClient();

    const { data: ticket, error: ticketError } = await adminClient
      .from("support_tickets")
      .select(`
        *,
        assigned_agent:support_staff_profiles!support_tickets_assigned_agent_id_fkey(display_name, avatar_url)
      `)
      .eq("user_id", userId)
      .in("status", ["open", "in_progress", "waiting_user"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (ticketError || !ticket) {
      // Check for recently resolved ticket within 2 hours to allow rating
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      const { data: recentResolved } = await adminClient
        .from("support_tickets")
        .select(`
          *,
          assigned_agent:support_staff_profiles!support_tickets_assigned_agent_id_fkey(display_name, avatar_url)
        `)
        .eq("user_id", userId)
        .eq("status", "resolved")
        .is("user_satisfaction_rating", null)
        .gte("resolved_at", twoHoursAgo)
        .order("resolved_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (recentResolved) {
        const { data: messages } = await adminClient
          .from("support_messages")
          .select("*")
          .eq("ticket_id", recentResolved.id)
          .eq("is_internal_note", false)
          .order("created_at", { ascending: true });

        return {
          ticket: recentResolved as SupportTicket,
          messages: (messages || []) as SupportMessage[],
        };
      }

      return { ticket: null, messages: [] };
    }

    const { data: messages } = await adminClient
      .from("support_messages")
      .select("*")
      .eq("ticket_id", ticket.id)
      .eq("is_internal_note", false)
      .order("created_at", { ascending: true });

    // Resolve agent sender profiles if any agent messages exist
    const agentIds = Array.from(new Set(
      (messages || [])
        .filter((m: any) => m.sender_type === "agent")
        .map((m: any) => m.sender_id)
    ));

    const staffMap = new Map<string, { display_name: string; avatar_url: string | null }>();
    if (agentIds.length > 0) {
      const { data: staffList } = await adminClient
        .from("support_staff_profiles")
        .select("id, display_name, avatar_url")
        .in("id", agentIds);

      (staffList || []).forEach((s: any) => {
        staffMap.set(s.id, { display_name: s.display_name, avatar_url: s.avatar_url });
      });
    }

    const formattedMessages = (messages || []).map((m: any) => {
      const staff = staffMap.get(m.sender_id);
      return {
        ...m,
        sender_name: m.sender_type === "agent" ? (staff?.display_name || "Support Specialist") : undefined,
        sender_avatar: m.sender_type === "agent" ? (staff?.avatar_url || null) : undefined,
      };
    });

    return {
      ticket: ticket as SupportTicket,
      messages: formattedMessages as SupportMessage[],
    };
  }

  /**
   * Post a message to a ticket (from user or agent).
   */
  static async postMessage(params: {
    ticketId: string;
    senderId: string;
    senderType: "user" | "agent" | "system";
    content: string;
    isInternalNote?: boolean;
    attachments?: Array<{ name: string; url: string; size?: number; type?: string }>;
  }): Promise<SupportMessage> {
    const adminClient = createAdminClient();

    const { data: ticket, error: ticketFetchError } = await adminClient
      .from("support_tickets")
      .select("id, status")
      .eq("id", params.ticketId)
      .maybeSingle();

    if (ticketFetchError || !ticket) {
      throw new SupportTicketError("TICKET_NOT_FOUND", "Support ticket not found.");
    }

    if (ticket.status === "closed" && !params.isInternalNote) {
      throw new SupportTicketError(
        "TICKET_CLOSED",
        "This ticket is closed. Please start a new support conversation."
      );
    }

    const { data: msg, error: msgError } = await adminClient
      .from("support_messages")
      .insert({
        ticket_id: params.ticketId,
        sender_id: params.senderId,
        sender_type: params.senderType,
        content: params.content,
        is_internal_note: Boolean(params.isInternalNote),
        attachments: params.attachments || [],
      })
      .select("*")
      .single();

    if (msgError || !msg) {
      throw new Error(`Failed to post message: ${msgError?.message}`);
    }

    const nowIso = new Date().toISOString();
    const ticketUpdates: Record<string, unknown> = {
      updated_at: nowIso,
    };

    // Reopen waiting_user OR resolved tickets when candidate replies
    if (
      params.senderType === "user" &&
      (ticket.status === "waiting_user" || ticket.status === "resolved")
    ) {
      ticketUpdates.status = "in_progress";
      ticketUpdates.resolved_at = null;
    }

    await adminClient
      .from("support_tickets")
      .update(ticketUpdates)
      .eq("id", params.ticketId);

    return msg as SupportMessage;
  }

  /**
   * Submit satisfaction rating for a resolved ticket.
   */
  static async rateTicket(params: {
    ticketId: string;
    userId: string;
    rating: number;
    feedbackNote?: string;
  }): Promise<void> {
    const adminClient = createAdminClient();

    const { data, error } = await adminClient
      .from("support_tickets")
      .update({
        user_satisfaction_rating: params.rating,
        feedback_note: params.feedbackNote || null,
        status: "closed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", params.ticketId)
      .eq("user_id", params.userId)
      .select("id")
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to submit rating: ${error.message}`);
    }
    if (!data) {
      throw new SupportTicketError("TICKET_NOT_FOUND", "Support ticket not found.");
    }
  }

  /**
   * Admin/Staff: List tickets with filtering.
   */
  static async listAdminTickets(filters: {
    status?: string;
    agentId?: string;
    unassignedOnly?: boolean;
    search?: string;
    limit?: number;
  }): Promise<SupportTicket[]> {
    const adminClient = createAdminClient();

    let query = adminClient
      .from("support_tickets")
      .select(`
        *,
        user:profiles!support_tickets_user_id_fkey(full_name, avatar_url),
        assigned_agent:support_staff_profiles!support_tickets_assigned_agent_id_fkey(display_name, avatar_url)
      `)
      .order("updated_at", { ascending: false });

    if (filters.status && filters.status !== "all") {
      query = query.eq("status", filters.status);
    }
    if (filters.unassignedOnly) {
      query = query.is("assigned_agent_id", null);
    } else if (filters.agentId) {
      query = query.eq("assigned_agent_id", filters.agentId);
    }
    if (filters.search) {
      const safeSearch = sanitizeOpsSearchTerm(filters.search);
      if (safeSearch) {
        query = query.or(
          `subject.ilike.%${safeSearch}%,ticket_number.ilike.%${safeSearch}%`
        );
      }
    }
    if (filters.limit) {
      query = query.limit(filters.limit);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(`Failed to list tickets: ${error.message}`);
    }

    // Resolve unique candidate emails via targeted getUserById (avoids listUsers 50-user cap)
    const tickets = data || [];
    if (tickets.length > 0) {
      const uniqueUserIds = Array.from(
        new Set(tickets.map((t: any) => t.user_id).filter(Boolean))
      ) as string[];
      const userMap = new Map<string, string>();

      await Promise.all(
        uniqueUserIds.map(async (uid) => {
          try {
            const { data: uRes } = await adminClient.auth.admin.getUserById(uid);
            if (uRes?.user?.email) {
              userMap.set(uid, uRes.user.email);
            }
          } catch {
            // Non-blocking fallback
          }
        })
      );

      return tickets.map((t: any) => ({
        ...t,
        user: {
          ...t.user,
          email: userMap.get(t.user_id) || "Unknown email",
        },
      })) as SupportTicket[];
    }

    return tickets as SupportTicket[];
  }

  /**
   * Admin/Staff: Get ticket details including internal notes and customer context.
   */
  static async getAdminTicketDetails(ticketId: string): Promise<{
    ticket: SupportTicket;
    messages: SupportMessage[];
    candidateContext: {
      profile?: any;
      activeApplication?: any;
      resume?: any;
    };
  }> {
    const adminClient = createAdminClient();

    const { data: ticket, error } = await adminClient
      .from("support_tickets")
      .select(`
        *,
        assigned_agent:support_staff_profiles!support_tickets_assigned_agent_id_fkey(display_name, avatar_url)
      `)
      .eq("id", ticketId)
      .single();

    if (error || !ticket) {
      throw new SupportTicketError("TICKET_NOT_FOUND", "Support ticket not found.");
    }

    // Get candidate email (never fabricate a fake email address)
    const { data: userData } = await adminClient.auth.admin.getUserById(ticket.user_id);
    const candidateEmail = userData?.user?.email || "Unknown email";

    // Get all messages including internal notes
    const { data: messages } = await adminClient
      .from("support_messages")
      .select("*")
      .eq("ticket_id", ticketId)
      .order("created_at", { ascending: true });

    // Resolve agent sender profiles
    const agentIds = Array.from(new Set(
      (messages || [])
        .filter((m: any) => m.sender_type === "agent")
        .map((m: any) => m.sender_id)
    ));

    const staffMap = new Map<string, { display_name: string; avatar_url: string | null }>();
    if (agentIds.length > 0) {
      const { data: staffList } = await adminClient
        .from("support_staff_profiles")
        .select("id, display_name, avatar_url")
        .in("id", agentIds);

      (staffList || []).forEach((s: any) => {
        staffMap.set(s.id, { display_name: s.display_name, avatar_url: s.avatar_url });
      });
    }

    // Fetch candidate profile, latest resume, and active application for context card
    // Note: job_applications stores title/company/location inside `metadata` JSONB (no `job_id` FK).
    const [profileRes, resumeRes, appRes] = await Promise.all([
      adminClient.from("profiles").select("*").eq("id", ticket.user_id).maybeSingle(),
      adminClient
        .from("resumes")
        .select("id, title, ats_score, updated_at")
        .eq("user_id", ticket.user_id)
        .order("is_primary", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      ticket.context_snapshot?.applicationId
        ? adminClient
            .from("job_applications")
            .select("id, status, crm_stage, metadata, created_at")
            .eq("id", ticket.context_snapshot.applicationId)
            .maybeSingle()
        : adminClient
            .from("job_applications")
            .select("id, status, crm_stage, metadata, created_at")
            .eq("user_id", ticket.user_id)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
    ]);

    const normalizedActiveApplication = appRes.data
      ? (() => {
          const summary = buildJobApplicationContextSummary(appRes.data as any);
          return {
            ...appRes.data,
            status: summary.status,
            job: {
              title: summary.title,
              company: summary.company,
              location: summary.location,
            },
          };
        })()
      : null;

    const formattedMessages = (messages || []).map((m: any) => {
      const staff = staffMap.get(m.sender_id);
      return {
        ...m,
        sender_name: m.sender_type === "agent" 
          ? (staff?.display_name || "Support Specialist") 
          : (m.sender_type === "system" ? "JobVanta System" : "Candidate"),
        sender_avatar: m.sender_type === "agent" ? (staff?.avatar_url || null) : null,
      };
    });

    return {
      ticket: {
        ...ticket,
        user: {
          email: candidateEmail,
          full_name: profileRes.data?.full_name || profileRes.data?.name || "Candidate",
        },
      } as SupportTicket,
      messages: formattedMessages as SupportMessage[],
      candidateContext: {
        profile: profileRes.data || null,
        resume: resumeRes.data || null,
        activeApplication: normalizedActiveApplication,
      },
    };
  }

  /**
   * Admin/Staff: Update ticket status or assignment.
   */
  static async updateTicket(params: {
    ticketId: string;
    assignedAgentId?: string | null;
    status?: SupportTicketStatus;
    priority?: SupportTicketPriority;
  }): Promise<SupportTicket> {
    const adminClient = createAdminClient();

    const updatePayload: any = {
      updated_at: new Date().toISOString(),
    };

    if (params.assignedAgentId !== undefined) {
      updatePayload.assigned_agent_id = params.assignedAgentId;
      if (params.assignedAgentId && !params.status) {
        updatePayload.status = "in_progress";
      }
    }
    if (params.status) {
      updatePayload.status = params.status;
      if (params.status === "resolved") {
        updatePayload.resolved_at = new Date().toISOString();
      } else if (
        params.status === "open" ||
        params.status === "in_progress" ||
        params.status === "waiting_user"
      ) {
        updatePayload.resolved_at = null;
      }
    }
    if (params.priority) {
      updatePayload.priority = params.priority;
    }

    const { data, error } = await adminClient
      .from("support_tickets")
      .update(updatePayload)
      .eq("id", params.ticketId)
      .select(`
        *,
        assigned_agent:support_staff_profiles!support_tickets_assigned_agent_id_fkey(display_name, avatar_url)
      `)
      .single();

    if (error) {
      throw new Error(`Failed to update ticket: ${error.message}`);
    }

    return data as SupportTicket;
  }

  /**
   * Admin/Staff: Get canned responses list.
   */
  static async getCannedResponses(): Promise<SupportCannedResponse[]> {
    const adminClient = createAdminClient();
    const { data } = await adminClient
      .from("support_canned_responses")
      .select("*")
      .order("category", { ascending: true })
      .order("title", { ascending: true });

    return (data || []) as SupportCannedResponse[];
  }

  /**
   * Admin/Staff: Create a new canned response.
   */
  static async createCannedResponse(params: {
    title: string;
    category: string;
    content: string;
    shortcut?: string | null;
    createdBy: string;
  }): Promise<SupportCannedResponse> {
    const adminClient = createAdminClient();
    const normalizedShortcut = params.shortcut?.trim()
      ? params.shortcut.trim().startsWith("!")
        ? params.shortcut.trim()
        : `!${params.shortcut.trim()}`
      : null;

    const { data, error } = await adminClient
      .from("support_canned_responses")
      .insert({
        title: params.title,
        category: params.category,
        content: params.content,
        shortcut: normalizedShortcut,
        created_by: params.createdBy,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(`Failed to create canned response: ${error?.message || "Database error"}`);
    }

    return data as SupportCannedResponse;
  }

  /**
   * Admin/Staff: Delete a canned response by ID.
   */
  static async deleteCannedResponse(id: string): Promise<void> {
    const adminClient = createAdminClient();
    const { error } = await adminClient
      .from("support_canned_responses")
      .delete()
      .eq("id", id);

    if (error) {
      throw new Error(`Failed to delete canned response: ${error.message}`);
    }
  }

  /**
   * Candidate: Get all tickets for the authenticated user.
   */
  static async getUserTickets(userId: string): Promise<SupportTicket[]> {
    const adminClient = createAdminClient();
    const { data: tickets, error } = await adminClient
      .from("support_tickets")
      .select(`
        *,
        assigned_agent:support_staff_profiles!support_tickets_assigned_agent_id_fkey(display_name, avatar_url)
      `)
      .eq("user_id", userId)
      .order("created_at", { ascending: false });

    if (error) {
      throw new Error(`Failed to fetch user tickets: ${error.message}`);
    }

    return (tickets || []) as SupportTicket[];
  }

  /**
   * Candidate: Get a specific ticket and its non-internal message history.
   */
  static async getUserTicketDetail(userId: string, ticketId: string): Promise<{
    ticket: SupportTicket;
    messages: SupportMessage[];
  }> {
    const adminClient = createAdminClient();

    const { data: ticket, error } = await adminClient
      .from("support_tickets")
      .select(`
        *,
        assigned_agent:support_staff_profiles!support_tickets_assigned_agent_id_fkey(display_name, avatar_url)
      `)
      .eq("id", ticketId)
      .eq("user_id", userId)
      .single();

    if (error || !ticket) {
      throw new SupportTicketError("TICKET_NOT_FOUND", "Support ticket not found.");
    }

    const { data: messages } = await adminClient
      .from("support_messages")
      .select("*")
      .eq("ticket_id", ticketId)
      .eq("is_internal_note", false)
      .order("created_at", { ascending: true });

    // Resolve agent sender profiles
    const agentIds = Array.from(new Set(
      (messages || [])
        .filter((m: any) => m.sender_type === "agent")
        .map((m: any) => m.sender_id)
    ));

    const staffMap = new Map<string, { display_name: string; avatar_url: string | null }>();
    if (agentIds.length > 0) {
      const { data: staffList } = await adminClient
        .from("support_staff_profiles")
        .select("id, display_name, avatar_url")
        .in("id", agentIds);

      (staffList || []).forEach((s: any) => {
        staffMap.set(s.id, { display_name: s.display_name, avatar_url: s.avatar_url });
      });
    }

    const formattedMessages = (messages || []).map((m: any) => {
      const staff = staffMap.get(m.sender_id);
      return {
        ...m,
        sender_name: m.sender_type === "agent" 
          ? (staff?.display_name || "Support Specialist") 
          : (m.sender_type === "system" ? "JobVanta System" : "You"),
        sender_avatar: m.sender_type === "agent" ? (staff?.avatar_url || null) : null,
      };
    });

    return {
      ticket: ticket as SupportTicket,
      messages: formattedMessages as SupportMessage[],
    };
  }
}
