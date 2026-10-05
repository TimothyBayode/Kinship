import type { SupabaseClient } from "@supabase/supabase-js";

export type RetrievedEvidence = {
  title: string;
  content: string;
  sourceId: string;
  sourceType: "memory" | "event" | "file" | "person";
  sourceUrl: string;
  detail: string;
  score: number;
};

type Candidate = Omit<RetrievedEvidence, "score">;

/** Lexical family-scoped retrieval over Supabase rows (RLS already enforces membership). */
export class RetrievalService {
  async retrieve(db: SupabaseClient, familyId: string, question: string, limit = 8) {
    const [chunks, memories, events, files, members] = await Promise.all([
      db.from("source_chunks").select("title,content,source_id,source_type,source_url,detail").eq("family_id", familyId).order("created_at", { ascending: false }).limit(100),
      db.from("memories").select("id,title,description,memory_date,photos").eq("family_id", familyId),
      db.from("events").select("id,title,description,category,event_date,location,image_url").eq("family_id", familyId),
      db.from("files").select("id,name,description,file_type,uploader_name,url").eq("family_id", familyId),
      db.from("memberships").select("user_id,role,relationship,profiles!inner(id,name)").eq("family_id", familyId),
    ]);
    if (chunks.error) throw new Error(`Retrieval failed: ${chunks.error.message}`);

    const candidates: Candidate[] = [
      ...(chunks.data ?? []).map((c) => ({
        title: c.title ?? "", content: c.content ?? "", sourceId: String(c.source_id ?? c.title),
        sourceType: c.source_type as Candidate["sourceType"], sourceUrl: c.source_url ?? "", detail: c.detail ?? "",
      })),
      ...(memories.data ?? []).map((m) => ({
        title: m.title, content: `${m.description ?? ""}\nMemory date: ${m.memory_date}. Contains ${(m.photos ?? []).length} photos.`,
        sourceId: m.id, sourceType: "memory" as const, sourceUrl: (m.photos ?? [])[0] ?? "", detail: m.memory_date,
      })),
      ...(events.data ?? []).map((e) => ({
        title: e.title, content: `${e.description ?? ""}\n${e.category} on ${e.event_date}${e.location ? ` at ${e.location}` : ""}.`,
        sourceId: e.id, sourceType: "event" as const, sourceUrl: e.image_url ?? "", detail: e.event_date,
      })),
      ...(files.data ?? []).map((f) => ({
        title: f.name, content: `${f.description ?? ""}\nFile type: ${f.file_type}. Uploaded by ${f.uploader_name ?? ""}.`,
        sourceId: f.id, sourceType: "file" as const, sourceUrl: f.url ?? "", detail: f.file_type,
      })),
      ...(members.data ?? []).map((m) => {
        const profile = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles as unknown as { name?: string } | null;
        const name = profile?.name ?? m.user_id;
        return {
          title: name, content: `${name} is a family member. Relationship: ${m.relationship || "not specified"}. Role: ${m.role}.`,
          sourceId: m.user_id, sourceType: "person" as const, sourceUrl: "", detail: m.relationship || m.role,
        };
      }),
    ];

    const terms = tokenize(question);
    const unique = [...new Map(candidates.map((c) => [`${c.sourceType}:${c.sourceId}`, c])).values()];
    return unique
      .map((e) => ({ ...e, score: scoreEvidence(e, terms) }))
      .filter((i) => i.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
}

function scoreEvidence(evidence: Candidate, terms: string[]) {
  const title = tokenize(evidence.title);
  const content = new Set(tokenize(`${evidence.content} ${evidence.detail} ${evidence.sourceType}`));
  return terms.reduce((s, t) => s + (title.includes(t) ? 3 : 0) + (content.has(t) ? 1 : 0), 0);
}

function tokenize(value: string) {
  return value.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
}
