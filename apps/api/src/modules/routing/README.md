# `routing` Module
Scope: Geoapify location services adapter (`maps.adapter.ts`) covering Address Autocomplete (with geocode cache pre-population), Geocoding, Reverse Geocoding (`GET /api/v1/maps/reverse-geocode`), Road Routing (`POST /api/v1/maps/route`), and Route Matrix (`POST /api/v1/maps/route-matrix`) with strict coordinate ordering, metric unit validation, TTL caching, in-flight deduplication, and PostGIS spatial corridor storage.
Status: Active.
