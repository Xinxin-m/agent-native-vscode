# Report writing: pages, notes, plans, analysis records

Report register only; papers use `research-paper-writing`, decks use `slides`. A report is scanned, not read through: the reader should see the answer at once and know what to ignore. Where this file conflicts with `writing-guidelines/SKILL.md`, SKILL.md wins.

## Reader and story

- **Write for the outside reader**, never to the author. No corrections, review verdicts, progress badges, plan IDs or "the user decided" on a reader page or Q&A; those go in chat, the plan or `analysis.md`. Open with one or two short paragraphs of setting an outsider needs, then the results; paths and method detail go to an appendix or toggles.
- **Most important first.** Choose the few facts the reader must remember before choosing exhibits. Order by story (definitions, main result, mechanism, robustness), never by build order. Superseded builds, file lists and open items go in toggles or an appendix at the end.
- **A page states the current result only.** Old versions, bugs and decision provenance stay in the record.
- **Rank results and hide the rest.** At most five key results get visible space and bold; variants, nulls, duplicate exhibits and long definitions fold, each with a one-line takeaway.
- **Key-result bullets carry no values** (2026-10-15; this overrides the earlier "claim, then its number" for report bullets). One short bold claim in words that states the contrast with the comparison group ("treated firms keep hiring; control firms stop"). No coefficients, percentages, table references or colour words; the key table entries are highlighted instead. Analysis notes and manuscripts may keep a focal number.
- **Every exhibit gets its takeaway in words**: which hypothesis it supports, refutes or cannot test. A table with no significant result is one bullet ("No significant effect of X on Y") and folds.
- **Test:** the visible text alone says what was found, which results are strong or null, and where to look next.

## Bullets and wording

- **Concise by default:** no paragraph over about 60 words; bold the claim or defined term in each bullet; never bold a whole paragraph.
- **One idea per bullet.** A definition, its caveat, its audit and its reading are separate bullets; audits and sensitivities fold under a toggle named by content ("Checks").
- **Result bullets state the result**, with no title prefix and no back-reference ("the same holds", "likewise"). Labels (**Caveat:**, **Zeros:**) are for definition, caveat and check bullets only.
- **Never mix a result and a row explanation in one list**; what a row means goes in the table key.
- **Never announce a list**; give it. Use circled numbers (①, ②) when later exhibits refer back to items.
- **A measurement caveat is its own short line**, never a clause welded to a result.
- **Definitions are bullets, keyword first in bold**, one condition per sub-bullet, also in Markdown records. Manuscript prose is exempt.
- **No pipeline words** ("card", "spell", "route", "T3"); see `vocabulary-and-quantities.md`.
- **Name what a count counts** ("(firm, event) pairs", never "rows") and give a rate its denominator as a share.
- **Answer a question with the definition**, stated precisely, not by denying the misreading. The explanation after a result is one short sentence.
- **Cite papers by clickable title**, with journal acronyms (JF, JFE, RFS, JPE) after author and year.

## No redundancy

- **Say the sample once per section**, in one small line under the title ("Sample for this section: ..."). Restate it only where it changes, and then only the change.
- **Only definitions repeat.** A reading note shared by several figures is said once, before the first.
- **Never name a test with words the finding contradicts.**
- **Don't open the same numbers twice**: when a figure shows a table's numbers, fold the table under the figure. Keep one copy of a figure and link to it from elsewhere.
- **One table per question.** Merge tables on the same rows; fold supporting ones; delete repeats. Each row key is unique.

## Definitions and names

- **Define a term before the first exhibit that uses it, and only where it is used.** A section's definitions box lists exactly the terms it uses that the page-top list lacks.
- **Define the statistic before the result** when the choice matters (a mean because the median spread is one tick).
- **Define a unit in data the reader knows.** Rejected: *"One tick is one book-event timestamp."*
- **A label is true of every member** ("small price move", not "flat", for moves under a threshold).
- **Name rules before comparing them**: define both side by side, give each a short name, use only that name.
- **Every threshold says where it comes from**: existing rule, new, or tuned on the validation data.
- **Name the measured object, not a stronger interpretation** (inventory size is not inventory skill).

## Plans

- **Lead with the research decision:** what the analysis defines, measures or tests, then the named equations, outcomes, predictors and variable definitions. Secondary decisions, checks and history come after, folded.
- **A definition with a few conditions** opens with a numbered list of them, then one section per condition holding its notation and thresholds.
- **Do not restate the user's instruction as a rationale section**; apply it.
- **Show the larger sample only** when one contains the other; describe a sample in one phrase.
- Regression plans as HTML pages: `write-html-report`, "Regression and model blocks".

## Equations and math

- **Define every symbol right before or right after its equation**, one bullet per symbol with object, unit and sign, in the project's notation. Two symbols share a bullet only as a pair ("$t_0,t_1$: start and end").
- **Thresholds are parameters in the formula**, with proposed values listed separately.
- **Markdown math:** standalone formulas in `$$ ... $$`; use `\lvert ... \rvert` inside tables; render the whole document to check.

## Layout

- On review pages only the new version is open; the previous version, the diff and the change log are closed toggles.
- Titles follow the `titles` skill: short explicit noun phrases, only top-level sections numbered.
- Reproduction detail, paths and validation counts live in one appendix or the README.
- Anything said in chat about a result also appears in the written record.

## Section shape

1. **Takeaway** in one or two sentences, stating the answer.
2. **Setup**: population, grain, window, exclusions, each on its own line, folded if long.
3. **Definitions as equations**, before use.
4. **The exhibit** that carries the claim, with its key.
5. **Findings as bullets**: the claim and the contrast; a bullet adds a ratio, mechanism or caveat, never reads cells back.
6. **What this does not establish**: competing readings and limits, gathered in one place.
