import { Routes } from '@angular/router'

import { EpicWpMachineDetailsPageComponent, EpicWpMachinesListPageComponent } from './pages'


export const routes: Routes = [
    {
        path: 'list',
        component: EpicWpMachinesListPageComponent,
    },
    {
        path: 'details/:wpMachineId',
        component: EpicWpMachineDetailsPageComponent,
    },
    {
        path: '',
        pathMatch: 'full',
        redirectTo: 'list',
    },
    {
        path: '**',
        redirectTo: '/404',
    },
]
