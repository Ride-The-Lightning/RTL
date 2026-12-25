<!-- Target the current Release-x.y.z branch, not master. See CONTRIBUTING.md. -->

## What and why

<!-- What this changes and the issue it addresses (Fixes #N). For a bug fix, state the root cause. -->

## Testing

<!-- What you ran and what you saw: lint, test, `npm run check`, the docker fixture.
     If the change makes a difference a user can see at a glance, before and after screenshots
     of the same screen; if the only difference is a value, state the before and after values;
     if it is a frontend change with nothing visible to show, say so.
     For auth, CSRF, cookie or static-serving changes, the result of docker/scripts/verify-sso.sh. -->

## Risk

<!-- What could break, and for whom: which implementation (LND / CLN / Eclair), which setups
     (standalone, reverse proxy, bundled with SSO), and whether an upgrade from the previous
     release needs anything. Say "low" and why if that is the case. -->

## Checklist

- [ ] `npm run lint`, `npm run test` and `npm run check` pass locally
- [ ] The same change is made in the other two implementations, or the PR says why not
- [ ] A bug fix has a regression test that fails without it, in each implementation it changes, or the PR says why none applies
- [ ] Before and after screenshots are posted if the change makes a difference a user can see at a glance
- [ ] Release note added in `release-notes/`
