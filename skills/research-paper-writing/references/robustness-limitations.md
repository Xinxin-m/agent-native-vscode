# Robustness, alternative explanations, and limitations

Load when writing robustness checks, alternative explanations, or limitations.

## Robustness

Robustness should answer:

> What would have to be true for the result to be an artifact?

For each important check:

> **threat → test → result → remaining conclusion**

Each robustness check corresponds to a concrete threat to interpretation; do not present miscellaneous alternative specifications without motivation. Prefer:

> A concern is that the result is driven entirely by a single crash day. Excluding that date leaves the coefficient virtually unchanged.

Order robustness checks by how seriously they threaten the main claim, not by how easy they were to run.

Focus the main text on robustness that changes belief in the central result.

Move repetitive alternatives to the appendix.

If a robustness test weakens the result, report the boundary honestly.

A result with a known domain of validity is more credible than an implausible claim of universality.

## Limitations

State limitations near the estimates or claims they affect when possible.

A useful limitation explains:

1. what is missing or imperfect;
2. why it matters;
3. how it could bias interpretation;
4. the likely direction of bias, if known;
5. what conclusion still survives.

Do not hide important limitations until the conclusion.

Do not write generic limitation language that says nothing specific, such as:

> Like all studies, ours has several limitations.
