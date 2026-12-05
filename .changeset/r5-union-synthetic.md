---
'@assay/web': patch
---

fix(r5): SQL result cells render a decided synthetic union member by the member's scalar rules, while
multi-member, unmapped and `TIMESTAMP_NS` unions keep the raw payload instead of a plausible-but-wrong
value. Contract §7.5 now states exactly what is covered (synthetic Arrow union shape and the rendering
rules) and what is not (engine-produced union payloads). The R-11 `lazy-chunk` ceiling is re-based from
a fresh three-round derivation (doc 10 §12); no engine, wire or projection change.
