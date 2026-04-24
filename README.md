# philosophy-chat

A minimal interactive chat app whose personality is entirely defined by a **system prompt** (`lib/philosophy.ts`).

- **Framework:** Next.js 15 (App Router)
- **Model:** Claude Sonnet 4.6 by default (`CLAUDE_MODEL` env var to override; Opus 4.7 / Haiku 4.5 supported)
- **Streaming:** token-by-token via the Anthropic SDK → `ReadableStream` → fetch stream on the client
- **Prompt caching:** the philosophy document is cached with `cache_control: { type: 'ephemeral' }`, so the long system prompt is charged at ~10% of the normal input cost after the first call (5-min TTL)

## Setup

```bash
bun install              # or: npm install / pnpm install
cp .env.local.example .env.local
# edit .env.local -> set ANTHROPIC_API_KEY
bun dev                  # starts Next.js dev server at http://localhost:3000
```

## Drop in your philosophy

Open `lib/philosophy.ts` and replace the placeholder `PHILOSOPHY` string with your document. The entire string is sent as the system prompt. Keep the "Rules of engagement" trailer or adjust to taste.

## Deploy to Vercel

```bash
vercel
```

Then in the Vercel dashboard set **one** env var:

- `ANTHROPIC_API_KEY` — your key from https://console.anthropic.com/

Optional:
- `CLAUDE_MODEL` — `claude-sonnet-4-6` (default) | `claude-opus-4-7` | `claude-haiku-4-5-20251001`

## Switching models

Interactive latency (rough):

- `claude-haiku-4-5-20251001` — fastest, lightest
- `claude-sonnet-4-6` — default; good balance
- `claude-opus-4-7` — highest quality, slowest

## Files

- `app/page.tsx` — chat UI
- `app/api/chat/route.ts` — streaming API route
- `lib/philosophy.ts` — the system prompt
