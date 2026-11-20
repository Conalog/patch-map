# Engineering navigation

JavaScript implementation and verification start at the
[rebuild implementation plan](../rebuild/IMPLEMENTATION-PLAN.md). Read the
[agreed requirements](../rebuild/SPEC.md), [v1 storage contract](../rebuild/STORAGE-V1.md),
[decisions](../rebuild/DECISIONS.md) and [status](../rebuild/STATUS.md) before changing
behavior. The [package documentation](../../packages/javascript/docs/README.md)
owns implemented local APIs and commands.

For Flutter, start at the [development environment](flutter-package.md) and
[native runtime](flutter-runtime/README.md). Shared SVG/font sources and preparation
belong to [shared assets](shared-assets.md); the preserved release process belongs
to [release operations](releases.md).

The [system map](system-map.md) routes to these owners. Read the owning source
before its callers and keep state, frame publication and cleanup with their
existing owner. [Architecture](architecture.md) records repository boundaries;
[verification](verification.md) selects checks by changed risk. Update the owning
behavior document in the same change when its contract changes.
