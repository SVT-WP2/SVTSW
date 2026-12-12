// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
    readSvtTestProcessingAgentCurrentFile,
    readSvtTestProcessingAgentResultFile,
    removeSvtTestProcessingAgentCurrentFile,
    renameSvtTestProcessingAgentBrokenCurrentFile,
    svtTestProcessingAgentOutputDirOf,
    svtTestProcessingAgentOutputDirState,
    writeSvtTestProcessingAgentCurrentFile,
} from './svt-test-processing-agent-results-folder'


/** The calls of `node:fs` that make a file safe from a power cut, in their order (the module passes them on). */
const disk = vi.hoisted(() => [] as string[])

vi.mock('node:fs', async (importOriginal) => {
    const fs: typeof import('node:fs') = await importOriginal()
    const paths = new Map<number, string>()
    return {
        ...fs,
        openSync: (path: string, flags: string) => {
            const fd = fs.openSync(path, flags)
            paths.set(fd, path)
            return fd
        },
        fsyncSync: (fd: number) => {
            disk.push(`fsync ${paths.get(fd)}`)
            fs.fsyncSync(fd)
        },
        renameSync: (from: string, to: string) => {
            disk.push(`rename ${from} ${to}`)
            fs.renameSync(from, to)
        },
        rmSync: (path: string, options?: Parameters<typeof fs.rmSync>[1]) => {
            disk.push(`rm ${path}`)
            fs.rmSync(path, options)
        },
    }
})

const FILE = {
    testId: 5,
    family: 'Dummy',
    testType: 'VoltageSweep',
    outputDir: '/data/test-5',
    acceptedAt: '2026-12-12T10:00:00.000Z',
    userId: 4,
}

describe('the files of the results folder', () => {

    let folder: string

    beforeEach(() => {
        folder = mkdtempSync(join(tmpdir(), 'svt-tpa-results-'))
    })

    afterEach(() => {
        rmSync(folder, { recursive: true, force: true })
    })

    it('names the output folder of a test <results dir>/test-<testId>', () => {
        expect(svtTestProcessingAgentOutputDirOf('/data/results', 123)).toBe(join('/data/results', 'test-123'))
    })

    it('says whether an output folder can take a test: missing or empty, not one with a file, and not a file', () => {
        const dir = join(folder, 'test-1')
        expect(svtTestProcessingAgentOutputDirState(dir)).toBe('free')
        mkdirSync(dir)
        expect(svtTestProcessingAgentOutputDirState(dir)).toBe('free')
        writeFileSync(join(dir, 'result.json'), '{}')
        expect(svtTestProcessingAgentOutputDirState(dir)).toBe('used')
        expect(svtTestProcessingAgentOutputDirState(join(dir, 'result.json'))).toBe('used')
    })

    it('writes current.json whole (no side file left), reads it back, and removes it', () => {
        writeSvtTestProcessingAgentCurrentFile(folder, FILE)

        expect(readdirSync(folder)).toEqual(['current.json'])
        expect(readFileSync(join(folder, 'current.json'), 'utf8')).toBe(`${JSON.stringify(FILE, null, 2)}\n`)
        expect(readSvtTestProcessingAgentCurrentFile(folder)).toEqual({ kind: 'file', file: FILE })
        const outcome = { resultStatus: 'ERROR', message: null, finishedAt: '2026-12-12T10:00:01.000Z' }
        writeSvtTestProcessingAgentCurrentFile(folder, { ...FILE, outcome: outcome as never })
        expect(readSvtTestProcessingAgentCurrentFile(folder)).toEqual({ kind: 'file', file: { ...FILE, outcome } })
        writeSvtTestProcessingAgentCurrentFile(folder, { ...FILE, abortLimitMs: 15_000 })
        expect(readSvtTestProcessingAgentCurrentFile(folder)).toEqual({ kind: 'file', file: { ...FILE, abortLimitMs: 15_000 } })

        removeSvtTestProcessingAgentCurrentFile(folder)
        removeSvtTestProcessingAgentCurrentFile(folder)
        expect(readSvtTestProcessingAgentCurrentFile(folder)).toEqual({ kind: 'none' })
    })

    // Windows refuses the fsync of a folder (the module skips it there).
    it.skipIf(process.platform === 'win32')('puts current.json on the disk before its rename, its name after it, and its removal', () => {
        const file = join(folder, 'current.json')
        disk.length = 0

        writeSvtTestProcessingAgentCurrentFile(folder, FILE)
        removeSvtTestProcessingAgentCurrentFile(folder)

        expect(disk).toEqual([`fsync ${file}.part`, `rename ${file}.part ${file}`, `fsync ${folder}`, `rm ${file}`, `fsync ${folder}`])
    })

    it('says why a current.json cannot be read, and renames it to current.broken-<time>.json', () => {
        const cases: [string, string][] = [
            ['{"testId": 5', 'it is not JSON'],
            ['[1]', 'it is not a JSON object'],
            [JSON.stringify({ ...FILE, testId: '5' }), 'testId and userId must be ids'],
            [JSON.stringify({ ...FILE, userId: 0 }), 'testId and userId must be ids'],
            [JSON.stringify({ ...FILE, family: '' }), 'family, testType and outputDir must be texts'],
            [JSON.stringify({ ...FILE, acceptedAt: 'today' }), 'acceptedAt must be a date-time'],
            [JSON.stringify({ ...FILE, abortLimitMs: -1 }), 'abortLimitMs must be a whole number of milliseconds, 0 or more'],
            [JSON.stringify({ ...FILE, abortLimitMs: 1.5 }), 'abortLimitMs must be a whole number of milliseconds, 0 or more'],
            [JSON.stringify({ ...FILE, abortLimitMs: '15000' }), 'abortLimitMs must be a whole number of milliseconds, 0 or more'],
            [JSON.stringify({ ...FILE, outcome: { resultStatus: 'GOOD' } }), 'its outcome is not one that the agent wrote'],
        ]
        for (const [text, why] of cases) {
            writeFileSync(join(folder, 'current.json'), text)
            expect(readSvtTestProcessingAgentCurrentFile(folder), text).toEqual({ kind: 'broken', why })
        }

        const name = renameSvtTestProcessingAgentBrokenCurrentFile(folder, new Date('2026-12-12T10:15:30.123Z'))

        expect(name).toBe('current.broken-2026-12-12T10-15-30-123Z.json')
        expect(readdirSync(folder)).toEqual([name])
    })

    it('reads result.json of an output folder: its outcome, nothing, or why it cannot be read', () => {
        expect(readSvtTestProcessingAgentResultFile(folder)).toEqual({ kind: 'none' })
        writeFileSync(join(folder, 'result.json'), '{"resultStatus": "CANC')
        expect(readSvtTestProcessingAgentResultFile(folder)).toEqual({ kind: 'unreadable', why: 'it is not JSON' })
        writeFileSync(join(folder, 'result.json'), '{"resultStatus": "DONE"}')
        expect(readSvtTestProcessingAgentResultFile(folder)).toEqual({ kind: 'unreadable', why: 'it has no resultStatus that the agent '
            + 'knows' })
        const result = { resultStatus: 'CANCELLED', message: 'Run CANCELLED', finishedAt: '2026-12-12T10:00:02.000Z' }
        writeFileSync(join(folder, 'result.json'), JSON.stringify(result))
        expect(readSvtTestProcessingAgentResultFile(folder))
            .toEqual({ kind: 'outcome', resultStatus: 'CANCELLED', message: 'Run CANCELLED', finishedAt: '2026-12-12T10:00:02.000Z' })
        expect(existsSync(join(folder, 'result.json'))).toBe(true)
    })

})
