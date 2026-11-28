# Paper tables, figures, captions and results prose

Rules for exhibits in a manuscript, from the user's reviews of a paper draft and the published-paper corpus. They extend [exhibits.md](exhibits.md) (results prose, tables, figures, captions). Reports and slides follow their own rules (`writing-guidelines/references/report-tables-and-figures.md`, `slides` section 3); a report rule never adds to a paper table. Plot style for paper figures: `plot-styles`, paper template. Moved here 2026-10-17 from writing-guidelines.

## Tables and figure captions

- **Tables: short row and column names, definitions in a short caption.** Cut
  a row label after the comma. The caption never repeats what the table already
  shows. Two panels that describe one object become one table, laid out like the
  manuscript's canonical table for that object, with anything missing computed.
- **Figures: the caption never repeats the legend or what is drawn on the
  figure** (colour order, series names, group counts in the legend). Numbers the
  argument uses go in the body text, not the caption. After each figure, a short
  paragraph gives what the image does not show: end values in other units,
  which accounts drive a feature, why a sample floor exists.
- **Quantiles in a manuscript.** A main-text table shows the median only; the full p5/p25/p50/p75/p95 set stays in a commented copy of the table or in the appendix.
- **P&L table cells.** Put the bps on a second line of the cell in a slightly smaller font, "(+1.3 bps)", with a little more space between rows.
- **Two panels of the same quantity** are two separate figure files placed side by side as subfigures.

### Results prose around an exhibit (paper register)

From the user's review of a paper's results section. These outrank the
older rules below.

- **Inside a paragraph, a sentence is one observation, then what it means.**
  Only the paragraph's first sentence states the takeaway. Every sentence after
  it states what we observe first and then what follows from it, in the order
  a person reasons. Rejected: *"A cumulative loss above 100% of starting capital is
  possible only by raising new capital, and the median firms in the two
  smallest quintiles end past that line."* (deduction first, observation last).
  Wanted: *"The median firms in the two smallest quintiles end below −100% of
  their starting capital: they lost all the capital they started with, raised
  more, and lost part of that as well."*
- **The table carries the numbers; the prose picks the ones that matter.** Do
  not transcribe a row into a sentence. Rejected: *"the median firm's book
  equity net of new issues changes by $1 to $3 in its last year ... and 12%
  of the smallest-quintile firms and 16% to 18% of the other quintiles lose
  more than half ..."*
  ("It's citing too much from the tables ... the difference between $1 and $3
  ... is not what you should highlight"). Quote a number only for a big
  difference or a big similarity that the argument rests on: all groups end
  with less than they started; the loss as a share of starting capital rises
  with leverage while the dollar loss barely moves. Pick the scale on which the
  result shows (a ratio to starting equity, not raw dollars, when the dollars
  are flat).
- **Under a decomposition table, say for each component which group differs and
  why.** A paragraph that only names the total and the largest component is too
  succinct: the reader needs the contrast between groups that carries the
  argument, with the numbers to compare ($M with bps, per group), and what it
  means economically. Give the group that differs and the component it differs
  in, rule out the natural wrong reading ("not because they pick the wrong
  side"), then give the mechanism. Instance, a return decomposition: every
  investor group earns the market premium; on the stock-selection component the
  retail group loses while the other two gain, not because it picks the wrong
  stocks but because whatever information advantage it has does not cover its
  trading costs, which accumulate over many trades. Fees are compared across groups in $M and bps as well.
- **Every sentence serves the thesis.** Before keeping a result, name the step
  of the section's argument it supports. A result that supports none is cut or
  left to the table, however true it is.
- **Keep transitions and order; rewrite content.** When the user likes a
  draft's order and transitions but not its paragraphs, keep the paragraph
  sequence and the linking sentences, and rewrite what each paragraph says.
- **Check each quoted claim against the table before writing it.** "Fees are
  the largest cost in every quintile" was false for Q1, whose default loss is
  larger; the true sentence ("fees are the largest cost in four of the five
  quintiles; in Q1 it is default losses") is also the more informative one.

Craft points taken from the published-paper corpus of a coauthor's
academic-writing skill repository, which agree with the above:

- Quote 0 to 4 numbers from an exhibit per paragraph (a guide, not a quota:
  the number the claim needs, and no more). Print the focal contrast
  as a pair in one sentence ("+1.73 bps in the smallest quintile and −1.27 bps in the largest"); give
  secondary patterns their direction only.
- Round to the precision at which the argument bites ("about 19 times", "about
  6% below"), unless a number sits beside another it is compared with.
- A number in the prose is either in an exhibit or derived in the text with its
  arithmetic shown ("23.5/5.3 against 14.5/61.7").
- Point at a feature of an exhibit (a rank order, the mass on one side of a
  cutpoint, a level against a benchmark such as the even-pace diagonal), never
  at the whole picture, and never open a paragraph on a numeral.
- Put the caveat last, where it doubles as the reason for the next paragraph.
- No standalone "how to read the tables" box (user edit, 2026-09-23). In a
  paper, the reading conventions of a regression table (what the parenthesis
  holds, the star levels, the unit of the dependent variable) go in a
  caption-style subtitle directly below the table title, never in the
  paragraph: they break the flow of the prose, and a reader who skips the table
  should not have to read them. A report with no table titles states them once
  in the paragraph that first discusses a regression table. Either way, end
  every regression table's note with its own inference sentence, covering
  exactly the stars that table prints. A note never points to a guide
  elsewhere.
- Define a grouping where the results use it. The methodology defines the
  measure (the raw ratio, then its standardized version); the results section
  defines the groups built on it and refers back to the equation.
- A worked example that holds only in a special case says so ("for a freshly
  opened position"), and the next sentence says how the general case differs.
- Order worked examples simplest first, then the case the reader will actually
  ask about, each carried through to a concrete numeric answer. For a
  loan-to-value measure: give the single loan first (a $100,000 mortgage on a
  $125,000 house has a loan-to-value of exactly 80%, and its equity is wiped out
  by a 20% price fall), then the case the definition raises ("what price fall
  wipes out the equity of a borrower whose two loans on two houses are
  cross-collateralized?"), worked to its own numeric answer for each loan rather
  than left as a formula.
