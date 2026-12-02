// @vitest-environment node
import { EpicAuthLoginAttempt, EpicAuthLoginThrottleService } from './epic-auth-login-throttle.service'


describe('EpicAuthLoginThrottleService', () => {

    let throttle: EpicAuthLoginThrottleService

    beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-11-26T12:00:00Z'))
        throttle = new EpicAuthLoginThrottleService()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    /** A slot, or the test fails. */
    function start(login: string): EpicAuthLoginAttempt {
        const admission = throttle.start(login)
        if (!('attempt' in admission)) {
            throw new Error(`no slot for ${login}: ${JSON.stringify(admission)}`)
        }
        return admission.attempt
    }

    /** `times` failed log-ins, one after another. */
    function fail(login: string, times: number): void {
        for (let index = 0; index < times; index++) {
            const attempt = start(login)
            attempt.fail()
            attempt.release()
        }
    }

    const retryAfterMs = (login: string) => {
        const admission = throttle.start(login)
        return 'retryAfterMs' in admission ? admission.retryAfterMs : 0
    }

    describe('the lock', () => {

        it('locks a login for 60 s after the fifth failure within 5 minutes', () => {
            fail('jane.doe', 4)
            expect(throttle.lockRemainingMs('jane.doe')).toBe(0)

            fail('jane.doe', 1)
            expect(throttle.lockRemainingMs('jane.doe')).toBe(60_000)
            expect(retryAfterMs('jane.doe')).toBe(60_000)

            vi.advanceTimersByTime(59_999)
            expect(throttle.lockRemainingMs('jane.doe')).toBe(1)
            vi.advanceTimersByTime(1)
            expect(throttle.lockRemainingMs('jane.doe')).toBe(0)
        })

        it('starts from zero after the lock', () => {
            fail('jane.doe', 5)
            vi.advanceTimersByTime(60_000)

            fail('jane.doe', 4)

            expect(throttle.lockRemainingMs('jane.doe')).toBe(0)
        })

        it('counts only the failures of the last 5 minutes', () => {
            fail('jane.doe', 4)
            vi.advanceTimersByTime(5 * 60_000)

            fail('jane.doe', 1)

            expect(throttle.lockRemainingMs('jane.doe')).toBe(0)
        })

        it('counts a login in any case and with spaces as one login, and keeps logins apart', () => {
            fail('Jane.Doe', 2)
            fail(' jane.doe ', 2)
            fail('john', 4)
            fail('JANE.DOE', 1)

            expect(throttle.lockRemainingMs('jane.doe')).toBe(60_000)
            expect(throttle.lockRemainingMs('john')).toBe(0)
        })

        it('is cleared by a successful log-in', () => {
            fail('jane.doe', 4)
            const success = start('Jane.Doe')
            success.succeed()
            success.release()

            fail('jane.doe', 4)

            expect(throttle.lockRemainingMs('jane.doe')).toBe(0)
        })

    })

    describe('the slots of running attempts', () => {

        it('lets the failures and the running attempts together reach five at most: the rest get 429 at once', () => {
            fail('jane.doe', 2)
            const running = [start('jane.doe'), start('jane.doe'), start('jane.doe')]

            const refused = throttle.start('JANE.DOE')

            expect(refused).toEqual({ retryAfterMs: EpicAuthLoginThrottleService.BUSY_RETRY_AFTER_MS })
            expect(throttle.lockRemainingMs('jane.doe')).toBe(0)
            running.forEach((attempt) => attempt.release())
        })

        it('gives every slot of 30 attempts started together to the first five only', () => {
            const admissions = Array.from({ length: 30 }, () => throttle.start('jane.doe'))

            expect(admissions.filter((admission) => 'attempt' in admission)).toHaveLength(5)
            expect(admissions.slice(5).every((admission) => 'retryAfterMs' in admission)).toBe(true)
        })

        it('turns a running attempt that fails into a counted failure, and the fifth locks', () => {
            const running = Array.from({ length: 5 }, () => start('jane.doe'))

            running.forEach((attempt) => {
                attempt.fail()
                attempt.release()
            })

            expect(throttle.lockRemainingMs('jane.doe')).toBe(60_000)
        })

        it('gives the slot of an attempt without an answer back, and counts nothing', () => {
            fail('jane.doe', 4)
            const lost = start('jane.doe')
            expect('retryAfterMs' in throttle.start('jane.doe')).toBe(true)

            lost.release()

            expect('attempt' in throttle.start('jane.doe')).toBe(true)
            expect(throttle.lockRemainingMs('jane.doe')).toBe(0)
        })

        it('acts once per attempt: a second end or a second release changes nothing', () => {
            const attempt = start('jane.doe')
            attempt.fail()
            attempt.fail()
            attempt.release()
            attempt.release()

            fail('jane.doe', 3)
            expect(throttle.lockRemainingMs('jane.doe')).toBe(0)
            fail('jane.doe', 1)
            expect(throttle.lockRemainingMs('jane.doe')).toBe(60_000)
        })

        it('clears the failures at a success while other attempts of the login still run, and keeps those counted', () => {
            fail('jane.doe', 3)
            const success = start('jane.doe')
            const stillRunning = start('jane.doe')

            success.succeed()
            success.release()

            // No failures now, one attempt running: four more slots, then 429.
            const more = Array.from({ length: 4 }, () => start('jane.doe'))
            expect('retryAfterMs' in throttle.start('jane.doe')).toBe(true)
            stillRunning.release()
            more.forEach((attempt) => attempt.release())
            expect('attempt' in throttle.start('jane.doe')).toBe(true)
        })

    })

    describe('the attempts that run at the same time over every login', () => {

        const MAX_RUNNING = EpicAuthLoginThrottleService.MAX_RUNNING
        const busy = { retryAfterMs: EpicAuthLoginThrottleService.BUSY_RETRY_AFTER_MS }
        const logins = () => (throttle as unknown as { logins: Map<string, unknown> }).logins

        /** One running attempt for each of `count` different logins. */
        const startMany = (count: number) => Array.from({ length: count }, (_, index) => start(`login-${index}`))

        /** Every slot is free: MAX_RUNNING new attempts run, and the next one gets 429. */
        function expectEverySlotFree(): void {
            const running = Array.from({ length: MAX_RUNNING }, (_, index) => start(`free-${index}`))
            expect(throttle.start('one.more')).toEqual(busy)
            running.forEach((attempt) => attempt.release())
        }

        it('lets MAX_RUNNING attempts of different logins run; the next login gets 429 at once, and no state is kept for it', () => {
            const running = startMany(MAX_RUNNING)

            expect(throttle.start('jane.doe')).toEqual(busy)
            expect(logins().has('jane.doe')).toBe(false)
            expect(logins().size).toBe(MAX_RUNNING)
            running.forEach((attempt) => attempt.release())
            expectEverySlotFree()
        })

        it.each([
            ['fail()', (attempt: EpicAuthLoginAttempt) => attempt.fail()],
            ['succeed()', (attempt: EpicAuthLoginAttempt) => attempt.succeed()],
            ['release() alone', (attempt: EpicAuthLoginAttempt) => attempt.release()],
        ])('gives the slot back at %s, once: a second call changes nothing', (_, end) => {
            const [first, ...others] = startMany(MAX_RUNNING)

            end(first)
            const next = start('jane.doe')
            expect(throttle.start('john.roe')).toEqual(busy)

            end(first)
            first.release()
            expect(throttle.start('john.roe')).toEqual(busy)

            next.release()
            others.forEach((attempt) => attempt.release())
            expectEverySlotFree()
        })

        it('keeps the slot of an attempt in flight over clearAll, and takes it back once at its end', () => {
            const inFlight = start('jane.doe')
            const others = startMany(MAX_RUNNING - 1)

            throttle.clearAll()
            expect(throttle.start('john.roe')).toEqual(busy)

            inFlight.fail()
            inFlight.release()
            inFlight.release()
            const next = start('john.roe')
            expect(throttle.start('mary.major')).toEqual(busy)

            next.release()
            others.forEach((attempt) => attempt.release())
            expectEverySlotFree()
        })

        it('answers the lock time of a locked login, not the busy time, when every slot is taken', () => {
            fail('jane.doe', EpicAuthLoginThrottleService.MAX_FAILURES)
            vi.advanceTimersByTime(1_000)
            const running = startMany(MAX_RUNNING)

            expect(throttle.start('jane.doe')).toEqual({ retryAfterMs: 59_000 })
            running.forEach((attempt) => attempt.release())
        })

    })

    describe('the memory bound', () => {

        it('keeps at most MAX_LOGINS logins, and drops the oldest first', () => {
            fail('jane.doe', 5)
            for (let index = 0; index <= EpicAuthLoginThrottleService.MAX_LOGINS; index++) {
                fail(`login-${index}`, 1)
            }

            expect(throttle.lockRemainingMs('jane.doe')).toBe(0)
            expect((throttle as unknown as { logins: Map<string, unknown> }).logins.size).toBe(EpicAuthLoginThrottleService.MAX_LOGINS)
        })

        it('keeps a login with a running attempt when the map goes over MAX_LOGINS: it drops the others, the oldest first', () => {
            const running = start('jane.doe')
            for (let index = 0; index <= EpicAuthLoginThrottleService.MAX_LOGINS; index++) {
                fail(`login-${index}`, 1)
            }
            const logins = (throttle as unknown as { logins: Map<string, { running: number }> }).logins

            // MAX_LOGINS + 2 logins in all: the two oldest without a running attempt are gone.
            expect(logins.size).toBe(EpicAuthLoginThrottleService.MAX_LOGINS)
            expect(logins.get('jane.doe')?.running).toBe(1)
            expect(logins.has('login-0')).toBe(false)
            expect(logins.has('login-1')).toBe(false)
            expect(logins.has('login-2')).toBe(true)
            expect(logins.has(`login-${EpicAuthLoginThrottleService.MAX_LOGINS}`)).toBe(true)
            running.release()
        })

        it('lets an attempt end after clearAll without an error', () => {
            const running = start('jane.doe')
            throttle.clearAll()

            expect(() => {
                running.succeed()
                running.release()
            }).not.toThrow()
            expect('attempt' in throttle.start('jane.doe')).toBe(true)
        })

    })

})
