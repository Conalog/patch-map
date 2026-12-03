# Engineering navigation

For JavaScript, start with [runtime ownership and focused checks](javascript-runtime.md).
The [SDK guide](../../packages/javascript/docs/README.md) owns the public API and
package commands. The [v1 storage contract](../../packages/javascript/docs/storage-v1.md)
owns the diagram format.

For Flutter, start at the [development environment](flutter-package.md) and
[native runtime](flutter-runtime/README.md). Shared SVG/font sources and preparation
belong to [shared assets](shared-assets.md). The release process belongs
to [release operations](releases.md).

The [system map](system-map.md) routes to these owners. Read the owning source
before its callers and keep state, frame publication and cleanup with their
existing owner. [Architecture](architecture.md) records repository boundaries;
[verification](verification.md) selects checks by changed risk. Update the owning
behavior document in the same change when its contract changes.
