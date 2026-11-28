---
name: writing-guidelines
description: The analytical writing standard for papers, reports, analysis notes, plans, slides, and collaborator replies. Use it to choose the register, state findings clearly, select meaningful exhibits, and keep numbers, units, evidence, and caveats traceable. Load the linked reference only for the requested register or exhibit type.
---

# Writing guidelines

Project examples: if this skill has a `local/` folder, read `local/examples.md` for the current project's worked examples (git-ignored, not shared).

The research question comes first; these rules serve it. The user's current instruction wins, then project terms and adopted definitions, then this file. Where a reference conflicts with this file, this file wins.

## Register first

- **Report register:** HTML pages, sites, notes, analysis records, plans, slides, chat replies. Answer first, short bullets, detail in folds.
- **Paper register:** manuscripts, abstracts, proposals read start to finish. Use `research-paper-writing` and its [paper-register.md](../research-paper-writing/references/paper-register.md) and [paper-exhibits.md](../research-paper-writing/references/paper-exhibits.md); never the report table rules.
- **Narrative register:** essays and argued prose. Use `narrative-writing`.

## Which files to load

Load only the row for the task, and inside it only the reference the task touches. Never load every file. Paths are relative to the skills folder that holds this skill.

| Task | Load |
|---|---|
| Any prose, chat reply with findings | this file only |
| Wording problem, line edits, negatives, units | `writing-guidelines/references/voice-and-sentences.md` |
| Naming a quantity or term; project vocabulary | `writing-guidelines/references/vocabulary-and-quantities.md`; the project's notation file |
| Report, note, plan, analysis record, Q&A | `writing-guidelines/references/report-writing.md`; add `report-tables-and-figures.md` when it has exhibits; `qa-note` or `collaborator-research-plan` when it is one |
| HTML report page | the row above, then `write-html-report/SKILL.md` (it says which page reference to open) |
| Multi-page site | the HTML row, then `report-site/SKILL.md` |
| Paper | `research-paper-writing` (its SKILL.md says which reference to open); `revise-paper` for revisions |
| Slides | `slides`, then `meeting-slides` or `literature-slides` |
| Before delivering a report-register piece | `writing-guidelines/references/review-checklist.md`; `style-review` decides whether a reviewer runs |

Use artifact-specific skills when available. The included writing and exhibit references can be used on their own.

## 0. Voice and evidence

- **Findings in words, numbers in exhibits.** Prose states the claim and the contrast with the comparison group; tables and figures carry the numbers. Cite at most one or two numbers in a sentence, only the comparison that matters. On report pages, decks and summaries, key-result bullets carry no values at all.
- **Answer first.** Each section opens with its takeaway, then evidence, then the limit.
- **State the important side, affirmatively.** At most one negative per sentence, hidden negatives (fail, unless, except, lack) included. Report the share a rule gets right, with higher meaning better.
- **Plain words for rare symbols.** Name a rarely used symbol in words ("the minute the shock peaks"); use the symbol only where it recurs.
- **No agent-coined terms** in published or collaborator-facing material. Use the user's words, else the standard finance term; code, file and rule names are never words.
- **One name per object** across text, tables, figures and labels.
- **Integrity is fixed:** never invent, round, or silently change a number, unit, sample or direction; tag each result with population, horizon, unit and weighting; never re-add a deletion; edit only what was asked.
- **Keep observation, interpretation and cause apart**; match the verb to the evidence ("rises", "is consistent with", "we test whether"). A null result is a finding.
- **Do not narrate** the document, the source or the writing process.
- American English; numerals for measured quantities, words for small non-result counts ("two groups"); no em dashes, no emoji.
- **Dense, not compressed.** Cut repetition and filler, never the subjects, connecting words or reasoning steps a first reading needs. When concision conflicts with clarity or completeness, concision yields.

## 0a. Prose that reads as written, not generated

- A bullet is a full, natural sentence: no telegraphic fragments, keyword strings or stacked modifiers.
- One point per paragraph or bullet; do not chain unrelated facts with "and" or "while".
- Explain the non-obvious relation (cause, contrast, implication); skip the obvious.
- No AI register: no "delve", "crucial", "it is worth noting", "importantly", "robust" as praise, rhetorical questions, or a closing line restating the paragraph. Never expose rule IDs, evidence fields or placeholder structure.
- **Editorial test before delivery:** would a skilled editor understand each sentence on the first read and phrase it this way?

## 3. Records and definition iterations

`analysis.md`, `tables/` and definition-iteration records follow `research-experiment-lifecycle/references/analysis-and-artifacts.md`; this skill covers only the reader-facing prose.

## 4. Quantities, tables, and figures

- Every header decodes without code: numerator and denominator, unit, horizon, population, weighting.
- One comprehensive table per question or regression family; starred or key results shown, the rest folded with a one-line takeaway. Which results are shown is owned by `research-experiment-lifecycle/references/analysis-and-artifacts.md`.
- Figures for paths, distributions and relationships; tables for scalar comparisons.
- Tables and figures are numbered in file order from stable ids; prose cites them by number.
- Detail: [report-tables-and-figures.md](references/report-tables-and-figures.md).

## 5. Review pass

Get it right on the first pass. Before delivery, run the 0a editorial test and [review-checklist.md](references/review-checklist.md). The user sees the deliverable first; any second reviewer runs afterwards in the background (`style-review` section 1).

## References

- [voice-and-sentences.md](references/voice-and-sentences.md): sentence rules with the user's rejected examples, claims and evidence, units, the grep pass.
- [vocabulary-and-quantities.md](references/vocabulary-and-quantities.md): the user's words, rejected terms, naming a quantity, variable names.
- [report-writing.md](references/report-writing.md): report-register rules: outside reader, no redundancy, bullets, plans, layout, section shape.
- [report-tables-and-figures.md](references/report-tables-and-figures.md): table headers, keys, quantiles, figure rules.
- [report-exhibits.md](references/report-exhibits.md): exhibit order in a note or reply.
- [review-checklist.md](references/review-checklist.md): the short pre-delivery reread.
