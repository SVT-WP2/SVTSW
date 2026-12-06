// @vitest-environment node
import { HttpStatus } from '@nestjs/common'
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA, SSE_METADATA } from '@nestjs/common/constants'
import { RequestMethod } from '@nestjs/common/enums'
import { Response } from 'express'
import { EpicWpAgentExecuteCommandResponse } from 'svt-ts-types'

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
        const done = { requestId: 'r-1', pending: false as const, command: 'Initialize', result: {}, warnings: [] }

        const response = { status } as unknown as Response

        const answer = await controllerAnswering(done).executeCommand('CERN WP', { command: 'Initialize' }, response)

        expect(answer).toBe(done)
        expect(status).not.toHaveBeenCalled()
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
