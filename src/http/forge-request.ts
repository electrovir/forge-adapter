import {
    HttpStatus,
    retry,
    toMaybeNumber,
    type HttpMethod,
    type PartialWithUndefined,
} from '@augment-vir/common';
import {
    calculateRelativeDate,
    convertDuration,
    createUtcFullDate,
    getNowInUtcTimezone,
    type AnyDuration,
} from 'date-vir';
import {ForgeAuthError} from '../errors/forge-auth.error.js';
import {ForgeHttpError} from '../errors/forge-http.error.js';
import {ForgeTimeoutError} from '../errors/forge-timeout.error.js';
import {RateLimitedError} from '../errors/rate-limited.error.js';

/**
 * Params for {@link forgeRequest}.
 *
 * @category Internal
 */
export type ForgeRequestParams = {
    method: HttpMethod;
    url: string;
    headers: Readonly<Record<string, string>>;
    /** Included in the {@link ForgeAuthError} thrown when the forge rejects the credential. */
    loginHint: string;
} & PartialWithUndefined<{
    /** Sent as JSON. */
    body: unknown;
    /** Sent as-is instead of `body`, such as a file upload. */
    rawBody: Readonly<RawRequestBody>;
    /**
     * Retry network failures and 5xx responses. Only set this for reads: a forge can report a
     * failure for a write that it actually applied, so a retried write can duplicate it.
     *
     * @default false
     */
    isRetryable: boolean;
    /**
     * Resolve with the response body as a `Uint8Array`, undecoded, instead of parsed as JSON. Error
     * responses are still read as text.
     *
     * @default false
     */
    isBytes: boolean;
    /** @default globalThis.fetch */
    fetch: typeof globalThis.fetch;
    /**
     * Aborts the request when it, including any retries and reading the response, takes longer.
     *
     * @default no timeout
     */
    timeout: Readonly<AnyDuration>;
}>;

/**
 * A request body that {@link forgeRequest} sends without encoding it as JSON.
 *
 * @category Internal
 */
export type RawRequestBody = {
    contents: Uint8Array<ArrayBuffer> | FormData;
    /** Leave it out for `FormData`, so that `fetch` sets the multipart boundary. */
    contentType?: string | undefined;
};

/**
 * Output from {@link forgeRequest}.
 *
 * @category Internal
 */
export type ForgeResponse = {
    status: number;
    headers: Headers;
    /**
     * Parsed JSON, the raw text when the body isn't JSON, or `undefined` when it's empty. A
     * `Uint8Array` with `isBytes`.
     */
    body: unknown;
};

const maxRetryCount = 2;

/**
 * Same as `fetch` but sends and parses JSON, maps failures to this package's error classes, and
 * optionally retries reads.
 *
 * @category Internal
 */
export async function forgeRequest(params: Readonly<ForgeRequestParams>) {
    if (!params.timeout) {
        return await sendRequestWithRetries(params, undefined);
    }

    const signal = AbortSignal.timeout(
        convertDuration(params.timeout, {
            milliseconds: true,
        }).milliseconds,
    );

    try {
        return await sendRequestWithRetries(params, signal);
    } catch (error) {
        if (signal.aborted) {
            throw new ForgeTimeoutError({
                method: params.method,
                url: params.url,
                timeout: params.timeout,
                cause: error,
            });
        }
        throw error;
    }
}

async function sendRequestWithRetries(
    params: Readonly<ForgeRequestParams>,
    signal: AbortSignal | undefined,
) {
    if (!params.isRetryable) {
        return await sendRequest(params, signal);
    }

    /**
     * `retry` retries every error, so errors that shouldn't be retried are passed out as values
     * instead of thrown.
     */
    const outcome = await retry(
        maxRetryCount,
        async () => {
            try {
                return {
                    response: await sendRequest(params, signal),
                };
            } catch (error) {
                if (isRetryableError(error)) {
                    throw error;
                }
                return {
                    error,
                };
            }
        },
        {
            interval: {
                seconds: 1,
            },
        },
    );

    if ('error' in outcome) {
        throw outcome.error;
    }
    return outcome.response;
}

function isRetryableError(error: unknown) {
    /** `fetch` rejects with a `TypeError` for network failures. */
    return (
        error instanceof TypeError ||
        /** Not `httpStatusToCategory`, which misses non-standard 5xx statuses such as 520. */
        (error instanceof ForgeHttpError && error.status >= HttpStatus.InternalServerError)
    );
}

