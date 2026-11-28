---
name: qa-note
description: Write a Q&A note, or the Q&A section at the end of a report, that presents the research questions asked about finished results to an outside reader. Covers who the reader is (the general public, not the asker), which questions belong (research questions, not clarifications or corrections), the layout (context opening, short key terms, questions grouped by topic, open questions, appendix), what each answer must include, what goes to the appendix, and the mandatory structure review by a second agent. Use when the user asks follow-up questions on a report, asks for "a Q&A", "answer these questions for X", or adds questions to an existing Q&A file. For the report itself use writing-guidelines and write-html-report; for plans use research-experiment-lifecycle.
---

# Q&A note

Project examples: if this skill has a `local/` folder, read `local/examples.md` for the current project's worked examples (git-ignored, not shared).

A Q&A presents research questions about results that already exist, with their answers. **The reader is the general public**: someone who knows the field but has never seen this project, its earlier reports or the chat in which the questions were asked. The asker is not the reader. A worked example and its internal counter-example, when the project has one, are in `local/examples.md`.

The prose rules of `writing-guidelines` (section 0, Voice) apply throughout. This file adds only what is specific to a Q&A.

## Which questions belong

Sort every question the user asked before writing anything.

| goes in as a question | does not go in as a question |
|:--|:--|
| a research question with a finding an outsider would find interesting ("do the largest firms adjust faster?", "after a big loss, does a fund trade differently?") | a clarification for the user's own understanding: "what does this figure show?", "are these values medians?", "is the class defined per pair?", "how did you classify the firms?" |
| | a correction, a review of an earlier answer or model, or anything that exists to inform the user |

- **A clarification is not discarded.** Its useful content moves into the research answer it supports (a finding bullet), into the Key terms or the Definitions appendix (a definition), or into the Methods appendix (how something was computed). If a clarification revealed a finding (for example "adjustment speed carries over between halves of a firm's events"), rewrite it as the research question that finding answers.
- **The answer to a clarification also goes in the chat reply**, since the user asked it.

## Nothing addressed to the author

The note never talks to the user. Leave out, and put in the chat reply, the plan or `analysis.md` instead:

- corrections and their history ("an earlier answer said ...; that was wrong", "the figure has since been taken off the page at X's request");
- review verdicts aimed at a draft ("it should not go into the proposal as a finding"), references to the user's proposal, its paragraphs or its versions;
- people's names as reviewers or requesters, "asked <date>" stamps, plan IDs ("plan L3, active"), job IDs, which session did what;
- DONE / PARTIAL / NOT DONE badges and "still to compute" progress lines; what is not yet answered becomes a research gap under **Open questions**;
- "Checks on the wording" lists and "decisions open" lists; these are for the user and go in the chat reply or the plan.

A Q&A kept deliberately for the user alone (the user says so) may keep status badges and wording checks; say in the chat which kind you wrote.

## Layout

1. **Title.** "<Topic>: Q&A", named in terms an outsider understands. Every title and heading follows the `titles` skill: explicit, readable out of context, and only top-level sections numbered.
2. **Context, one or two short paragraphs.** What the market, dataset or setting is, why it is unusual or useful, what the events studied are, and what the questions are about. Write it for someone who has read none of the earlier reports.
3. **Key terms, short.** Only the handful of terms needed to read the answers (about 5 to 8 bullets), in plain words. Every other definition goes to the Definitions appendix. The reader should reach the first question within the first page.
4. **The questions, grouped by topic** under part headings that tell a story (for example: who is exposed, how they respond, how they recover, what it costs, when it fails). Questions on the same topic sit together or are merged; the order follows the argument, not the order in which they were asked. Number the questions in reading order. Each question:
   - `### Qn. <the research question, in plain words>`. The heading keeps the full question. In a contents menu, each question and part gets a short topic label of about 40 characters or fewer, for example `Q3. Adjustment speed: habit or event`. An appendix subsection carries that topic too, as `Adjustment speed: habit or event` (the question number may lead, `Q3. ...`, but no `B.3` subsection number), never a bare `(Q3)` (`titles`; `writing-guidelines` section 4); cross-references name the appendix section or the question, not a subsection number;
   - one or two sentences of **context**: why the question is asked and, when needed, what the measure is, in plain words;
   - the **short answer** in bold, one or two sentences. If the premise is wrong, say so first;
   - three to seven finding bullets, each leading with the claim in bold. Keep detailed values in the selected table or figure and repeat only a focal value needed to understand the answer;
   - at most one table and one figure in the main text, numbered in file order; supporting tables go to the appendix and are linked.
