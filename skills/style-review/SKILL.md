---
name: style-review
description: Decide whether a deck, site page, HTML report, note or written document needs a second review agent, and run it in the background after the user already has the preview, checking content and clarity first and style second. Use when finishing any new or materially revised deck, page, report or piece of writing, and whenever a skill says "run the style review". Holds the show-first workflow, the review tiers (none, quick, full), the reviewer's model and effort, the brief, the rule files per kind of artifact, its report format, and what the author does with the findings.
---

# Style review

A second agent reads the piece for what the author missed. It is a safety net; quality comes from the author. The review never makes the user wait, and style never displaces the research question in the main chat.

## 1. When it runs, and how it must not block

**Show first, review afterwards in the background.**

1. Build and run the skill's own mechanical checks and the `writing-guidelines` 0a editorial test.
2. Share the draft or a local preview with the user. Use a live destination only when the user authorizes publication.
3. Run the review in the background when delegation is available and the tier calls for it. Otherwise do a separate review pass against the source.
4. Apply verified wording fixes in place. Flag changes to claims, numbers or structure for the user.

**Tiers.**

| Piece | Review |
|---|---|
| Interim result page, template site page, research note, internal plan, revision of a page the user already saw | **None**, unless the user asks or a long page states new conclusions for the first time |
| First version of a substantial results page or report the user will act on | **Quick** |
| Collaborator-facing or final: meeting deck, paper section, collaborator plan, outside Q&A, revised manuscript | **Full**; fixes land before it goes to collaborators |

Skip it for chat replies, code, and fixes of a few lines the user dictated. One round per delivery.

## 2. The reviewer

Use one read-only reviewer per piece. Send the brief from section 3 and the checks from sections 4 and 5. Choose a model and review scope appropriate to the work and the user's setup.

## 3. The brief the author sends

Facts, not an opinion of the piece: the built file paths (and source); the kind; the scope (quick or full); the governing skills; the audience; project rule files (`CLAUDE.md`, `AGENTS.md`, conventions); optionally the numbers source for a fidelity check and any extra asks.

## 4. What the reviewer reads and checks

**Content and clarity before style.** Are the claims right and supported? Is every sentence understood on the first read? Layout nits a lint already enforces are not findings.

**Quick scope:** read `writing-guidelines/SKILL.md` sections 0 and 0a, the "never" and "do not" lines of the governing skill's SKILL.md, and the piece. At most 10 findings.

**Full scope:** also read the references the governing SKILL.md routes to for this kind of piece, and only those:

| Kind | Rule files |
|---|---|
| Deck | `slides`; the deck-type skill; `plot-styles` if it has figures |
| Site page, HTML report, note | `write-html-report/SKILL.md` and the references its load table names for the parts the piece has; `report-site/RULES.md` for a site page; `research-note` for a note |
| Written document | `writing-guidelines` references for its register; for a paper the `research-paper-writing` references; the governing skill (`narrative-writing`, `revise-paper`, `qa-note`, `collaborator-research-plan`) |

A piece with a diagram also takes `flowcharts`. Grep the shared preferences file (`knowledge/preferences.md` beside the skills folder, if present) for the piece's kind and read only the matching entries. Read the piece as the reader gets it. Do not rebuild, deploy or rerun an analysis.

Check in this order: content (supported claims, no invented causal link, nulls stated, number fidelity when a source is given); clarity (rereads, undefined terms, number-crowded prose); explicit don'ts; required parts and their order; the user's dated preferences; consistency (one term per concept, one number per quantity).

## 5. The reviewer's report

Under about 40 lines (25 quick). A verdict line ("ready", "ready after the fixes below", "needs restructuring"), then at most 15 findings (10 quick), content and clarity first, each with **Where**, **Text** (quoted), **Rule** (file and section), **Fix**. A repeated defect is one finding listing every place. Every finding cites an existing rule; at most 3 own suggestions, labeled as such. Close with the files read and what was not checked.

## 6. What the author does with the findings

1. Verify each finding against the piece and the rule.
2. Apply confirmed style and wording fixes wherever the defect occurs, then rebuild and verify the preview.
3. Propose, never apply, a change to section or slide order or to numbering the user already saw.
4. Tell the user in one or two lines what changed; list only the findings that need the user's decision. No round-by-round narration.
5. A finding that exposes a missing rule goes to `learn-from-feedback`.
