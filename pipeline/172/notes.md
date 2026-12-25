# Implementation notes — issue #172

## Implemented

- `repositories/trustLedger.ts`: `getTrustReportSummary`, `getTrustReportSeries`,
  `getTrustReportEntries`.
- `routes/trustReport.ts`: `GET /trust-report/{summary,series,entries}`, admin-only.
- `routes/schemas.ts`: `paginationQuery`, `trustRangeQuery`, `trustReportEntriesQuery`.
- `docs/API.md`: "Trust reporting" section.

## Decisions

- **Page shape to copy:** `{ rows, total, limit, offset }`. `total` stays correct
  when `offset` is past the last page.
- `rangeStart`, `rangeEnd` and `bucketStart` are org-local `YYYY-MM-DD` text, never
  a JS `Date`, which would shift them through the process's time zone.
- `rangeStart` is `null` for `all-time`.
- `series` includes idle buckets through today, so a chart has no gaps.
- `summary` and `series` read the org's whole ledger, because the opening balance
  needs full history. Revisit if one org's ledger grows large.

## Deviations

None.

## For the docs stage / reviewer

- Weeks start on Monday, so the first `last-3-months` bucket can start before
  `rangeStart`. It counts only entries inside the range.

## Checks run

| Command | Result |
|---|---|
| `npm run typecheck`, `lint`, `format:check`, `build` | pass |
| `npm test` | pass (582/582) |
| Live, `main` and head | see the PR |

## Docs

`docs/API.md` covers all three endpoints. No other doc changes.
