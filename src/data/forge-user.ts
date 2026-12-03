import {defineShape} from 'object-shape-tester';

/**
 * Shape definition for {@link ForgeUser}.
 *
 * @category Internal
 */
export const forgeUserShape = defineShape({
    username: '',
    /** The name the user set for themselves. Empty for bots and users who haven't set one. */
    displayName: '',
    avatarUrl: '',
    profileUrl: '',
    /** Bots and apps, such as Renovate or an AI reviewer. */
    isBot: false,
});

/**
 * A user or bot account on a forge.
 *
 * @category Internal
 */
export type ForgeUser = typeof forgeUserShape.runtimeType;
