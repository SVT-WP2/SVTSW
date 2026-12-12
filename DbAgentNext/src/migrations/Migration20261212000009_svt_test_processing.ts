import { Migration } from '@mikro-orm/migrations'


/**
 * Migration 9: what the agent of a test setup needs to run a test (ticket #473, decisions D6 and D10 of #469).
 *
 * - `SvtTestType` gets `family varchar(100) NULL` and `familyTestType varchar(100) NULL`: the test family whose tool
 *   runs the test type, and the name of the test type inside that tool. The check `SvtTestType_family_check` keeps
 *   them together: both `NULL` or both set.
 * - `SvtTestList` gets `resultMessage text NULL`: one line that says how the test ended.
 *
 * The migration adds the three columns and the check, and changes no row: no default, nothing filled in, so every
 * existing row has `NULL` in all three, which the check accepts. PostgreSQL adds a nullable column without a default
 * without rewriting the table, and it validates the new check on rows whose two columns are all `NULL`.
 *
 * The previous release keeps working on this schema: it never names the columns, so its inserts leave them `NULL`,
 * and the check holds. Every step is guarded, so it is a no-op where its change is already there. Schema:
 * `docs/database-schema.md` §5.8 and §5.12.
 */
export class Migration20261212000009_svt_test_processing extends Migration {

    override up(): void {
        this.addSql(`
            ALTER TABLE main."SvtTestType" ADD COLUMN IF NOT EXISTS family varchar(100) NULL;
        `)
        this.addSql(`
            ALTER TABLE main."SvtTestType" ADD COLUMN IF NOT EXISTS "familyTestType" varchar(100) NULL;
        `)
        this.addSql(`
            DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint
                    WHERE conrelid = 'main."SvtTestType"'::regclass AND conname = 'SvtTestType_family_check'
                ) THEN
                    ALTER TABLE main."SvtTestType"
                        ADD CONSTRAINT "SvtTestType_family_check" CHECK ((family IS NULL) = ("familyTestType" IS NULL));
                END IF;
            END $$;
        `)
        this.addSql(`
            ALTER TABLE main."SvtTestList" ADD COLUMN IF NOT EXISTS "resultMessage" text NULL;
        `)
    }

}
