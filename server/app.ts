import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { z, ZodError } from "zod";
import type { AppConfig } from "./config.js";
import { AiService } from "./services/ai.js";
import { CloudinaryService } from "./services/cloudinary.js";
import { EmailService } from "./services/email.js";
import { RetrievalService } from "./services/retrieval.js";
import { SupabaseAuthService, type SupabaseIdentity } from "./services/supabase.js";

const chatSchema = z.object({
  familyId: z.uuid(),
  question: z.string().trim().min(1).max(8_000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8_000) })).max(20).optional().default([]),
});
const inviteEmailSchema = z.object({
  to: z.email(),
  code: z.string().trim().min(6).max(20),
  familyName: z.string().trim().min(2).max(100),
  inviterName: z.string().trim().min(2).max(80),
});

// Slim product API: Supabase Postgres (via RLS) is the database.
// This server only holds secrets: Gemini generation, Resend delivery,
// and Cloudinary upload configuration. All CRUD goes browser -> Supabase.
export async function buildApp(config: AppConfig) {
  const app = Fastify({ logger: config.NODE_ENV !== "test", trustProxy: config.NODE_ENV === "production" });
  const ai = new AiService(config);
  const email = new EmailService(config);
  const cloudinary = new CloudinaryService(config);
  const retrieval = new RetrievalService();
  const supabase = new SupabaseAuthService(config);

  await app.register(cors, {
    origin: config.APP_ORIGIN,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });
  await app.register(rateLimit, { max: 120, timeWindow: "1 minute" });

  app.addHook("onRequest", async (request, reply) => {
    if (config.NODE_ENV === "development" || ["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
    const origin = request.headers.origin;
    if (origin && origin !== config.APP_ORIGIN) {
      return reply.code(403).send({ error: { code: "ORIGIN_NOT_ALLOWED", message: "Request origin is not allowed" } });
    }
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION_ERROR", message: "Request data is invalid", details: error.issues } });
    }
    if ((error as { code?: string }).code === "FST_ERR_CTP_INVALID_MEDIA_TYPE") {
      return reply.code(415).send({ error: { code: "INVALID_CONTENT_TYPE", message: "Use application/json" } });
    }
    app.log.error(error);
    return reply.code(500).send({
      error: {
        code: "INTERNAL_ERROR",
        message: config.NODE_ENV === "development" && error instanceof Error ? error.message : "The request could not be completed",
      },
    });
  });

  app.get("/api/health", async () => ({ status: "ok", database: "supabase", supabaseAuth: true }));

  app.get("/api/uploads/cloudinary-config", async (request, reply) => {
    const identity = await requireIdentity(request, reply, supabase);
    if (!identity) return;
    return cloudinary.getUnsignedUploadConfig();
  });

  app.post("/api/ai/chat", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const identity = await requireIdentity(request, reply, supabase);
    if (!identity) return;
    const db = supabase.userClient(request.headers.authorization);
    if (!db) return reply.code(401).send({ error: { code: "UNAUTHENTICATED", message: "Authentication is required" } });
    const input = chatSchema.parse(request.body);
    // RLS enforces membership: an empty family read means no access.
    const { data: family, error } = await db.from("families").select("id,name").eq("id", input.familyId).maybeSingle();
    if (error) throw error;
    if (!family) return reply.code(404).send({ error: { code: "FAMILY_NOT_FOUND", message: "Family was not found" } });
    const context = await retrieval.retrieve(db, input.familyId, input.question);
    return ai.generate({ question: input.question, familyName: family.name, context, history: input.history });
  });

  app.post("/api/invitations/send", async (request, reply) => {
    const identity = await requireIdentity(request, reply, supabase);
    if (!identity) return;
    const db = supabase.userClient(request.headers.authorization);
    if (!db) return reply.code(401).send({ error: { code: "UNAUTHENTICATED", message: "Authentication is required" } });
    const input = inviteEmailSchema.parse(request.body);
    return email.sendFamilyInvitation(input.to, { code: input.code, inviterName: input.inviterName, familyName: input.familyName });
  });

  return app;
}

async function requireIdentity(request: FastifyRequest, reply: FastifyReply, supabase: SupabaseAuthService): Promise<SupabaseIdentity | null> {
  const identity = await supabase.getIdentity(request.headers.authorization);
  if (!identity) {
    await reply.code(401).send({ error: { code: "UNAUTHENTICATED", message: "Authentication is required" } });
    return null;
  }
  return identity;
}
