import {AuthType} from '../../auth/auth.js';
import {type GitForgeParams} from '../../forge/git-forge.js';
import {createRoutedFetch, type MockRouteHandler} from '../../http/routed-fetch.mock.js';
import {type GiteaBaseForge} from './gitea-forge.js';
import {createGiteaUser} from './gitea-responses.mock.js';

/**
 * Creates a forge with a fake `fetch` that answers by method and path instead of by call order,
 * since many Gitea calls run concurrently. Route keys are `'<method> <path>'`, where the path is
 * relative to `/api/v1/repos/example-owner/example-repo`, or to `/api/v1` for paths outside the
 * repo, and stays URL encoded. An unknown route throws.
 *
 * @category Internal
 */
export function createGiteaTestForge<const Forge extends GiteaBaseForge>(
    ForgeClass: new (params: Readonly<GitForgeParams>) => Forge,
    routes: Readonly<Record<string, MockRouteHandler>>,
) {
    const repoPrefix = '/api/v1/repos/example-owner/example-repo';
    const {requests, fetch} = createRoutedFetch(({method, url}) => {
        const path = url.pathname.startsWith(repoPrefix)
            ? url.pathname.slice(repoPrefix.length)
            : url.pathname.replace('/api/v1', '');
        return routes[`${method} ${path}`];
    });

    return {
        requests,
        forge: new ForgeClass({
            repo: {
                host: 'gitea.example.com',
                owner: 'example-owner',
                name: 'example-repo',
            },
            auth: {
                type: AuthType.Token,
                token: 'fake-token',
            },
            fetch,
        }),
    };
}

/**
 * A route that answers with `body` as JSON, plus an `X-Total-Count` header when `totalCount` is
 * set.
 *
 * @category Internal
 */
export function respond(body: unknown, totalCount?: number | undefined) {
    return () => {
        return Response.json(body, {
            headers:
                totalCount == undefined
                    ? {}
                    : {
                          'x-total-count': String(totalCount),
                      },
        });
    };
}

/**
 * A route that answers with Gitea's 404 body.
 *
 * @category Internal
 */
export function respondNotFound() {
    return Response.json(
        {
            message: 'not found',
        },
        {
            status: 404,
        },
    );
}

/**
 * A route that answers with Gitea's 403 body.
 *
 * @category Internal
 */
export function respondForbidden() {
    return Response.json(
        {
            message: 'forbidden',
        },
        {
            status: 403,
        },
    );
}

/**
 * Answers the current user lookup with `viewer-user`.
 *
 * @category Internal
 */
export const viewerRoute: Readonly<Record<string, MockRouteHandler>> = {
    'GET /user': respond(
        createGiteaUser({
            login: 'viewer-user',
        }),
    ),
};

/**
 * Answers the server version lookup that capabilities come from.
 *
 * @category Internal
 */
export function createVersionRoute(version: string): Readonly<Record<string, MockRouteHandler>> {
    return {
        'GET /version': respond({
            version,
        }),
    };
}

/**
 * A paged route that answers each `page` with its entry in `pages`, and with `null` after the last,
 * the way Gitea answers an empty timeline page.
 *
 * @category Internal
 */
export function respondByPage(pages: ReadonlyArray<ReadonlyArray<unknown>>): MockRouteHandler {
    return (url) => {
        return Response.json(pages[Number(url.searchParams.page?.[0]) - 1] || null);
    };
}
