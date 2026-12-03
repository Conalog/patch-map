# Contributing to PatchMap

## Setup

Use Node.js 22 for local repository work, matching `.nvmrc`. JavaScript
setup, implemented APIs and current limits belong to the
[local package documentation](packages/javascript/docs/README.md).
Publication toolchains are separate from local development; see
[release operations](docs/engineering/releases.md).

```sh
nvm use
npm ci
cd packages/javascript
npm ci --ignore-scripts
```

## Find the owner

Flutter package work uses the [Flutter package workflow](docs/engineering/flutter-package.md).
Its SDK pin and checks are independent of the JavaScript rebuild. The
[independent release operations](docs/engineering/releases.md) preserve the
Flutter and historical npm process; the private JavaScript rebuild has no
qualified publication path.

Start with the [engineering fast path](docs/engineering/README.md). Its
[system map](docs/engineering/system-map.md) routes each feature to the narrow
source owner and focused tests. The [verification policy](docs/engineering/verification.md)
selects final gates by changed risk.

## Pull requests

Keep pull requests focused. Describe the owned boundary, invariants preserved,
and checks run. JavaScript behavior changes update the owning page under
`packages/javascript/docs/` in the same change. Flutter consumer changes update
its [package README](packages/flutter/README.md) and the affected existing
[runtime contract owner](docs/engineering/flutter-runtime/README.md).