async function sendRequest(
    {
        method,
        url,
        headers,
        loginHint,
        body,
        rawBody,
        isBytes,
        fetch = globalThis.fetch,
    }: Readonly<ForgeRequestParams>,
    signal: AbortSignal | undefined,
): Promise<ForgeResponse> {
    const response = await fetch(url, {
        method,
        ...(signal
            ? {
                  signal,
              }
            : {}),
        headers: {
            Accept: isBytes ? '*/*' : 'application/json',
            ...createContentTypeHeader({
                body,
                rawBody,
            }),
            ...headers,
        },
        ...(rawBody
            ? {
                  body: rawBody.contents,
              }
            : body == undefined
              ? {}
              : {
                    body: JSON.stringify(body),
                }),
    });

    if (isBytes && response.ok) {
        return {
            status: response.status,
            headers: response.headers,
            body: new Uint8Array(await response.arrayBuffer()),
        };
    }

    const responseText = await response.text();
    const parsedBody = parseBody(responseText);

    if (response.ok) {
        return {
            status: response.status,
            headers: response.headers,
            body: parsedBody,
        };
    } else if (isRateLimited(response, responseText)) {
        throw new RateLimitedError({
            message: `${method} ${url} was rate limited (HTTP ${response.status}).`,
            resetAt:
                extractRateLimitReset(response.headers) ??
                (isSecondaryRateLimit(responseText)
                    ? /**
                       * GitHub documents waiting at least one minute before retrying a secondary rate limit that sends
                       * no reset header.
                       */
                      calculateRelativeDate(getNowInUtcTimezone(), {
                          minutes: 1,
                      })
                    : undefined),
        });
    } else if (response.status === HttpStatus.Unauthorized) {
        throw new ForgeAuthError({
            message: `${method} ${url} was rejected as unauthorized.`,
            loginHint,
        });
    } else {
        throw new ForgeHttpError({
            status: response.status,
            method,
            url,
            responseBody: parsedBody,
        });
    }
}

function createContentTypeHeader({
    body,
    rawBody,
}: Readonly<Pick<ForgeRequestParams, 'body' | 'rawBody'>>): Record<string, string> {
    if (rawBody) {
        return rawBody.contentType
            ? {
                  'Content-Type': rawBody.contentType,
              }
            : {};
    } else if (body == undefined) {
        return {};
    } else {
        return {
            'Content-Type': 'application/json',
        };
    }
}

function parseBody(text: string): unknown {
    if (!text) {
        return undefined;
    }
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

function isRateLimited(response: Readonly<Response>, responseText: string) {
    return (
        response.status === HttpStatus.TooManyRequests ||
        (response.status === HttpStatus.Forbidden &&
            (response.headers.get('x-ratelimit-remaining') === '0' ||
                response.headers.has('retry-after') ||
                /**
                 * GitHub's secondary rate limit 403s can come without either header, so the message
                 * is all that identifies them.
                 */
                isSecondaryRateLimit(responseText)))
    );
}

function isSecondaryRateLimit(responseText: string) {
    return /secondary rate limit/i.test(responseText);
}

/**
 * Reads when a rate limit resets from the standard `retry-after` header, in seconds or as an HTTP
 * date, or else from GitHub's `x-ratelimit-reset`.
 *
 * @category Internal
 */
export function extractRateLimitReset(headers: Readonly<Headers>) {
    const retryAfter = headers.get('retry-after');
    const resetEpoch = headers.get('x-ratelimit-reset');
    const retryAfterSeconds = retryAfter ? toMaybeNumber(retryAfter) : undefined;
    const retryAfterEpochMilliseconds = retryAfter ? Date.parse(retryAfter) : Number.NaN;
    const resetEpochSeconds = resetEpoch ? toMaybeNumber(resetEpoch) : undefined;

    if (retryAfterSeconds != undefined) {
        return calculateRelativeDate(getNowInUtcTimezone(), {
            seconds: retryAfterSeconds,
        });
    } else if (Number.isFinite(retryAfterEpochMilliseconds)) {
        return createUtcFullDate(retryAfterEpochMilliseconds);
    } else if (resetEpochSeconds == undefined) {
        return undefined;
    } else {
        return createUtcFullDate(
            convertDuration(
                {
                    seconds: resetEpochSeconds,
                },
                {
                    milliseconds: true,
                },
            ).milliseconds,
        );
    }
}
