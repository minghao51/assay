---
'@assay/web': minor
---

feat(r7): Profile now describes the current dataset view by default. The panel labels the view it
profiled with `Current dataset view`, keeps the file as opened reachable through an explicitly
labelled run, and falls back to base statistics with a visible notice when the overlay is unavailable.
Current-view statistics reuse the engine's own composers and the existing `engine/query` lane (one
aggregate plus one bounded top-k per categorical column, the engine's scan budget); `engine/profile`
and the wire protocol are unchanged. The R-11 bundle ceilings for `static-entry` and `lazy-chunk` are
re-based as a ratchet from a fresh three-round derivation (doc 10 §12), with the eager-chunk placement
artifact recorded as a follow-up.
