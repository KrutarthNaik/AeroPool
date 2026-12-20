# `flights` Module
Scope: Aviationstack HTTPS flight lookup adapter (`aviationstack.adapter.ts`), BOM arrival/departure tracking, delay detection (minutes), PostgreSQL-backed monthly usage budget (`usage-budget.ts`, default 100 requests/month), 30-minute positive + 10-minute negative caching, in-flight request deduplication, per-IP rate limiting, and manual arrival-time fallback. Confirmed (`MATCHED`) bookings are never automatically modified.
Status: Active.
