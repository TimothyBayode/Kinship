# Kinship architecture (product)

## System statement

- Supabase Auth: sole identity.
- Supabase Postgres + RLS: sole database (`supabase/migrations/0001_kinship.sql`).
- Cloudinary: sole media store (browser unsigned uploads; secure URLs in Postgres).
- Slim Fastify API: secrets only (Gemini, Resend, Cloudinary config).
- Gemini: evidence-grounded answers. Resend: optional invite email.

```mermaid
flowchart LR
    U[Browser] --> S[Supabase Auth]
    U -->|JWT + RLS queries| D[(Supabase Postgres)]
    U -->|unsigned upload| C[Cloudinary]
    U -->|JWT + JSON| A[Fastify slim API]
    A -->|JWT validation| S
    A -->|RLS reads as user| D
    A -->|evidence prompt| G[Gemini]
    A -->|invite email| E[Resend]
    C -->|secure URL| U
    U -->|media URL + metadata| D
```

## Data model (Postgres)

`profiles`, `families`, `memberships (owner/admin/member)`,
`member_relationships (per-viewer labels)`, `invitations`,
`memories (photos text[])`, `events`, `files (Cloudinary url)`,
`source_chunks`, `conversations (messages jsonb)`, `notifications`.

RLS helpers: `is_family_member`, `is_family_steward`;
invite-code RPCs: `lookup_family_by_invite_code`, `lookup_invitation_by_code`
(let non-members redeem bearer codes without opening table reads).
`handle_new_user` trigger creates `profiles` rows on signup.

## Trust boundaries

- Anon key is public; authorization lives in RLS, not key secrecy.
- No service-role key in repo or runtime.
- Gemini receives only top-8 family-scoped evidence + question/history.
- Cloudinary preset restrictions (format/size/folder) are the upload security control.
- `APP_ORIGIN`-locked CORS; non-safe mismatched origins rejected outside dev.

## Limitations

Lexical retrieval only; no OCR/transcription; bearer invite codes;
no audit log/retry/idempotency; demo rows still present in some views.
