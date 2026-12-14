// @vitest-environment node
import { Logger } from '@nestjs/common'
import { Mock, MockInstance } from 'vitest'

import { SvtSupervisorInstanceService, SvtSupervisorRelease } from './svt-supervisor-instance.service'


describe('SvtSupervisorInstanceService', () => {

    let instance: SvtSupervisorInstanceService
    let log: MockInstance<Logger['log']>
    let warn: MockInstance<Logger['warn']>

    beforeEach(() => {
        vi.useFakeTimers()
        instance = new SvtSupervisorInstanceService()
        warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    })

    afterEach(() => {
        instance.onApplicationShutdown()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    const lines = (spy: MockInstance<Logger['log']> | MockInstance<Logger['warn']>) => spy.mock.calls.map(([line]) => String(line))

    it('starts joining, and is active only while it holds a partition', () => {
        expect(instance.role).toBe('joining')
        instance.assigned([0])
        expect(instance.isActive).toBe(true)
        expect(lines(log)).toContain('This instance is the Supervisor now')
        instance.assigned([])
        expect(instance.role).toBe('standby')
        instance.left()
        expect(instance.role).toBe('joining')
    })

    it('says once a minute that another Supervisor instance is active, while standby, as a normal line', () => {
        instance.assigned([])
        vi.advanceTimersByTime(125_000)

        const standby = lines(log).filter((line) => line.startsWith('Another'))
        expect(standby).toEqual([
            'Another Supervisor instance is active: this one waits',
            'Another Supervisor instance is active: this one waits',
            'Another Supervisor instance is active: this one waits',
        ])
        expect(lines(warn).filter((line) => line.startsWith('Another'))).toEqual([])

        instance.assigned([0])
        vi.advanceTimersByTime(120_000)
        expect(lines(log).filter((line) => line.startsWith('Another'))).toHaveLength(3)
    })

    it('tells its listeners when it becomes active (and whether for the first time) and when it gives its work up', () => {
        const active = vi.fn()
        const release = vi.fn()
        instance.onActive(active)
        instance.onRelease(release)

        instance.assigned([0])
        instance.assigned([0])
        instance.left()
        instance.assigned([])
        instance.assigned([0])

        expect(active.mock.calls).toEqual([[{ first: true }], [{ first: false }]])
        expect(release.mock.calls).toEqual([['standby']])
    })

    describe('keeping the work across a restart of the consumer (the owner, 2026-12-01)', () => {

        let release: Mock<(why: SvtSupervisorRelease) => void>

        beforeEach(() => {
            release = vi.fn()
            instance.onRelease(release)
            instance.assigned([0])
        })

        it('keeps the work while joining, and gives nothing up when it is active again within 30 s', () => {
            instance.left()
            expect(instance.isActive).toBe(false)
            expect(instance.keepsWork).toBe(true)

            vi.advanceTimersByTime(29_000)
            instance.assigned([0])
            vi.advanceTimersByTime(60_000)

            expect(instance.keepsWork).toBe(true)
            expect(release).not.toHaveBeenCalled()
        })

        it('gives the work up once when it is not active again within 30 s', () => {
            instance.left()
            vi.advanceTimersByTime(29_999)
            expect(release).not.toHaveBeenCalled()

            vi.advanceTimersByTime(1)
            expect(release.mock.calls).toEqual([['not active again']])
            expect(instance.keepsWork).toBe(false)

            vi.advanceTimersByTime(60_000)
            instance.assigned([])
            expect(release).toHaveBeenCalledTimes(1)
            expect(lines(warn)).toContain('This instance gives its work as the Supervisor up (not active again within 30 s)')
        })

        it('gives the work up at once when it becomes standby, also while joining', () => {
            instance.assigned([])
            expect(release.mock.calls).toEqual([['standby']])

            instance.assigned([0])
            instance.left()
            instance.assigned([])
            expect(release.mock.calls).toEqual([['standby'], ['standby']])
            vi.advanceTimersByTime(60_000)
            expect(release).toHaveBeenCalledTimes(2)
        })

        it('gives the work up at once at the stop', () => {
            instance.stop()
            expect(release.mock.calls).toEqual([['stop']])
            expect(instance.role).toBe('joining')
            vi.advanceTimersByTime(60_000)
            expect(release).toHaveBeenCalledTimes(1)
        })

        it('counts the 30 s from the last loss: a second loss after a return starts them again', () => {
            instance.left()
            vi.advanceTimersByTime(10_000)
            instance.assigned([0])
            vi.advanceTimersByTime(10_000)
            instance.left()

            // 30 s after the first loss: the work is still kept.
            vi.advanceTimersByTime(29_999)
            expect(release).not.toHaveBeenCalled()
            expect(instance.keepsWork).toBe(true)
            vi.advanceTimersByTime(1)
            expect(release.mock.calls).toEqual([['not active again']])
        })

        it('does not start the 30 s again while it is still joining (a crash and then the stop event of one consumer)', () => {
            instance.left()
            vi.advanceTimersByTime(20_000)
            instance.left()
            vi.advanceTimersByTime(10_000)
            expect(release.mock.calls).toEqual([['not active again']])
        })

        it('gives nothing up after its shutdown: the timer of the 30 s is cleared', () => {
            instance.left()
            instance.onApplicationShutdown()
            vi.advanceTimersByTime(60_000)
            expect(release).not.toHaveBeenCalled()
        })

        it('has given nothing up before it was ever active', () => {
            const fresh = new SvtSupervisorInstanceService()
            const freshRelease = vi.fn()
            fresh.onRelease(freshRelease)
            fresh.assigned([])
            fresh.left()
            fresh.stop()
            expect(fresh.keepsWork).toBe(false)
            expect(freshRelease).not.toHaveBeenCalled()
            fresh.onApplicationShutdown()
        })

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
