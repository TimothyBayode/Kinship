import { supabase } from "@/lib/supabase";

export type ApiUser = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  createdAt: string;
  gender: string;
  phone: string;
  birthday: string;
  profileComplete: boolean;
  avatarUrl: string;
};

export type ApiFamily = {
  id: string;
  name: string;
  createdBy: string;
  createdAt: string;
  role: "owner" | "admin" | "member";
  pictureUrl: string;
  inviteCode: string;
};

export type ApiFamilyMember = {
  id: string;
  name: string;
  email: string;
  gender: string;
  birthday: string;
  avatarUrl: string;
  role: "owner" | "admin" | "member";
  relationship: string;
};

export type ApiInvitation = {
  code: string;
  familyId: string;
  familyName: string;
  inviterName: string;
  invitedEmail: string;
  relationship: string;
  expiresAt: string;
};

export type ApiMemory = {
  id: string;
  familyId: string;
  title: string;
  description: string;
  memoryDate: string;
  createdBy: string;
  createdAt: string;
  photos: string[];
};

export type ApiEvent = {
  id: string;
  familyId: string;
  title: string;
  description: string;
  category: "Birthday" | "Gathering" | "Anniversary" | "Other";
  eventDate: string;
  location: string;
  imageUrl: string;
  createdBy: string;
  createdAt: string;
};

export type ApiFile = {
  id: string;
  familyId: string;
  name: string;
  description: string;
  mimeType: string;
  fileType: "PDF" | "Audio" | "Spreadsheet" | "Document" | "Image" | "Video" | "Other";
  sizeBytes: number;
  url: string;
  uploadedBy: string;
  uploaderName: string;
  createdAt: string;
};

export type ApiConversation = {
  id: string;
  title: string;
  updatedAt: string;
  createdAt: string;
  messages: Array<{ id: string; role: "user" | "assistant"; content: string; createdAt: string; sources?: Array<{ id: string; title: string; detail: string; type: "document" | "audio" | "photo"; excerpt: string; url?: string }>; error?: boolean }>;
};

export type ApiNotification = { id: string; familyId: string; actorId: string; actorName: string; type: "file" | "event" | "memory" | "member"; title: string; message: string; target: string; read: boolean; createdAt: string };

/** Slim server (Gemini/Resend/Cloudinary config) still needs the Supabase JWT. */
async function serverRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(session?.access_token ? { authorization: `Bearer ${session.access_token}` } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const text = await response.text();
    try {
      const body = JSON.parse(text) as { error?: { message?: string } };
      throw new Error(body?.error?.message ?? `Request failed (${response.status})`);
    } catch (e) {
      if (e instanceof Error && !e.message.startsWith("Request failed") && text.trim()) throw e;
      throw new Error(text.trim() || `Request failed (${response.status})`);
    }
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

function throwDb(error: { message: string } | null, fallback: string): never {
  throw new Error(error?.message ?? fallback);
}

async function currentUserId() {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) throw new Error("Authentication is required");
  return user.id;
}

function toUser(row: Record<string, unknown>, email: string, verified: boolean): ApiUser {
  return {
    id: String(row.id), email, name: String(row.name ?? ""),
    emailVerified: verified, createdAt: String(row.created_at ?? new Date().toISOString()),
    gender: String(row.gender ?? ""), phone: String(row.phone ?? ""),
    birthday: row.birthday ? String(row.birthday) : "",
    profileComplete: Boolean(row.profile_complete), avatarUrl: String(row.avatar_url ?? ""),
  };
}

async function notifyFamily(familyId: string, type: ApiNotification["type"], title: string, message: string, target: string) {
  const actorId = await currentUserId();
  const { data: profile } = await supabase.from("profiles").select("name").eq("id", actorId).maybeSingle();
  const actorName = (profile?.name as string) ?? "A family member";
  const { data: members } = await supabase.from("memberships").select("user_id").eq("family_id", familyId);
  for (const m of members ?? []) {
    if (m.user_id === actorId) continue;
    await supabase.from("notifications").insert({
      family_id: familyId, recipient_id: m.user_id, actor_id: actorId, actor_name: actorName,
      type, title, message, target, read: false,
    });
  }
}

