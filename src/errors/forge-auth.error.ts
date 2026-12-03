/**
 * Thrown when a credential can't be obtained or the forge rejects it.
 *
 * @category Error
 */
export class ForgeAuthError extends Error {
    public override readonly name = 'ForgeAuthError';
    /** What the user should do to fix auth, such as running `gh auth login`. Appended to `message`. */
    public readonly loginHint: string;

    constructor({message, loginHint}: Readonly<{message: string; loginHint: string}>) {
        super(`${message} ${loginHint}`);
        this.loginHint = loginHint;
    }
}
