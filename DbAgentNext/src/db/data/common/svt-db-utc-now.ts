/**
 * The SQL of the time now in UTC, for every time stamp that the database sets in UTC: the defaults of `openedAt` and
 * `alignedAt` of the WP agent, `closedAt` of a close, `queuedAt` of `QueueSvtTests` and the `finishedAt` of a test that
 * is ended in the queue. It is UTC whatever the `TimeZone` of the server or of the connection: `CURRENT_TIMESTAMP` into
 * a `timestamp` column would store the wall time of that zone, and the agent reads every `timestamp` as UTC. The text is
 * the form in which PostgreSQL 17 keeps the default of migration 7 (`now() AT TIME ZONE 'utc'`), so that the schema
 * diff finds no change. An update writes it with `raw(SVT_DB_UTC_NOW_SQL)`.
 */
export const SVT_DB_UTC_NOW_SQL = '(now() AT TIME ZONE \'utc\'::text)'
