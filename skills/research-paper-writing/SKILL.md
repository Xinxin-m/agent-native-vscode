---
name: research-paper-writing
description: General standard for writing research papers and analytical reports from scratch — argument-first architecture, evidence hierarchy, exhibit and prose rules, and a final writing checklist. Use when drafting a new paper/report section, choosing paper architecture (empirical, theory, hybrid), writing introductions/results/discussion prose, or checking a draft against the writing checklist before circulating. For revising an existing manuscript with claim verification and color-tracked review, use revise-paper instead.
---

# Research paper writing

> **Write in the paper register** (`writing-guidelines`, "Register first"):
> full sentences, transitions and paragraph shape. A report built with this
> skill switches to the report register instead.
>
> Apply the `writing-guidelines` skill in addition to this one. It holds the
> analytical prose-and-exhibit standard: paragraph and sentence order, naming a
> quantity, production-ready titles and captions, evidence discipline, the
> table/figure/unit conventions, and the standard shape of an analytical
> section. Its section 0, Voice, outranks both files. For passages a reader
> reads in order rather than scans — the introduction, a motivating example, a
> memo arguing for a decision — apply `narrative-writing` as well. This skill
> adds what is specific to its own artifact type.

A general standard for writing research papers and analytical reports from scratch.

Project examples: if this skill has a `local/` folder, read `local/examples.md` for the current project's worked examples (git-ignored, not shared).

The goal is not to sound academic. The goal is to make a rigorous argument **easy to follow, hard to misread, and proportionate to the evidence**.

## How to use this skill

Read this file for the governing principles and the plan-before-drafting step, then open only the reference for the part being written. The paper-only references (moved here 2026-10-17) hold the user's own paper reviews; a report or deck rule never applies to a paper exhibit.

**Voice comes first.** The author's voice rules apply to everything the user publishes under their own name and outrank the generic style advice in `references/prose.md`: `writing-guidelines` section 0, Voice, and [voice-and-sentences.md](../writing-guidelines/references/voice-and-sentences.md) (state what is, point and takeaway first, no narration of the source or the document, numbers rationed, digits, American English, no number taken only from the subject's own deck), with its grep pass run before shipping. If the `finance-paper-writing` skill is installed, its author's-voice section applies as well.

| Working on | Read |
| --- | --- |
| Planning a section, the storyline, the paper's section order (empirical / theory / hybrid) | [architecture.md](references/architecture.md) |
| The introduction, abstract and stating contributions | [introduction.md](references/introduction.md) |
| Setting, data, variable definitions, methods, identification | [empirical-sections.md](references/empirical-sections.md) |
| Model primitives, notation, propositions, proofs | [theory-sections.md](references/theory-sections.md) |
| Results order, prose around exhibits, tables, figures, captions | [exhibits.md](references/exhibits.md), then [paper-exhibits.md](references/paper-exhibits.md) (the user's paper-review rules) |
| Robustness checks, alternative explanations, limitations | [robustness-limitations.md](references/robustness-limitations.md) |
| Literature positioning and citation discipline | [literature.md](references/literature.md) |
| Sentences, paragraphs, transitions, footnotes | [prose.md](references/prose.md) and [paper-register.md](references/paper-register.md) (paragraph order, sentence craft) |
| Rules from the user's rejected and wanted sentences | [paper-line-edits.md](references/paper-line-edits.md); the verbatim worked examples from the user's own paper are in `local/paper-line-edits.md` if this skill has a `local/` folder |
| Conclusion and appendix | [back-matter.md](references/back-matter.md) |
| Before circulating a draft: failure modes and the checklist | [checklist.md](references/checklist.md) |


---

## 1. Governing principles

### 1.1 Write the argument, not the research process

Organize the paper around the cleanest logical sequence, not the order in which the work was done.

The reader should see:

> question → design / model → evidence → interpretation → mechanism → limitations → implication

not:

> experiment A → failed attempt → experiment C → revised specification → experiment B

Every section, exhibit, and paragraph should earn its place by advancing the argument.

### 1.2 Minimize unnecessary reader effort

The reader spends effort on the idea, not on decoding the prose. In a paper, that effort should go
specifically to the research question, the mechanism, the evidence, the
mathematics, the identification, and the implication — never to notation,
tables, or terminology standing in the way.

### 1.3 Separate what is shown from what is inferred

Keep distinct:

- **Fact:** what the data, model, or experiment directly show.
- **Inference:** what follows statistically or logically.
- **Mechanism:** why the pattern may arise.
- **Implication:** why it matters.

Do not move silently from correlation to causation, from pattern to mechanism, or from mechanism to policy implication.

Match the strength of the prose to the strength of the evidence.

### 1.4 Make the intellectual hierarchy visible

The reader should be able to distinguish: main claim; supporting result; mechanism evidence; robustness check; qualification; appendix detail.

Use section order, headings, topic sentences, exhibit placement, and sentence emphasis to show importance.

A main result should never be buried in the middle of a long paragraph.

---

## 2. Plan before drafting

Before writing a section, identify the question, claim, evidence, interpretation, alternative, resolution, and transition; for result-heavy work, build the evidence map; and name the section's storyline in one sentence. The full step, with the evidence-map table and the storyline chain, is in [architecture.md](references/architecture.md).

---

## 3. One rule to remember

> **The paper should tell the reader what to learn from the evidence, why that interpretation is justified, what remains uncertain, and why the next piece of analysis is needed.**

Tables hold detailed estimates.
Figures reveal patterns.
Equations formalize relationships.
Prose carries the argument.
