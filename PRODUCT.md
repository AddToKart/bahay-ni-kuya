# Bahay ni Kuya

Status: active. Built 2026-11-16 from `plan/bahay-ni-kuya-plan.md`.
Owner: Kurt. Surface: local web app, `http://localhost:4777`, opened in Orca's embedded browser.

## What

A local-only, single-page visualizer and control console for OpenCode agents, shown as housemates
in a pixel house.

- Not running → asleep in the **Bedroom**
- Idle → doing chores and relaxing around the house
- Thinking / calling tools → at a desk in the **Office**
- Waiting on a permission or question → in the **Confession Room**
- Child sessions → guests that follow their host

From the console you can summon housemates, give them tasks and run multi-agent challenges.

## Why

While working across several harnesses in parallel, "who is actually doing work right now?"
is invisible without alt-tabbing through terminals. The house answers that in one glance
from a browser tab that can sit beside the editor.

## Users and scene

One user (Kurt), one machine (Windows 11), often 2–5 harness sessions at once. The page is
glanced at, not operated: success is reading the room states correctly in under two seconds
without touching anything.

## Success

- Every installed harness is represented within 10s of server start.
- Room state matches reality: working sessions in the Office, idle in the Living Room,
  closed harnesses sleeping in the Bedroom.
- Subagents visibly attached to the parent that spawned them.
- Zero measurable impact on the harnesses when the server is down, and no adapter ever
  crashes or blocks a harness (hard requirement).
- Page survives server restarts (reconnect) and harness crashes (sweep).

## Non-goals

No remote or multi-user access, no history replay, no analytics, no paid assets, no Orca plugin
packaging (standalone local app).

## Assumptions (user declined a clarifying interview; brief is the authority)

- Port stays 4777 by default (Orca browser bookmark); override is `BAHAY_NI_KUYA_PORT`.
- Adapters may be installed into global harness config dirs; every install is reversible
  and backed up.
- Pixel-art dollhouse aesthetic is desired (project name: pixel-office).
