# Setting, data, methods, and empirical strategy

Load when writing the setting, data, variable definitions, methods, or identification sections.

## Include only background that later does work

Every institutional or contextual fact should support something later:

- a variable definition;
- a model assumption;
- a sample restriction;
- an identification argument;
- an interpretation.

Cut interesting background that never returns.

Source institutional and factual claims.

## Make data construction auditable

State clearly:

- source / provider;
- coverage;
- sample period;
- exclusions;
- unit of observation;
- filters;
- aggregation;
- final sample size;
- known blind spots.

When many filters are applied, use a sample-construction table or numbered sequence rather than hiding the process in prose.

State explicitly what the data cannot observe.

## Define variables reproducibly

For every important variable, define:

- formula;
- units;
- timing;
- aggregation;
- transformation;
- indexing.

Keep one authoritative definition and use it consistently.

Define a term before its first use anywhere in the section, including inside a
worked example or another equation. Reorder the paragraph rather than writing
"X (defined below)": a paper that uses a collateral requirement in a
decomposition formula and in a numeric example must define the collateral
requirement first, then the formula, then the example.

After defining a standardized or normalized measure, state its value at the
measure's natural reference points before moving on. For a distress measure
$k$ normalized so that $k=1$ is the default threshold, say so, and say what
$k$ equals at the other natural point (a newly issued loan at the maximum
allowed loan-to-value has $k=0.5$).

## Explain the estimand before implementation detail

Before giving software, filters, fixed effects, bandwidths, or parameter choices, tell the reader:

> What quantity are we trying to estimate, and why does it answer the research question?

Concept first. Implementation second.

## Methods explain why, not only what

Do not merely narrate procedure:

> We first calculate X. We then construct Y.

Explain methodological choices:

> We classify accounts at the daily level because behavior varies across assets but is highly persistent within account-day.

The reader should understand why the method identifies or measures the target object.

## Explain consequential design choices

Explain choices that are:

- nonstandard;
- economically meaningful;
- identification-relevant;
- likely to affect the result.

Do not defensively justify every minor implementation choice in the main text.

## Empirical strategy and identification

State:

1. the estimating equation or design;
2. the meaning and units of every term;
3. the coefficient or contrast of interest;
4. the variation that identifies it;
5. the assumptions required for the interpretation;
6. the main threats.

A strong identification discussion often follows:

1. State the identifying condition.
2. State what does **not** need to be true.
3. Explain what controls, design features, or fixed effects absorb.
4. Reduce the remaining threat to a precise condition.
5. Test that remaining channel where possible.
6. Concede what cannot be tested.

If the design is associational, say so directly.

Do not use causal verbs when the design does not justify them.
