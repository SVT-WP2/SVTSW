import { Component, computed, effect, input, signal } from '@angular/core'
import { AbstractControl, FormGroup, ReactiveFormsModule } from '@angular/forms'
import { ErrorStateMatcher } from '@angular/material/core'
import { MatFormFieldModule } from '@angular/material/form-field'
import { MatInputModule } from '@angular/material/input'
import { BaseComponent } from 'epic-ui/utils'
import { startWith, Subscription } from 'rxjs'

import { EpicSvtTestTypeFamily } from '../../models'

import Family = EpicSvtTestTypeFamily


/**
 * A field is in error when its own value is wrong (too long) once it was touched, and when it is the empty one of a
 * half-filled pair: the person sees which field is missing.
 */
export class EpicSvtTestTypeFamilyErrorStateMatcher implements ErrorStateMatcher {

    isErrorState(control: AbstractControl | null): boolean {
        return (!!control?.invalid && (control.dirty || control.touched))
            || Family.isPairGap(control)
    }

}

/** Each form on a page has its own lists of offers. */
let nextFieldsId = 0

/**
 * The two fields of the family of a test type, "Family" and "Test type in the tool", with their hint. The fields live in
 * the form group of the caller (the create form, the dialog "Edit family"), which has `EpicSvtTestTypeFamily.pairValidator`.
 * They offer what the online agents report (`offer`, #479): the families of all tools, and the test types of the family
 * in the first field. A person can still type anything.
 */
@Component({
    selector: 'epic-svt-test-type-family-fields',
    templateUrl: 'epic-svt-test-type-family-fields.component.html',
    imports: [
        ReactiveFormsModule,
        MatFormFieldModule,
        MatInputModule,
    ],
})
export class EpicSvtTestTypeFamilyFieldsComponent extends BaseComponent {

    /** A form group with the controls `family` and `familyTestType`, among others. */
    readonly group = input.required<FormGroup<Family.Controls>>()
    /** What the agents report: none with no agent online, and the fields work as text fields. */
    readonly offer = input<Family.Offer>(Family.EMPTY_OFFER)

    readonly Texts = Family.Texts

    readonly errorStateMatcher = new EpicSvtTestTypeFamilyErrorStateMatcher()

    readonly listIds = {
        families: `epic-svt-test-type-families-${nextFieldsId}`,
        testTypes: `epic-svt-test-type-family-test-types-${nextFieldsId++}`,
    }

    /** The text of the field "Family" now. */
    readonly family = signal<string | null>(null)

    readonly families = computed(() => Family.familiesOf(this.offer()))
    readonly testTypes = computed(() => Family.testTypesOf(this.offer(), this.family()))

    constructor() {
        super()
        effect((onCleanup) => {
            const control = this.group().controls.family
            const subscription: Subscription = control.valueChanges
                .pipe(startWith(control.value))
                .subscribe((value) => this.family.set(value))
            onCleanup(() => subscription.unsubscribe())
        })
    }

}
