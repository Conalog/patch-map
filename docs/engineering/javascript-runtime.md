# JavaScript 뷰어 구현

[저장 문서](../../packages/javascript/docs/storage-v1.md)는 입력 형식을, [SDK 문서](../../packages/javascript/docs/README.md)는 공개 API와 실행 명령을 정의한다. 서비스는 도면 조회, 업무 계산, 저장을 담당한다. 뷰어는 전달받은 도면과 실행 중 변경을 바탕으로 표시와 포인터 입력을 처리한다.

## 구조 해석과 변경 수락

- `src/structure.mjs`는 구조 ID, 격자 점유, 결선과 계층을 해석하고 객체에서 결선으로 이어지는 역참조를 만든다. `/headless`의 `createReader`도 이 경로를 사용하며 외형 조회 시에만 `src/layout-bindings.mjs`에서 배치 외형을 해석한다. DOM, Three.js, 트리 배치 모듈은 필요하지 않다.
- `src/stored-appearance.mjs`는 공유 정의와 예외를 해석해 구조 ID에 표현을 연결한다. 같은 초기화에서 동일한 정의와 예외 조합은 해석 결과를 공유한다. `src/tree-view.mjs`의 트리 투영은 여러 화면 노드가 같은 논리 ID를 참조할 수 있으며 구조 조회·선택 이벤트는 원래 ID를 사용한다.
- `src/core.mjs`는 뷰별 실행 상태를 소유한다. 전체 변경 배치를 검증한 뒤 한 리비전으로 반영한다. 잘못된 행이 있으면 값·리비전·변경 통지가 그대로다. 같은 ID의 행은 순서대로 적용하며 요소 변경은 해당 객체에만 저장한다. `null` 복원은 장면이나 셀의 예외까지 적용한 작성값을 사용한다.
- `src/editor.mjs`는 저장 문서에서 시작한 편집 이력을 소유한다. `createEditor(host, mapData)`는 기존 배치도 뷰어를 마운트하고, 확정된 위치와 결선을 뷰 코어에 반영한다. 드래그 미리보기는 뷰에만 적용한다. 에디터 핸들의 문서 수정은 편집 연산을 거친다.
- `editor.export()`는 편집 세션의 확정본을 반환한다. 압축을 요청하면 `src/snapshot.mjs`가 확정본의 표현을 재인코딩하고 검증한다. 렌더러가 실패해도 마지막 확정본은 내보낼 수 있다.
- 선택 변형 도구는 발행된 프레임의 표시 기하와 카메라를 사용한다. `editor-transform.mjs`가 크기·회전 연산을 계산하고, `editor-transform-controls.mjs`가 포인터 수명과 화면 경계를 관리한다. 미리보기와 확정은 기존 편집 세션의 기하 및 이력 경로를 사용한다.
- 렌더러는 표현 전체를 다시 해석하는 대신 변경 ID와 영향을 모아 필요한 자료를 갱신한다. 요소 속성 변경은 해당 요소, 배치·크기 변경은 영향을 받는 선택 영역과 결선까지 표시 갱신 대상으로 잡는다. 카메라 이동은 화면 기하·가시 범위·텍스트 LOD에 반영한다.
- `src/editor-records.mjs`는 순서가 있는 저장 레코드와 변경 이력을 관리하고 `src/editor-patch.mjs`는 객체 및 셀의 로컬 속성을 수정한다. 에디터는 변경한 레코드를 검증하고 구조 변경 시 기존 장면을 ID로 갱신한다. 추가·삭제 위치와 관계없이 남은 객체와 텍스처를 유지하고, 바뀐 객체 및 영향을 받은 결선만 갱신한다. 그리기 순서와 포인터 대상 순서는 같은 프레임에 반영한다.
- `src/editor-delta.mjs`는 확정 전 레코드와 변경 대상의 역참조를 이용해 구조·외형 변경을 함께 검증한다. 되돌리기와 다시 실행도 같은 순서로 처리한다. 편집 중 빈 셀은 해당 그룹에만 투영하며 저장된 결선의 끝점은 작성 레코드로 확인한다. 멤버나 순서가 바뀌면 그리기·선택 순서를 다시 맞춘다. 트리 표시와 함께 유효성을 확인해야 하거나 그룹 밖에 셀 레이어가 따로 있는 경우 전체 검증 경로를 사용할 수 있다.
- 배치도 줌 규칙은 마운트의 표시 정책이며 문서나 편집 이력에 들어가지 않는다. `src/zoom-rules.mjs`는 구간과 대상으로 규칙을 해석한다. 렌더러는 구간이나 목록이 바뀔 때 영향받는 표시를 갱신한다. 코어는 작성값과 같은 명시적 스타일 쓰기도 수락 시 기록해 규칙보다 우선할 수 있게 한다.

## 프레임 발행과 선택

`src/three-viewer.mjs`의 단일 프레임 스케줄러가 대기 중인 카메라·뷰포트·표현을 적용한다. 큰 값 갱신은 여러 프레임에 나뉠 수 있다. 같은 요소에 여러 값이 도착하면 최신 목표를 반영한다. 숨겼던 요소와 LOD 밖 텍스트는 다시 표시되는 첫 프레임에 최신 목표를 쓴다. 진행 중인 막대 보간은 새 목표가 오면 마지막 제출 프레임의 높이에서 시작한다.

