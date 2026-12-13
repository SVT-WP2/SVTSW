// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { EpicWpAgentCommand } from 'svt-ts-types'
import { SvtWpAgentNextKafka } from 'svt-ts-types/kafka'

import { createSvtWpAgentNextConfig, SvtWpAgentNextConfig } from '../../config'
import { SvtWpAgentNextCommandPipeline } from '../commands/pipeline'
import { shapeOfCommand } from '../contract'
import { SvtWpAgentNextCommandsHandlers } from '../handlers/commands'
import { SvtWpAgentNextStatePublisher } from '../state'

import { SvtWpAgentNextToolCommands } from './svt-wp-agent-next-tool-commands.service'
import { SvtWpAgentNextToolProcess } from './svt-wp-agent-next-tool-process.service'
import { SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS, SvtWpAgentNextToolReady } from './svt-wp-agent-next-tool.models'
import { svtWpAgentNextFakeToolCommand } from './testing'


/**
 * The command list from the `describe` of the fake tool (`test/fake-tool/describe.json`: a part of the real one, plus
 * `FlyToTheMoon`, which the agent does not know, and the test commands `_Echo` and `_Wait`), run as a child process as the
 * agent does.
 */
const savedEnv = { ...process.env }
const folders: string[] = []

/** The fake tool notes each of its starts (`FAKE_TOOL_START`): how many runs of `describe` there were. */
function countDescribeRuns(): () => number {
    const folder = mkdtempSync(join(tmpdir(), 'svt-wp-agent-next-429-'))
    folders.push(folder)
    const file = join(folder, 'starts.jsonl')
    process.env['FAKE_TOOL_START'] = file
    const runs = () => readFileSync(file, 'utf8').trim().split('\n')
        .filter((line) => (JSON.parse(line) as { args: string[] }).args[0] === 'describe').length
    return () => existsSync(file) ? runs() : 0
}

type Harness = {
    commands: SvtWpAgentNextToolCommands
    tick: () => void
    toolStarted: (start: number) => void
}

function harness(env: Record<string, string> = {}, describeTimeoutMs = 10_000): Harness {
    const config = new ConfigService<SvtWpAgentNextConfig, true>(createSvtWpAgentNextConfig({
        SVT_WP_AGENT_NEXT_MACHINE_NAME: 'WPSIM',
        SVT_WP_AGENT_NEXT_KAFKA_BROKER: 'localhost:9185',
        SVT_WP_AGENT_NEXT_TOOL_COMMAND: svtWpAgentNextFakeToolCommand(),
        ...env,
    }))
    let tickListener = () => undefined as void
    let readyListener = (_ready: SvtWpAgentNextToolReady, _start: number) => undefined as void
    const publisher = { onTick: (listener: () => void) => (tickListener = listener, () => undefined) }
    const toolProcess = {
        onReady: (listener: (ready: SvtWpAgentNextToolReady, start: number) => void) => (readyListener = listener, () => undefined),
    }
    const commands = new SvtWpAgentNextToolCommands(
        config,
        toolProcess as unknown as SvtWpAgentNextToolProcess,
        publisher as unknown as SvtWpAgentNextStatePublisher,
        { ...SVT_WP_AGENT_NEXT_TOOL_DEFAULT_SETTINGS, describeTimeoutMs },
    )
    return {
        commands,
        tick: () => tickListener(),
        toolStarted: (start) => readyListener({ tool: 'fake-tool', version: '9.9.9', contract: '0.1' }, start),
    }
}

function byName(commands: EpicWpAgentCommand[], name: string): EpicWpAgentCommand {
    const command = commands.find((each) => each.name === name)
    if (!command) {
        throw new Error(`${name} is not in the list`)
    }
    return command
}

/** The command of the agent (#464: `Initialize` and `Disconnect` are the functions `Connect` and `Disconnect`). */
const AGENT_COMMANDS = ['RestartTool']

afterEach(() => {
    for (const key of Object.keys(process.env)) {
        if (!(key in savedEnv)) {
            delete process.env[key]
        }
    }
    for (const folder of folders.splice(0)) {
        rmSync(folder, { recursive: true, force: true })
    }
})

