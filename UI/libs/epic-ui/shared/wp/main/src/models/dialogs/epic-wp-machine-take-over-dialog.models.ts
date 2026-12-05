export namespace EpicWpMachineTakeOverDialog {

    export type Data = {
        /** The machine. */
        machineName: string
        /** The user who holds the machine now. */
        holderName: string
        /** What that user runs (`process` of the session). */
        process: string
        /**
         * The session is of a process of my own user (#459: an exclusive session of a program): the dialog names the
         * process, not a user, and says that the next command of that process is refused.
         */
        myProcess: boolean
    }

}
