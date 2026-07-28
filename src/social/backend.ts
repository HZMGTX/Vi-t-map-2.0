import type { IncidentReport, SavedPlace } from './types'
import type { BBox } from '@/providers/types'

/**
 * Optional sync backend.
 *
 * The app is local-first by design: with no backend at all, reports, saved
 * places and trips work on the device, cost nothing to run, and upload nothing.
 * That is the right default for a record of everywhere someone has driven.
 *
 * A backend only buys one thing — seeing *other people's* reports — and that is
 * what makes community camera coverage possible at scale. So it is an adapter
 * rather than an assumption.
 *
 * `NullBackend` is the default and is a genuine no-op, not a stub that throws.
 */

export interface SocialBackend {
  readonly id: string
  readonly online: boolean
  pushReports(reports: IncidentReport[]): Promise<void>
  pullReports(bbox: BBox, since: number): Promise<IncidentReport[]>
  vote(reportId: string, value: 1 | -1, deviceId: string): Promise<void>
  pushPlaces?(places: SavedPlace[]): Promise<void>
  pullPlaces?(since: number): Promise<SavedPlace[]>
  /** Live updates where the backend supports them. */
  subscribe?(bbox: BBox, onReports: (reports: IncidentReport[]) => void): () => void
}

export const nullBackend: SocialBackend = {
  id: 'null',
  online: false,
  async pushReports() {},
  async pullReports() {
    return []
  },
  async vote() {},
}

/**
 * Postgres schema for a Supabase-backed implementation.
 *
 * Kept here as the reference for whoever provisions it. Deliberately not
 * created automatically: standing up a hosted database is a billing decision
 * that belongs to the repository owner, not to a build step.
 *
 * The important properties:
 *  - Reports are world-readable only while live and not hidden.
 *  - Anyone may insert, but nobody may UPDATE vote counts directly — there is
 *    no update policy at all, so tallies can only change through the
 *    security-definer RPC. Otherwise a client could simply write itself a
 *    thousand upvotes.
 *  - One vote per device is enforced by the primary key rather than by
 *    application logic.
 *  - Saved places and trips are per-user and never world-readable.
 *
 * ```sql
 * create extension if not exists postgis;
 *
 * create table public.incident_reports (
 *   id           uuid primary key default gen_random_uuid(),
 *   kind         text not null check (kind in
 *                  ('accident','police','jam','flood','hazard','roadwork','closure','camera')),
 *   geom         geography(Point,4326) not null,
 *   bearing_deg  smallint,
 *   note         text check (char_length(note) <= 280),
 *   device_id    text not null,
 *   upvotes      int not null default 0,
 *   downvotes    int not null default 0,
 *   report_count int not null default 1,
 *   reported_at  timestamptz not null default now(),
 *   expires_at   timestamptz not null,
 *   hidden       boolean not null default false
 * );
 * create index on public.incident_reports using gist (geom);
 * create index on public.incident_reports (expires_at) where not hidden;
 *
 * create table public.incident_votes (
 *   report_id  uuid references public.incident_reports(id) on delete cascade,
 *   device_id  text not null,
 *   value      smallint not null check (value in (-1, 1)),
 *   primary key (report_id, device_id)   -- one vote per device, structurally
 * );
 *
 * alter table public.incident_reports enable row level security;
 * alter table public.incident_votes   enable row level security;
 *
 * create policy read_live on public.incident_reports
 *   for select using (not hidden and expires_at > now());
 *
 * create policy insert_any on public.incident_reports
 *   for insert with check (
 *     char_length(device_id) between 8 and 64
 *     and expires_at <= now() + interval '7 days'
 *     and (select count(*) from public.incident_reports r
 *          where r.device_id = device_id
 *            and r.reported_at > now() - interval '1 hour') < 12
 *   );
 * -- No update or delete policy: tallies change only via apply_vote().
 * ```
 */
export const SUPABASE_SCHEMA_REFERENCE = true