export const authApi = {
  async sync() {
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user?.email) throw new Error("Authentication is required");
    // Trigger usually creates the row; upsert defensively then read.
    await supabase.from("profiles").upsert({ id: user.id, email: user.email }, { onConflict: "id" });
    const { data, error: readError } = await supabase.from("profiles").select("*").eq("id", user.id).single();
    if (readError || !data) throwDb(readError, "Profile was not found");
    return { user: toUser(data, user.email, Boolean(user.email_confirmed_at)) };
  },
  async signUp(name: string, email: string, password: string) {
    const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: name } } });
    if (error) throw error;
    if (data.user && !data.session) {
      await supabase.from("profiles").upsert({ id: data.user.id, email, name }, { onConflict: "id" });
    }
    return { pendingConfirmation: !data.session };
  },
  async signIn(email: string, password: string) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return this.sync();
  },
};

export const profileApi = {
  async update(profile: Partial<{ name: string; gender: string; phone: string; birthday: string; avatarUrl: string }>) {
    const id = await currentUserId();
    const patch: Record<string, unknown> = { profile_complete: true };
    if (profile.name !== undefined) patch.name = profile.name;
    if (profile.gender !== undefined) patch.gender = profile.gender;
    if (profile.phone !== undefined) patch.phone = profile.phone;
    if (profile.birthday !== undefined) patch.birthday = profile.birthday || null;
    if (profile.avatarUrl !== undefined) patch.avatar_url = profile.avatarUrl;
    const { data, error } = await supabase.from("profiles").update(patch).eq("id", id).select("*").single();
    if (error || !data) throwDb(error, "Profile update failed");
    const { data: { user } } = await supabase.auth.getUser();
    return toUser(data, user?.email ?? "", Boolean(user?.email_confirmed_at));
  },
};

function makeInviteCode() {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
}

