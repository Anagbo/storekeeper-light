# Version numbers

The app has one version number, so a merchant, the owner and support can say which build is running.

## The rule

MAJOR.MINOR.PATCH (for example 2.1.0):

- PATCH: fixes only.
- MINOR: new features (for example the PDF receipt, the signature amount).
- MAJOR: a change that breaks old data or old habits.

The live v2 is 2.0.0.

## Where the number lives

In `package.json`, and nowhere else. The build reads it and adds the commit it was built from. The end of
Settings shows both, for example `Version 2.0.0 (a1b2c3d)`.

## How to release

1. In the release commit, change the version in `package.json` and add an entry at the top of `CHANGELOG.md`.
2. Merge.
3. The owner tags `vX.Y.Z` and pushes.

The old tag `v2-release` stays, as another name for `v2.0.0`.

2.4.0 is this release (Owner (view only), the message of a new version, the Home Screen hint and the share sheet on
an iPhone or iPad, No profit yet, and small mends). The next free number is 2.4.1 (fixes) or 2.5.0 (features).
