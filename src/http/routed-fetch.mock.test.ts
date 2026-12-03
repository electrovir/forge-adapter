import {assert} from '@augment-vir/assert';
import {HttpMethod} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {assertGraphqlSyntax, createRoutedFetch} from './routed-fetch.mock.js';

describe(createRoutedFetch.name, () => {
    it('records a request without a route and throws for it', async () => {
        const {requests, fetch} = createRoutedFetch(() => undefined);

        await assert.throws(
            fetch('https://example.com/missing', {
                method: HttpMethod.Get,
            }),
            {
                matchMessage: 'No mock route for GET https://example.com/missing',
            },
        );
        assert.isLengthExactly(requests, 1);
    });

    it('defaults the method to GET and accepts URL and Request inputs', async () => {
        const {requests, fetch} = createRoutedFetch(() => {
            return () => new Response();
        });

        await fetch(new URL('https://example.com/url'));
        await fetch(
            new Request('https://example.com/request', {
                method: HttpMethod.Post,
                headers: {
                    Authorization: 'token fake',
                },
                body: '{"a":1}',
            }),
        );

        assert.deepEquals(
            requests.map((request) => {
                return {
                    method: request.method,
                    path: request.url.pathname,
                    body: request.body,
                    authorization: request.authorization,
                };
            }),
            [
                {
                    method: 'GET',
                    path: '/url',
                    body: undefined,
                    authorization: null,
                },
                {
                    method: 'POST',
                    path: '/request',
                    body: {
                        a: 1,
                    },
                    authorization: 'token fake',
                },
            ],
        );
    });
});

describe(assertGraphqlSyntax.name, () => {
    it('throws for a GraphQL query with a syntax error', () => {
        assert.throws(
            () => {
                assertGraphqlSyntax({
                    pathname: '/api/graphql',
                    body: {
                        query: 'query { viewer { login }',
                    },
                });
            },
            {
                matchMessage: 'Syntax Error',
            },
        );
    });
    it('accepts a valid query with variables', () => {
        assert.isUndefined(
            assertGraphqlSyntax({
                pathname: '/graphql',
                body: {
                    query: 'query ($login: String!) { user(login: $login) { id } }',
                    variables: {
                        login: 'example-user',
                    },
                },
            }),
        );
    });
});
