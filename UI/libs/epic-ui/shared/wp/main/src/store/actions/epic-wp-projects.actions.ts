import { createAction, props } from '@ngrx/store'
import { EpicWpProject, EpicWpProjectCreateRequest, EpicWpProjectUpdateRequest } from 'svt-ts-types'


export namespace EpicWpProjectsActions {

    export enum ActionType {
        fetchAllRequest = '[WpProject] fetchAllRequest',
        fetchAllSuccess = '[WpProject] fetchAllSuccess',
        fetchAllError = '[WpProject] fetchAllError',
        createRequest = '[WpProject] createRequest',
        createSuccess = '[WpProject] createSuccess',
        createError = '[WpProject] createError',
        updateRequest = '[WpProject] updateRequest',
        updateSuccess = '[WpProject] updateSuccess',
        updateError = '[WpProject] updateError',
    }

    export const fetchAllRequestAction = createAction(
        ActionType.fetchAllRequest,
        props<{ force?: boolean }>(),
    )

    export const fetchAllSuccessAction = createAction(
        ActionType.fetchAllSuccess,
        props<{ entities: EpicWpProject[] }>(),
    )

    export const fetchAllErrorAction = createAction(
        ActionType.fetchAllError,
        props<{ error: Error }>(),
    )

    export const createRequestAction = createAction(
        ActionType.createRequest,
        props<{ create: EpicWpProjectCreateRequest }>(),
    )

    export const createSuccessAction = createAction(
        ActionType.createSuccess,
        props<{ entity: EpicWpProject }>(),
    )

    export const createErrorAction = createAction(
        ActionType.createError,
        props<{ error: Error }>(),
    )

    /** `PUT /wp-projects/:id`: every value but the machine and the wafer type (an `Expert` and above). */
    export const updateRequestAction = createAction(
        ActionType.updateRequest,
        props<{ id: number; update: EpicWpProjectUpdateRequest }>(),
    )

    /** The project as the DB agent stored it: it replaces the row of the list. */
    export const updateSuccessAction = createAction(
        ActionType.updateSuccess,
        props<{ entity: EpicWpProject }>(),
    )

    export const updateErrorAction = createAction(
        ActionType.updateError,
        props<{ error: Error }>(),
    )

}
