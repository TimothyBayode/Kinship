# Kinship API (slim product server)

Fastify 5 + TypeScript secrets server. Supabase Postgres (anon + RLS) is the
database; this API holds no application state and performs no CRUD.

## Responsibilities

- Validate Supabase JWTs (`SupabaseAuthService`).
- `GET /api/uploads/cloudinary-config` — return unsigned Cloudinary preset (auth required).
- `POST /api/ai/chat` — RLS-aware retrieval + Gemini grounded generation (20/min).
- `POST /api/invitations/send` — Resend invitation email (auth required).
- `GET /api/health` — `{ status, database: "supabase" }`.
- CORS (exact `APP_ORIGIN`, includes PUT/PATCH), origin check, rate limits, Zod errors.

All families/memories/events/files/invitations/conversations/notifications/profiles
are read/written browser -> Supabase directly under RLS
(`supabase/migrations/0001_kinship.sql`). Server-side reads for Ask Kinship use
a per-request Supabase client forwarding the user's JWT, so RLS still applies.

## Config

`SUPABASE_URL`, `SUPABASE_ANON_KEY` required. `APP_ORIGIN` exact.
Optional: `CLOUDINARY_*`, `GEMINI_API_KEY` (+`GEMINI_MODEL`), `RESEND_*`.

## Run/test

```bash
npm run dev:api
npm run test:api
npm run build:api
```
