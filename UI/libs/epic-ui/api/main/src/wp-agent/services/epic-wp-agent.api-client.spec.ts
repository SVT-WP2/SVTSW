import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { Observable } from 'rxjs'
import { EpicWpAgentFunction } from 'svt-ts-types'

import { EpicWpAgentApiClient } from './epic-wp-agent.api-client'


describe('EpicWpAgentApiClient', () => {

    let client: EpicWpAgentApiClient
    let http: HttpTestingController

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] })
        client = TestBed.inject(EpicWpAgentApiClient)
        http = TestBed.inject(HttpTestingController)
    })

    afterEach(() => {
        http.verify()
    })

    type Case = { name: string; call: (client: EpicWpAgentApiClient) => Observable<unknown>; method: string; route: string; body: unknown }

    const cases: Case[] = [
        { name: 'fetchState', call: (api) => api.fetchState('CERN WP'), method: 'GET', route: 'state', body: null },
        { name: 'fetchCommands', call: (api) => api.fetchCommands('CERN WP'), method: 'GET', route: 'commands', body: null },
        {
            name: 'executeCommand',
            call: (api) => api.executeCommand('CERN WP', { command: 'OpenProject', params: { projectName: 'P1' }, requestId: 'r-1' }),
            method: 'POST',
            route: 'commands',
            body: { command: 'OpenProject', params: { projectName: 'P1' }, requestId: 'r-1' },
        },
        {
            name: 'runFunction Connect',
            call: (api) => api.runFunction('CERN WP', EpicWpAgentFunction.Connect, { force: true, requestId: 'r-1' }),
            method: 'POST',
            route: 'functions/connect',
            body: { force: true, requestId: 'r-1' },
        },
        {
            name: 'runFunction MoveChuckToSafePosition',
            call: (api) => api.runFunction('CERN WP', EpicWpAgentFunction.MoveChuckToSafePosition, {}),
            method: 'POST',
            route: 'functions/move-chuck-to-safe-position',
            body: {},
        },
        {
            name: 'runFunction AlignLoadedWafer',
            call: (api) => api.runFunction('CERN WP', EpicWpAgentFunction.AlignLoadedWafer, { wpProjectId: 2, requestId: 'r-2' }),
            method: 'POST',
            route: 'functions/align-loaded-wafer',
            body: { wpProjectId: 2, requestId: 'r-2' },
        },
        {
            name: 'runFunction MoveToDie',
            call: (api) => api.runFunction('CERN WP', EpicWpAgentFunction.MoveToDie, { label: 'A1' }),
            method: 'POST',
            route: 'functions/move-to-die',
            body: { label: 'A1' },
        },
        { name: 'openSession', call: (api) => api.openSession('CERN WP'), method: 'POST', route: 'session', body: {} },
        {
            name: 'openSession with takeOver',
            call: (api) => api.openSession('CERN WP', { process: 'Manual', takeOver: true }),
            method: 'POST',
            route: 'session',
            body: { process: 'Manual', takeOver: true },
        },
        { name: 'closeSession', call: (api) => api.closeSession('CERN WP'), method: 'DELETE', route: 'session', body: null },
        {
            name: 'setLoadedWafer',
            call: (api) => api.setLoadedWafer('CERN WP', { waferId: 24, orientation: 'West' }),
            method: 'PUT',
            route: 'loaded-wafer',
            body: { waferId: 24, orientation: 'West' },
        },
        {
            name: 'setInstalledProbeCard',
            call: (api) => api.setInstalledProbeCard('CERN WP', { probeCardId: null, orientation: null }),
            method: 'PUT',
            route: 'installed-probe-card',
            body: { probeCardId: null, orientation: null },
        },
    ]

    for (const { name, call, method, route, body } of cases) {
        it(`${name}: ${method} /api/wp-agent/machines/<name URL-encoded>/${route}`, () => {
            call(client).subscribe()

            const request = http.expectOne(`/api/wp-agent/machines/CERN%20WP/${route}`)
            expect(request.request.method).toBe(method)
            expect(request.request.body).toEqual(body)
            request.flush({})
        })
    }

    it('encodes a name with characters of a URL', () => {
        client.fetchState('A/B ?#').subscribe()
        http.expectOne('/api/wp-agent/machines/A%2FB%20%3F%23/state').flush({})
    })

})
