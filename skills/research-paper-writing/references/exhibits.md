# Results, tables, figures, and captions

Load when ordering results or writing a table, figure, caption, or the prose around one. Her paper-review rules for this exhibit type are in [paper-exhibits.md](paper-exhibits.md); they outrank the general rules here where the two differ. Reports and decks use their own exhibit rules (`writing-guidelines/references/report-tables-and-figures.md`, `slides`), never these.

## Results: write claims, not output walkthroughs

Order results by the argument, not by estimation chronology.

A strong sequence often asks increasingly difficult questions:

> Does the phenomenon exist?
> How large is it?
> Where does it occur?
> What explains it?
> Which alternatives fail?
> What are the consequences?
> How general is it?

Each experiment should resolve a specific uncertainty.

If deleting an experiment would leave no important uncertainty unresolved, it probably belongs in the appendix or nowhere.

Organize results sections around findings or mechanisms, not only around "Regression 1", "Regression 2", "Robustness", "Additional Tests". A useful result subsection often follows: claim, evidence, magnitude, mechanism, caveat.

Tell a subsection's story as a chain: who earns from what, how it changes along the sorting variable, and why the outlier group loses for a different reason, with a ratio that makes the contrast concrete ("their default volume is X percent of the top quintile's but their one-year loss is Y percent of it"). When a thin subsection only explains what the previous one found, merge it into that one and open with the transition that says why the reader now expects the reason ("we explained the equity difference; now we ask why").

Order a results section by measure family (finish one measure before the next) and describe the population pattern before any illustrative case.

## Writing around tables, figures, and formal results

### Separate construction from interpretation

When an exhibit is complex, two paragraphs often work well:

**Construction paragraph.** Explain:

- what the exhibit reports;
- sample;
- specification / method;
- how to read it.

**Interpretation paragraph.** Explain:

- the pattern;
- the focal magnitude;
- the benchmark;
- the interpretation;
- the caveat;
- the next question.

Do not collapse navigation and argument into a table transcription.

### Open with the finding

Prefer:

> Retail execution costs rise much faster with order size than institutional costs.

over:

> We now turn to Table 4.

Naming the exhibit is fine; narrating the authors' activity is not. See
writing-guidelines §0 (never narrate the document, the source, or the format).

### State the message of every table and figure

Weak:

> Figure 5 plots price impact.

Better:

> Figure 5 shows that retail price impact decays substantially faster than algorithmic price impact.

Explain the pattern, the magnitude, the comparison, the implication, and important exceptions, never every cell.

### Quote only the numbers the argument needs

Ration numbers: quote 0 to 4 numbers from an exhibit per paragraph. The paper-specific choice is usually the headline
magnitude, the focal comparison, a benchmark, an exception, or a robustness
range — not a row-by-row transcription.

### Prose should add what the exhibit cannot

The text should provide at least one of:

- synthesis;
- interpretation;
- benchmark;
- economic significance;
- mechanism;
- cross-exhibit comparison;
- anomaly;
- caveat;
- identification meaning;
- implication.

A paragraph that merely reproduces visible numbers is not analysis.

### Convert estimates into meaningful quantities

Do not leave important coefficients floating without interpretation.

Where useful, translate into:

- standard-deviation effects;
- percentage of a baseline mean;
- basis points / dollars / time / probabilities;
- movement from one realistic percentile to another;
- aggregate market or policy magnitude.

Show arithmetic for derived headline magnitudes when the computation is not obvious.

Use a common benchmark when comparing several effects so that the magnitudes are commensurable.

### Lead with magnitude, then precision

Prefer:

> The effect is 18 basis points, about half the average spread, and is precisely estimated.

over:

> The effect is statistically significant at the 1 percent level.

Statistical significance is not the substantive result.

For nulls, distinguish:

> no evidence of an effect

from:

> evidence that any economically meaningful effect is small.

Use confidence intervals where that distinction matters.

## Tables

A table should answer one coherent question.

**Do:**

- make it interpretable on its own;
- state units;
- keep column logic consistent;
- identify omitted categories;
- disclose controls and fixed effects;
- label inference conventions;
- report the standard-error method;
- use precision justified by the estimate;
- keep comparable rows and columns in consistent positions across tables.

**Do not:**

- mix different design dimensions within one confusing table;
- suppress important specification details;
- report false precision;
- make the reader infer units;
- include moments, coefficients, or controls merely because software prints them.

Descriptive tables should report the moments the argument actually uses.

Regression tables should make the coefficient of interest easy to find.

## Figures

Use a figure when **shape** is the evidence.

Good reasons for a figure include:

- dynamics;
- nonlinearities;
- distributions;
- heterogeneity;
- event-time responses;
- thresholds;
- crossings;
- breaks;
- tails;
- many related estimates.

Use a table when the reader mainly needs exact values.

### Figure-writing rules

Explain:

1. what is plotted;
2. the units;
3. what uncertainty bands represent;
4. the specific feature the reader should notice;
5. what that feature means.

Describe shapes rather than narrating coordinates.

Prefer:

> The response rises immediately, peaks around 20 minutes, then decays toward baseline.

over:

> At minute 5 it is 1.2, at minute 10 it is 1.4...

Quote endpoints or turning points only when they carry the argument.

Do not infer trends from noisy visual patterns without acknowledging uncertainty.

In a manuscript, two panels of the same quantity are two separate figure files placed side by side as subfigures (reports stack one figure per row).

## Captions

Exhibits should be interpretable by a reader who encounters them out of order.

A good caption normally states:

1. what the exhibit presents;
2. the method or construction;
3. the key variables;
4. transformations or normalization;
5. sample / period where needed (not repeated in every caption when the Data section fixes it for the whole paper, as with a pooled coin sample);
6. inference convention for statistical exhibits.

Define new variables where first introduced, then cross-reference later.

Use consistent caption structure throughout the paper.

Consistency matters more than any one journal-specific convention.
