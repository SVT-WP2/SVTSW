import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { DEFAULT_SYSTEM_COLORS, SYSTEM_COLORS } from 'epic-ui/utils/colors'

import { AgLabelCellComponent } from './ag-label-cell.component'
import { AgLabelCell } from './ag-label-cell.models'


describe('AgLabelCellComponent', () => {

    function paramsOf(value: string, tooltip: string): AgLabelCell.CellParams {
        return {
            value,
            valueFormatted: null,
            colDef: {},
            data: { value },
            config: () => ({ color: DEFAULT_SYSTEM_COLORS.INFO_400, tooltip }),
        } as unknown as AgLabelCell.CellParams
    }

    it('shows a new value and config in place on a refresh (#479): the label and its open tooltip stay', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [{ provide: SYSTEM_COLORS, useValue: DEFAULT_SYSTEM_COLORS }],
        })
        const fixture = TestBed.createComponent(AgLabelCellComponent)
        const cell = fixture.componentInstance

        cell.agInit(paramsOf('Running 5 %', 'step 1 of 19: 10 V'))
        expect(cell.state()).toMatchObject({ value: 'Running 5 %', tooltip: 'step 1 of 19: 10 V' })

        expect(cell.refresh(paramsOf('Running 11 %', 'step 2 of 19: 15 V'))).toBe(true)
        expect(cell.state()).toMatchObject({ value: 'Running 11 %', tooltip: 'step 2 of 19: 15 V', color: DEFAULT_SYSTEM_COLORS.INFO_400 })
    })

})
