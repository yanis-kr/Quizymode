# Supabase

Supabase provides the managed PostgreSQL database for Quizymode in production.

## Current Role

- Managed Postgres database for application data
- Persistent backing store for the API outside local Aspire development

## Operational Notes

- Local development uses PostgreSQL provisioned through Aspire rather than Supabase directly.
- EF Core migrations are applied by the API on startup; production changes should still be treated carefully because they affect the shared managed database.
- Keep connection strings and credentials out of source control and supply them through environment-specific configuration.

## Connection Pool (Supavisor session mode)

The pooler in session mode (port 5432) allows 15 client connections in total. Without a cap, Npgsql defaults to 100 connections per process, so one container can use every slot and a deploy overlap (old and new container) fails with `EMAXCONNSESSION` (#339).

- The API caps its Npgsql pool at 5 and closes idle connections after 60 s by default, so one container holds at most 5 slots and a deploy overlap at most 10.
- Optional environment variables (prefix `APP_`): `APP_Database__MaxPoolSize` (default 5, at least 1) and `APP_Database__ConnectionIdleLifetimeSeconds` (default 60, at least 10). They apply only when the connection string does not already set `Maximum Pool Size` / `Connection Idle Lifetime`; an explicit value in the connection string always wins.
- Startup migrations retry up to 6 times (2, 4, 8, 16, 30 s) on `EMAXCONNSESSION` and other transient connection errors. If every attempt fails the process exits and Lightsail restarts the container.
- The startup log contains `PostgreSQL pool: MaxPoolSize=..., ConnectionIdleLifetime=...s` (never the connection string).

### Pool size recommendation (#1005, 2026-12-06)

Keep `Database:MaxPoolSize` at 5. In session mode two containers (deploy overlap) times N must stay under the 15 slots with room for agent and admin connections, so the ceiling is N = 6 (12 slots in an overlap). Raise to 6 with `APP_Database__MaxPoolSize=6` only as an owner decision, after the post-release `prod-stress` re-run shows the pool is still the limit. More than 6 needs the transaction-mode pooler (port 6543, with its prepared-statement and session-feature limits), which is a separate issue. The first step taken instead is fewer queries per request: anonymous `GET /categories` (no search), anonymous `GET /taxonomy` and `GET /featured` are served from a 60 s per-process cache (AC 8.5).