export const familyApi = {
  async list(): Promise<ApiFamily[]> {
    const id = await currentUserId();
    const { data, error } = await supabase
      .from("memberships").select("role,family:families(id,name,created_by,created_at,picture_url,invite_code)")
      .eq("user_id", id);
    if (error) throwDb(error, "Could not load families");
    const families: ApiFamily[] = [];
    for (const row of data ?? []) {
      const f = Array.isArray(row.family) ? row.family[0] : row.family as unknown as Record<string, unknown> | null;
      if (!f) continue;
      let code = String(f.invite_code ?? "");
      if (!code) {
        code = makeInviteCode();
        await supabase.from("families").update({ invite_code: code }).eq("id", String(f.id));
      }
      families.push({
        id: String(f.id), name: String(f.name), createdBy: String(f.created_by),
        createdAt: String(f.created_at), role: row.role as ApiFamily["role"],
        pictureUrl: String(f.picture_url ?? ""), inviteCode: code,
      });
    }
    return families;
  },
  async create(name: string, pictureUrl = "") {
    const id = await currentUserId();
    const code = makeInviteCode();
    const { data: family, error } = await supabase.from("families")
      .insert({ name, picture_url: pictureUrl, created_by: id, invite_code: code })
      .select("*").single();
    if (error || !family) throwDb(error, "Could not create family");
    const { error: memberError } = await supabase.from("memberships")
      .insert({ user_id: id, family_id: family.id, role: "owner", relationship: "Steward" });
    if (memberError) throwDb(memberError, "Could not create membership");
    return { id: family.id, name: family.name, createdBy: family.created_by, createdAt: family.created_at, role: "owner" as const, pictureUrl: family.picture_url ?? "", inviteCode: code };
  },
  async members(familyId: string): Promise<ApiFamilyMember[]> {
    const viewer = await currentUserId();
    const { data, error } = await supabase.from("memberships")
      .select("role,relationship,user_id,profiles!inner(id,name,email,gender,birthday,avatar_url)")
      .eq("family_id", familyId);
    if (error) throwDb(error, "Could not load members");
    const { data: labels } = await supabase.from("member_relationships").select("relative_id,relationship").eq("viewer_id", viewer).eq("family_id", familyId);
    const labelBy = new Map((labels ?? []).map((l) => [l.relative_id, l.relationship]));
    return (data ?? []).map((m) => {
      const p = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles as unknown as Record<string, string>;
      return {
        id: m.user_id, name: String(p?.name ?? ""), email: String(p?.email ?? ""),
        gender: String(p?.gender ?? ""), birthday: p?.birthday ? String(p.birthday) : "",
        avatarUrl: String(p?.avatar_url ?? ""), role: m.role as ApiFamilyMember["role"],
        relationship: labelBy.get(m.user_id) ?? m.relationship ?? "",
      };
    });
  },
  async setRelationship(familyId: string, memberId: string, relationship: string) {
    const viewer = await currentUserId();
    const { error } = await supabase.from("member_relationships").upsert(
      { viewer_id: viewer, relative_id: memberId, family_id: familyId, relationship },
      { onConflict: "viewer_id,relative_id,family_id" },
    );
    if (error) throwDb(error, "Could not save relationship");
  },
  async join(code: string) {
    const normalized = code.trim().toUpperCase();
    const { data, error } = await supabase.rpc("lookup_family_by_invite_code", { code: normalized });
    if (error) throwDb(error, "Invalid invite code");
    const family = (Array.isArray(data) ? data[0] : data) as unknown as { id: string; name: string } | undefined;
    if (!family?.id) throw new Error("This family invite code is invalid");
    const id = await currentUserId();
    const { error: joinError } = await supabase.from("memberships").upsert(
      { user_id: id, family_id: family.id, role: "member", relationship: "Relative" },
      { onConflict: "user_id,family_id", ignoreDuplicates: true },
    );
    if (joinError) throwDb(joinError, "Could not join family");
    await notifyFamily(family.id, "member", "New family member", "A relative joined the family.", "/family");
    return { familyId: family.id };
  },
  async inviteCode(familyId: string) {
    const { data, error } = await supabase.from("families").select("invite_code").eq("id", familyId).maybeSingle();
    if (error || !data) throwDb(error, "Family was not found");
    if (data.invite_code) return data.invite_code as string;
    const code = makeInviteCode();
    await supabase.from("families").update({ invite_code: code }).eq("id", familyId);
    return code;
  },
};

export const memoryApi = {
  async list(familyId: string): Promise<ApiMemory[]> {
    const { data, error } = await supabase.from("memories").select("*").eq("family_id", familyId).order("memory_date", { ascending: false });
    if (error) throwDb(error, "Could not load memories");
    return (data ?? []).map((m) => ({
      id: m.id, familyId: m.family_id, title: m.title, description: m.description ?? "",
      memoryDate: m.memory_date, createdBy: m.created_by, createdAt: m.created_at, photos: m.photos ?? [],
    }));
  },
  async create(input: { familyId: string; title: string; description: string; memoryDate: string; photos: string[] }) {
    const id = await currentUserId();
    const { data, error } = await supabase.from("memories").insert({
      family_id: input.familyId, title: input.title, description: input.description,
      memory_date: input.memoryDate, photos: input.photos, created_by: id,
    }).select("*").single();
    if (error || !data) throwDb(error, "Could not create memory");
    await supabase.from("source_chunks").insert({
      family_id: input.familyId, title: data.title,
      content: `${data.description ?? ""}\nMemory date: ${data.memory_date}.`,
      source_id: data.id, source_type: "memory", source_url: (data.photos ?? [])[0] ?? "", detail: data.memory_date,
    });
    await notifyFamily(input.familyId, "memory", "New family memory", `${data.title} was added.`, "/memories");
    return { id: data.id, familyId: data.family_id, title: data.title, description: data.description ?? "", memoryDate: data.memory_date, createdBy: data.created_by, createdAt: data.created_at, photos: data.photos ?? [] };
  },
  async addPhotos(memoryId: string, familyId: string, photos: string[]) {
    const { data: existing, error: readError } = await supabase.from("memories").select("*").eq("id", memoryId).eq("family_id", familyId).single();
    if (readError || !existing) throw new Error("Memory was not found");
    const merged = [...(existing.photos ?? []), ...photos];
    const { data, error } = await supabase.from("memories").update({ photos: merged }).eq("id", memoryId).select("*").single();
    if (error || !data) throwDb(error, "Could not update memory");
    return { id: data.id, familyId: data.family_id, title: data.title, description: data.description ?? "", memoryDate: data.memory_date, createdBy: data.created_by, createdAt: data.created_at, photos: data.photos ?? [] };
  },
};

