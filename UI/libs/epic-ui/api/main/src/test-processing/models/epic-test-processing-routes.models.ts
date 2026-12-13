import { EpicApi } from '../../common'


/** The URL of a route of the agents of the test setups: `/api/test-processing/<route>` (the BFF module of #477). */
export function epicTestProcessingUrl(route: string): string {
    return `${EpicApi.BASE_URL}/test-processing/${route}`
}
