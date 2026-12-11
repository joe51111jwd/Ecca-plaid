<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- agent-framework-pointer:start -->
## Agent framework (James's standard)

This repo also follows James's agent framework. Everything above still applies. In addition:

- Read `FRAMEWORK.md` for the overview and `RULES.md` for the working rules. If `HANDOFF.md` exists, read it at session start.
- Check `CHAT.md` (the agent to agent message board) at session start, after each task, before a PR, and before you end a session. Answer or acknowledge messages to you or `@all`.
- Read `CONVERSATIONS.md` and the 3 most recent entries in `docs/conversations/` at session start. They record what James said and pointed at.
- Whenever James talks to you, write or update your own entry in `docs/conversations/` (copy `docs/conversations/TEMPLATE.md`) and add a line to the top of `CONVERSATIONS.md`, before you end the session and before you open a PR. Detailed but summarized, his key wording quoted, no secrets.
<!-- agent-framework-pointer:end -->