1. 배치를 제출하기 전에 바뀐 객체의 위치·가시성·선택 경계와 연결된 선 끝점을 함께 갱신한다. 배칭은 장면 및 요소 배열의 그리기 순서를 보존한다.
2. 그리기가 성공하면 해당 프레임의 카메라·뷰포트·표시 순서와 상태를 발행한다. 발행 시점은 SDK의 그리기 제출을 기준으로 한다.
3. 선택과 호버는 포인터 좌표를 현재 캔버스의 CSS 사각형에서 발행 프레임의 논리 뷰포트로 환산하고, 그 프레임의 카메라를 역적용한다. 대상 판정에는 해당 프레임의 표시 순서와 선택 영역을 사용한다. 진단용 코어 조회는 최신 수락 상태를 읽는다.
4. 첫 프레임의 성공으로 `ready`가 끝난다. 렌더 실패 시 입력을 닫고 뷰어를 해제한다. 해제 중이거나 이미 교체된 비동기 작업은 새 표현을 덮어쓰지 못한다.

예를 들어 B가 A를 덮은 프레임에서 B를 숨기는 변경이 수락되면, 다음 화면이 제출되기 전까지는 B가 클릭 대상이다. 숨김을 제출한 뒤부터는 같은 위치에서 A를 판정한다. 크기·회전·카메라 변경에도 같은 규칙을 적용한다.

## 소스와 검증

경로와 명령은 `packages/javascript/` 기준이다. 브라우저 검증은 해당 워크트리의 `npm run serve`를 사용한다. 화면이나 선택 경계가 달라지면 WebGL2와 WebGPU에서 제출 프레임의 픽셀과 포인터 결과를 대조한다.

| 경계 | 소스 | 집중 검증 |
| --- | --- | --- |
| 구조, 격자, 결선, 계층 | `src/structure.mjs` | `tests/storage-structure.test.mjs`, `tests/structure.test.mjs` |
| 표현, 트리, 객체 갱신 | `src/stored-appearance.mjs`, `src/tree-view.mjs`, `src/core.mjs`, `src/geometry-reader.mjs` | `tests/stored-views.test.mjs`, `tests/schema-geometry.test.mjs`, `tests/object-updates.test.mjs`, `npm run test:storage-browser` |
| 문서 내보내기 | `src/snapshot.mjs`, `src/snapshot-appearance.mjs` | `tests/snapshot.test.mjs`, `tests/snapshot-roundtrip.test.mjs`, `npm run test:package` |
| 작성 문서 편집 | `src/editor.mjs` | `tests/editor.test.mjs`, `npm run test:storage-browser`, `npm run test:package` |
| 편집 선택 경계와 변형 | `src/editor-transform.mjs`, `src/editor-transform-controls.mjs` | `tests/editor-transform.test.mjs`, `npm run test:storage-browser` |
| 카메라와 화면 맞춤 | `src/viewport.mjs`, `src/camera-geometry.mjs`, `src/view-bounds.mjs` | `tests/viewport.test.mjs`, `tests/camera-browser.mjs` |
| 줌 표시 규칙 | `src/zoom-rules.mjs`, `src/core.mjs`, `src/three-viewer.mjs` | `tests/zoom-rules.test.mjs`, `tests/zoom-rules-browser.mjs` (WebGL2·WebGPU) |
| 포인터, 선택, 강조 | `src/selection-*.mjs`, `src/pointer-observation.mjs`, `src/view-highlight.mjs` | `tests/selection-browser.mjs`, `tests/view-highlight-browser.mjs` |
| 프레임, 배칭, 이미지·글리프, 백엔드 수명 | `src/three-viewer.mjs`, `src/rect-batch.mjs`, `src/label-resources.mjs`, `src/glyph-atlas.mjs`, `src/image-atlas.mjs`, `src/three-backend.mjs` | `npm run test:browser`, `tests/label-density-browser.mjs`, `tests/frame-reentry.mjs`, `tests/ordered-images.mjs` |
| 선과 결선의 모서리 | `src/line-stroke.mjs`, `src/rect-batch.mjs` | `tests/line-stroke.test.mjs`, `npm run test:browser` |
| blueprint 변환 | `src/convert.mjs`, `src/conversion-precision.mjs`, `src/conversion-definitions.mjs`, `src/conversion-assets.mjs` | `tests/convert.test.mjs`, `npm run test:package` |
| 패키지 진입점과 타입 | `package.json`, `types/`, `tools/pack-local.mjs` | `npm run test:package` |
| 기준 도면 fixture | `tools/convert-fixture.mjs`, `tools/fixture-conversion.mjs` | `tests/convert-fixture.test.mjs`, `tests/fixture-conversion.test.mjs`, [실제 도면 브라우저 검사](../../packages/javascript/docs/README.md#real-map-checks) |

성능 측정은 [검증 정책](verification.md#performance)을 따른다.
