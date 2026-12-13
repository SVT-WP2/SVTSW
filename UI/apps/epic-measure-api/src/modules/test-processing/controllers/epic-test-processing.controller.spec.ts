// @vitest-environment node
import { HttpStatus } from '@nestjs/common'
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA, SSE_METADATA } from '@nestjs/common/constants'
import { RequestMethod } from '@nestjs/common/enums'
import { of } from 'rxjs'

import { EpicAuthMetadata } from '../../auth'
import { EpicTestProcessingIdPipe } from '../models'
import { EpicTestProcessingService } from '../services'

import { EpicTestProcessingController } from './epic-test-processing.controller'


describe('EpicTestProcessingController', () => {

    /** The names of the handlers of the controller, in the order of the class. */
    const names = Object.getOwnPropertyNames(EpicTestProcessingController.prototype).filter((name) => name !== 'constructor')
    const handlerOf = (name: string) => Object.getOwnPropertyDescriptor(EpicTestProcessingController.prototype, name).value as object
    const handlers = names.map(handlerOf)

    it('serves the routes of the ticket under /test-processing, the POSTs with 200, events as SSE', () => {
        const routes = handlers.map((handler) => [
            RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod],
            Reflect.getMetadata(PATH_METADATA, handler) as string,
            Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number | undefined,
            Reflect.getMetadata(SSE_METADATA, handler) as boolean | undefined,
        ])

        expect(Reflect.getMetadata(PATH_METADATA, EpicTestProcessingController)).toBe('/test-processing')
        expect(routes).toEqual([
            ['GET', 'setups', undefined, undefined],
            ['GET', 'setups/:testSetupId/state', undefined, undefined],
            ['GET', 'events', undefined, true],
            ['POST', 'tests/:testId/start', HttpStatus.OK, undefined],
            ['POST', 'tests/:testId/abort', HttpStatus.OK, undefined],
        ])
    })

    it('checks every id of a path with EpicTestProcessingIdPipe', () => {
        type RouteArgs = Record<string, { data: string; pipes: unknown[] }>
        const argsOf = (name: string) => Reflect.getMetadata(ROUTE_ARGS_METADATA, EpicTestProcessingController, name) as RouteArgs
        const params = (name: string) => Object.values(argsOf(name)).map((param) => [param.data, param.pipes])

        expect(params('getState')).toEqual([['testSetupId', [EpicTestProcessingIdPipe]]])
        expect(params('start')).toEqual([['testId', [EpicTestProcessingIdPipe]]])
        expect(params('abort')).toEqual([['testId', [EpicTestProcessingIdPipe]]])
    })

    it('marks no route public and puts no role rule on any: the agent checks the user and the role', () => {
        for (const target of [EpicTestProcessingController, ...handlers]) {
            expect(Reflect.getMetadata(EpicAuthMetadata.PUBLIC, target)).toBeUndefined()
            expect(Reflect.getMetadata(EpicAuthMetadata.MINIMUM_ROLE, target)).toBeUndefined()
        }
    })

    it('hands each route to the service', async () => {
        const calls: unknown[][] = []
        const record = (name: string, answer: unknown) => (...args: unknown[]) => {
            calls.push([name, ...args])
            return answer
        }
        const service = {
            setups: record('setups', []),
            getState: record('getState', Promise.resolve({ testSetupId: 3 })),
            events: record('events', of()),
            start: record('start', Promise.resolve({ testId: 4 })),
            abort: record('abort', Promise.resolve({ testId: 4 })),
        }
        const controller = new EpicTestProcessingController(service as unknown as EpicTestProcessingService)

        expect(controller.getSetups()).toEqual([])
        expect(await controller.getState(3)).toEqual({ testSetupId: 3 })
        controller.events()
        expect(await controller.start(4)).toEqual({ testId: 4 })
        expect(await controller.abort(4)).toEqual({ testId: 4 })

        expect(calls).toEqual([['setups'], ['getState', 3], ['events'], ['start', 4], ['abort', 4]])
    })

})
