# Google Cloud deploy plan

Written 2026-12-25. Budget: $20 a month.

**Recommendation: one small VM running the existing Docker Compose stack.** At
$20 a month, Cloud Run + Cloud SQL is not the right first step.

## The three options against $20 a month

| | Monthly cost | Work to get there | Catch |
|---|---|---|---|
| **VM, e2-micro (free tier)** | About $4 | About half a day | 1 GB of memory for the app, nginx and Postgres together |
| **VM, e2-small** | About $17–18 | About half a day | Uses nearly the whole budget |
| Cloud Run + Cloud SQL | About $10–12 | 3–5 days plus a scheduler rewrite | See below |

## Why not Cloud Run right now

- **The reminder scheduler runs inside the app**, so it needs a server that is
  always on. One always-on Cloud Run instance is about $45 a month, more than
  double the budget.
- Staying in budget means letting Cloud Run scale to zero and rebuilding the
  scheduler around Cloud Scheduler. That is a code change, about a day, before
  any deploy work.
- The cheapest Cloud SQL instance is about $9 a month with storage, has no
  uptime guarantee, and allows few connections. The app's pool is set to 20.

## Steps

1. **Start on the free-tier e2-micro** in `us-central1`, with a standard disk
   and swap turned on. That costs about $4 a month, almost all of it the public
   IP address.
2. **Move to e2-small if memory is tight.** It is a resize, not a rebuild, and
   it still fits the budget.
3. **Add a nightly database dump to a storage bucket**, since Postgres is in a
   container and nothing backs it up otherwise. That costs cents.
4. **Revisit Cloud Run when there is a paying agency.** Nothing done so far
   blocks it: the image already builds in CI, and checked-in migrations (#192)
   were the hard prerequisite.

## Not verified

- **The app's real memory use.** Whether 1 GB is enough is an estimate until it
  runs there.
- **The prices.** They come from third-party pricing guides, not Google's own
  page. Check the Google Cloud pricing calculator before committing.

## Sources

- [Cloud SQL smallest instances and what they cost (Exodus)](https://exodus.elim.io/blog/cloud-sql-smallest-instances-and-what-they-cost)
- [Google Cloud SQL pricing by machine type (Bytebase)](https://www.bytebase.com/dbcost/cloudsql-pricing/)
- [GCP e2-micro free tier: why your free VM still bills you (LeanOps)](https://leanopstech.com/blog/gcp-e2-micro-free-tier/)
- [Google Cloud free tier: every always-free limit and the $3.65 catch (Fastero)](https://fastero.com/blog/google-cloud-free-tier)
- [Google Compute Engine free tier 2026 (AgentDeals)](https://agentdeals.dev/vendor/google-compute-engine)
- [Cloud Run pricing (Google)](https://cloud.google.com/run/pricing)
- [Cloud Run pricing explained: request vs instance billing in 2026 (DEV)](https://dev.to/abhijais1/google-cloud-run-pricing-explained-request-vs-instance-billing-in-2026-2jpe)
- [Is Cloud Run free? The free tier, explained (Exodus)](https://exodus.elim.io/blog/the-cloud-run-free-tier-explained)
