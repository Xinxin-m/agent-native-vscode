# Paper line edits: rejected and wanted sentences

Rules drawn from the user's own line edits on a paper draft, each restated
generally with a neutral example of the paper register. The verbatim edits,
with the project's own sentences, are in `local/paper-line-edits.md` when this
skill has a `local/` folder (git-ignored, not shared).

### Line edits on a results section

- **Every pronoun and possessive has one obvious referent.** Rejected: *"Their
  outcomes separate on both channels the paper measures"* (whose outcomes, which
  channels?), *"The other half of the result sits outside its reach"* (whose
  reach?). Name the subject, or cut the sentence. A sentence that makes the
  reader guess what it means is deleted, not polished.
- **No summary sentences that announce a contrast without stating it.**
  Rejected: *"The 2 mechanisms point in opposite directions on price."* State
  the two facts; the contrast is visible.
- **Every topic change gets a transition (paper register), and a claim sits where its subject is
  discussed.** A sentence about all trader groups goes before the paragraph that
  narrows to one group's cohorts, not after it. Aggregate statistics come
  before a single illustrative case; the zoom-in follows the population result.
- **Use the field's ordinary verbs and terms.** In finance: "lose", never "give
  back"; "execution cost", not "the price paid at the fill"; a position
  "closes", it does not "end"; "losing is not the end of the story", not
  "losing does not end the account". Use the paper's own name for a quantity
  everywhere (T₁₂₀ is "price impact" if the paper says so) and never re-define a
  term the document already defined; refer back to it.
- **Verbs match the evidence.** A finding is not a necessity: "the price move it
  takes to close a position", not "the move needed". Phrase concentration the
  natural way: "half of the top quintile's default losses fall on 42 days", not
  "it takes 42 days to account for half of them".
- **Say which side a difference is larger on.** "for voluntary exits but even
  more for forced ones", not "as well as", when the gap is the point.
- **Define a construction before its first mention.** A grouping used in the
  text (cohorts, bands, quintiles) gets its formula, a boundaries table (bounds,
  counts, p25/p50/p75 of the sorting statistic) and a plain sentence before any
  sentence uses it.
- **Say in words what a composite quantity measures.** "Account equity net of
  deposits" gets a clause: the cumulative dollar profit and loss from trading,
  counting closed and unrealized PnL, fees and funding.
- **Source paths and code-file names in drafts are blue** (`span.src`), so they
  can be stripped for the final version.
