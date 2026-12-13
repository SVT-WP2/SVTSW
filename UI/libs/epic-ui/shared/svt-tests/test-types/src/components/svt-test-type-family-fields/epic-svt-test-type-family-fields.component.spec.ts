import { Component, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { FormGroup } from '@angular/forms'
import { provideNoopAnimations } from '@angular/platform-browser/animations'

import { EpicSvtTestTypeFamily } from '../../models'

import { EpicSvtTestTypeFamilyFieldsComponent } from './epic-svt-test-type-family-fields.component'

import Family = EpicSvtTestTypeFamily


@Component({
    selector: 'epic-test-host',
    template: '<epic-svt-test-type-family-fields [group]="group" [offer]="offer()"/>',
    imports: [EpicSvtTestTypeFamilyFieldsComponent],
})
class EpicTestHostComponent {

    readonly group = new FormGroup(Family.createControls(), { validators: Family.pairValidator })
    readonly offer = signal<Family.Offer>(Family.EMPTY_OFFER)

}

describe('EpicSvtTestTypeFamilyFieldsComponent: the offer (#479)', () => {

    function render() {
        TestBed.configureTestingModule({ providers: [provideNoopAnimations()] })
        const fixture = TestBed.createComponent(EpicTestHostComponent)
        fixture.detectChanges()
        const element = fixture.nativeElement as HTMLElement
        const options = (list: string) => [...element.querySelectorAll(`[data-test="${list}"] option`)]
            .map((option) => (option as HTMLOptionElement).value)
        return { fixture, element, options }
    }

    it('offers nothing with no agent online, and the fields stay plain text fields', () => {
        const { element, options } = render()

        expect(options('family-offer')).toEqual([])
        expect(options('family-test-type-offer')).toEqual([])
        expect(element.querySelectorAll('input')).toHaveLength(2)
    })

    it('offers the families, and the test types of the family typed in the first field', () => {
        const { fixture, element, options } = render()
        fixture.componentInstance.offer.set(new Map([['Dummy', ['SelfCheck', 'VoltageSweep']], ['Bench', ['Leakage']]]))
        fixture.detectChanges()

        expect(options('family-offer')).toEqual(['Dummy', 'Bench'])
        expect(options('family-test-type-offer')).toEqual([])
        const [familyInput, testTypeInput] = [...element.querySelectorAll('input')]
        expect(familyInput.getAttribute('list')).toBe(element.querySelector('[data-test="family-offer"]')?.id)
        expect(testTypeInput.getAttribute('list')).toBe(element.querySelector('[data-test="family-test-type-offer"]')?.id)

        fixture.componentInstance.group.controls.family.setValue('Dummy')
        fixture.detectChanges()
        expect(options('family-test-type-offer')).toEqual(['SelfCheck', 'VoltageSweep'])

        // anything can still be typed
        fixture.componentInstance.group.controls.familyTestType.setValue('Something else')
        expect(fixture.componentInstance.group.valid).toBe(true)
    })

})
