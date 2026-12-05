// @vitest-environment node
import { SvtWpAgentNextLineSplitter } from './svt-wp-agent-next-line-splitter'


function splitter(): { lines: string[]; split: SvtWpAgentNextLineSplitter } {
    const lines: string[] = []
    return { lines, split: new SvtWpAgentNextLineSplitter((line) => lines.push(line)) }
}

describe('SvtWpAgentNextLineSplitter', () => {

    it('splits at \\n, drops a trailing \\r, and skips empty and blank lines', () => {
        const { lines, split } = splitter()

        split.push(Buffer.from('one\r\n\ntwo\n  \r\nthree\n'))

        expect(lines).toEqual(['one', 'two', 'three'])
    })

    it('keeps a line that a chunk cuts until its end comes', () => {
        const { lines, split } = splitter()

        split.push(Buffer.from('{"a": '))
        expect(lines).toEqual([])
        split.push(Buffer.from('1}\n{"b"'))
        split.push(Buffer.from(': 2}\n'))

        expect(lines).toEqual(['{"a": 1}', '{"b": 2}'])
    })

    it('decodes whole lines only: a character of several bytes cut between two chunks stays whole', () => {
        const { lines, split } = splitter()
        const bytes = Buffer.from('Grüße ✅\n')
        const cut = bytes.indexOf(Buffer.from('✅')) + 1

        split.push(bytes.subarray(0, cut))
        split.push(bytes.subarray(cut))

        expect(lines).toEqual(['Grüße ✅'])
    })

    it('takes a long line in many chunks, and the lines around it', () => {
        const { lines, split } = splitter()
        const long = `{"data": "${'é'.repeat(4 * 1024 * 1024)}"}`
        const bytes = Buffer.from(`before\n${long}\r\nafter\n`)

        for (let at = 0; at < bytes.length; at += 65_536) {
            split.push(bytes.subarray(at, at + 65_536))
        }

        expect(lines).toHaveLength(3)
        expect(lines[0]).toBe('before')
        expect(lines[1] === long).toBe(true)
        expect(lines[2]).toBe('after')
    })

    it('gives the rest as the last line at the end of the stream', () => {
        const { lines, split } = splitter()

        split.push(Buffer.from('one\nlast without newline'))
        split.end()
        split.end()

        expect(lines).toEqual(['one', 'last without newline'])
    })

})
