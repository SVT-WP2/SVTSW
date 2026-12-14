// @vitest-environment node
import { HttpStatus } from '@nestjs/common'
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA, SSE_METADATA } from '@nestjs/common/constants'
import { RequestMethod } from '@nestjs/common/enums'

import { EpicAuthMetadata } from '../../auth'
import { EpicSupervisorTestsBodyPipe } from '../models'
import { EpicSupervisorService } from '../services'

import { EpicSupervisorController } from './epic-supervisor.controller'


describe('EpicSupervisorController', () => {

    /** The names of the handlers of the controller, in the order of the class. */
    const names = Object.getOwnPropertyNames(EpicSupervisorController.prototype).filter((name) => name !== 'constructor')
    const handlerOf = (name: string) => Object.getOwnPropertyDescriptor(EpicSupervisorController.prototype, name).value as object
    const handlers = names.map(handlerOf)

    it('serves the routes of the ticket under /supervisor, the POSTs with 200, and no stream of its own', () => {
        const routes = handlers.map((handler) => [
            RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod],
            Reflect.getMetadata(PATH_METADATA, handler) as string,
            Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number | undefined,
            Reflect.getMetadata(SSE_METADATA, handler) as boolean | undefined,
        ])

        expect(Reflect.getMetadata(PATH_METADATA, EpicSupervisorController)).toBe('/supervisor')
        expect(routes).toEqual([
            ['GET', 'state', undefined, undefined],
            ['POST', 'tests/run', HttpStatus.OK, undefined],
            ['POST', 'tests/cancel', HttpStatus.OK, undefined],
        ])
    })

    /**
     * The body param is typed with the plain type, whose metatype is `Object`: the global `ValidationPipe` leaves it as
     * it came, so that another key reaches this pipe, which refuses it. Vitest emits no `design:paramtypes`; the e2e
     * spec `test-e2e/supervisor` checks it over HTTP (`400 property force should not exist`).
     */
    it('checks the body of run and cancel with EpicSupervisorTestsBodyPipe', () => {
        type RouteArgs = Record<string, { index: number; data: string | undefined; pipes: unknown[] }>
        const argsOf = (name: string) => Reflect.getMetadata(ROUTE_ARGS_METADATA, EpicSupervisorController, name) as RouteArgs

        for (const name of ['run', 'cancel']) {
            expect(Object.values(argsOf(name)).map((arg) => [arg.index, arg.data, arg.pipes]))
                .toEqual([[0, undefined, [EpicSupervisorTestsBodyPipe]]])
        }
        expect(argsOf('getState')).toBeUndefined()
    })

    it('marks no route public and puts no role rule on any: the Supervisor checks the user and the role', () => {
        for (const target of [EpicSupervisorController, ...handlers]) {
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
            getState: record('getState', Promise.resolve({ online: false })),
            run: record('run', Promise.resolve({ items: [] })),
            cancel: record('cancel', Promise.resolve({ items: [] })),
        }
        const controller = new EpicSupervisorController(service as unknown as EpicSupervisorService)

        expect(await controller.getState()).toEqual({ online: false })
        expect(await controller.run({ testIds: [4, 5] })).toEqual({ items: [] })
        expect(await controller.cancel({ testIds: [6] })).toEqual({ items: [] })

        expect(calls).toEqual([['getState'], ['run', [4, 5]], ['cancel', [6]]])
    })

})
