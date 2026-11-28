# Vocabulary and quantity names

The user's words, the agent words the user rejected, and how to name quantities. Project symbols live in the project's notation register (for example `<project>/docs/notation.md`); the current project's vocabulary, with its use / not table, protected words and dated examples, is in `local/vocabulary-and-quantities.md` when this skill has a `local/` folder. A project's own name wins over this file; the user's later explicit choice wins over both.

## 1. Rules

1. **Use the user's words, else the standard finance or microstructure term.** Never invent a third name.
2. **Agent-coined terms never appear in published or collaborator-facing material** (papers, decks, shared reports, plans, captions, headers, menus). In chat, define one at once if it slips in.
3. **Code, file and rule names are not words.** A rule ID in prose carries words: "E2, the 922 events".
4. **Check before stripping a term**: if the user introduced it ("clip"), it is the user's.

## 2. Use / not

The general patterns behind the user's rejections. The project's own table, with the context and date of each choice, is in `local/vocabulary-and-quantities.md` or the project's notation register.

| Use | Not | Pattern |
|---|---|---|
| the user's name for an actor or object | a synonym of the agent's choosing (desk, shop, firm) | one name per object, the user's |
| the event, event start | the run, onset | the plain word for the window and its start |
| volume, trade volume, order volume, with the unit in the header | USD volume, dollar volume, fill volume, dollars | the unit goes in the header, not in the name |
| threshold, or the formula ($3\sigma$) | bar, side bar | no metaphor for a parameter |
| the plain object: inventory; the other participants' quotes (say whose); a one-page summary of the entity; switch time | a metaphor or pipeline word for it: burden, ladder, card, spell | pipeline and metaphor words are not words |
| midprice, mid price | midpoint, median midpoint | the standard term, not a near-synonym that means something else |
| buy, sell | bid, ask, for orders that do not rest | the technical word only where it is exact |
| a code version named in words ("v8, the event set") | the bare code ID (E24) | rule 3 |
| small price move | flat | a label true of every member |
| state the time window | early, late (for a window) | a window is named by its times |
| explicit titles ("Observations") | Look First, Who becomes one | the `titles` skill |
| near the mid, within 10 bps | near touch | say the distance |
| a symbol that reads as its object ($D$ or $X$ for inventory) | a letter that reads as another quantity ($L$ reads as leverage) | a symbol never suggests a different variable |
| the specific scope ("the largest episodes", "during extreme price moves") | a broader word that is not true of all (cascades, when not all are) | the word fits every case it covers |
| the entities themselves (traders, firms) | the analysis grain in prose ("(trader, asset) pair") | the grain belongs in keys and methods |

## 3. Words the user has asked about

The user asked "what do you mean by ..." for terms of these kinds. Avoid them, or say the thing in words with its formula: a statistic named by its construct (effective number of trades; rank($Z_i$), ECDF; half-life); a coined shorthand (late starters; chronological split; "shift"; inheritance; incomplete mode coverage; "past the usual position"); bare rule IDs (P3, P5); a code flag (`lev_is_approx`); a symbol such as $u$ or $Q_a^0$ used in a sentence. A venue term the user has not met (unified account mode) gets one plain sentence. The project's full list is in `local/vocabulary-and-quantities.md`.

## 4. The user's words (protected)

Terms the user introduced are protected: use them as the user does and never replace them with a synonym, even a standard one. The project's list is in its notation register or `local/vocabulary-and-quantities.md`; read it before naming a quantity.

## 5. Variable names

- **Follow the project register.** Before writing an equation, look up each symbol there. A new quantity gets a letter the register does not use; the same letter is reused only for the same object under a different scale, marked ($\tilde X = X/\sigma$), never for an unrelated object.
- **Readable names in the user's vocabulary.** "Your $v$, $T$ etc. are too hard to remember": write $V_a^{taker}$, $R_a^{maker}$ or MakerRatio, $Q_b$ for new order volume in band $b$.
- **Mathematical notation, not code**: $\mathbf 1_a$ (never $\mathbf 1\{A=a\}$), $\sum \mathbf 1_\tau$, $\frac{a}{b}$; never `n_def=#{status matches /default/}`.
- **Thresholds are symbols** with proposed values beside them, so they can change later.
- **Omit subscripts that never vary** once the sample is stated; in prose, name a rare symbol in words.

## 6. Naming a quantity

- Name a statistic by what it computes ("average of the per-firm median leverage", not "one firm one vote").
- Say whether it is read before or after the event; put the horizon in the title and column name.
- One measure family per document; two exhibits with the same name compute it the same way.
- Restate a returning symbol in a clause ("$t^*$, the minute the shock peaks").
- Never attach a bare dollar amount to a group ("Q1's defaulted loan balance falls from \$134.6M to \$16.3M", not "Q1 falls"), in chat too.
- Tag every number with the set it was measured on ("the 915 net-flow events").
