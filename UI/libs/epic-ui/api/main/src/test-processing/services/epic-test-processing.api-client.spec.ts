import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { Observable } from 'rxjs'

import { EpicTestProcessingApiClient } from './epic-test-processing.api-client'


describe('EpicTestProcessingApiClient', () => {

    let client: EpicTestProcessingApiClient
    let http: HttpTestingController

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] })
        client = TestBed.inject(EpicTestProcessingApiClient)
        http = TestBed.inject(HttpTestingController)
    })

    afterEach(() => {
        http.verify()
    })

    type Case = {
        name: string
        call: (api: EpicTestProcessingApiClient) => Observable<unknown>
        method: string
        url: string
        body: unknown
    }

    const cases: Case[] = [
        { name: 'fetchSetups', call: (api) => api.fetchSetups(), method: 'GET', url: '/api/test-processing/setups', body: null },
        {
            name: 'fetchSetupState',
            call: (api) => api.fetchSetupState(7),
            method: 'GET',
            url: '/api/test-processing/setups/7/state',
            body: null,
        },
        { name: 'abortTest', call: (api) => api.abortTest(12), method: 'POST', url: '/api/test-processing/tests/12/abort', body: {} },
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

    it('passes the refusal of the agent on as the HTTP error, with its text', () => {
        let error: { status?: number; error?: { message?: string } } | null = null
        client.abortTest(12).subscribe({ error: (value: unknown) => error = value as typeof error })

        http.expectOne('/api/test-processing/tests/12/abort')
            .flush({ statusCode: 503, message: 'No agent serves test setup 2' }, { status: 503, statusText: 'Service Unavailable' })

        expect(error?.status).toBe(503)
        expect(error?.error?.message).toBe('No agent serves test setup 2')
    })

})
