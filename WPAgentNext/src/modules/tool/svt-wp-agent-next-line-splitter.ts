const NEWLINE = 0x0a

/**
 * Splits the bytes of a stream into lines: at `\n`, without a trailing `\r`, empty lines skipped. A chunk can end in the
 * middle of a line or of a UTF-8 character: only whole lines are decoded, so a character is never cut. A line that the
 * listener cannot take is its own problem: the splitter goes on with the next one.
 */
export class SvtWpAgentNextLineSplitter {

    private pending = Buffer.alloc(0)

    constructor(private readonly onLine: (line: string) => void) {
    }

    /** The bytes of a chunk; each whole line goes to the listener. */
    push(chunk: Buffer): void {
        let bytes = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk
        let end = bytes.indexOf(NEWLINE)
        while (end >= 0) {
            this.emit(bytes.subarray(0, end))
            bytes = bytes.subarray(end + 1)
            end = bytes.indexOf(NEWLINE)
        }
        // A copy, so that the rest does not keep a large chunk alive.
        this.pending = Buffer.from(bytes)
    }

    /** The end of the stream: the rest, when it is not empty, is the last line. */
    end(): void {
        const rest = this.pending
        this.pending = Buffer.alloc(0)
        if (rest.length) {
            this.emit(rest)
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
