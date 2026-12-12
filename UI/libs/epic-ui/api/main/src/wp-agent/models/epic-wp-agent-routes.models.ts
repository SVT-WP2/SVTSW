import { EpicApi } from '../../common'


/**
 * The URL of a route of the WP agent of one machine: `/api/wp-agent/machines/<name>/<route>`. `wpMachineName` is the
 * `name` of the machine record, URL-encoded here (`CERN WP` → `CERN%20WP`).
 */
export function epicWpAgentMachineUrl(wpMachineName: string, route: string): string {
    return `${EpicApi.BASE_URL}/wp-agent/machines/${encodeURIComponent(wpMachineName)}/${route}`
}
