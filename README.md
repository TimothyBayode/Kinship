# Kinship (product)

Kinship is a private family archive: family spaces, members, memory albums,
events, file archive, invitations, notifications, and Ask Kinship grounded Q&A.

Product stack:

- React 19 + Vite browser app talks directly to Supabase Postgres under Row Level Security.
- Supabase Auth is the sole identity; Supabase Postgres is the sole database.
- Slim Fastify API holds secrets only: Gemini generation, Resend delivery,
  Cloudinary unsigned-upload config. See `server/README.md`.
- Cloudinary is the sole media store (all uploads, avatars, memory/event/file media).
- Schema + RLS: `supabase/migrations/0001_kinship.sql`.

See `architecture.md` for flows and trust boundaries.

## User-facing features

- Supabase email/password sign-up, confirmation, sign-in, session restoration, sign-out.
- Profile onboarding with gender, phone, birthday, avatar (Cloudinary URL in Supabase).
- Multiple family spaces with owner, admin, member roles.
- Shareable invite codes plus expiring, optionally email-bound invitations.
- Per-viewer relationship labels.
- Memory albums, events, file archive (metadata in Supabase, bytes in Cloudinary).
- Ask Kinship: lexical family-scoped retrieval + Gemini evidence-only answers.
- Per-user, per-family saved conversations; notifications.
- Responsive desktop/mobile navigation.

Some screens still mix persisted records with demonstration content
(activity feed static; events/files append demo records to live rows).

## A Typical Kinship Journey

Kinship is designed to help families preserve their shared history and stay connected through a private digital space.

A typical journey looks like this:

1. **Create an account:** Sign up using your email and complete your profile.
2. **Create a family space:** Establish a private space for your family and become its owner.
3. **Bring your family together:** Invite relatives using shareable invitation codes or email invitations.
4. **Preserve family memories:** Create memory albums, document family events, and archive important files.
5. **Explore family history:** Use Ask Kinship to ask questions about information preserved within your family space.
6. **Stay connected:** Receive notifications and access shared family information across desktop and mobile devices.

Kinship is built around the idea that family memories deserve a private, organized, and accessible home.

## How data flows

1. Browser authenticates with Supabase Auth, queries `public.*` tables with its JWT (RLS enforces family membership).
2. Media: browser fetches unsigned preset from `GET /api/uploads/cloudinary-config`,
   uploads bytes directly to Cloudinary, persists the secure URL in Supabase.
3. Ask Kinship: browser posts to `POST /api/ai/chat` with Supabase JWT;
   server re-validates JWT, reads family rows through an RLS-aware Supabase client,
   lexical-ranks up to 8 evidence items, calls Gemini.
4. Invitation email (optional): browser writes the `invitations` row, then posts
   to `POST /api/invitations/send` (Resend).

## Supabase setup

1. Create a Supabase project, enable email/password auth.
2. Apply `supabase/migrations/0001_kinship.sql` (`supabase db push` or SQL editor).
3. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
4. No service-role key is used anywhere; anon + RLS only.

## Environment

See `.env.example`. Required product vars: `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `APP_ORIGIN`.
Optional: `CLOUDINARY_CLOUD_NAME` + `CLOUDINARY_UPLOAD_PRESET` (required for uploads),
`GEMINI_API_KEY`, `RESEND_API_KEY`.

## Run

```bash
npm ci
npm run dev:api   # slim secrets API on 127.0.0.1:3001
npm run dev       # Vite on 5173, proxies /api
```

Docker (API only, no database container):

```bash
bash scripts/start-codespace.sh
npm run dev
```

## Build and test

```bash
npm run test:api
npm run build:api
npm run build
```

Tests cover slim-API health/auth/origin behavior. No HydraDB/R2 coverage remains
(those systems were removed).

## Limitations

- Retrieval is lexical, not vector; no OCR/transcription of file bytes.
- Family invite codes are bearer codes (UUID family ids are unguessable; code checked app-side).
- No audit log, retry queue, or idempotency keys yet.
- Demo records still present in some views.
