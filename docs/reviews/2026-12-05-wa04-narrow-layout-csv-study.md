# WA-04 — narrow layout and CSV review study

**Status:** document-only study result. It ships no runtime change, adopts no
variant, and is **not** human usability evidence. Copy strings and layout
changes remain proposals requiring separate approval. The commissioned row is
the R-4/WF-08 leg described in the
[pickup and dispatch queue](../process/handoff/20261205-web-audit-pickup.md) and
[UX specification](../process/handoff/20261205-web-audit-ux-spec.md#wa-04--document-only-r-4wf-08-study--separately-approved-csv-sample-first-trial).

**Production baseline:** `f088dd5` source (the later local WA-02a/b and R-19
commits touch tests, CI, fixtures and derived docs only). Node 24.13.0, pnpm
11.26.0, stock `pnpm build`, Playwright Chromium 1.63.0. Browser runs used
temporary ports 5273/5279/5280 and 5373/5379/5380; no browser flag disabled a
sandbox. The temporary measurement scripts and JSON artifacts stayed under
`/tmp` (`/tmp/wa04-measure.mjs`, `/tmp/wa04-cases.mjs`, `/tmp/wa04-study.json`,
`/tmp/wa04-cases.json`) so this row ships no code or screenshots.

## 1. Criteria fixed before comparing variants

- At a chosen size, either the **first grid row is visible without scrolling**
  or there is a **prominent one-action jump to the grid**.
- Keyboard order and 200% zoom are checked before preferring any variant.
- Static screenshots and agent measurement are structural evidence only; no
  “validated”, “intuitive” or “easier” claim is made (D-02 A / RD-T07 stand).
- ADR 0044 remains the boundary: one DOM, two layouts; no pane-width,
  centre-composition or SQL-width change. WF-09 stays blocked.

Viewports measured: 1024×700, 1440×900, 1920×1080, 900×700, 390×844, and
1440×900 with a halved CSS viewport (720×450) as a 200%-zoom proxy. Both light
and dark schemes were measured for the shell and CSV matrix; dark geometry was
identical in every cell.

## 2. A — measured current shell (accepted variant)

The bundled synthetic JSONL example was opened through the real UI; the grid
was measured with `getBoundingClientRect()`, then a real Change-task row insert
and an Explore→SQL reveal were exercised.

| Viewport             | Scheme     | Grid section top | Schema top | First row top–bottom | First row visible | Visible nav groups | Horizontal overflow | Dirty summary visible | SQL panel visible |
| -------------------- | ---------- | ---------------: | ---------: | -------------------: | ----------------- | -----------------: | ------------------: | --------------------- | ----------------- |
| 1024×700             | light/dark |              212 |        308 |              329–357 | yes               |                  2 |                   0 | yes                   | yes               |
| 1440×900             | light/dark |              194 |        316 |              311–339 | yes               |                  2 |                   0 | yes                   | yes               |
| 1920×1080            | light/dark |              194 |        316 |              311–339 | yes               |                  2 |                   0 | yes                   | yes               |
| 900×700              | light/dark |              796 |        403 |              913–941 | **no**            |                  5 |                   0 | yes                   | yes               |
| 390×844              | light/dark |              848 |        455 |              965–993 | **no**            |                  5 |                   0 | yes                   | yes               |
| 1440×900 @200% proxy | light/dark |              565 |        172 |              682–710 | **no**            |                  5 |                   0 | yes                   | yes               |

The narrow stack shows all five nav groups and no page-level horizontal
overflow. Schema occupies 393px of vertical space before Grid at 390×844.
The dirty summary (`1 pending change: 1 row insert.`) and SQL panel are
reachable in every cell, so this is a **discoverability/layout** finding, not a
broken action or a clipped page.

### Fixed-case coverage

Quick-open measurements at 1440×900 and 390×844 (light) add the audit's shape
spread:

| Case                     | Fixture                                       | 1440×900 first row | 390×844 grid top / first row | Disposition                               |
| ------------------------ | --------------------------------------------- | ------------------ | ---------------------------- | ----------------------------------------- |
| Sparse rows              | `fixtures/csv/customers.csv` (5)              | visible, y=311     | 681 / 798, visible           | browser-measured                          |
| Wide schema              | `fixtures/csv/wide.csv`                       | visible, y=311     | 848 / 965, below fold        | browser-measured                          |
| Real bad-row shape       | `fixtures/csv/late-bad-row.csv` (31)          | visible, y=311     | 599 / 716, visible           | browser-measured                          |
| Many rows                | `fixtures/parquet/wide.parquet` (1000)        | visible, y=311     | 703 / 820, below fold        | browser-measured                          |
| R-19 nested/wide fact    | `fixtures/parquet/r19-orders.parquet` (50k)   | visible, y=311     | 848 / 965, below fold        | browser-measured                          |
| Dirty session            | bundled example + real row insert             | summary visible    | summary visible              | browser-measured, both schemes            |
| SQL page states          | Explore → SQL section link                    | panel visible      | panel visible                | browser-measured, both schemes            |
| Long plans               | `fixtures/pipeline/architecture-example.yaml` | —                  | —                            | source-derived only; not browser-measured |
| Long contract/rule names | pipeline contract fixtures                    | —                  | —                            | source-derived only; not browser-measured |
| Staged B                 | compare flow                                  | —                  | —                            | source-derived only; not browser-measured |

The three source-derived rows are recorded rather than silently counted as
measured. They inherit the same CSS stack rule, but no browser claim is made
for them in this study.

## 3. CSV review — evidence below the decision

The semicolon fixture was opened through the real review dialog. “Offset” is
the first sample row's top relative to the scrollable `.csv-review-body` top;
“scroll needed” is how far that container must move before the row is fully
visible.

| Viewport             | Body height | Options before sample | First-row offset | Scroll needed | First sample row visible | Adopt visible |
| -------------------- | ----------: | --------------------- | ---------------: | ------------: | ------------------------ | ------------- |
| 1024×700             |         533 | yes                   |             1288 |           784 | no                       | yes           |
| 1440×900             |         733 | yes                   |             1288 |           584 | no                       | yes           |
| 1920×1080            |         913 | yes                   |             1288 |           404 | no                       | yes           |
| 900×700              |         533 | yes                   |             1307 |           803 | no                       | yes           |
| 390×844              |         610 | yes                   |             2045 |          1464 | no                       | yes           |
| 1440×900 @200% proxy |         280 | yes                   |             1414 |          1163 | no                       | yes           |

The primary action is reachable at every size; the **evidence the action is
supposed to certify** is not. This reproduces the audit finding without
changing reader semantics, sample size, adoption gating or copy.

## 4. Variants compared (analytical, not shipped)

| Variant         | Shape                                                                       | Scope limit                                    | Study reading                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A** (current) | Task nav, Schema, Grid, then tools; two-pane at ≥1024px, single stack below | Accepted shell only                            | Keeps schema context first. At <1024px and 200% zoom the first row is 682–993px down; the measured gap is 393px of Schema at 390×844.                                   |
| **B-study**     | Grid-first stack below 1024px                                               | **Analytical mock only**; no production branch | Would put evidence above schema context. It satisfies the one-action criterion by removing the scroll, but buries field/type context and was not user-tested.           |
| **C-study**     | Collapsed-schema density in the existing stack                              | In-shell only; no pane or centre change        | A compact schema summary could reduce the 393px pre-grid block, but the resulting first-row position is an **estimate**, not a measurement. It keeps task order intact. |

Decision criteria were not moved after seeing the numbers: A still wins on
context, B-study wins on the literal first-row criterion, and neither has human
evidence. The safe in-shell direction is A + scoped density/one-action jump;
B-study stays a sketch and WF-09 remains blocked.

## 5. Recommendation (proposal only)

1. **Keep A as the production shell.** If a narrow-layout change is selected
   later, prefer an in-shell compact Schema summary and a prominent “Go to
   grid” action over reordering the stack. That is a separate runtime slice,
   not part of this study.
2. **Trial CSV sample-first only under separate approval**: lead with the
   inferred delimiter/header/types and first sample rows, keep the primary
   action visible, and move advanced reader options behind a disclosure. Keep
   non-adopting preview, `adoptable` gating, sample-vs-whole-file scope and the
   reviewed option set exactly as shipped. All copy needs exact-string
   approval first.
3. Do not claim wider browser support or usability improvement from these
   measurements. R-21 remains a human-session gate and depends on the R-19
   J2/J3 fixtures.

## 6. Limits

- Automated geometry is not participant observation; no task completion,
  misconception, round-trip, ease or assistive-technology result exists.
- 200% zoom is a halved CSS viewport proxy, not a browser zoom setting; the
  number is labelled as such and is not a support claim.
- Dark and light geometry matched in the shell and CSV matrix; colour/contrast
  perception was not studied.
- Three fixed cases were source-derived only and are labelled as such.
- No screenshot or browser artefact from this study is committed; the raw JSON
  stayed in a temporary directory outside the repository.
