import { inject, Injectable, Signal, signal } from '@angular/core'
import { EpicTestProcessingApiClient } from 'epic-ui/api'
import { catchError, EMPTY, map } from 'rxjs'

import { EpicSvtTestTypeFamily } from '../models'

import Family = EpicSvtTestTypeFamily


/**
 * The offer of the two fields of the family (#479): the dialogs of a test type are opened by a service, outside the
 * providers of a page, so they do not use the facade of the live state; they read `GET /api/test-processing/setups`
 * once when they open.
 */
@Injectable({ providedIn: 'root' })
export class EpicSvtTestTypeFamilyOfferService {

    // DI
    protected readonly api = inject(EpicTestProcessingApiClient)

    /** The offer of the agents online now: empty until the answer comes, and when it fails or no agent is online. */
    read(): Signal<Family.Offer> {
        const offer = signal<Family.Offer>(Family.EMPTY_OFFER)
        this.api.fetchSetups()
            .pipe(
                map((setups) => Family.offerOf(setups)),
                catchError(() => EMPTY),
            )
            .subscribe((value) => offer.set(value))
        return offer.asReadonly()
    }

}
