import { AbstractControl, FormControl, ValidationErrors } from '@angular/forms'
import { EpicTestProcessingLive } from 'epic-ui/shared/svt-tests'
import { EpicSvtTestType, EpicTestProcessingSetupState } from 'svt-ts-types'


/**
 * The family of a test type: `family` and `familyTestType`, the two fields that say which tool runs it (the test family,
 * as the tool names itself, and the test type inside that tool). Both are set, or neither. The rules are here, shared by
 * the form that creates a test type, the dialog "Edit family", the list and the details page.
 */
export namespace EpicSvtTestTypeFamily {

    /** The longest text of each field (the columns are `varchar(100)`; the DB agent checks it after trimming). */
    export const MAX_LENGTH = 100

    /** The key of the error of a form group where one field is filled and the other is not. */
    export const PAIR_ERROR = 'familyPair'

    export const Texts = {
        familyLabel: 'Family',
        familyTestTypeLabel: 'Test type in the tool',
        hint: 'The name of the test family and of the test type, as the tool of the family reports them: for example Dummy '
            + 'and VoltageSweep. Both, or none.',
        offerHint: 'The lists offer what the agents of the test setups that run now report.',
        pairError: 'Fill both fields, or none',
        maxLengthError: `At most ${MAX_LENGTH} characters`,
    } as const

    export type Controls = {
        family: FormControl<string | null>
        familyTestType: FormControl<string | null>
    }

    export type Value = {
        family: string | null
        familyTestType: string | null
    }

    /** A family that names a tool: two texts, trimmed. */
    export type Pair = {
        family: string
        familyTestType: string
    }

    export function createControls(value?: Partial<Value>): Controls {
        return {
            family: new FormControl<string | null>(value?.family ?? null, maxLengthValidator),
            familyTestType: new FormControl<string | null>(value?.familyTestType ?? null, maxLengthValidator),
        }
    }

    /** A text without the spaces at its ends; `''` for none. A field of spaces only is an empty field. */
    export function textOf(value: string | null | undefined): string {
        return (value ?? '').trim()
    }

    /** The length of a field as the DB agent counts it: the trimmed text, in characters (code points, not UTF-16 units). */
    export function lengthOf(value: string | null | undefined): number {
        return [...textOf(value)].length
    }

    /**
     * At most `MAX_LENGTH` characters, counted as the DB agent does (`lengthOf`): the spaces that the request trims away
     * do not count. The error has the key of Angular's `maxlength`, so the field shows "At most 100 characters".
     */
    export function maxLengthValidator(control: AbstractControl): ValidationErrors | null {
        const actualLength = lengthOf(control.value as string | null)

        return actualLength > MAX_LENGTH
            ? { maxlength: { requiredLength: MAX_LENGTH, actualLength } }
            : null
    }

    /** The validator of a form group with the two controls: one filled and the other empty is the error `familyPair`. */
    export function pairValidator(control: AbstractControl): ValidationErrors | null {
        const family = textOf(control.get('family')?.value as string | null)
        const familyTestType = textOf(control.get('familyTestType')?.value as string | null)

        return !!family !== !!familyTestType
            ? { [PAIR_ERROR]: true }
            : null
    }

    /**
     * The empty field of a half-filled pair: the field that the error `familyPair` of its group is about. The field
     * shows the error once the person has worked on the form.
     */
    export function isPairGap(control: AbstractControl | null): boolean {
        const group = control?.parent

        return !!group?.hasError(PAIR_ERROR)
            && !textOf(control?.value as string | null)
            && (group.dirty || group.touched)
    }

    /** The two texts trimmed, or `null` when both fields are empty. For a form without the error `familyPair`. */
    export function toPair(value: Partial<Value>): Pair | null {
        const family = textOf(value.family)
        const familyTestType = textOf(value.familyTestType)

        return family && familyTestType
            ? { family, familyTestType }
            : null
    }

    /** `Dummy / VoltageSweep`, or `''` for a test type that names no tool. */
    export function format(testType: Partial<Value> | null | undefined): string {
        return testType?.family && testType.familyTestType
            ? `${testType.family} / ${testType.familyTestType}`
            : ''
    }

    export function hasFamily(testType: Pick<EpicSvtTestType, 'family' | 'familyTestType'> | null | undefined): boolean {
        return !!format(testType)
    }

    /**
     * What the two fields offer (#479, D6 of #470): each family that a tool of an online agent reports, with the names of
     * its test types (`familyTestType`), sorted. A person can still type anything.
     */
    export type Offer = ReadonlyMap<string, readonly string[]>

    export const EMPTY_OFFER: Offer = new Map()

    /** The offer of the agents that are online now (`GET /api/test-processing/setups`); none with no agent online. */
    export function offerOf(setups: readonly EpicTestProcessingSetupState[]): Offer {
        const result = new Map<string, Set<string>>()
        for (const setup of setups) {
            if (!setup.online) {
                continue
            }
            for (const tool of EpicTestProcessingLive.toolsOf(setup.state)) {
                const names = result.get(tool.family) ?? new Set<string>()
                EpicTestProcessingLive.testTypesOf(tool).forEach((testType) => names.add(testType.name))
                result.set(tool.family, names)
            }
        }
        return new Map([...result]
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([family, names]) => [family, [...names].sort((left, right) => left.localeCompare(right))]))
    }

    /** The families of the offer, for the field "Family". */
    export function familiesOf(offer: Offer): string[] {
        return [...offer.keys()]
    }

    /** The test types of the family in the field "Family" (trimmed, as the tool names it), for "Test type in the tool". */
    export function testTypesOf(offer: Offer, family: string | null | undefined): string[] {
        return [...(offer.get(textOf(family)) ?? [])]
    }

}
