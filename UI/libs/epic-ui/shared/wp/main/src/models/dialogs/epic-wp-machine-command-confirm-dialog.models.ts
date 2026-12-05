export namespace EpicWpMachineCommandConfirmDialog {

    export type Data = {
        machineName: string
        /** The command, as the list names it. */
        command: string
        summary: string
        /** Why the page asks (`EpicWpMachineCommands.confirmReasonsOf`). */
        reasons: string[]
    }

}
