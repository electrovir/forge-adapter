const fenceRegExp = /^ {0,3}(`{3,}|~{3,})/;

type LineScan = {
    text: string;
    isInComment: boolean;
    /** Whether any part of the line was inside a comment. */
    hasComment: boolean;
};

/** Recursive, so that a line with several comments is handled in one pass. */
function scanLine({
    line,
    isInComment,
    hasComment = false,
    text = '',
}: Readonly<{
    line: string;
    isInComment: boolean;
    hasComment?: boolean;
    text?: string;
}>): LineScan {
    if (isInComment) {
        const close = line.indexOf('-->');
        return close < 0
            ? {
                  text,
                  isInComment: true,
                  hasComment: true,
              }
            : scanLine({
                  line: line.slice(close + 3),
                  isInComment: false,
                  hasComment: true,
                  text,
              });
    }

    const open = line.indexOf('<!--');
    return open < 0
        ? {
              text: text + line,
              isInComment: false,
              hasComment,
          }
        : scanLine({
              line: line.slice(open + 4),
              isInComment: true,
              hasComment: true,
              text: text + line.slice(0, open),
          });
}

/**
 * Removes HTML comments (`<!-- ... -->`) from markdown, such as the template hints in a pull
 * request body.
 *
 * - Comments inside fenced code blocks (``` or ~~~) are kept, since they're code. An unclosed fence
 *   runs to the end of the text.
 * - An unclosed `<!--` removes everything after it, so hidden text never shows.
 * - A line that only a removed comment made blank is removed too.
 * - Inline code spans and indented code blocks aren't recognized, so a comment inside one is removed.
 *
 * @category Util @example
 *
 * ```ts
 * stripMarkdownComments('Fix <!-- internal --> bug');
 * // 'Fix  bug'
 * ```
 */
export function stripMarkdownComments(body: string) {
    return body
        .split('\n')
        .reduce(
            (state, line) => {
                if (!state.isInComment) {
                    const fence = fenceRegExp.exec(line)?.[1];

                    if (state.fence) {
                        const isClosing =
                            !!fence &&
                            fence.startsWith(state.fence.charAt(0)) &&
                            fence.length >= state.fence.length &&
                            line.trim() === fence;
                        return {
                            ...state,
                            lines: [
                                ...state.lines,
                                line,
                            ],
                            fence: isClosing ? undefined : state.fence,
                        };
                    } else if (fence) {
                        return {
                            ...state,
                            lines: [
                                ...state.lines,
                                line,
                            ],
                            fence,
                        };
                    }
                }

                const scan = scanLine({
                    line,
                    isInComment: state.isInComment,
                });
                const isRemoved = scan.hasComment && !scan.text.trim();

                return {
                    ...state,
                    isInComment: scan.isInComment,
                    lines: isRemoved
                        ? state.lines
                        : [
                              ...state.lines,
                              scan.text,
                          ],
                };
            },
            {
                lines: [] satisfies string[] as string[],
                fence: undefined satisfies string | undefined as string | undefined,
                isInComment: false,
            },
        )
        .lines.join('\n');
}
