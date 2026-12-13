import { EpicTestProcessingMock } from 'epic-ui/api/__mock__'
import { EpicTestProcessingSetupState, EpicTestProcessingTool } from 'svt-ts-types'

import { EpicSvtTestTypeFamily } from './epic-svt-test-type-family.models'

import Family = EpicSvtTestTypeFamily
import Mock = EpicTestProcessingMock


function setup(testSetupId: number, online: boolean, tools: EpicTestProcessingTool[]): EpicTestProcessingSetupState {
    return { testSetupId, online, receivedAt: null, state: Mock.newState(testSetupId, { tools }) }
}

const OTHER: EpicTestProcessingTool = {
    ...Mock.DUMMY_TOOL,
    family: 'Bench',
    ok: false,
    error: 'The tool does not start',
    testTypes: [{ name: 'Leakage', summary: '', abortGraceSeconds: 5 }],
}

describe('EpicSvtTestTypeFamily: the offer of the agents (#479)', () => {

    it('offers the families of the tools of the online agents, each with its test types, sorted and once', () => {
        const offer = Family.offerOf([
            setup(2, true, [Mock.DUMMY_TOOL, OTHER]),
            setup(1, true, [{ ...Mock.DUMMY_TOOL, testTypes: [{ name: 'Extra', summary: '', abortGraceSeconds: 1 }] }]),
        ])

        expect(Family.familiesOf(offer)).toEqual(['Bench', 'Dummy'])
        expect(Family.testTypesOf(offer, 'Dummy')).toEqual(['Extra', 'SelfCheck', 'VoltageSweep'])
        expect(Family.testTypesOf(offer, ' Bench ')).toEqual(['Leakage'])
    })

    it('offers nothing of an offline agent, and nothing with no agent', () => {
        expect(Family.familiesOf(Family.offerOf([setup(1, false, [Mock.DUMMY_TOOL])]))).toEqual([])
        expect(Family.familiesOf(Family.offerOf([]))).toEqual([])
        expect(Family.familiesOf(Family.offerOf([{ testSetupId: 4, online: false, receivedAt: null, state: null }]))).toEqual([])
    })

    it('offers the family of a tool without a list of test types, with none, and does not throw', () => {
        const tool = { ...Mock.DUMMY_TOOL, testTypes: undefined } as unknown as EpicTestProcessingTool
        const noTools = setup(2, true, [])
        const lacking = { ...noTools, state: { ...noTools.state!, tools: undefined } } as unknown as EpicTestProcessingSetupState

        const offer = Family.offerOf([setup(1, true, [tool]), lacking])

        expect(Family.familiesOf(offer)).toEqual([Mock.DUMMY_TOOL.family])
        expect(Family.testTypesOf(offer, Mock.DUMMY_TOOL.family)).toEqual([])
    })

    it('offers no test type for a family that no tool has, nor for an empty field', () => {
        const offer = Family.offerOf([setup(1, true, [Mock.DUMMY_TOOL])])

        expect(Family.testTypesOf(offer, 'Unknown')).toEqual([])
        expect(Family.testTypesOf(offer, null)).toEqual([])
        expect(Family.testTypesOf(Family.EMPTY_OFFER, 'Dummy')).toEqual([])
    })

})