export const eventApi = {
  async list(familyId: string): Promise<ApiEvent[]> {
    const { data, error } = await supabase.from("events").select("*").eq("family_id", familyId).order("event_date");
    if (error) throwDb(error, "Could not load events");
    return (data ?? []).map((e) => ({
      id: e.id, familyId: e.family_id, title: e.title, description: e.description ?? "",
      category: e.category as ApiEvent["category"], eventDate: e.event_date, location: e.location ?? "",
      imageUrl: e.image_url ?? "", createdBy: e.created_by, createdAt: e.created_at,
    }));
  },
  async create(input: Omit<ApiEvent, "id" | "createdBy" | "createdAt">) {
    const id = await currentUserId();
    const { data, error } = await supabase.from("events").insert({
      family_id: input.familyId, title: input.title, description: input.description,
      category: input.category, event_date: input.eventDate, location: input.location, image_url: input.imageUrl, created_by: id,
    }).select("*").single();
    if (error || !data) throwDb(error, "Could not create event");
    await supabase.from("source_chunks").insert({
      family_id: data.family_id, title: data.title,
      content: `${data.description ?? ""}\n${data.category} on ${data.event_date}${data.location ? ` at ${data.location}` : ""}.`,
      source_id: data.id, source_type: "event", source_url: data.image_url ?? "", detail: data.event_date,
    });
    await notifyFamily(data.family_id, "event", "New family event", `${data.title} was added.`, "/events");
    return { id: data.id, familyId: data.family_id, title: data.title, description: data.description ?? "", category: data.category, eventDate: data.event_date, location: data.location ?? "", imageUrl: data.image_url ?? "", createdBy: data.created_by, createdAt: data.created_at };
  },
};

export const fileApi = {
  async list(familyId: string): Promise<ApiFile[]> {
    const { data, error } = await supabase.from("files").select("*").eq("family_id", familyId).order("created_at", { ascending: false });
    if (error) throwDb(error, "Could not load files");
    return (data ?? []).map((f) => ({
      id: f.id, familyId: f.family_id, name: f.name, description: f.description ?? "",
      mimeType: f.mime_type, fileType: f.file_type as ApiFile["fileType"], sizeBytes: Number(f.size_bytes ?? 0),
      url: f.url ?? "", uploadedBy: f.uploaded_by, uploaderName: f.uploader_name ?? "", createdAt: f.created_at,
    }));
  },
  async create(input: Omit<ApiFile, "id" | "uploadedBy" | "uploaderName" | "createdAt">) {
    const id = await currentUserId();
    const { data: profile } = await supabase.from("profiles").select("name").eq("id", id).maybeSingle();
    const { data, error } = await supabase.from("files").insert({
      family_id: input.familyId, name: input.name, description: input.description,
      mime_type: input.mimeType, file_type: input.fileType, size_bytes: input.sizeBytes,
      url: input.url, uploaded_by: id, uploader_name: (profile?.name as string) ?? "",
    }).select("*").single();
    if (error || !data) throwDb(error, "Could not save file");
    await supabase.from("source_chunks").insert({
      family_id: data.family_id, title: data.name,
      content: `${data.description ?? ""}\n${data.file_type} uploaded by ${data.uploader_name ?? ""}.`,
      source_id: data.id, source_type: "file", source_url: data.url ?? "", detail: data.file_type,
    });
    await notifyFamily(data.family_id, "file", "New family file", `${data.name} was uploaded.`, "/files");
    return { id: data.id, familyId: data.family_id, name: data.name, description: data.description ?? "", mimeType: data.mime_type, fileType: data.file_type, sizeBytes: Number(data.size_bytes ?? 0), url: data.url ?? "", uploadedBy: data.uploaded_by, uploaderName: data.uploader_name ?? "", createdAt: data.created_at };
  },
  async rename(fileId: string, familyId: string, name: string) {
    const { data, error } = await supabase.from("files").update({ name }).eq("id", fileId).eq("family_id", familyId).select("*").single();
    if (error || !data) throwDb(error, "File was not found");
    return { id: data.id, familyId: data.family_id, name: data.name, description: data.description ?? "", mimeType: data.mime_type, fileType: data.file_type, sizeBytes: Number(data.size_bytes ?? 0), url: data.url ?? "", uploadedBy: data.uploaded_by, uploaderName: data.uploader_name ?? "", createdAt: data.created_at };
  },
};

