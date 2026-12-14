import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'

import { EpicSvtTestsApiClient } from './epic-svt-tests.api-client'


describe('EpicSvtTestsApiClient', () => {

    let client: EpicSvtTestsApiClient
    let http: HttpTestingController

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] })
        client = TestBed.inject(EpicSvtTestsApiClient)
        http = TestBed.inject(HttpTestingController)
    })

    afterEach(() => {
        http.verify()
    })

    it('fetchQueue: GET /api/svt-tests/queue with the setup and the pager, and gives the page as it came', () => {
        const page = { items: [], totalCount: 0 }
        let received: unknown = null
        client.fetchQueue(2, { limit: 50, offset: 0 }).subscribe((value) => received = value)

        const request = http.expectOne((item) => item.url === '/api/svt-tests/queue')
        expect(request.request.method).toBe('GET')
        expect(request.request.params.getAll('testSetupIds')).toEqual(['2'])
        expect(request.request.params.get('limit')).toBe('50')
        expect(request.request.params.get('offset')).toBe('0')
        request.flush(page)

        expect(received).toEqual(page)
    })

    it('fetchQueue: the default pager of the clients without one', () => {
        client.fetchQueue(1).subscribe()

        const request = http.expectOne((item) => item.url === '/api/svt-tests/queue')
        expect(request.request.params.get('limit')).toBe('1000')
        request.flush({ items: [], totalCount: 0 })
    })

})
