// @vitest-environment node
import { HttpStatus } from '@nestjs/common'
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA, SSE_METADATA } from '@nestjs/common/constants'
import { RequestMethod } from '@nestjs/common/enums'
import { Response } from 'express'
import { EpicWpAgentExecuteCommandResponse, EpicWpAgentFunction, EpicWpAgentFunctionResponse } from 'svt-ts-types'

import { EpicAuthMetadata } from '../../auth'
import { EpicWpAgentService } from '../services'

import { EpicWpAgentMachinesController } from './epic-wp-agent-machines.controller'


describe('EpicWpAgentMachinesController', () => {

    /** The handlers of the controller, in the order of the class, as the decorators see them. */
    const handlers = Object.getOwnPropertyNames(EpicWpAgentMachinesController.prototype)
        .filter((name) => name !== 'constructor')
        .map((name) => Object.getOwnPropertyDescriptor(EpicWpAgentMachinesController.prototype, name).value as object)

    function controllerAnswering(answer: EpicWpAgentExecuteCommandResponse): EpicWpAgentMachinesController {
        return new EpicWpAgentMachinesController({ executeCommand: () => Promise.resolve(answer) } as unknown as EpicWpAgentService)
    }

    it('answers POST commands 202 when the command is still pending', async () => {
        const status = vi.fn()

        const answer = await controllerAnswering({ requestId: 'r-1', pending: true })
            .executeCommand('CERN WP', { command: '_Wait' }, { status } as unknown as Response)

        expect(status).toHaveBeenCalledWith(202)
        expect(answer).toEqual({ requestId: 'r-1', pending: true })
    })

    it('leaves POST commands at its 200 when the agent replied in time', async () => {
        const status = vi.fn()
        const done = { requestId: 'r-1', pending: false as const, command: 'ShowStatus', result: {}, warnings: [] }

        const response = { status } as unknown as Response

        const answer = await controllerAnswering(done).executeCommand('CERN WP', { command: 'ShowStatus' }, response)

        expect(answer).toBe(done)
        expect(status).not.toHaveBeenCalled()
    })

    describe('a route of a function (#463)', () => {

        function controllerRunning(answer: EpicWpAgentFunctionResponse, calls: unknown[][]): EpicWpAgentMachinesController {
            const service = {
                runFunction: (...args: unknown[]) => {
                    calls.push(args)
                    return Promise.resolve(answer)
                },
            }
            return new EpicWpAgentMachinesController(service as unknown as EpicWpAgentService)
        }

        it('sends each function by its name with the body, and answers 202 while it is pending', async () => {
            const calls: unknown[][] = []
            const status = vi.fn()
            const response = { status } as unknown as Response
            const controller = controllerRunning({ requestId: 'r-1', pending: true }, calls)

            await controller.connect('CERN WP', { force: true }, response)
            await controller.disconnect('CERN WP', {}, response)
            await controller.moveChuckToSeparation('CERN WP', {}, response)
            await controller.moveChuckToOffAxis('CERN WP', {}, response)
            await controller.moveChuckToSafePosition('CERN WP', { requestId: 'r-1' }, response)
            await controller.alignLoadedWafer('CERN WP', { wpProjectId: 2 }, response)
            await controller.moveChuckToProbingArea('CERN WP', {}, response)
            await controller.moveToDie('CERN WP', { col: -1, row: 1 }, response)
            const answer = await controller.contact('CERN WP', {}, response)

            expect(calls).toEqual([
                ['CERN WP', EpicWpAgentFunction.Connect, { force: true }],
                ['CERN WP', EpicWpAgentFunction.Disconnect, {}],
                ['CERN WP', EpicWpAgentFunction.MoveChuckToSeparation, {}],
                ['CERN WP', EpicWpAgentFunction.MoveChuckToOffAxis, {}],
                ['CERN WP', EpicWpAgentFunction.MoveChuckToSafePosition, { requestId: 'r-1' }],
                ['CERN WP', EpicWpAgentFunction.AlignLoadedWafer, { wpProjectId: 2 }],
                ['CERN WP', EpicWpAgentFunction.MoveChuckToProbingArea, {}],
                ['CERN WP', EpicWpAgentFunction.MoveToDie, { col: -1, row: 1 }],
                ['CERN WP', EpicWpAgentFunction.Contact, {}],
            ])
            expect(status.mock.calls).toEqual(Array.from({ length: 9 }, () => [202]))
            expect(answer).toEqual({ requestId: 'r-1', pending: true })
        })

        it('leaves its 200 when the agent replied in time', async () => {
            const status = vi.fn()
            const done = { requestId: 'r-1', pending: false as const, result: { message: 'done' }, warnings: [] }

            const answer = await controllerRunning(done, []).contact('CERN WP', {}, { status } as unknown as Response)

            expect(answer).toBe(done)
            expect(status).not.toHaveBeenCalled()
        })

    })

    it('serves the routes of the ticket under /wp-agent/machines/:wpMachineName, the POSTs with 200, events as SSE', () => {
        const routes = handlers.map((handler) => [
            RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod],
            Reflect.getMetadata(PATH_METADATA, handler) as string,
            Reflect.getMetadata(HTTP_CODE_METADATA, handler) as number | undefined,
            Reflect.getMetadata(SSE_METADATA, handler) as boolean | undefined,
        ])

        expect(Reflect.getMetadata(PATH_METADATA, EpicWpAgentMachinesController)).toBe('/wp-agent/machines/:wpMachineName')
        expect(routes).toEqual([
            ['GET', 'state', undefined, undefined],
            ['GET', 'events', undefined, true],
            ['GET', 'commands', undefined, undefined],
            ['POST', 'commands', HttpStatus.OK, undefined],
            ['POST', 'functions/connect', HttpStatus.OK, undefined],
            ['POST', 'functions/disconnect', HttpStatus.OK, undefined],
            ['POST', 'functions/move-chuck-to-separation', HttpStatus.OK, undefined],
            ['POST', 'functions/move-chuck-to-off-axis', HttpStatus.OK, undefined],
            ['POST', 'functions/move-chuck-to-safe-position', HttpStatus.OK, undefined],
            ['POST', 'functions/align-loaded-wafer', HttpStatus.OK, undefined],
            ['POST', 'functions/move-chuck-to-probing-area', HttpStatus.OK, undefined],
            ['POST', 'functions/move-to-die', HttpStatus.OK, undefined],
            ['POST', 'functions/contact', HttpStatus.OK, undefined],
            ['POST', 'session', HttpStatus.OK, undefined],
            ['DELETE', 'session', undefined, undefined],
            ['PUT', 'loaded-wafer', undefined, undefined],
            ['PUT', 'installed-probe-card', undefined, undefined],
        ])
    })

    it('marks no route public and puts no role rule on any: the agent checks the role', () => {
        for (const target of [EpicWpAgentMachinesController, ...handlers]) {
            expect(Reflect.getMetadata(EpicAuthMetadata.PUBLIC, target)).toBeUndefined()
            expect(Reflect.getMetadata(EpicAuthMetadata.MINIMUM_ROLE, target)).toBeUndefined()
        }
    })

})
