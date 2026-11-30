// @vitest-environment node
import { ConfigService } from '@nestjs/config'

import { SvtWpAgentNextConfig } from '../../config'

import { buildSvtWpAgentNextDbClientOptions, SvtWpAgentNextKafkaDbClient } from './svt-wp-agent-next-kafka-db-client'


const config: Partial<SvtWpAgentNextConfig> = { machineName: 'WPSim', kafka: { brokers: ['localhost:9'] }, dbTimeoutMs: 5000 }
const configService = { get: (key: keyof SvtWpAgentNextConfig) => config[key] } as unknown as ConfigService<SvtWpAgentNextConfig, true>

describe('SvtWpAgentNextKafkaDbClient', () => {

    it('rejects a request before it is ready, with a reason that counts as no reply', async () => {
        const client = new SvtWpAgentNextKafkaDbClient(configService)

        expect(client.isReady).toBe(false)
        await expect(client.request('GetWpMachineOperatingData', { wpMachineName: 'WPSim' })).rejects.toThrow('The DB client is not ready')
    })

    it('uses the size limits of the BFF, a group of its own per instance, and never commits', () => {
        expect(buildSvtWpAgentNextDbClientOptions('WPSim', 'ab12cd34', ['kafka:9092'])).toMatchObject({
            client: { clientId: 'svt-wp-agent-next.wpsim', brokers: ['kafka:9092'] },
            consumer: { groupId: 'svt-wp-agent-next.wpsim.ab12cd34', maxBytes: 20971520, maxBytesPerPartition: 20971520 },
            run: { autoCommit: false },
        })
    })

})