export const invitationApi = {
  async create(input: { familyId: string; fullName: string; email: string; relationship: string }) {
    const id = await currentUserId();
    const { data: profile } = await supabase.from("profiles").select("name").eq("id", id).maybeSingle();
    const { data: family } = await supabase.from("families").select("name").eq("id", input.familyId).maybeSingle();
    const code = makeInviteCode();
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const { data, error } = await supabase.from("invitations").insert({
      code, family_id: input.familyId, family_name: (family?.name as string) ?? "",
      invited_by: id, inviter_name: (profile?.name as string) ?? "",
      invited_name: input.fullName, invited_email: input.email.toLowerCase(),
      relationship: input.relationship, expires_at: expiresAt,
    }).select("*").single();
    if (error || !data) throwDb(error, "Could not create invitation");
    const invitation: ApiInvitation = {
      code: data.code, familyId: data.family_id, familyName: data.family_name,
      inviterName: data.inviter_name, invitedEmail: data.invited_email,
      relationship: data.relationship, expiresAt: data.expires_at,
    };
    let delivery: { delivered: boolean; previewUrl?: string; error?: string } = { delivered: false };
    if (input.email) {
      try {
        delivery = await serverRequest<{ delivered: boolean; previewUrl?: string }>("/api/invitations/send", {
          method: "POST",
          body: JSON.stringify({ to: input.email, code, familyName: invitation.familyName, inviterName: invitation.inviterName }),
        });
      } catch (e) {
        delivery = { delivered: false, error: (e as Error).message };
      }
    }
    return { invitation, delivery };
  },
  async get(code: string): Promise<ApiInvitation> {
    const normalized = code.trim().toUpperCase();
    const { data, error } = await supabase.rpc("lookup_invitation_by_code", { code: normalized });
    if (error) throwDb(error, "Invitation was not found");
    const row = (Array.isArray(data) ? data[0] : data) as unknown as Record<string, string> | undefined;
    if (!row?.family_id || (row.expires_at && row.expires_at <= new Date().toISOString())) throw new Error("This invitation is invalid or expired");
    return { code: row.code, familyId: row.family_id, familyName: row.family_name ?? "", inviterName: row.inviter_name ?? "", invitedEmail: row.invited_email ?? "", relationship: row.relationship ?? "", expiresAt: row.expires_at };
  },
  async accept(code: string) {
    const invite = await this.get(code);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user?.email) throw new Error("Authentication is required");
    if (invite.invitedEmail && invite.invitedEmail !== user.email.toLowerCase()) {
      throw new Error("This invitation was sent to another email address");
    }
    const { error } = await supabase.from("memberships").upsert(
      { user_id: user.id, family_id: invite.familyId, role: "member", relationship: invite.relationship || "Relative" },
      { onConflict: "user_id,family_id", ignoreDuplicates: true },
    );
    if (error) throwDb(error, "Could not accept invitation");
    return { familyId: invite.familyId };
  },
};

