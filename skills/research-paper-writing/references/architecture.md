# Planning a section and choosing the paper's architecture

Load before drafting a section or settling the paper's section order. The governing principles are in `../SKILL.md`; the shape of a single analytical section is in `writing-guidelines`.

## Plan before drafting

Before writing a section, identify:

- **Question:** What is this section trying to answer?
- **Claim:** What is the answer?
- **Evidence:** What establishes it?
- **Interpretation:** What does the evidence mean?
- **Alternative:** What else could explain it?
- **Resolution:** What analysis addresses that alternative?
- **Transition:** What question naturally comes next?

For result-heavy work, build an evidence map before drafting:

| Claim | Why it matters | Evidence | Best exhibit | Main pattern / magnitude | Main alternative | Test |
| --- | --- | --- | --- | --- | --- | --- |

Organize the paper around claims, not around available regressions, experiments, tables, or code outputs.

### Name the storyline in one sentence

Before any drafting, write the section's storyline as one sentence a reader could repeat. Every exhibit either advances that sentence or leaves the section. A draft that reads as results stacked together has no storyline, and adding transitions will not give it one.

Then sketch the supporting chain in a few bullets: what condition matters,
what changes or what actors do, what follows, and which exhibit establishes
each link. Ask why one bullet makes the next necessary. Keep the alternative
explanation or qualification that changes the conclusion in the chain; send
secondary results to the appendix or cut them. Treat a causal link as a
hypothesis unless the design identifies it. Use this outline to choose the
order before writing paragraphs, figures, or presentation slides.

The order of the storyline is the order of the section. Where a result has an outcome and a response to that outcome, the outcome comes first: how much the group lost, then what it did next.

Each section ends on the line it wants remembered, and the last exhibit is chosen for that. A restructure that drops the closing line has changed the argument, not the layout.

## Paper architecture

Use the architecture appropriate to the research design.

### Empirical paper

A reliable sequence is:

1. Introduction
2. Setting / institutional background
3. Data and sample construction
4. Descriptive evidence
5. Empirical strategy / identification
6. Main results
7. Mechanism / heterogeneity
8. Robustness / alternative explanations
9. Conclusion
10. Appendix

Variations are fine when justified. The invariant principle is:

> the reader should understand the setting, sample, and estimand before being asked to interpret the result.

### Theory paper

A reliable sequence is:

1. Introduction and motivating mechanism
2. Institutional or conceptual motivation
3. Model primitives
4. Equilibrium / formal analysis
5. Main propositions
6. Comparative statics
7. Extensions / limiting cases
8. Empirical or practical implications
9. Conclusion
10. Proof appendix

The key transition is:

> real-world friction → why it matters → model primitive representing it.

Do not introduce mathematical machinery whose purpose the reader has not yet been given.

### Hybrid / structural / mixed-method paper

State explicitly why the next layer is needed.

Examples:

> The reduced-form evidence establishes X but cannot distinguish A from B. We therefore introduce a model that separates these mechanisms.

> The qualitative evidence identifies the mechanism but not its magnitude. We therefore estimate...

A method or model introduced without explaining what the previous evidence could not deliver reads as ornament.
