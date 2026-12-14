import { TestSetup } from '../utils'


describe('Request dispatch (e2e)', () => {

    const setup = new TestSetup()

    beforeAll(() => setup.init())
    afterAll(() => setup.close())

    it('registers a handler for every message type this slice covers', () => {
        expect(setup.registeredTypes()).toEqual(expect.arrayContaining([
            'CreateWaferType',
            'GetAllEnums',
            'GetAllWaferTypes',
            'GetWaferTypeMap',
            'CreateWafer',
            'GetAllWafers',
            'GetWaferLocationHistory',
            'UpdateWafer',
            'UpdateWaferLocation',
            'CreateAsic',
            'GetAllAsics',
            'GetAllChips',
            'CreateChip',
            'CreateManyChips',
            'UpdateChipLocation',
            'GetChipLocationHistory',
            'GetAllBlocks',
            'GetAllWaferProbeMachines',
            'CreateWaferProbeMachine',
            'UpdateWaferProbeMachine',
            'UpdateWpMachineLoadedWafer',
            'UpdateWpMachineInstalledProbeCard',
            'GetAllProbeCards',
            'GetAllWaferProbeProjects',
            'CreateWaferProbeProject',
            'UpdateWaferProbeProject',
            'GetAllEquipmentTypes',
            'CreateEquipmentType',
            'GetAllEquipment',
            'CreateEquipment',
            'UpdateEquipmentLocation',
            'GetEquipmentLocationHistory',
            'GetAllSvtTestSetups',
            'CreateSvtTestSetup',
            'UpdateSvtTestSetup',
            'GetAllSvtTestSetupConfigs',
            'CreateSvtTestSetupConfig',
            'GetSvtTestSetupConfigBody',
            'GetAllSvtTestTypes',
            'CreateSvtTestType',
            'UpdateSvtTestType',
            'GetAllSvtTestTypeConfigs',
            'CreateSvtTestTypeConfig',
            'GetSvtTestTypeConfigBody',
            'GetAllSvtTestTemplates',
            'CreateSvtTestTemplate',
            'UpdateSvtTestTemplate',
            'GetAllSvtTests',
            'CreateSvtTest',
            'UpdateSvtTestStart',
            'UpdateSvtTestFinish',
            'GetSvtTestProcessingData',
            'QueueSvtTests',
            'FinishQueuedSvtTests',
            'GetSvtTestQueue',
            'GetAllUsers',
            'GetUserCredentials',
            'CreateUser',
            'UpdateUser',
            'UpdateUserPassword',
            'GetWpMachineOperatingData',
            'OpenWpAgentSession',
            'CloseWpAgentSession',
            'AddWpAgentWaferAlignment',
        ]))
    })

    it('answers an unknown request type with BadRequest instead of failing', async () => {
        const reply = await setup.send({ type: 'DoSomethingUnknown', data: {} })

        expect(reply).toEqual({
            type: 'DoSomethingUnknownReply',
            status: 'BadRequest',
            data: null,
            error: { code: -1, message: 'Unknown request type: DoSomethingUnknown' },
        })
    })

    it('answers a malformed envelope with BadRequest', async () => {
        const reply = await setup.send({ data: { id: 1 } } as unknown as { type: string })

        expect(reply.status).toBe('BadRequest')
        expect(reply.data).toBeNull()
        expect(reply.error.message).toContain('missing string "type"')
    })

    it('puts the wire keys in the C++ order: type, status, data, error', async () => {
        const reply = await setup.send({ type: 'GetAllEnums' })

        expect(Object.keys(reply)).toEqual(['type', 'status', 'data', 'error'])
        expect(reply.error).toEqual({ code: 0, message: '' })
    })

})
