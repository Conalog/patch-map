# Shared package assets

`shared/assets/` owns the committed SVG icons, Fira Code font payloads, license
and native-font provenance. JavaScript and Flutter publication artifacts are
self-contained; consumers do not need the repository or its preparation tools.

The private Three.js tarball embeds the canonical SVGs and bundles the WOFF2
bytes into a lazy module with their SIL Open Font License. Built-in images use
`builtin:` references. The JavaScript converter uses the canonical dashboard SVGs
for `cloud-alert` and `inverter-frame`. Hosts supply other images through the asset catalog.

## Sources and outputs

| Input | JavaScript | Flutter |
| --- | --- | --- |
| `shared/assets/icons/*.svg` | SVG data URLs embedded in the Three.js tarball | generated `assets/icons/` |
| `shared/assets/fonts/FiraCode-VF.woff2` | lazy binary module in the Three.js tarball | generated `assets/fonts/FiraCode-VF.woff2` |
| `shared/assets/fonts/FiraCode-VF.ttf` | unused | generated native font |
| `shared/assets/fonts/LICENSE.txt` | `FiraCode-OFL.txt` in the Three.js tarball | generated font license |
| `shared/assets/fonts/provenance.json` | unused | generated native-font provenance |

WOFF2 and TTF are intentional distribution formats, not package-local copies.
The TTF is preconverted; preparation does not run font conversion. Provenance
pins the source and native hashes, conversion tool and verified font properties.
Changing either font requires updating and reviewing that record.

`verification/assets/catalog.mjs` owns the reviewed inventory, consumer packages
and generated output paths. Preparation and release planning read that same
catalog; null targets are consumed directly by the JavaScript build.
`verification/assets/prepare.mjs` owns source checks and output preparation.
Preparation rejects unknown source files and unsafe source paths before writing,
then requires and reads only the selected consumer's inputs. JavaScript validates
the WOFF2 signature but does not require native TTF or provenance. Flutter and the
default complete-inventory read validate every canonical input and native-font
provenance. Generated Flutter assets and the JavaScript license copy
are ignored by Git. Only their canonical inputs and tooling are committed.

## Local development and packaging

From the repository root, using Node 22:

```sh
npm run assets:prepare                 # current root command: Flutter only
```

The historical JavaScript build/prepack prepared its license and read SVG/font
sources directly. The Three.js rebuild uses `npm run pack:local` from
`packages/javascript` to include the icons, font and license from `shared/assets/`.
Flutter's repository analyze/test/package commands prepare assets before pub
resolution and before creating the alternate-SDK example copy. Native host CI
and Dart candidate CI prepare them before their direct Flutter commands.

When invoking Flutter directly, including a checkout used as a path dependency,
run preparation before the first pub/test/run/build command and after changing
canonical assets. Preparation is synchronous, skips byte-identical outputs and
removes stale files only inside the wholly generated Flutter `assets/` tree.
Do not edit generated copies. No background synchronization or committed copies
are required.

Pub's package-local `.pubignore` and npm's explicit file allowlist include the
generated resources. The installed-consumer gates check actual artifact bytes
and loading. Registry publication extracts the previously qualified artifact;
it does not regenerate resources after qualification.

## Change routing and verification

Shared sources and preparation tooling select their consuming package CI gates. Release
planning routes shared SVG, WOFF2, license and preparation changes to both
package histories before applying each package's published SHA boundary. Only
`catalog.mjs` and `prepare.mjs` are asset generators for release routing; asset tests
and documentation do not create consumer release notes. Unknown shared inputs
conservatively affect both consumers. Native TTF/provenance-only changes affect
Dart releases. Version and registry operations
remain [independent](releases.md).

Source evidence fingerprints include canonical assets and preparation tooling,
excluding generated copies. Artifact hashes separately bind the prepared bytes.
Native build receipts additionally require actual prepared asset hashes matching
canonical bytes; the [evidence collector](../../verification/conformance/collect-evidence.md)
provides a native snapshot command that rejects stale copies.
Canonical input or generator changes invalidate evidence; merely preparing an
unchanged checkout does not change its source identity.

Run `node --test verification/assets/*.test.mjs` for preparation, inventory,
drift and symlink checks. Asset-path changes also require the focused JavaScript
asset tests, npm installed-artifact gate and Flutter installed-consumer gate on
both SDK roles; native workflow changes require host builds. Follow
[verification policy](verification.md) for other changed risks.