describe('SvtWpAgentNextToolCommands', { timeout: 30_000 }, () => {

    beforeAll(() => Logger.overrideLogger(false))
    afterAll(() => Logger.overrideLogger(['error', 'warn', 'log']))

    it('has the command of the agent only, with toolVersion null, while describe has not worked', () => {
        const { commands } = harness()

        expect(commands.everWorked).toBe(false)
        expect(commands.commands().toolVersion).toBeNull()
        expect(commands.commands().commands.map(({ name }) => name)).toEqual(AGENT_COMMANDS)
    })

    describe('from the describe of the tool', () => {

        let list: SvtWpAgentNextKafka.GetCommandsReplyMessageData

        beforeAll(async () => {
            const { commands } = harness({ SVT_WP_AGENT_NEXT_TOOL_TESTING: 'true' })
            await commands.refresh()
            list = commands.commands()
        })

        it('gives the version of the tool and an entry of the contract for every command', () => {
            expect(list.toolVersion).toBe('9.9.9')
            for (const command of list.commands) {
                expect(shapeOfCommand.problems(command, command.name)).toEqual([])
            }
        })

        it('leaves out Shutdown and the tool\'s Initialize and Disconnect, and adds the agent\'s RestartTool', () => {
            const names = list.commands.map(({ name }) => name)
            expect(names).not.toContain('Shutdown')
            expect(names).not.toContain('Initialize')
            expect(names).not.toContain('Disconnect')
            expect(list.commands.filter(({ origin }) => origin === 'agent').map(({ name }) => name)).toEqual(['RestartTool'])
            // 15 in the fixture, without the three, with the agent's one.
            expect(list.commands).toHaveLength(13)
        })

        it('gives every command of the tool at least the level Expert (#464), a Developer command keeps Developer', () => {
            const levels = Object.fromEntries(list.commands.map(({ name, level }) => [name, level]))
            // The fake tool says User for these five.
            for (const name of ['InitProbing', 'MoveChuckContact', 'MoveChuckSeparation', 'OpenProject', 'ShowStatus']) {
                expect(levels[name]).toBe('Expert')
            }
            expect(levels['MoveChuckRowColumn']).toBe('Expert')
            expect(levels['FlyToTheMoon']).toBe('Expert')
            expect(levels['MoveChuckXY']).toBe('Developer')
            expect(levels['_Echo']).toBe('Developer')
            expect(levels['RestartTool']).toBe('Developer')
        })

        it('lists OpenProject and InitProbing without the two orientations', () => {
            expect(Object.keys(byName(list.commands, 'OpenProject').params)).toEqual(['projectName'])
            expect(Object.keys(byName(list.commands, 'InitProbing').params)).toEqual(
                ['projectName', 'alignmentProject', 'align_die_col', 'align_die_row'],
            )
        })

        it('orders the commands by their groups, then by name; an unknown command is Other, a test command Testing', () => {
            expect(list.commands.map(({ name, group }) => `${group}: ${name}`)).toEqual([
                'Connection: LocalMode',
                'Connection: RestartTool',
                'Connection: ShowStatus',
                'Project and alignment: InitProbing',
                'Project and alignment: OpenProject',
                'Chuck: MoveChuckContact',
                'Chuck: MoveChuckSeparation',
                'Die: MoveChuckRowColumn',
                'XY moves: GetChuckXY',
                'XY moves: MoveChuckXY',
                'Other: FlyToTheMoon',
                'Testing: _Echo',
                'Testing: _Wait',
            ])
        })

        it('gives each command its requires and hints', () => {
            const of = (name: string) => {
                const { requires, hints } = byName(list.commands, name)
                return { requires, hints }
            }
            expect(of('MoveChuckXY')).toEqual({
                requires: ['user', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected'],
                hints: ['separation'],
            })
            // It moves in Z on purpose: no separation check, `movesChuck` false in describe.
            expect(of('MoveChuckContact')).toEqual({
                requires: ['user', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected', 'waferLoaded'],
                hints: ['probingArea'],
            })
            expect(of('MoveChuckRowColumn').requires).toEqual(
                ['user', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected', 'waferLoaded', 'aligned'],
            )
            expect(of('GetChuckXY')).toEqual({ requires: ['user', 'role', 'toolRunning', 'idle', 'connected'], hints: [] })
            expect(of('ShowStatus')).toEqual({ requires: ['user', 'role', 'toolRunning', 'idle'], hints: [] })
            expect(of('RestartTool')).toEqual({ requires: ['user', 'role'], hints: [] })
            expect(byName(list.commands, 'FlyToTheMoon')).toMatchObject({
                origin: 'tool',
                level: 'Expert',
                requires: ['user', 'role', 'session', 'toolRunning', 'idle', 'noOldAgent', 'connected'],
                hints: ['separation'],
            })
        })

        it('is the answer of GetCommands', async () => {
            const { commands } = harness()
            await commands.refresh()
            // GetCommands does not use the pipeline of ExecuteCommand.
            const pipeline = {} as SvtWpAgentNextCommandPipeline
            const [definition] = new SvtWpAgentNextCommandsHandlers(commands, pipeline).getHandlerDefinitions()

            expect(definition.type).toBe('GetCommands')
            expect(definition.replyType).toBe('GetCommandsReply')
            await expect(definition.handle({ wpMachineName: 'WPSIM' }, { userId: undefined, correlationId: null, receivedAt: new Date() }))
                .resolves.toEqual(commands.commands())
        })

    })

    it('has no test command without SVT_WP_AGENT_NEXT_TOOL_TESTING', async () => {
        const { commands } = harness()

        await commands.refresh()

        expect(commands.commands().commands.map(({ name }) => name)).not.toContain('_Echo')
        expect(commands.commands().commands).toHaveLength(11)
    })

    it('tries again at each tick while describe has never worked, and no more after', async () => {
        process.env['FAKE_TOOL_DESCRIBE'] = 'fail'
        const { commands, tick } = harness()

        await commands.refresh()
        expect(commands.everWorked).toBe(false)
        expect(commands.commands().commands.map(({ name }) => name)).toEqual(AGENT_COMMANDS)

        delete process.env['FAKE_TOOL_DESCRIBE']
        tick()
        await vi.waitFor(() => expect(commands.everWorked).toBe(true), { timeout: 10_000 })
        expect(commands.commands().toolVersion).toBe('9.9.9')

        process.env['FAKE_TOOL_DESCRIBE'] = 'garbage'
        const refresh = vi.spyOn(commands, 'refresh')
        tick()
        expect(refresh).not.toHaveBeenCalled()
    })

    it('keeps the last list when a later describe fails, and runs describe again after a later start of the tool', async () => {
        const { commands, toolStarted } = harness()
        await commands.refresh()
        const refresh = vi.spyOn(commands, 'refresh')

        toolStarted(1)
        expect(refresh).not.toHaveBeenCalled()
        process.env['FAKE_TOOL_DESCRIBE'] = 'garbage'
        toolStarted(2)
        expect(refresh).toHaveBeenCalledTimes(1)
        await refresh.mock.results[0].value

        expect(commands.commands().toolVersion).toBe('9.9.9')
        expect(commands.commands().commands).toHaveLength(11)
    })

    it('ends a describe that takes too long', async () => {
        process.env['FAKE_TOOL_DESCRIBE'] = 'slow'
        const { commands } = harness({}, 500)
        const before = Date.now()

        await commands.refresh()

        expect(Date.now() - before).toBeLessThan(5000)
        expect(commands.everWorked).toBe(false)
    })

    it('runs one describe at a time', async () => {
        const runs = countDescribeRuns()
        const { commands } = harness()

        await Promise.all([commands.refresh(), commands.refresh()])

        expect(commands.everWorked).toBe(true)
        expect(runs()).toBe(1)
    })

    it('ends the run of describe that goes on at its stop, and runs none after it', async () => {
        process.env['FAKE_TOOL_DESCRIBE'] = 'slow'
        const runs = countDescribeRuns()
        const { commands, tick, toolStarted } = harness()
        const before = Date.now()
        const going = commands.refresh()
        await vi.waitFor(() => expect(runs()).toBe(1))

        commands.stop()
        await going
        delete process.env['FAKE_TOOL_DESCRIBE']
        await commands.refresh()
        tick()
        toolStarted(2)
        await new Promise((resolve) => setTimeout(resolve, 300))

        expect(Date.now() - before).toBeLessThan(5000)
        expect(runs()).toBe(1)
        expect(commands.everWorked).toBe(false)
    })

})
