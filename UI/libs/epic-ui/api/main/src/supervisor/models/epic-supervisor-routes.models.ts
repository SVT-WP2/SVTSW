import { EpicApi } from '../../common'


/** The URL of a route of the Supervisor: `/api/supervisor/<route>` (the BFF module of #488). */
export function epicSupervisorUrl(route: string): string {
    return `${EpicApi.BASE_URL}/supervisor/${route}`
}
