# `matching` Module
Scope: Deterministic flight-aware and cross-flight passenger matching (`matching.engine.ts`, `matching.repository.ts`, `matching.routes.ts`).
- Mandatory gates: verified active passenger, `optInPooling`, airport & terminal compatibility, pickup/waiting overlap, seat & luggage capacity (`SEDAN`/`SUV`/`XL_VAN`), detour limits, and strict corridor savings.
- Uses PostGIS `ST_DWithin` pre-filtering + bounded Geoapify Route Matrix evaluation + exhaustive stop permutation ordering.
- Configurable weighted scoring: 45% route compatibility, 25% pickup timing, 15% additional travel time, 10% luggage compatibility, 5% same-flight preference.
- Strict co-passenger PII privacy (general destination areas only; no exact home address, phone, email, or boarding-pass details).
- Transactional allocation with PostgreSQL `FOR UPDATE` locks and partial unique index preventing duplicate active allocations.
Status: Active.
