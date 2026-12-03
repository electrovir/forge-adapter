import {log} from '@augment-vir/common';
import {AuthType, createForge, ForgeType, PullRequestState} from '../index.js';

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
