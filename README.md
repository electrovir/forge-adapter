# forge-adapter

<!-- cspell:words glab -->

One API for git forges: GitHub, GitLab, Gitea, and Forgejo.

-   Detects the forge, host, owner, and repo name from a local checkout's git remote.
-   Reads tokens from a direct value, environment variables, or the forge's own CLI login (`gh` for GitHub, `glab` for GitLab, `gt` for Gitea, `fj` for Forgejo).
-   Sends forge API requests with auth, rate limit, and HTTP failures mapped to typed errors (`ForgeAuthError`, `RateLimitedError`, `ForgeHttpError`). Reads can be retried. Writes never are.
-   Collects paginated results up to a max count.
-   Safe to import in the browser. Node.js-only features (CLI tokens, env tokens, repo detection) are loaded with dynamic imports, so they only fail when actually called in the browser. github.com, gitlab.com, gitea.com, and codeberg.org all allow cross-origin requests. A self-hosted Gitea or Forgejo server needs `[cors] ENABLED = true` in its config.
-   GitLab: GraphQL includes need GitLab 16.5 or newer.

Reference docs: https://electrovir.github.io/forge-adapter

## Install

```sh
npm i forge-adapter
```

## Usage

List a GitHub repo's open pull requests, using your `gh` login:

<!-- example-link: src/readme-examples/list-pull-requests.example.ts -->

```TypeScript
import {log} from '@augment-vir/common';
import {AuthType, createForge, ForgeType, PullRequestState} from 'forge-adapter';

const forge = createForge({
    forgeType: ForgeType.Github,
    repo: {
        owner: 'electrovir',
        name: 'forge-adapter',
    },
    /** Use the token that the `gh` CLI is logged in with. */
    auth: {
        type: AuthType.Cli,
    },
});

const pullRequests = await forge.listPullRequests({
    state: PullRequestState.Open,
    maxCount: 200,
});

log.info(
    [
        ...pullRequests.items.map(
            (pullRequest) => `#${pullRequest.number} ${pullRequest.title} ${pullRequest.url}`,
        ),
        pullRequests.isTruncated ? '(more open pull requests were not fetched)' : '',
    ].join('\n'),
);
```

## Releases and CI

Create a release, attach a file, and look at the latest CI runs. Every one of these takes the forge's capabilities into account: check `forge.getCapabilities()` first, or catch `UnsupportedForgeOperationError`.

```TypeScript
const release = await forge.createRelease({tagName: 'v1.0.0'});
await forge.uploadReleaseAsset({releaseId: release.id, name: 'build.zip', contents: bytes});
const runs = await forge.listCiRuns({workflow: 'tests.yml', branch: 'main', maxCount: 5});
const jobs = await forge.listCiJobs({ciRunId: runs.items[0].id});
```

Inside a CI job, `detectCiContext` reads the repo, ref, commit, and run from the job's environment variables (GitHub Actions, Gitea Actions, Forgejo Actions, and GitLab CI), so no git checkout or remote lookup is needed. It returns `undefined` outside of CI. `token` is only set when the CI system puts one in the environment: map `GITHUB_TOKEN` into the job's `env` on GitHub (`GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}`) and `GITEA_TOKEN` on Gitea (`GITEA_TOKEN: ${{ secrets.GITEA_TOKEN }}`). Forgejo's runner sets `FORGEJO_TOKEN` itself. `GITHUB_TOKEN` is only ever read on GitHub, so a GitHub token is never sent to a Gitea or Forgejo server. On GitLab `token` is always `undefined`, since `CI_JOB_TOKEN` only authenticates a limited set of API endpoints: map a personal or project access token from a CI/CD variable of your own (such as `GITLAB_TOKEN`) and pass it as `AuthType.Env` or `AuthType.Token`.

```TypeScript
import {AuthType, createForge, detectCiContext} from 'forge-adapter';

const ci = detectCiContext();

if (ci) {
    const forge = createForge({
        forgeType: ci.forgeType,
        repo: ci.repo,
        serverUrl: ci.serverUrl,
        auth: {type: AuthType.Token, token: ci.token || ''},
    });
}
```

## CLI

Print the forge repo detected from the current directory's git remote (`origin` by default):

```sh
npx forge-adapter repo --remote upstream
```

Check that auth works and print the logged in user:

```sh
npx forge-adapter auth
```

Run any forge method, with its params as JSON. The result prints as JSON, or as `null` when the method has none:

```sh
npx forge-adapter call getPullRequest '{"number": 5}'
```

Every command takes these flags:

-   `--repo owner/name`: use this repo instead of detecting it from git. Without it, `auth` and the host-scoped `call` methods (such as `getCurrentUser` and `searchPullRequests`) need no git checkout when `--host`, `--server-url`, or `--forge` says which forge to use.
-   `--forge github|gitlab|gitea|forgejo`: the forge type, when it can't be inferred from the host.
-   `--host git.example.com`: the forge's host, such as a self-hosted server.
-   `--server-url http://git.example.com/git`: the forge's root URL, for a server on plain HTTP or installed under a sub-path.
-   `--auth cli|env:VARIABLE_NAME`: where to read the token from. Defaults to the forge's CLI login.
