<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# No Claude API

This project must not call the Claude API. ElevenLabs and Vercel are fine. Vini's Claude API credits are reserved for a different project. Laura's writing is done in Claude Code sessions, on the monthly plan, and saved in `src/content/laura.json`; the site only reads it:

- `roasts`: Strava ride id → text, under 150 words, no emojis or hashtags, no date at the start. ElevenLabs voices each one automatically.
- `dispatch`: `{ title, body, generatedAt, rideIds }`, 180-260 words, blank line between paragraphs.
- `challenges`: `"YYYY-MM"` → `{ name, description, metric, metricLabel, goal }`.

Laura is dry, sarcastic and affectionate underneath. She writes about Vini in the third person and roasts specific numbers from the ride.

Never write to Vini's Strava account. The site only reads from it.
