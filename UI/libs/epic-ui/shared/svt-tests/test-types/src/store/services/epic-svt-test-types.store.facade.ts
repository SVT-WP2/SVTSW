import { inject, Injectable } from '@angular/core'
import { Actions, ofType } from '@ngrx/effects'
import { Store } from '@ngrx/store'
import { first, merge, Observable, of, switchMap, throwError } from 'rxjs'
import {
    EpicSvtTestType,
    EpicSvtTestTypeConfig,
    EpicSvtTestTypeConfigCreateRequest,
    EpicSvtTestTypeCreateRequest,
    EpicSvtTestTypeUpdateRequest,
} from 'svt-ts-types'

import { EpicSvtTestTypesActions } from '../actions'

import StoreActions = EpicSvtTestTypesActions


@Injectable({ providedIn: 'root' })
export class EpicSvtTestTypesStoreFacade {

    protected readonly store = inject(Store)
    protected readonly actions$ = inject(Actions)

    create(create: EpicSvtTestTypeCreateRequest): Observable<StoreActions.CreateSuccessActionPayload> {

        this.store.dispatch(StoreActions.createRequestAction({ create }))

        const success$ = this.actions$
            .pipe(
                ofType(StoreActions.createSuccessAction),
            )

        const error$ = this.actions$
            .pipe(
                ofType(StoreActions.createErrorAction),
            )

        return merge(success$, error$)
            .pipe(
                first(),
                switchMap((payload) => {
                    if (payload.type === StoreActions.createErrorAction.type) {
                        return throwError(() => payload.error)
                    }
                    return of({
                        testType: payload.testType,
                        testTypeConfig: payload.testTypeConfig,
                    })
                }),
            )

    }

    /** Dispatches `updateRequestAction`; the test type that the BFF answers, or the error of the request. */
    update(id: number, update: EpicSvtTestTypeUpdateRequest): Observable<EpicSvtTestType> {

        this.store.dispatch(StoreActions.updateRequestAction({ id, update }))

        const success$ = this.actions$
            .pipe(
                ofType(StoreActions.updateSuccessAction),
            )

        const error$ = this.actions$
            .pipe(
                ofType(StoreActions.updateErrorAction),
            )

        return merge(success$, error$)
            .pipe(
                first(),
                switchMap((payload) => {
                    if (payload.type === StoreActions.updateErrorAction.type) {
                        return throwError(() => payload.error)
                    }
                    return of(payload.entity)
                }),
            )

    }

    createConfig(create: EpicSvtTestTypeConfigCreateRequest): Observable<EpicSvtTestTypeConfig> {

        this.store.dispatch(StoreActions.createConfigRequestAction({ create }))

        const success$ = this.actions$
            .pipe(
                ofType(StoreActions.createConfigSuccessAction),
            )

        const error$ = this.actions$
            .pipe(
                ofType(StoreActions.createConfigErrorAction),
            )

        return merge(success$, error$)
            .pipe(
                first(),
                switchMap((payload) => {
                    if (payload.type === StoreActions.createConfigErrorAction.type) {
                        return throwError(() => payload.error)
                    }
                    return of(payload.entity)
                }),
            )

    }

}