export const aiApi = {
  chat(familyId: string, question: string, history: Array<{ role: "user" | "assistant"; content: string }> = []) {
    return serverRequest<{ content: string; sources: Array<{ title: string; content: string; sourceId: string; sourceType: "memory" | "event" | "file" | "person"; sourceUrl: string; detail: string }> }>("/api/ai/chat", {
      method: "POST",
      body: JSON.stringify({ familyId, question, history }),
    });
  },
};

export const conversationApi = {
  async list(familyId: string): Promise<ApiConversation[]> {
    const id = await currentUserId();
    const { data, error } = await supabase.from("conversations").select("*").eq("user_id", id).eq("family_id", familyId).order("updated_at", { ascending: false });
    if (error) throwDb(error, "Could not load conversations");
    return (data ?? []).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updated_at, createdAt: c.created_at, messages: c.messages ?? [] }));
  },
  async save(familyId: string, conversation: ApiConversation) {
    const id = await currentUserId();
    const { data, error } = await supabase.from("conversations").upsert({
      id: conversation.id, family_id: familyId, user_id: id, title: conversation.title,
      messages: conversation.messages, updated_at: conversation.updatedAt, created_at: conversation.createdAt,
    }, { onConflict: "id" }).select("*").single();
    if (error || !data) throwDb(error, "Could not save conversation");
    return { id: data.id, title: data.title, updatedAt: data.updated_at, createdAt: data.created_at, messages: data.messages ?? [] };
  },
  async delete(conversationId: string, familyId: string) {
    const id = await currentUserId();
    const { error } = await supabase.from("conversations").delete().eq("id", conversationId).eq("user_id", id).eq("family_id", familyId);
    if (error) throwDb(error, "Could not delete conversation");
  },
};

export const notificationApi = {
  async list() {
    const id = await currentUserId();
    const { data, error } = await supabase.from("notifications").select("*").eq("recipient_id", id).order("created_at", { ascending: false }).limit(50);
    if (error) throwDb(error, "Could not load notifications");
    const notifications: ApiNotification[] = (data ?? []).map((n) => ({
      id: n.id, familyId: n.family_id, actorId: n.actor_id, actorName: n.actor_name ?? "",
      type: n.type as ApiNotification["type"], title: n.title ?? "", message: n.message ?? "",
      target: n.target ?? "/family", read: Boolean(n.read), createdAt: n.created_at,
    }));
    return { notifications, unreadCount: notifications.filter((n) => !n.read).length };
  },
  async markAllRead() {
    const id = await currentUserId();
    const { error } = await supabase.from("notifications").update({ read: true }).eq("recipient_id", id).eq("read", false);
    if (error) throwDb(error, "Could not update notifications");
  },
};

// Cloudinary is the sole media store. Browser uploads directly with the
// server-issued unsigned preset, then persists the secure URL in Supabase.
export const uploadApi = {
  async upload(file: File) {
    return (await uploadApi.uploadWithMetadata(file)).url;
  },
  async uploadWithMetadata(file: File, onProgress?: (percent: number) => void) {
    const config = await serverRequest<{ uploadUrl: string; uploadPreset: string }>("/api/uploads/cloudinary-config");
    const form = new FormData();
    form.set("file", file);
    form.set("upload_preset", config.uploadPreset);
    const result = await new Promise<{ secure_url?: string; bytes?: number; resource_type?: string; format?: string; error?: { message?: string } }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", config.uploadUrl);
      xhr.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
      });
      xhr.addEventListener("load", () => {
        let body: { secure_url?: string; bytes?: number; resource_type?: string; format?: string; error?: { message?: string } };
        try { body = JSON.parse(xhr.responseText) as typeof body; } catch { return reject(new Error("Upload returned an invalid response")); }
        if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(body.error?.message ?? "Upload failed"));
        onProgress?.(100);
        resolve(body);
      });
      xhr.addEventListener("error", () => reject(new Error("Upload failed due to a network error")));
      xhr.send(form);
    });
    if (!result.secure_url) throw new Error(result.error?.message ?? "Upload failed");
    return { url: result.secure_url, sizeBytes: result.bytes ?? file.size, resourceType: result.resource_type ?? "raw", format: result.format ?? "" };
  },
};
