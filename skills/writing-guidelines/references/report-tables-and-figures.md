# Report tables and figures

Content rules for tables and figures in reports, notes, plans and analysis records. Papers use `research-paper-writing/references/paper-exhibits.md`; decks use `slides` section 3. How a page displays them (folds, captions, regression tables, hovers) is in `write-html-report/references/page-tables-and-regressions.md` and `page-figures.md`.

## 7. Tables

### Every header decodes without the code

Rejected headers: *"Share of taker"*, *"Median orders"*, *"Median ratio"*.

- **A share names numerator and denominator** in the user's words ("% of Retail taker volume", "ALO share of own trade volume"); the key gives the denominator's level. Give the natural companion share (taker beside taker + maker).
- **A ratio names both quantities** ("Gap p75 / gap p25"), also in rule columns, one variable per column.
- **A count carries its unit and span** ("Orders per active day").
- **A median or quantile says what it is taken over** and which entities enter.
- **Units go in the header** ("Taker volume ($B)"), not in each cell and not only in the caption.
- **Rows are named in words, symbol after** ("Taker price impact $M_{120}$"); the last row is "Total".
- **Cut the header after the comma**; name the statistic once in the title.

### Shape and content

- **Display a table only if it carries a result**; one comprehensive table per question or regression family. Which tables are shown is owned by `research-experiment-lifecycle/references/analysis-and-artifacts.md`.
- **Define row and group labels in keyword-led bullets immediately before the first table that uses them**, with the rule in real thresholds ("two-sided: $c \ge 20\%$").
- **Group entities by a rate from its observed distribution:** read the maximum and p95, choose cuts that populate every group (more than three when the data supports it), require a minimum event count, and decide without asking; explain in a fold.
- **A characteristics table pulls every statistic the project already computed** (activity, order speed, counts, trade size, order-type shares, fees, account value, equity, leverage, net deposits), not only the ones the user named.
- **Quantiles p5 / p25 / p50 / p75 / p95, never a median alone**, in reports and notes; add volume-weighted quantiles for dollar distributions. Quantile labels go in the note, and a cell with three to five values puts one per line. Markout tables are the exception (`write-html-report/references/page-tables-and-regressions.md`).
- **A percentage that belongs to a count shares its cell** ("123 (22%)"); a secondary unit too ("$124 million (593 bps)").
- **Split a table wider than about seven columns**; flip it when one dimension has five or fewer levels. Horizons go down the rows, groups across the columns.
- **Report both sides of a natural pair** (taker beside maker), endpoints and middle of a path, an "all" row for shares, and a control row for event tables.
- **Show the quantity a grouping was built from** as its own row.
- **Separate sub-blocks with a darker rule.**
- **Keys are labelled bullets:** One row; Rows; one bullet per column; Coverage; Source.
- **Generate table cells by script**; never retype them.
- **Plain medians in real units**, never a share of cases past a sigma threshold.

## 8. Figures

- **One figure per row, full width.** Related panels merge into one image.
- **Each panel states its own sample**; never pool opposite event directions.
- **Choose the most direct form**; if one mark cannot be read without the caption, replot. Prefer CDF or density when the shape is the evidence.
- **A variant is an addition, never a replacement** (log and linear, level and share, weighted and unweighted); say which is primary.
- **Build every exhibit on the full window and population**; say so when extreme cases are kept.
- **Volume bars are signed** (buys up, sells down), on a **linear y axis** (never log or symlog), with **solid fills** (never hatch or outline), and the **bin width named** in the axis label.
- **A scatter of several entities has one regression line per entity.**
- **One hue per group**, light to dark for ordered categories, lowest to highest (Q1 lowest).
- **Group example plots by case type**, one heading per type the reader needs to judge the rule.
- **Small-multiples panels are near square** (each axes at most about 3:1).
- **Plot titles are one short line naming the panel**; the caption holds window, grain, what one mark is, exclusions, and never repeats the legend.
- **Size the figure to its rendered width and open the PNG before shipping** to check legibility and collisions.
- **A question about a figure is answered by editing the caption**, not by regenerating it.
