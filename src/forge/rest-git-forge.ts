import {assertWrap} from '@augment-vir/assert';
import {type HttpMethod, type PartialWithUndefined} from '@augment-vir/common';
import {assertWrapValidShape, type Shape} from 'object-shape-tester';
import {buildUrl, UrlEncoding} from 'url-vir';
import {createCachedCredential, getLoginHint} from '../auth/auth.js';
import {forgeTerms, type ForgeTerms, type ForgeType} from '../data/forge-type.js';
import {type RepoRef} from '../data/repo-ref.js';
import {forgeRequest, type ForgeRequestParams, type RawRequestBody} from '../http/forge-request.js';
import {createForgeLinks, type ForgeLinks} from './forge-links.js';
import {GitForge, resolveGitForgeParams, type GitForgeParams} from './git-forge.js';
import {type ServerUrl} from './server-url.js';

/**
 * Params for {@link RestGitForge.rest}.
 *
 * @category Internal
 */
export type ForgeRestParams<ResponseShape extends Shape> = {
    method: HttpMethod;
    /**
     * Path segments after the forge's API root, such as `['repos', owner, name, 'pulls', 5]`. Each
     * segment is URL encoded, so pass them unencoded: a segment containing `/` stays one segment.
     */
    paths: ReadonlyArray<string | number>;
    /** Validates the response body. Extra keys are allowed. */
    responseShape: ResponseShape;
} & PartialWithUndefined<{
    /** Query params. `undefined` values are left out. */
    search: Readonly<Record<string, string | number | boolean | undefined>>;
    /** Sent as JSON. */
    body: unknown;
    /** Sent as-is instead of `body`, such as a file upload. */
    rawBody: Readonly<RawRequestBody>;
    /**
     * Retry network failures and 5xx responses. Only set this for reads.
     *
     * @default false
     */
    isRetryable: boolean;
}>;

/**
 * The connection every built-in forge shares: the resolved repo, credential, and a REST client.
 * Subclass {@link GitForge} instead to fake a forge in tests.
 *
 * @category Internal
 */
export abstract class RestGitForge extends GitForge {
    public readonly host: string;
    public readonly repo: Readonly<RepoRef> | undefined;
    public readonly terms: Readonly<ForgeTerms>;
    public readonly links: Readonly<ForgeLinks>;
    /** Where the server's API and web pages are, from `GitForgeParams.serverUrl`. */
    public readonly serverUrl: Readonly<ServerUrl>;

    /** The origin that API paths are appended to, after `serverUrl.basePaths`. */
    protected readonly apiOrigin: string;
    /** Spread into every `forgeRequest` call, including GraphQL ones. */
    protected readonly requestDefaults: Readonly<
        Pick<ForgeRequestParams, 'loginHint' | 'fetch' | 'timeout'>
    >;
    /** Resolves the token on first use, then reuses it. */
    protected readonly getCredential: ReturnType<typeof createCachedCredential>;
    /** Path segments that every REST path starts with, such as `['api', 'v1']`. */
    protected abstract readonly restPathPrefix: ReadonlyArray<string>;

    /** `forgeType` picks the default host and how the credential is resolved. */
    constructor(params: Readonly<GitForgeParams>, forgeType: ForgeType) {
        super();
        const {host, repo, auth, serverUrl} = resolveGitForgeParams({
            ...params,
            forgeType,
        });
        this.host = host;
        this.repo = repo;
        this.terms = forgeTerms[forgeType];
        this.serverUrl = serverUrl;
        this.links = createForgeLinks({
            forgeType,
            host,
            serverUrl,
            repo,
        });
        this.apiOrigin = serverUrl.origin;
        this.requestDefaults = {
            loginHint: getLoginHint({
                auth,
                forgeType,
                serverOrigin: serverUrl.origin,
            }),
            fetch: params.fetch,
            timeout: params.timeout,
        };
        this.getCredential = createCachedCredential({
            auth,
            forgeType,
            serverOrigin: serverUrl.origin,
        });
    }

    /**
     * Sends a REST request with this forge's auth and errors already handled. Use this for anything
     * the unified API doesn't cover.
     */
    public async rest<const ResponseShape extends Shape>(
        params: Readonly<ForgeRestParams<ResponseShape>>,
    ) {
        return (await this.request(params)).body;
    }

    /**
     * Copies this forge with `repo` swapped in, instead of calling the constructor again, so that a
     * subclass's constructor args and state carry over. Every other field is shared or copied as
     * is, so a subclass that caches anything per repo must override this to reset it.
     */
    protected createForRepo(repo: Readonly<RepoRef>): this {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
        return Object.assign(Object.create(Object.getPrototypeOf(this)) as this, this, {
            repo,
            links: createForgeLinks({
                forgeType: this.forgeType,
                host: this.host,
                serverUrl: this.serverUrl,
                repo,
            }),
        });
    }

    /** The headers that authenticate a REST request, plus any the forge requires on every one. */
    protected abstract createRestHeaders(token: string): Record<string, string>;

    /**
     * Same as {@link RestGitForge.rest}, but also resolves to the response status and headers, for
     * paging and for routes whose answer is the status itself.
     */
    protected async request<const ResponseShape extends Shape>({
        responseShape,
        ...params
    }: Readonly<ForgeRestParams<ResponseShape>>) {
        const response = await this.sendRequest(params);

        return {
            status: response.status,
            headers: response.headers,
            body: assertWrapValidShape(response.body, responseShape),
        };
    }

    /** Same as {@link RestGitForge.request} but resolves to the unparsed response bytes. */
    protected async requestBytes(
        params: Readonly<Omit<ForgeRestParams<Shape>, 'responseShape' | 'body' | 'rawBody'>>,
    ) {
        const response = await this.sendRequest({
            ...params,
            isBytes: true,
        });

        return {
            status: response.status,
            headers: response.headers,
            bytes: assertWrap.instanceOf(response.body, Uint8Array),
        };
    }

    /** Shared by {@link RestGitForge.request} and {@link RestGitForge.requestBytes}. */
    protected async sendRequest({
        method,
        paths,
        search,
        body,
        rawBody,
        isRetryable,
        isBytes,
    }: Readonly<
        Omit<ForgeRestParams<Shape>, 'responseShape'> & PartialWithUndefined<{isBytes: boolean}>
    >) {
        /** A `.` or `..` segment is resolved by the URL parser, so it could leave the API root. */
        if (paths.some((path) => path === '.' || path === '..')) {
            throw new Error("Refusing to send a request with a '.' or '..' path segment.");
        }

        return await forgeRequest({
            method,
            url: buildUrl(
                this.apiOrigin,
                {
                    /** `buildUrl` never encodes paths, only search values. */
                    paths: [
                        ...this.serverUrl.basePaths,
                        ...this.restPathPrefix,
                        ...paths,
                    ].map((path) => encodeURIComponent(path)),
                    search,
                },
                {
                    encoding: UrlEncoding.Encode,
                },
            ).href,
            headers: this.createRestHeaders((await this.getCredential()).token),
            body,
            rawBody,
            isRetryable,
            isBytes,
            ...this.requestDefaults,
        });
    }
}
