const NEWLINE = 0x0a
/** How much of a line that is too long the splitter keeps, to tell what it was. */
const HEAD_BYTES = 300

/** The longest line that a splitter keeps by default: 16 MiB. A longer one is dropped, so that its memory stays bounded. */
export const SVT_TEST_PROCESSING_AGENT_MAX_LINE_BYTES = 16 * 1024 * 1024

/** A line that was dropped for its length: its start (decoded, a character may be cut) and its length in bytes. */
export type SvtTestProcessingAgentLongLine = {
    head: string
    bytes: number
}

/**
 * Splits the bytes of a stream into lines: at `\n`, without a trailing `\r`, empty lines skipped. A chunk can end in the
 * middle of a line or of a UTF-8 character: only whole lines are decoded, so a character is never cut. The pieces of a
 * line that is not whole yet are kept as they came and joined once, at its end, so that a long line costs no more than
 * its length. A line longer than `maxLineBytes` (a tool that writes `\r` progress or bytes without a `\n` for a long
 * time) is not kept: its rest is dropped up to its `\n`, and `onLongLine` is told its start and its length. A line
 * that the listener cannot take is its own problem: the splitter goes on with the next one.
 */
export class SvtTestProcessingAgentLineSplitter {

    /** The pieces of the line that is not whole yet, and their length. */
    private pending: Buffer[] = []
    private pendingBytes = 0
    /** The line that is too long, while its rest is dropped: its start and its length so far. */
    private dropped: { head: Buffer; bytes: number } | null = null

    constructor(
        private readonly onLine: (line: string) => void,
        private readonly onLongLine: (line: SvtTestProcessingAgentLongLine) => void = () => undefined,
        private readonly maxLineBytes = SVT_TEST_PROCESSING_AGENT_MAX_LINE_BYTES,
    ) {
    }

    /** The bytes of a chunk; each whole line goes to the listener. */
    push(chunk: Buffer): void {
        let start = 0
        let end = chunk.indexOf(NEWLINE)
        while (end >= 0) {
            const piece = chunk.subarray(start, end)
            if (this.dropped || this.pendingBytes + piece.length > this.maxLineBytes) {
                this.drop(piece)
                this.tellDropped()
            }
            else if (this.pending.length) {
                this.pending.push(piece)
                const line = Buffer.concat(this.pending)
                this.clearPending()
                this.emit(line)
            }
            else {
                this.emit(piece)
            }
            start = end + 1
            end = chunk.indexOf(NEWLINE, start)
        }
        if (start < chunk.length) {
            const rest = chunk.subarray(start)
            if (this.dropped || this.pendingBytes + rest.length > this.maxLineBytes) {
                this.drop(rest)
            }
            else {
                // A copy, so that the rest does not keep a large chunk alive.
                this.pending.push(Buffer.from(rest))
                this.pendingBytes += rest.length
            }
        }
    }

    /** The end of the stream: the rest, when it is not empty, is the last line. */
    end(): void {
        if (this.dropped) {
            this.tellDropped()
            return
        }
        const rest = this.pending
        this.clearPending()
        if (rest.length) {
            this.emit(Buffer.concat(rest))
        }
    }

    /** A piece of a line that is too long: the start of the line is kept once, the rest only counted. */
    private drop(piece: Buffer): void {
        if (!this.dropped) {
            const bytes = this.pendingBytes + piece.length
            // A copy of the start only: `concat` stops at its length.
            this.dropped = { head: Buffer.concat([...this.pending, piece], Math.min(HEAD_BYTES, bytes)), bytes }
            this.clearPending()
            return
        }
        this.dropped.bytes += piece.length
    }

    private tellDropped(): void {
        const dropped = this.dropped
        this.dropped = null
        if (dropped) {
            this.onLongLine({ head: dropped.head.toString('utf8'), bytes: dropped.bytes })
        }
    }

    private clearPending(): void {
        this.pending = []
        this.pendingBytes = 0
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
