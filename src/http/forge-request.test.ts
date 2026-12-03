import {assert, assertWrap} from '@augment-vir/assert';
import {createArray, HttpMethod} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {calculateRelativeDate, createUtcFullDate, getNowInUtcTimezone, isDateAfter} from 'date-vir';
import {ForgeAuthError} from '../errors/forge-auth.error.js';
import {ForgeHttpError} from '../errors/forge-http.error.js';
import {ForgeTimeoutError} from '../errors/forge-timeout.error.js';
import {RateLimitedError} from '../errors/rate-limited.error.js';
import {createMockFetch} from './create-mock-fetch.mock.js';
import {forgeRequest, type ForgeRequestParams} from './forge-request.js';

const baseParams: ForgeRequestParams = {
    method: HttpMethod.Get,
    url: 'https://forge.example.com/api/thing',
    headers: {
        Authorization: 'token fake-token',
    },
    loginHint: 'Fix your auth.',
};

describe(forgeRequest.name, () => {
    it('throws ForgeTimeoutError when the request outlasts the timeout', async () => {
        await assert.throws(
            forgeRequest({
                ...baseParams,
                timeout: {
                    milliseconds: 10,
                },
                async fetch(url, init) {
                    return await new Promise<Response>((resolve, reject) => {
                        init?.signal?.addEventListener('abort', () => {
                            reject(assertWrap.instanceOf(init.signal?.reason, Error));
                        });
                    });
                },
            }),
            {
                matchConstructor: ForgeTimeoutError,
            },
        );
    });
    it('rethrows a failed fetch that did not time out', async () => {
        await assert.throws(
            forgeRequest({
                ...baseParams,
                timeout: {
                    minutes: 1,
                },
                async fetch() {
                    return await Promise.reject(new TypeError('fetch failed'));
                },
            }),
            {
                matchConstructor: TypeError,
                matchMessage: 'fetch failed',
            },
        );
    });
    it('sends JSON and parses a JSON response', async () => {
        const fetch = createMockFetch([
            Response.json({
                id: 5,
            }),
        ]);
        const response = await forgeRequest({
            ...baseParams,
            method: HttpMethod.Post,
            body: {
                title: 'hi',
            },
            fetch,
        });

        assert.deepEquals(response.body, {
            id: 5,
        });
        assert.deepEquals(fetch.requests, [
            {
                url: baseParams.url,
                init: {
                    method: HttpMethod.Post,
                    headers: {
                        Accept: 'application/json',
                        'Content-Type': 'application/json',
                        Authorization: 'token fake-token',
                    },
                    body: '{"title":"hi"}',
                },
            },
        ]);
    });
    it('sends a raw body as-is, with its content type only when given', async () => {
        const contents = Uint8Array.from([
            1,
            2,
        ]);
        const formData = new FormData();
        formData.append('file', 'hi');
        const fetch = createMockFetch([
            Response.json({}),
            Response.json({}),
        ]);

        await forgeRequest({
            ...baseParams,
            method: HttpMethod.Post,
            rawBody: {
                contents,
                contentType: 'application/zip',
            },
            fetch,
        });
        await forgeRequest({
            ...baseParams,
            method: HttpMethod.Post,
            rawBody: {
                contents: formData,
            },
            fetch,
        });

        assert.deepEquals(
            fetch.requests.map(({init}) => {
                return {
                    headers: init?.headers,
                    body: init?.body,
                };
            }),
            [
                {
                    headers: {
                        Accept: 'application/json',
                        'Content-Type': 'application/zip',
                        Authorization: 'token fake-token',
                    },
                    body: contents,
                },
                {
                    headers: {
                        Accept: 'application/json',
                        Authorization: 'token fake-token',
                    },
                    body: formData,
                },
            ],
        );
    });
    it('resolves to the undecoded bytes with isBytes, and still maps failures', async () => {
        const bytes = Uint8Array.from([
            0,
            255,
            128,
        ]);
        const response = await forgeRequest({
            ...baseParams,
            isBytes: true,
            fetch: createMockFetch([
                new Response(bytes),
            ]),
        });

        assert.deepEquals(response.body, bytes);
        await assert.throws(
            forgeRequest({
                ...baseParams,
                isBytes: true,
                fetch: createMockFetch([
                    new Response('nope', {
                        status: 404,
                    }),
                ]),
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
    });
    it('parses empty and non-JSON bodies', async () => {
        const fetch = createMockFetch([
            new Response(undefined, {
                status: 204,
            }),
            new Response('plain text'),
        ]);

        assert.isUndefined(
            (
                await forgeRequest({
                    ...baseParams,
                    fetch,
                })
            ).body,
        );
        assert.strictEquals(
            (
                await forgeRequest({
                    ...baseParams,
                    fetch,
                })
            ).body,
            'plain text',
        );
        assert.isUndefined(fetch.requests[0]?.init?.body);
    });
    it('throws an auth error with the login hint on 401', async () => {
        await assert.throws(
            forgeRequest({
                ...baseParams,
                fetch: createMockFetch([
                    new Response('', {
                        status: 401,
                    }),
                ]),
            }),
            {
                matchConstructor: ForgeAuthError,
                matchMessage: 'Fix your auth.',
            },
        );
    });
    it('reads the reset time from x-ratelimit-reset', async () => {
        const error = await forgeRequest({
            ...baseParams,
            fetch: createMockFetch([
                new Response('', {
                    status: 403,
                    headers: {
                        'x-ratelimit-remaining': '0',
                        'x-ratelimit-reset': '1800000000',
                    },
                }),
            ]),
        }).catch((caught: unknown) => caught);

        assert.instanceOf(error, RateLimitedError);
        assert.strictEquals(error.resetAt?.year, 2027);
    });
    it('reads the reset time from retry-after', async () => {
        const error = await forgeRequest({
            ...baseParams,
            fetch: createMockFetch([
                new Response('', {
                    status: 403,
                    headers: {
                        'retry-after': '60',
                    },
                }),
            ]),
        }).catch((caught: unknown) => caught);

        assert.instanceOf(error, RateLimitedError);
        assert.isDefined(error.resetAt);
    });
    it('prefers an HTTP-date retry-after over x-ratelimit-reset', async () => {
        const error = await forgeRequest({
            ...baseParams,
            fetch: createMockFetch([
                new Response('', {
                    status: 429,
                    headers: {
                        'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT',
                        'x-ratelimit-reset': '1800000000',
                    },
                }),
            ]),
        }).catch((caught: unknown) => caught);

        assert.instanceOf(error, RateLimitedError);
        assert.deepEquals(error.resetAt, createUtcFullDate('2026-10-21T07:28:00.000Z'));
    });
    it('waits a minute for a secondary rate limit reported only in its body', async () => {
        const error = await forgeRequest({
            ...baseParams,
            fetch: createMockFetch([
                Response.json(
                    {
                        message: 'You have exceeded a secondary rate limit.',
                    },
                    {
                        status: 403,
                    },
                ),
            ]),
        }).catch((caught: unknown) => caught);

        assert.instanceOf(error, RateLimitedError);
        assert.isTrue(
            isDateAfter({
                fullDate: assertWrap.isDefined(error.resetAt),
                relativeTo: calculateRelativeDate(getNowInUtcTimezone(), {
                    seconds: 50,
                }),
            }),
        );
    });
    it('rate limits on 429 without a reset time', async () => {
        const error = await forgeRequest({
            ...baseParams,
            fetch: createMockFetch([
                new Response('', {
                    status: 429,
                }),
            ]),
        }).catch((caught: unknown) => caught);

        assert.instanceOf(error, RateLimitedError);
        assert.isUndefined(error.resetAt);
    });
    it('throws an http error with the response body for other failures', async () => {
        const error = await forgeRequest({
            ...baseParams,
            fetch: createMockFetch([
                Response.json(
                    {
                        message: 'Not Found',
                    },
                    {
                        status: 404,
                    },
                ),
            ]),
        }).catch((caught: unknown) => caught);

        assert.instanceOf(error, ForgeHttpError);
        assert.deepEquals(error.responseBody, {
            message: 'Not Found',
        });
    });
    it('does not retry by default', async () => {
        const fetch = createMockFetch([
            new Response('', {
                status: 502,
            }),
            new TypeError('network'),
        ]);

        await assert.throws(
            forgeRequest({
                ...baseParams,
                fetch,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
        await assert.throws(
            forgeRequest({
                ...baseParams,
                fetch,
            }),
            {
                matchConstructor: TypeError,
            },
        );
        assert.isLengthExactly(fetch.requests, 2);
    });
    it('retries 5xx and network failures when retryable', async () => {
        const fetch = createMockFetch([
            new Response('', {
                status: 500,
            }),
            new TypeError('network'),
            Response.json('done'),
        ]);
        const response = await forgeRequest({
            ...baseParams,
            isRetryable: true,
            fetch,
        });

        assert.strictEquals(response.body, 'done');
        assert.isLengthExactly(fetch.requests, 3);
    });
    it('does not retry errors that are not retryable, even for reads', async () => {
        const fetch = createMockFetch([
            new Response('nope', {
                status: 404,
            }),
        ]);

        await assert.throws(
            forgeRequest({
                ...baseParams,
                isRetryable: true,
                fetch,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
        assert.isLengthExactly(fetch.requests, 1);
    });
    it('fetches at most 3 times for 5xx responses', async () => {
        const fetch = createMockFetch(
            createArray(4, () => {
                return new Response('', {
                    status: 502,
                });
            }),
        );

        await assert.throws(
            forgeRequest({
                ...baseParams,
                isRetryable: true,
                fetch,
            }),
            {
                matchConstructor: ForgeHttpError,
            },
        );
        assert.isLengthExactly(fetch.requests, 3);
    });
    it('gives up after the max retries', async () => {
        const fetch = createMockFetch([
            new TypeError('network'),
            new TypeError('network'),
            new TypeError('network'),
        ]);

        await assert.throws(
            forgeRequest({
                ...baseParams,
                isRetryable: true,
                fetch,
            }),
            {
                matchConstructor: TypeError,
            },
        );
        assert.isLengthExactly(fetch.requests, 3);
    });
});
