import { EPIC_WP_DIE_PATTERN, formatEpicWpDie, isEpicWpDie, parseEpicWpDie } from 'svt-ts-types'


// `Shared/svt-ts-types` has no spec files (its README): the die rule of the contract is tested here, by a consumer.
describe('the die rule of a WP project (svt-ts-types)', () => {

    it('reads the dies of the rule, spaces around the comma and around the text included', () => {
        expect(parseEpicWpDie('-1,1')).toEqual({ col: -1, row: 1 })
        expect(parseEpicWpDie('12, -3')).toEqual({ col: 12, row: -3 })
        expect(parseEpicWpDie(' 0,0 ')).toEqual({ col: 0, row: 0 })
        expect(parseEpicWpDie('  -7  ,  8  ')).toEqual({ col: -7, row: 8 })
        expect(parseEpicWpDie('999999999,-999999999')).toEqual({ col: 999999999, row: -999999999 })
    })

    it('reads no die from another text', () => {
        for (const text of ['1.1', '1;1', '1,', ',1', 'a,b', '', ' ', '1,2,3', '+1,1', '1 1', '1,1a', '1e2,1', '1234567890,1', '1,\t1']) {
            expect(parseEpicWpDie(text), JSON.stringify(text)).toBeNull()
            expect(isEpicWpDie(text), JSON.stringify(text)).toBe(false)
            expect(EPIC_WP_DIE_PATTERN.test(text), JSON.stringify(text)).toBe(false)
        }
        expect(parseEpicWpDie(null)).toBeNull()
        expect(parseEpicWpDie(undefined)).toBeNull()
    })

    it('writes a die as col,row with no spaces, and reads back what it wrote', () => {
        expect(formatEpicWpDie({ col: -1, row: 1 })).toBe('-1,1')
        expect(formatEpicWpDie({ col: 12, row: -3 })).toBe('12,-3')
        expect(formatEpicWpDie({ col: 0, row: 0 })).toBe('0,0')
        for (const text of ['-1,1', '12, -3', ' 0,0 ']) {
            const die = parseEpicWpDie(text)
            expect(parseEpicWpDie(formatEpicWpDie(die))).toEqual(die)
        }
    })

    it('writes the text of a die in its one form: no sign of zero, no leading zeros', () => {
        expect(formatEpicWpDie(parseEpicWpDie('-0, 007'))).toBe('0,7')
        expect(Object.is(parseEpicWpDie('-0,-0').col, 0)).toBe(true)
    })

    it('tests the pattern the same way on every call (no global flag)', () => {
        expect(EPIC_WP_DIE_PATTERN.flags).toBe('')
        expect([EPIC_WP_DIE_PATTERN.test('1,1'), EPIC_WP_DIE_PATTERN.test('1,1')]).toEqual([true, true])
    })

})
