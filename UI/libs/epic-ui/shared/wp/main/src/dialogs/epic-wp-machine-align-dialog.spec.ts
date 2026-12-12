import { provideHttpClient } from '@angular/common/http'
import { signal, WritableSignal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog'
import { provideNoopAnimations } from '@angular/platform-browser/animations'
import { provideTranslateService } from '@ngx-translate/core'
import { EpicWafersApiClient, EpicWpProjectsApiClient } from 'epic-ui/api'
import { of, throwError } from 'rxjs'
import { EpicWpProject } from 'svt-ts-types'

import { EpicWpMachineAlignDialog } from '../models'

import { EpicWpMachineAlignDialogComponent } from './wp-machine-align'

import Dialog = EpicWpMachineAlignDialog


function project(id: number, change: Partial<EpicWpProject> = {}): EpicWpProject {
    return {
        id,
        wpMachineId: 1,
        waferTypeId: 1,
        name: `Project #${id}`,
        asicFamilyType: 'BABYMOSS',
        orientation: 'West',
        alignmentDie: '-1,1',
        homeDie: '3,3',
        alignmentProjectName: 'Align Project A',
        local2GlobalMap: '{}',
        ...change,
    }
}

/** The projects of the machine: two that fit, one without an alignment project, one with an old die, and three that do not fit. */
const PROJECTS: EpicWpProject[] = [
    project(1),
    project(2, { alignmentProjectName: 'Project #2', alignmentDie: '0,2' }),
    project(3, { alignmentProjectName: null }),
    project(4, { alignmentDie: '1.1', alignmentProjectName: '  ' }),
    project(5, { waferTypeId: 2 }),
    project(6, { orientation: 'North' }),
    project(7, { orientation: ' West ', alignmentDie: null }),
]

describe('EpicWpMachineAlignDialog (#463)', () => {

    it('lists the projects of the wafer type and the orientation of the loaded wafer; those with a problem cannot be picked', () => {
        const rows = Dialog.rowsOf(PROJECTS, 1, 'West')

        expect(rows.map((row) => [row.id, row.canPick])).toEqual([[1, true], [2, true], [3, false], [4, false], [7, false]])
        expect(rows[0]).toEqual({
            id: 1,
            name: 'Project #1',
            asicFamily: 'BABYMOSS',
            alignmentDie: '-1,1',
            alignmentProject: 'Align Project A',
            canPick: true,
            problem: null,
        })
        expect(rows[2].problem).toBe('Missing: an alignment project. Correct the project on the projects page')
        expect(rows[3]).toMatchObject({ alignmentDie: '1.1', alignmentProject: '-' })
        expect(rows[3].problem)
            .toBe('Missing: a valid alignment die ("1.1"), an alignment project. Correct the project on the projects page')
        expect(rows[4].problem).toBe('Missing: a valid alignment die (none). Correct the project on the projects page')
    })

    it('a wafer or a project with no orientation never fits', () => {
        expect(Dialog.rowsOf(PROJECTS, 1, null)).toEqual([])
        expect(Dialog.fits(project(1, { orientation: '' }), 1, 'West')).toBe(false)
        expect(Dialog.fits(project(1), 1, ' West ')).toBe(true)
    })

    it('a project with a NULL orientation in the DB is left out, and the others are listed', () => {
        const legacy = { ...project(8), orientation: null } as unknown as EpicWpProject

        expect(Dialog.fits(legacy, 1, 'West')).toBe(false)
        expect(Dialog.rowsOf([legacy, PROJECTS[0]], 1, 'West').map((row) => row.id)).toEqual([1])
    })

    it('picks the one project that can be picked, and none when there are more or none', () => {
        expect(Dialog.initialPickOf(Dialog.rowsOf([PROJECTS[0], PROJECTS[2]], 1, 'West'))).toBe(1)
        expect(Dialog.initialPickOf(Dialog.rowsOf(PROJECTS, 1, 'West'))).toBeNull()
        expect(Dialog.initialPickOf(Dialog.rowsOf([PROJECTS[2]], 1, 'West'))).toBeNull()
    })

    it('says why there is nothing to pick: no wafer, no orientation, no project for it, none without a problem', () => {
        const wafer = { id: 24, orientation: 'West' }

        expect(Dialog.emptyReasonOf(null, [], 'CERN WP')).toBe(Dialog.TEXT.noWafer)
        expect(Dialog.emptyReasonOf({ id: 24, orientation: null }, [], 'CERN WP')).toBe(Dialog.TEXT.noOrientation)
        expect(Dialog.emptyReasonOf(wafer, [], 'CERN WP')).toBe('No WP project of CERN WP is for the wafer type of the loaded wafer '
            + 'and the orientation West. An Expert adds one on the projects page')
        expect(Dialog.emptyReasonOf(wafer, Dialog.rowsOf([PROJECTS[2]], 1, 'West'), 'CERN WP')).toBe(Dialog.TEXT.nonePickable)
        expect(Dialog.emptyReasonOf(wafer, Dialog.rowsOf(PROJECTS, 1, 'West'), 'CERN WP')).toBeNull()
    })

    it('Align needs a project that can be picked, and no reason against the alignment', () => {
        const rows = Dialog.rowsOf(PROJECTS, 1, 'West')

        expect(Dialog.canAlign(rows, 1, null)).toBe(true)
        expect(Dialog.canAlign(rows, 3, null)).toBe(false)
        expect(Dialog.canAlign(rows, 5, null)).toBe(false)
        expect(Dialog.canAlign(rows, null, null)).toBe(false)
        expect(Dialog.canAlign(rows, 1, 'AlignLoadedWafer is running')).toBe(false)
    })

})

describe('EpicWpMachineAlignDialogComponent (#463)', () => {

    let fixture: ComponentFixture<EpicWpMachineAlignDialogComponent>
    let disabledReason: WritableSignal<string | null>
    let align: ReturnType<typeof vi.fn>
    const dialogRef = { close: vi.fn() }
    const projectsApi = { fetchWpMachineProjects: vi.fn((_id: number) => of(PROJECTS)) }
    const wafersApi = { fetchOne: vi.fn((id: number) => of({ id, serialNumber: `W-00${id}`, waferTypeId: 1 })) }

    const root = () => fixture.nativeElement as HTMLElement
    const text = (name: string) => (root().querySelector(`[data-test="${name}"]`)?.textContent ?? '').replace(/\s+/g, ' ').trim() || null
    const alignButton = () => root().querySelector<HTMLButtonElement>('[data-test="align-run"]')!
    const listed = () => [...root().querySelectorAll('[data-test="align-project-name"]')].map((element) => element.textContent?.trim())

    function open(wafer: Dialog.Data['wafer'] = { id: 24, orientation: 'West' }): void {
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                provideNoopAnimations(),
                provideTranslateService(),
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: { machineName: 'CERN WP', wpMachineId: 1, wafer, disabledReason, align } satisfies Dialog.Data,
                },
                { provide: MatDialogRef, useValue: dialogRef },
                { provide: EpicWpProjectsApiClient, useValue: projectsApi },
                { provide: EpicWafersApiClient, useValue: wafersApi },
            ],
        })
        fixture = TestBed.createComponent(EpicWpMachineAlignDialogComponent)
        fixture.detectChanges()
    }

    beforeEach(() => {
        vi.clearAllMocks()
        disabledReason = signal(null)
        align = vi.fn()
    })

    it('reads the projects of the machine and the loaded wafer, and lists only the projects that fit', () => {
        open()

        expect(projectsApi.fetchWpMachineProjects).toHaveBeenCalledWith(1)
        expect(wafersApi.fetchOne).toHaveBeenCalledWith(24)
        expect(text('align-wafer')).toBe('The loaded wafer: W-0024, orientation West')
        expect(listed()).toEqual(['Project #1', 'Project #2', 'Project #3', 'Project #4', 'Project #7'])
        expect(text('align-project-1')).toContain('ASIC family: BABYMOSS · Alignment die: -1,1 · Alignment project: Align Project A')
        expect(text('align-empty')).toBeNull()
    })

    it('a project with a NULL orientation in the DB does not stop the list', () => {
        const legacy = { ...project(8), orientation: null } as unknown as EpicWpProject
        projectsApi.fetchWpMachineProjects.mockReturnValueOnce(of([legacy, PROJECTS[0]]))
        open()

        expect(listed()).toEqual(['Project #1'])
        expect(fixture.componentInstance.picked()).toBe(1)
    })

    it('a project that cannot be picked says what is missing, and its radio button is disabled', () => {
        open()

        const problem = root().querySelector('[data-test="align-project-3"] [data-test="align-project-problem"]')
        expect(problem?.textContent?.trim()).toBe('Missing: an alignment project. Correct the project on the projects page')
        const radio = root().querySelector<HTMLInputElement>('[data-test="align-project-3"] input[type="radio"]')
        expect(radio?.disabled).toBe(true)
        fixture.componentInstance.onPick(3)
        expect(fixture.componentInstance.picked()).toBeNull()
    })

    it('with more than one to pick: none is picked, and Align waits for a pick; Align sends the id and closes', () => {
        open()
        expect(alignButton().disabled).toBe(true)

        fixture.componentInstance.onPick(2)
        fixture.detectChanges()
        expect(alignButton().disabled).toBe(false)
        alignButton().click()

        expect(align).toHaveBeenCalledWith(2)
        expect(dialogRef.close).toHaveBeenCalledWith(true)

        // A second click while the dialog closes sends nothing more.
        fixture.componentInstance.onAlign()
        fixture.detectChanges()
        expect(align).toHaveBeenCalledTimes(1)
        expect(alignButton().disabled).toBe(true)
    })

    it('with exactly one to pick: it is picked', () => {
        projectsApi.fetchWpMachineProjects.mockReturnValueOnce(of([PROJECTS[2], PROJECTS[0], PROJECTS[5]]))
        open()

        expect(fixture.componentInstance.picked()).toBe(1)
        expect(alignButton().disabled).toBe(false)
    })

    it('with none: says why, and Align stays disabled', () => {
        projectsApi.fetchWpMachineProjects.mockReturnValueOnce(of([PROJECTS[4], PROJECTS[5]]))
        open()

        expect(listed()).toEqual([])
        expect(text('align-empty')).toBe('epic-info No WP project of CERN WP is for the wafer type of the loaded wafer and the '
            + 'orientation West. An Expert adds one on the projects page')
        expect(alignButton().disabled).toBe(true)
    })

    it('no wafer recorded: says so and reads nothing', () => {
        open(null)

        expect(text('align-empty')).toBe(`epic-info ${Dialog.TEXT.noWafer}`)
        expect(projectsApi.fetchWpMachineProjects).not.toHaveBeenCalled()
        expect(alignButton().disabled).toBe(true)
    })

    it('a reason against the alignment (a command runs) is shown, and Align is disabled until it goes', () => {
        disabledReason.set('AlignLoadedWafer is running')
        projectsApi.fetchWpMachineProjects.mockReturnValueOnce(of([PROJECTS[0]]))
        open()
        expect(text('align-disabled')).toBe('epic-info AlignLoadedWafer is running')
        expect(alignButton().disabled).toBe(true)

        disabledReason.set(null)
        fixture.detectChanges()
        expect(alignButton().disabled).toBe(false)
    })

    it('a list that cannot be read: says so', () => {
        projectsApi.fetchWpMachineProjects.mockReturnValueOnce(throwError(() => new Error('down')))
        open()

        expect(text('align-load-error')).toBe('epic-info The WP projects or the loaded wafer could not be read')
        expect(alignButton().disabled).toBe(true)
    })

})
