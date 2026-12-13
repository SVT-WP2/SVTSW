import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { Observable } from 'rxjs'

import { EpicSupervisorApiClient } from './epic-supervisor.api-client'


describe('EpicSupervisorApiClient', () => {

    let client: EpicSupervisorApiClient
    let http: HttpTestingController

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] })
        client = TestBed.inject(EpicSupervisorApiClient)
        http = TestBed.inject(HttpTestingController)
    })

    afterEach(() => {
        http.verify()
    })

    type Case = {
        name: string
        call: (api: EpicSupervisorApiClient) => Observable<unknown>
        method: string
        url: string
        body: unknown
    }

    const cases: Case[] = [
        { name: 'fetchState', call: (api) => api.fetchState(), method: 'GET', url: '/api/supervisor/state', body: null },
        {
            name: 'runTests',
            call: (api) => api.runTests([12, 13]),
            method: 'POST',
            url: '/api/supervisor/tests/run',
            body: { testIds: [12, 13] },
        },
        {
            name: 'cancelTests',
            call: (api) => api.cancelTests([12]),
            method: 'POST',
            url: '/api/supervisor/tests/cancel',
            body: { testIds: [12] },
        },
    ]

    it.each(cases)('$name: $method $url', ({ call, method, url, body }) => {
        const answer = { any: 'answer' }
        let received: unknown = null
        call(client).subscribe((value) => received = value)

        const request = http.expectOne(url)
        expect(request.request.method).toBe(method)
        expect(request.request.body).toEqual(body)
        request.flush(answer)

        expect(received).toEqual(answer)
    })

    it('passes a refusal of the whole request on as the HTTP error, with the text of the BFF', () => {
        let error: { status?: number; error?: { message?: string } } | null = null
        client.runTests([12]).subscribe({ error: (value: unknown) => error = value as typeof error })

        http.expectOne('/api/supervisor/tests/run')
            .flush(
                { statusCode: 503, message: 'The Supervisor does not run: tests cannot be queued or cancelled now' },
                { status: 503, statusText: 'Service Unavailable' },
            )

        expect(error?.status).toBe(503)
        expect(error?.error?.message).toBe('The Supervisor does not run: tests cannot be queued or cancelled now')
    })

})
