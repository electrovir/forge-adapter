import {assertWrap} from '@augment-vir/assert';
import {parseUrl} from 'url-vir';
import {assertGraphqlSyntax} from './routed-fetch.mock.js';

/**
 * A fake `fetch` that returns (or throws) `responses` in order and records every request.
 *
 * @category Internal
 */
export function createMockFetch(
    responses: ReadonlyArray<Response | Error>,
): typeof globalThis.fetch & {requests: {url: string; init: RequestInit | undefined}[]} {
    const requests: {url: string; init: RequestInit | undefined}[] = [];

    return Object.assign(
        async (url: string | URL | Request, init?: RequestInit) => {
            const response = responses[requests.length];
            requests.push({
                url: assertWrap.isString(url),
                init,
            });
            assertGraphqlSyntax({
                pathname: parseUrl(assertWrap.isString(url)).pathname,
                body: init?.body,
            });
            if (response instanceof Error) {
                throw response;
            }
            return await Promise.resolve(assertWrap.isDefined(response));
        },
        {
            requests,
        },
    );
}
