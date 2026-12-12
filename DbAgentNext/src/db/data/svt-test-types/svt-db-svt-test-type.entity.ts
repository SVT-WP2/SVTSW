import { OptionalProps } from '@mikro-orm/core'
import { Check, Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy'


/**
 * `main."SvtTestType"`: a kind of test (`Impedance Test`, `StepRamp`, …). The DUT types it applies to are
 * `SvtTestTypeDUTTypeList`, its configurations `SvtTestTypeConfig`. `family` and `familyTestType` (migration 9) name
 * the tool that runs the test type: the test family as the tool names it, and the test type inside that tool. The
 * check `SvtTestType_family_check` keeps them together: both `NULL` (no agent can run a test of this type) or both set.
 */
@Entity({ tableName: 'SvtTestType' })
@Check({ name: 'SvtTestType_family_check', expression: '(family IS NULL) = ("familyTestType" IS NULL)' })
export class SvtDbSvtTestTypeEntity {

    @PrimaryKey({ type: 'integer', autoincrement: true, generated: 'by default as identity' })
    id!: number

    @Property({ type: 'string', length: 100, unique: true })
    name!: string

    /** The test family whose tool runs this test type (`Dummy`); `NULL` together with `familyTestType`. */
    @Property({ type: 'string', length: 100, nullable: true })
    family!: string | null

    /** The name of the test type inside the tool of `family` (`VoltageSweep`). */
    @Property({ type: 'string', length: 100, nullable: true })
    familyTestType!: string | null;

    [OptionalProps]?: 'id' | 'family' | 'familyTestType'

}
