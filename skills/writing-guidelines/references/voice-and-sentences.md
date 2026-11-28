# Voice, sentences, claims and units (every register)

Load when wording, line edits, claims or units are the problem. `writing-guidelines/SKILL.md` sections 0 and 0a hold the core; this file adds the user's specific rules and one rejected example each. Style rules are strong defaults applied with judgment; only the integrity rules in SKILL.md are fixed.

## 0. Voice

- **Write what exists, not what is absent.** An inventory of absences tells the reader nothing ("No consumer app, no game, no NFT project").
- **Affirmative words where one exists:** "rare", not "not common"; "kept only if it has 200 or more orders", not "not kept unless it has 200 orders". Keep one frame through a comparison.
- **A negative is right** in a warning, a null result that is the finding (with its bound), or correcting a belief the reader holds.
- **Report the share a rule gets right.** Rejected: *"12.0% of should-go days fall on the should-stay side of the should-stay median, against 18.5% for INV95."* Wanted: *"A cut at the should-stay median rules out 88% of should-go days, against 81.5% for INV95."*
- **One comparison of like groups per sentence, in the figure's units.** Rejected: *"Within 10 km the whole region loses less than the treated firms: employment ends the event window at 0.81 of its pre-event median for the whole region, against 0.57 for exporters..."*: claim and numbers name different groups, "loses" has no object, three numbers crowd one sentence, and it repeats the figure.
- **No punchline abstractions** ("Three companies sell proof.", "That absence is the finding."). Say the plain claim.
- **Conventional phrasing beats clever phrasing**, with no sales tone ("several clocks", "one slope per market" were rejected).
- **The verb names exactly what happens** ("rules out", "closes"), and the subject is the actor. Rejected: *"has moved 1.9% against its entry price"*; the price moved, not the position.
- **Fold a substantive parenthetical into the sentence**; parentheses are for secondary asides.
- **No unclear pronouns**; name the quantity.
- **Do not count your subjects** ("three companies noticed"); make the claim, then name them.
- **Every external number has an independent source and an as-of date**, never only the party written about. Our computed results link to their own data and code instead.
- **Skip what the reader already knows**, and cut sentences that add no finding, evidence, needed detail or transition.

## 3. Sentences and wording

- **Every number names its group, horizon and unit.** Rejected: *"deteriorates from -0.04 to -1.14 bps"*. Wanted: *"-0.04 bps in the lowest size quintile and -1.14 bps in the highest"*.
- **Name the axis a gradient runs along** ("monotone with leverage cohort").
- **Say the plain fact, not the statistical construct**; the construct belongs in the exhibit.
- **No arithmetic chains in prose**; a sum of several terms is a table row.
- **A frequency word matches the count** ("on 273 of 276 days", not "every day").
- **Ordinal labels never read as ranks of performance:** "the highest-leverage cohort", not "top cohort".
- **Check inclusion versus exclusion words** against what the code did.
- **Titles and captions are publishable as written.** No diagnostics or workflow words ("artefact", "hole carried through"). Wording that needs an author decision is flagged in blue, not shipped.

## 6. Claims and evidence

- **Diagnose every visible feature** of a figure with a numeric test, or remove it. The test goes in the record, one sentence of mechanism in the caption.
- **Test a plausible competing mechanism** before writing the claim, and say the innocent alternative reading (equity near zero may be a withdrawal).
- **Compute it, or delete the sentence.** Compute the alternative statistic before ruling it out.
- **Verify a share's denominator against the raw source** and name the population in the key; say which order types the data holds.
- **Make groups comparable:** the same statistic for every group.
- **Check concentration** before calling a group total representative: report the total with the top few entities removed, and the top-1 and top-5 shares.
- **Say which of two valid measures a claim uses** (realized PnL versus forward markout) and never conflate them.
- **A quantity measured at an event time one actor defines is extreme by construction**; compare it with other participants at the same timestamp.
- **Convert sub-tick price moves to ticks** before calling them behavior.

## 9. Units and quantities

- Count in plain units (days, not coin-days).
- **Orient every signed quantity so the hypothesis's expected direction is positive**, with one clause saying what positive means.
- **Compare like with like.** Never divide quantities in different units or set two medians side by side to invite division. In a regression, a share outcome takes share regressors.
- Give a magnitude a benchmark before calling it large or unusual.
- **Price moves in dollars** ("$34.19 → $32.26"), spreads in cents; bps only for normalized comparisons.
- Express a ratio in its own units ("6 of every 100 coins"), never a borrowed idiom ("cents on the coin").

## Grep pass before delivering

Search the draft and reread each hit; a hit is a prompt, not an automatic rewrite:

```
" not "  "not just"  "rather than"  "No "  "Nobody"  "worth noting"  "It is important"
"on the .* side of the"  "against .*% for"  "\bunless\b"  "\bexcept\b"  "\bwithout\b"  "\bfails? to\b"
"delve"  "crucial"  "landscape"  "plays a (key|crucial|pivotal) role"  "underscor"
```

Then check for spelled-out measured numbers, digits for non-result counts, British spellings, em dashes and emoji.
