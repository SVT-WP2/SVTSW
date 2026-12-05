import { Component, input, NO_ERRORS_SCHEMA, output } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { provideRouter } from '@angular/router'
import { provideMockStore } from '@ngrx/store/testing'
import { EpicAuthHasRolePipe, EpicAuthService } from 'epic-ui/common/auth'
import { EpicContentErrorMessagePipe } from 'epic-ui/common/components'
import { EpicWpProjectAdminUpdateDialogService, EpicWpProjectsSelectors } from 'epic-ui/shared/wp'
import { of } from 'rxjs'
import { EpicWpProject, SvtUserRole } from 'svt-ts-types'

import { EpicAdminWpProjectsListPageComponent } from './epic-admin-wp-projects-list-page.component'


const PROJECT = { id: 3, name: 'Project #3', alignmentDie: '1.1' } as EpicWpProject

/** The list of the page without its grid: the inputs the page binds, and the outputs it listens to. */
@Component({ selector: 'epic-wp-projects-list', template: '' })
class EpicWpProjectsListStubComponent {

    readonly entitiesList = input<EpicWpProject[]>([])
    readonly canEdit = input(false)
    readonly edit$ = output<EpicWpProject>()
    readonly clone$ = output<EpicWpProject>()
    readonly details$ = output<EpicWpProject>()

}

describe('EpicAdminWpProjectsListPageComponent', () => {

    /** The page as a user of the role sees it (`null`: nobody logged in), with the list stub and the dialog service. */
    function render(role: SvtUserRole | null) {
        const dialogService = { openDialog: vi.fn() }
        TestBed.configureTestingModule({
            providers: [
                provideRouter([]),
                provideMockStore({
                    selectors: [
                        { selector: EpicWpProjectsSelectors.selectFetchAllProcessing, value: { processing: false, processingError: null } },
                        { selector: EpicWpProjectsSelectors.selectAllEntitiesList, value: [PROJECT] },
                    ],
                }),
                { provide: EpicAuthService, useValue: { user$: of(role ? { id: 2, login: 'expert', name: 'Expert', role } : null) } },
                { provide: EpicWpProjectAdminUpdateDialogService, useValue: dialogService },
            ],
        })
        // the template of the page with the real pipes; its layout, icons and buttons are not under test
        TestBed.overrideComponent(EpicAdminWpProjectsListPageComponent, {
            set: {
                imports: [EpicWpProjectsListStubComponent, EpicAuthHasRolePipe, EpicContentErrorMessagePipe],
                schemas: [NO_ERRORS_SCHEMA],
            },
        })
        const fixture = TestBed.createComponent(EpicAdminWpProjectsListPageComponent)
        fixture.detectChanges()
        const list = fixture.debugElement.query(By.directive(EpicWpProjectsListStubComponent))
            .componentInstance as EpicWpProjectsListStubComponent
        return { list, dialogService }
    }

    it('lets an Expert and the roles above edit: canEdit of the list, through epicHasRole', () => {
        for (const role of [SvtUserRole.Expert, SvtUserRole.Developer, SvtUserRole.Admin]) {
            TestBed.resetTestingModule()
            expect(render(role).list.canEdit(), role).toBe(true)
        }
    })

    it('does not let a User edit, nor a page without a user', () => {
        expect(render(SvtUserRole.User).list.canEdit()).toBe(false)
        TestBed.resetTestingModule()
        expect(render(null).list.canEdit()).toBe(false)
    })

    it('opens the dialog to edit the row for Edit, to clone it for Clone, and its details for Details', () => {
        const { list, dialogService } = render(SvtUserRole.Expert)

        list.edit$.emit(PROJECT)
        list.clone$.emit(PROJECT)
        list.details$.emit(PROJECT)

        expect(dialogService.openDialog.mock.calls).toEqual([
            [3, { isEdit: true }],
            [3, { isClone: true }],
            [3],
        ])
        expect(list.entitiesList()).toEqual([PROJECT])
    })

})
