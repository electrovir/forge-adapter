import {assertWrap, check} from '@augment-vir/assert';
import {type MaybePromise} from '@augment-vir/common';
import {parse} from 'graphql';
import {assertWrapValidShape, defineShape} from 'object-shape-tester';
import {parseUrl} from 'url-vir';

const graphqlBodyShape = defineShape({
    query: '',
});

/**
 * Throws when a request to a `/graphql` endpoint has a query with a GraphQL syntax error, so mocked
 * tests catch a malformed query that only a real server would otherwise reject. Requests to other
 * paths pass through unchecked. A string `body` is parsed as JSON first.
 *
 * @category Internal
 */
export function assertGraphqlSyntax({
    pathname,
    body,
}: Readonly<{
    pathname: string;
    body: unknown;
}>) {
    if (pathname.endsWith('/graphql')) {
        parse(
            assertWrapValidShape(check.isString(body) ? JSON.parse(body) : body, graphqlBodyShape)
                .query,
        );
    }
}

/**
 * One request sent to a {@link createRoutedFetch} `fetch`. `url.pathname` is still URL encoded.
 *
 * @category Internal
 */
export type MockRequest = {
    method: string;
    url: ReturnType<typeof parseUrl>;
    /** The parsed JSON body. */
    body: unknown;
    authorization: string | null;
};

/**
 * Answers one mocked request.
 *
 * @category Internal
 */
export type MockRouteHandler = (
    url: Readonly<MockRequest['url']>,
    body: unknown,
) => MaybePromise<Response>;

/**
 * Creates a fake `fetch` that answers each request with the handler `findHandler` picks for it,
 * instead of by call order, since forges send many requests concurrently. Records every request,
 * and throws for one without a handler.
 *
 * @category Internal
 */
export function createRoutedFetch(
    findHandler: (request: Readonly<MockRequest>) => MockRouteHandler | undefined,
) {
    const requests: MockRequest[] = [];

    async function fetch(input: string | URL | Request, init?: Readonly<RequestInit>) {
        const inputRequest = input instanceof Request ? input : undefined;
        /** Awaiting only when needed keeps concurrent requests recorded in the order they were sent. */
        const body = init?.body ?? (inputRequest ? await inputRequest.clone().text() : undefined);
        const request: MockRequest = {
            method: init?.method || inputRequest?.method || 'GET',
            url: parseUrl(
                input instanceof Request ? input.url : input instanceof URL ? input.href : input,
            ),
            body: body ? JSON.parse(assertWrap.isString(body)) : undefined,
            authorization: new Headers(init?.headers ?? inputRequest?.headers).get('Authorization'),
        };
        requests.push(request);
        assertGraphqlSyntax({
            pathname: request.url.pathname,
            body: request.body,
        });

        const handler = findHandler(request);
        if (!handler) {
            throw new Error(`No mock route for ${request.method} ${request.url.href}`);
        }
        return await handler(request.url, request.body);
    }

    return {
        requests,
        fetch,
    };
}
