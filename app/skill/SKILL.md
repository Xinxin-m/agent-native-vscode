---
name: chat-dashboard
description: Install and operate a local Library Workspace and keep its data private.
---

From the Library checkout, read README.md and docs/AGENT-ONBOARDING.md.
In a locally installed copy of this skill, the app directory is {{TOOL_ROOT}}.
Preserve existing private configuration, transcripts and curated projects.
Use Python 3.11+ and parse-only indexing for installation. Automatic model labeling requires explicit user opt-in.
Do not send paid chat messages, stop sessions, delete transcripts, or expose the local server publicly during installation QA.
Use native provider profile IDs for account routing; never substitute provider UUIDs or infer account ownership from shared transcript directories.
Before restarting a running service, inspect /api/runs and data/execution/ for active work.