- **Name a sample for what it is, and say how it was picked in one sentence.**
  Episodes selected as "the largest N holding half of the notional" are "the
  largest sell-off episodes", not "crashes"; keep a loaded word for events
  that are that. Do not state an obvious weighting ("each crash counting
  once").
- **Lead a share with the thing that holds it.** "The first quarter of an
  episode's sell-off volume holds 39% of the top quintile's", not "by the time a
  quarter has been sold, the top quintile has had 39%".
- **Use register-appropriate terms.** "deposits and withdrawals over the life of
  the account", not "what they do with the account afterwards"; a policy "may not
  prevent" an outcome, it does not "reach" a cost.
- **If a suggested rewrite is not true in the data, write the true version and
  flag the difference** in the reply; never write the suggested sentence over a
  number that contradicts it.

### Line edits on a section's opening paragraph (paper register)

From two rounds on the same paragraph: the author rewrote the agent's opening of
a section with bracketed placeholders, the agent filled them, and the author
corrected the fill. Most of the second round undid the agent's own paraphrase of
the author's draft.

- **Pair a dollar amount with its rate in parentheses, right after it. This is
  the default for every P&L amount, unless the user says otherwise.**
  Rejected: *"which lose $124 million over the next year, 593 bps of their
  assets, against $14 million and 18 bps in the largest-firm quintile"*. Wanted:
  *"which lose $124 million (593 bps) over the next year, against $14 million
  (18 bps) in the largest-firm quintile"*. "A and B, against A′ and B′" makes
  the reader match the pairs. This is the table rule that a dollar value and its bps share a cell
  ([paper-exhibits.md](paper-exhibits.md), "P&L table cells"), applied to
  prose. It holds whenever a dollar value has a rate, on every mention and on
  both sides of a comparison; the bps never moves to a separate clause or
  sentence.
- **Keep the scope of the claim the evidence supports.** When the author's
  claim covers two groups ("the median small firm", "the small-firm quintiles",
  meaning Q1 and Q2) and the agent has only one group's number at hand, the
  agent must not narrow the claim to that one group, especially when the same
  section already says both groups show the pattern. Corrected form: *"The
  median firm in the two smallest quintiles loses more than all the capital it
  starts with"*, with a number for each (104% and 115%). A claim names every
  group it holds for, and gives each group's number.
- **Name the pattern with one word, then say where it falls.** Rejected: *"its
  defaults fall in a few years, in a few sectors, during the deepest
  recessions"*. A list of three place phrases leaves the reader to work out the
  point. Wanted: *"its defaults are concentrated in a few sectors and fall
  during the deepest recessions"*. When the pattern word is the author's own
  (used several times in their draft), keep it; do not drop it in a rewrite.
- **Pick the connective that names the relation, never a bare "and" (paper register).**
  Rejected: *"Yet small firms keep borrowing, and only the largest quintile
  repays on net."* Wanted: *"...keep borrowing; in fact, only the largest
  quintile repays on net"*: the second fact sharpens the first. When a fact
  explains the one before it, write "This is because": rejected *"Even so, per
  dollar borrowed, the largest quintile runs..."*, wanted *"This is because even
  the largest quintile runs..."*. When a group moves the other way, write
  "unlike" and name the other group.
- **Drop a comparison the sentence before already set up.** Rejected: *"It
  defaults on less debt than the smallest quintile, $2.1 billion against
  $7.5 billion"*. Wanted: *"It defaults less, $2.1 billion against
  $7.5 billion"*.
- **Give the reader the intuition in one sentence, tied to a model they know (paper register).**
  After the facts of an opening paragraph, the author asked for "the insight":
  *"it's like a casino, gambler's ruin"*. A small stake that keeps betting and
  topping up is ruined almost surely. The sentence is a full claim that links
  the pattern to a known mechanism. It is not a slogan, so the no-punchline
  rule (`writing-guidelines/references/voice-and-sentences.md`, "No punchline
  abstractions") still holds.
- **The opening states results; the construction goes in the definition
  subsection.** The author cut "of equal market value" from *"In each industry,
  we sort firms by their leverage into five quintiles of equal market value"*,
  because the definition follows two lines later. An opening sentence carries at
  most one design detail.
- **An opening gives each claim one number pair; the breakdown goes where it is
  studied.** The author cut, from the opening, *"during the deepest recessions:
  these years hold 84% of its default losses, against 33% in the largest
  quintile, and half of those losses sit in 11 firms, against 93"*. That was
  four comparisons in one clause, and the subsection on defaults already
  carries them.
- **Say the claim in words, then give its number after a colon.** Rejected:
  *"because even this quintile runs more than twice the industry median
  leverage"*. Wanted: *"because even this quintile has high leverage: it runs
  more than twice the industry median"*.
- **Say a scope qualifier once, at the front.** Rejected: *"Within manufacturing
  firms, we sort firms into five quintiles of equal manufacturing sales
  separately in each of the ten regions ... In each region, a firm is placed by
  ..."*. Wanted: *"Within manufacturing firms, for each region, we sort active
  firms into five quintiles of equal sales ... A firm is placed by ..."*. The
  sentence gave "manufacturing" twice and "each region" twice.
- **Put the sample-window sentence outside the argument, and say what it
  covers.** The author moved *"The quintile results use data from January 2010
  to June 2020"* out of the opening paragraph to the head of the definition
  subsection, as *"All leverage-related results in this section use data from
  ..."*.
- **After cutting a clause, re-check what the next sentence points back to.**
  Once the recessions clause was cut, *"The deepest recessions reach the
  largest quintile"* referred to a phrase that was no longer there.
- **State a small difference as equality.** "do not pay more execution cost
  than", not "pay slightly less". This is a null result, one of the three
  places where a negative is right (`writing-guidelines/references/voice-and-sentences.md`,
  "A negative is right").
- **Put the evidence for a claim in the same sentence.** "lose on the timing of
  their trades" became "... lose on the timing of their trades: after their
  trades, price impact declines much more sharply".
- **Quote a level in the unit the reader knows.** Give the median leverage
  before standardization: 3.7× leverage, not a standardized score of 0.054. The
  standardized scale is for sorting, not for the reader.
- **State the fact, not that a comparison reverses.** Rejected: *"Counted by
  firm, the comparison with banks reverses, because the banks that lend the
  most run the least leverage"*. Wanted: *"the banks that lend the most run the
  least leverage, unlike nonfinancial firms"*.
- **Cut explanatory tails and numbers the argument does not need.** Cut from
  notes and prose: *"so it is not the ratio of the two rows above"*, *"where
  equity is only twice the collateral requirement"*, *"The window covers 277 of
  the paper's 461 days"*, *"Three quarters of the sample's volume runs at more
  than 5.0×"*.
- **Define in plain order: the noun, then how it is computed.** Rejected: *"A
  firm is placed by its median k: the value-weighted median, over its fiscal
  years, of the standardized leverage k of Eq."*. Wanted: *"firms are sorted by
  their value-weighted median k over their fiscal years, as defined in Eq."*
- **Follow an illustrative example with the measured result it illustrates.**
  A worked example of one highly levered borrower (in default after a 2% income
  drop) is followed by the measured income drop before default, 1.7% in the top
  quintile against 9.6% in the bottom one, and then by a pointer to the section
  that studies it.
- **In a paper, a subsection may open by linking to an earlier exhibit and
  stating what it adds**: *"Table X shows that small investors lose as a
  group. In this section we show that, relative to their wealth, ..."*. That
  sentence carries a claim, so it does not break the rule against narrating
  the document (`writing-guidelines`, "Do not narrate").
