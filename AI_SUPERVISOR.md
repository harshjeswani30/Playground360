# AI Supervisor

What the AI does, how it decides, and — deliberately — what it never does.

## The contract (§32–§37, §60–§61)

```
Teacher writes a natural-language instruction
        │
        ▼  interpretRule()
Structured criteria (signals + weights + thresholds)      ← AI's job
        │
        ▼  analyze() over the subject's activity window
Finding: pattern + score + evidence items                 ← deterministic engine
        │  crosses the assignment's alert threshold
        ▼
AiAlert (OPEN) ── teacher reviews evidence ──► judgement   ← human's job
                                              VALID / FALSE_POSITIVE /
                                              NEEDS_REVIEW / DISMISSED
```

**The AI observes and explains. The teacher decides.** There is no code path where the system closes an alert, grades anything, or takes action on a student.

## Provider abstraction

`AIProvider` (`packages/ai`) has three methods: `interpretRule`, `analyze`, `summarize`. The default `HeuristicProvider` is a **deterministic signal engine** — no API key, no network, fully unit-tested. LLM-backed providers implement the same interface to improve *interpretation* (instruction → criteria); the evaluation core stays deterministic so a verdict never varies by vendor or by model mood. Selection is `AI_PROVIDER`; anything unrecognized degrades to heuristic rather than failing silently.

## What the analyzer looks at (§33)

Structured activity events only — imports (with `objectsAdded`), single-shot insertions (with `charactersInserted`), edit counts before submission, time from start to submit, restricted file patterns, and combinations thereof. Never screen recording, never content beyond metadata the product already records.

Example — the seeded classroom's two students:

| | Rahul | Aman |
|---|---|---|
| Pattern | 9 incremental edits, ~90 chars each | import (148 objects) → 4,640-char single insert → 1 small edit → submit |
| Analysis | No finding (or LOW at most) | HIGH-confidence finding with 3 evidence items |

Both scenarios are unit tests (`packages/ai/tests/heuristic.test.ts`).

## Language discipline (§34)

Findings are phrased as **observed patterns, never intent**: "Activity is inconsistent with the assignment instructions… This is an observation for review, not a conclusion; the teacher decides what it means." The word "cheat" appears nowhere in the finding path — and a test asserts it never does.

## Thresholds and noise (§36)

A finding only becomes an alert when its confidence clears the assignment's threshold (`ALL` / `MEDIUM_AND_ABOVE` / `HIGH_ONLY`). Below-threshold findings produce nothing — noise destroys trust faster than misses.

## Evidence (§34)

Every alert carries the events that triggered each signal (id, timestamp, human note). Those events are marked `aiFlagged`, which is what the activity page's "AI evidence" filter and badge surface. Reviewing an alert means reading the timeline, not trusting a score.

## Summaries (§37)

`summarize()` reports concrete figures from the event stream — active minutes, actions by type, submissions. The critical rule: **thin evidence refuses rather than fabricates.** Fewer than five events produces: *"There is not enough recorded activity… This is not evidence of anything."* Both paths are live-verified (Aman, pre-window: refusal; Anita, 81 recent events: "active for approximately 69 minutes… Code was run 1 time").

## Privacy (§61)

- Supervision is **per-playground, host-enabled**, and participants see a standing notice whenever it is on — not a one-time toast.
- Analysis reads the minimum: activity metadata already recorded for the product's own history. No screen capture, no keystroke logging.
- The heuristic provider runs in-process with zero data leaving the deployment. An LLM provider would send instruction text and event metadata only (never file bytes), and that remains its implementation contract.
- Alert outcomes feed rule interpretation for the *same* playground only.

## Extending

- **New signal**: add a `RuleSignal` kind + its `evaluateSignal` case + tests. The provider interface doesn't change.
- **LLM provider**: implement `AIProvider` (interpretation may call a model; analysis/summary should still run the deterministic core and use the model for prose), register in `createAiProvider`, set `AI_PROVIDER`. `AI_SUPERVISOR`-adjacent env (`OPENAI_API_KEY` etc.) is already stubbed in `.env.example`.
