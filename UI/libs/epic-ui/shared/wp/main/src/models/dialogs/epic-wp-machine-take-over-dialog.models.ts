export namespace EpicWpMachineTakeOverDialog {

    export type Data = {
        /** The machine. */
        machineName: string
        /** The user who holds the machine now. */
        holderName: string
        /** What that user runs (`process` of the session). */
        process: string
    }

}
