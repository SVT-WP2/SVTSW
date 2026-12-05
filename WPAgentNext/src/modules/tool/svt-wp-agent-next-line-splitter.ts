const NEWLINE = 0x0a

/**
 * Splits the bytes of a stream into lines: at `\n`, without a trailing `\r`, empty lines skipped. A chunk can end in the
 * middle of a line or of a UTF-8 character: only whole lines are decoded, so a character is never cut. The pieces of a
 * line that is not whole yet are kept as they came and joined once, at its end, so that a long line costs no more than
 * its length. A line that the listener cannot take is its own problem: the splitter goes on with the next one.
 */
export class SvtWpAgentNextLineSplitter {

    /** The pieces of the line that is not whole yet. */
    private pending: Buffer[] = []

    constructor(private readonly onLine: (line: string) => void) {
    }

    /** The bytes of a chunk; each whole line goes to the listener. */
    push(chunk: Buffer): void {
        let start = 0
        let end = chunk.indexOf(NEWLINE)
        while (end >= 0) {
            const piece = chunk.subarray(start, end)
            if (this.pending.length) {
                this.pending.push(piece)
                const line = Buffer.concat(this.pending)
                this.pending = []
                this.emit(line)
            }
            else {
                this.emit(piece)
            }
            start = end + 1
            end = chunk.indexOf(NEWLINE, start)
        }
        if (start < chunk.length) {
            // A copy, so that the rest does not keep a large chunk alive.
            this.pending.push(Buffer.from(chunk.subarray(start)))
        }
    }

    /** The end of the stream: the rest, when it is not empty, is the last line. */
    end(): void {
        const rest = this.pending
        this.pending = []
        if (rest.length) {
            this.emit(Buffer.concat(rest))
        }
    }

    private emit(bytes: Buffer): void {
        let text = bytes.toString('utf8')
        if (text.endsWith('\r')) {
            text = text.slice(0, -1)
        }
        if (text.trim() !== '') {
            this.onLine(text)
        }
    }

}
