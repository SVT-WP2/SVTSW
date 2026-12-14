import { Migration } from '@mikro-orm/migrations'


/**
 * Migration 10: the queue of the SVT tests (ticket #484, decisions D2 to D4 of #471).
 *
 * - `SvtTestList` gets `queuedAt timestamp NULL`: when a run of the test was requested (`QueueSvtTests`), and
 *   `queuedByUserId integer NULL`, the user who requested it, with a foreign key to `SvtUser.id` that is `DEFERRABLE`
 *   and has no action, as `createdByUserId` (migration 6).
 * - The check `SvtTestList_queue_check` keeps the two together: both `NULL` or both set.
 *
 * The migration adds the two columns, the key and the check, and changes no row: no default, nothing filled in, so
 * every existing row has `NULL` in both, which the check accepts. PostgreSQL adds a nullable column without a default
 * without rewriting the table, it does not read the rows to validate a foreign key on such a column, and it validates
 * the new check on rows whose two columns are all `NULL`. No index: the queue is read with a filter on three columns
 * of a small table.
 *
 * The previous release keeps working on this schema: it never names the columns, so its inserts and updates leave
 * them `NULL`, and the check holds. Every step is guarded, so it is a no-op where its change is already there. Schema:
 * `docs/database-schema.md` §5.12.
 */
export class Migration20261213000010_svt_test_queue extends Migration {

    override up(): void {
        this.addSql(`
            ALTER TABLE main."SvtTestList" ADD COLUMN IF NOT EXISTS "queuedAt" timestamp NULL;
        `)
        // The column and its key in one step, as migration 6 adds `createdByUserId`.
        this.addSql(`
            ALTER TABLE main."SvtTestList" ADD COLUMN IF NOT EXISTS "queuedByUserId" integer NULL
                CONSTRAINT "SvtTestList_queuedByUserId_fkey" REFERENCES main."SvtUser"(id) DEFERRABLE;
        `)
        // A database that has the column without the key (added by hand) gets the key here; this step reads the rows.
        this.addSql(`
            DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint
                    WHERE conrelid = 'main."SvtTestList"'::regclass AND conname = 'SvtTestList_queuedByUserId_fkey'
                ) THEN
                    ALTER TABLE ONLY main."SvtTestList"
                        ADD CONSTRAINT "SvtTestList_queuedByUserId_fkey" FOREIGN KEY ("queuedByUserId")
                        REFERENCES main."SvtUser"(id) DEFERRABLE;
                END IF;
            END $$;
        `)
        this.addSql(`
            DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint
                    WHERE conrelid = 'main."SvtTestList"'::regclass AND conname = 'SvtTestList_queue_check'
                ) THEN
                    ALTER TABLE main."SvtTestList"
                        ADD CONSTRAINT "SvtTestList_queue_check" CHECK (("queuedAt" IS NULL) = ("queuedByUserId" IS NULL));
                END IF;
            END $$;
        `)
    }

}