5. **Open questions**, once: research gaps stated as questions (what is not measured, what the data cannot see, which test would settle a competing reading). No plan IDs, no progress language.
6. **Appendix A. Definitions**: every term, window, population and measure, grouped under bold subheads, formulas as definitions.
7. **Appendix B. Methods, sources and supporting tables**, one subsection per question: source paths and scripts, column keys, worked examples, regression specifications, classification rules, sensitivity checks, and the supporting tables.

## What each answer must include

- Context before the answer, the answer before any setup.
- The numbers the answer rests on, each with its unit, its population and its window. Name the group behind every number: "the 139 funds active before the crash", not "funds".
- The denominator behind every share, and the level beside every share.
- A benchmark before anything is called unusual: a quiet day with the same clock windows, or the typical event of the same class.
- Both measures when two measures of the "same" thing disagree, each named, never combined in one sentence.
- Plain phrases in the main text where a code name would do ("the 2 hours before the event", not "PRE2H", unless the term is in Key terms).

## What to leave out of the main text

- File paths, script names, settings, thresholds' provenance, window arithmetic, method notes: Appendix B.
- Bullets that restate the cells of the table beside them. A bullet adds the comparison, the mechanism or the caveat.
- Significance tests, alternative estimators and robustness checks, unless the question is about them: Appendix B.
- Speculation about mechanisms that were not measured: Open questions, as a test to run.
- Numbers the answer does not use, and inventories of absences.

In HTML, method notes, column keys and supporting tables may sit in a folded `<details>` directly under the item instead of the appendix; the numbered title line of a table or figure always stays visible. In Markdown or PDF, where toggles do not render, use the appendix.

## Tables and figures

- `Table N. Title.` directly above the table; one row = one named unit. Appendix tables are numbered `Table B1, B2, ...`.
- A percentage that belongs to a count goes in the same cell in parentheses ("123 (22%)"). Every term in a table is defined in its caption or the fold-out note beside it.
- Under a main-text table, at most one line: the key fact needed to read it and a link to its appendix subsection.
- `Figure N. Title.` then a caption stating the axes with units, what one line or bar is, the window and grain, and any clipping. Source paths go to the appendix.

## Structure review, then propose (mandatory)

After the draft is written and renders:

1. **Review writing and structure** using [`style-review`](../style-review/SKILL.md). Give it the draft, the source it was written from (for number fidelity), this skill, and the audience. Ask for: overlapping or same-topic questions to merge or place together; parts in the wrong order for an outsider; missing context; terms used before definition; internal shorthand left in the main text; bullets that restate tables; number mismatches against the source; leftover author-directed content; and a concrete proposed outline (parts, questions in order, which current material each takes).
2. **Verify its findings yourself** (check the numbers and quotes it cites), apply clear fixes to wording and fidelity, and **propose the restructuring to the user** with the outline before applying it. A restructuring changes question numbers, so it waits for the user's approval.

## Follow-up rounds

New questions go into the part they belong to, not appended at the end. When a new result changes an old answer, edit the old answer in place to the current number; the note never records the change. Renumber only as part of an approved restructuring.

## Before delivering

- Every research question the user asked is answered in some section; every clarification is either folded in or answered in the chat.
- A grep of the file for the user's name, "proposal", "earlier", "correction", "was wrong", "plan L", "asked 20", "Status:" finds nothing.
- Every number in an answer appears in a table of the note or in the named source.
- No term is used before Key terms or its own question defines it; no term is defined twice in the main text.
- The file renders (PDF, HTML), every in-page link resolves to a heading id, and every figure resolves.
- The structure review ran and its restructuring proposal is in the chat reply.
