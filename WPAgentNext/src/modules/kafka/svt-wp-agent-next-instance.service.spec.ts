// @vitest-environment node
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

import { SvtWpAgentNextConfig } from '../../config'

import { SvtWpAgentNextInstanceService } from './svt-wp-agent-next-instance.service'


const configService = { get: () => 'WPSIM' } as unknown as ConfigService<SvtWpAgentNextConfig, true>

describe('SvtWpAgentNextInstanceService', () => {

    let instance: SvtWpAgentNextInstanceService
    let warn: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
        vi.useFakeTimers()
        instance = new SvtWpAgentNextInstanceService(configService)
        warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    })

    afterEach(() => {
        instance.onApplicationShutdown()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('starts joining, and is active only while it holds a partition', () => {
        expect(instance.role).toBe('joining')
        instance.assigned([0])
        expect(instance.isActive).toBe(true)
        instance.assigned([])
        expect(instance.role).toBe('standby')
        instance.left()
        expect(instance.role).toBe('joining')
    })

    it('says once a minute that another instance serves the machine, while standby', () => {
        instance.assigned([])
        vi.advanceTimersByTime(125_000)

        const lines = warn.mock.calls.map(([line]) => String(line))
        expect(lines).toHaveLength(3)
        expect(lines[0]).toBe(
            'Another agent instance serves WPSIM: this one waits. Two instances with one machine name are a mistake of '
            + 'configuration: stop one of them.',
        )

        instance.assigned([0])
        vi.advanceTimersByTime(120_000)
        expect(warn).toHaveBeenCalledTimes(3)
    })

    it('tells its listeners when it becomes active (and whether for the first time) and when it stops being active', () => {
        const active = vi.fn()
        const inactive = vi.fn()
        instance.onActive(active)
        instance.onInactive(inactive)

        instance.assigned([0])
        instance.assigned([0])
        instance.left()
        instance.assigned([])
        instance.assigned([0])

        expect(active.mock.calls).toEqual([[{ first: true }], [{ first: false }]])
        expect(inactive).toHaveBeenCalledTimes(1)
    })

    it('keeps telling the other listeners when one of them throws', () => {
        const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
        const second = vi.fn()
        instance.onActive(() => {
            throw new Error('listener failed')
        })
        instance.onActive(second)

        instance.assigned([0])

        expect(second).toHaveBeenCalled()
        expect(error).toHaveBeenCalled()
    })

})
