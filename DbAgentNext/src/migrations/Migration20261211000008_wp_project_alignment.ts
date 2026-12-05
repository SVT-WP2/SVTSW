import { Migration } from '@mikro-orm/migrations'


/**
 * Migration 8: the alignment project of a wafer probe project (ticket #461). `WaferProbeProject` gets
 * `alignmentProjectName varchar(100) NULL`: the SENTIO project that is open while the wafer is aligned (a project that
 * aligns on itself has its own `name` there). `NULL` means "not set".
 *
 * The migration adds the column and changes no row: no default, nothing filled in. The values of the old WPAgent's file
 * (`WPAgent/configs/WPInitProbingConfig.json`) are entered through the form of the UI. `alignmentDie` keeps its type
 * and its values: a value written before the rule `col,row` is free text whose meaning cannot be guessed, and it is
 * returned as it is stored.
 *
 * The previous release keeps working on this schema: it never names the column, and its inserts leave it `NULL`. The
 * step is guarded, so it is a no-op where the column is already there. Schema: `docs/database-schema.md` §4.6.
 */
export class Migration20261211000008_wp_project_alignment extends Migration {

    override up(): void {
        this.addSql(`
            ALTER TABLE main."WaferProbeProject" ADD COLUMN IF NOT EXISTS "alignmentProjectName" varchar(100) NULL;
        `)
    }

}
