# 객체 상태 읽기 API 검토

2026-11-21, PoC `21c4ad95f` 기준. EGM의 서비스 API 설계와 구현 계약 관점에서 독립 리뷰 두 건을 진행했다. 아래 제안은 공개 API 결정 전 단계다.

**권장안.** 객체 입력을 읽는 공개 경로는 `viewer.objects.getInputs(id)` 하나로 시작한다. 도면의 위치·크기·결선은 기존 `viewer.structure`에서 읽는다. 상세창은 선택 ID로 서비스의 원본 데이터를 조회한다. 세 종류의 정보는 소유자와 갱신 시점이 다르다.

## 현재 읽을 수 있는 값

| 질문 | 현재 API | 반환 의미 |
|---|---|---|
| 이 설비·셀의 도면 좌표와 크기는? | `viewer.structure.object(id)` | 이 뷰어가 수락한 구조 기하와 속성의 복사본. v1의 미배치 설비는 `placement: null`이고, 해당 종류에 없는 ID는 `undefined`다. 독립적으로 생성한 `createStructure(doc)`와 다른 뷰어는 각자 읽어들인 상태를 유지한다. |
| 이 ID가 격자·결선·계층 행인가? | `structure.grid(id)`, `connection(id)`, `hierarchy(id)` | 종류별 구조 레코드의 복사본. 격자는 `members`, 결선은 `links`와 직렬일 때 `serialMembers`를 제공한다. `parent(id)`, `children(id)`, `relatedRelationIds(id)`로 관계를 조회할 수 있다. |
| 이 ID에 마지막으로 보낸 값은? | `viewer.core.values(id)` | 이 뷰어의 코어가 수락한 입력들의 복사본. 알려진 입력 대상의 초기값은 `{}`이고, 입력을 받을 수 없는 ID는 `UNKNOWN_OBJECT` 예외다. |
| 이 뷰에서 표시하도록 설정됐나? | `viewer.core.visible(id)`, `core.binding(id)` | 객체 표현의 유효한 표시 설정과 바인딩을 조회한다. 표현이 없는 구조 객체의 `visible`은 `false`일 수 있고, 배치 결선처럼 별도 경로로 그리는 대상은 예외가 난다. `binding`은 해당 객체 바인딩이 없으면 `undefined`다. |
| 뷰에서 이 ID에 대응하는 박스는? | `viewer.core.object(id)`, `core.viewBounds({targets: id})` | `object`는 투영 객체를 우선하고 없으면 구조 객체를 찾는다. `viewBounds`는 카메라 맞춤용 외곽을 계산하며 대상 종류와 뷰에 따라 노드 여러 개나 결선 끝점을 포함한다. |
| 마지막 화면에서 무엇이 보였나? | 포인터 이벤트, `viewer.snapshot()` | 포인터 선택은 마지막 성공한 제출 프레임의 위치를 사용한다. `snapshot()`은 뷰 노드와 요소를 순회하며 표시값·보간 상태 등을 수집하는 진단 도구다. |

현재 `viewer.objects`에는 `update`와 `updateMany`가 있다. 구조 조회와 코어 조회는 동기이며, 해제한 뷰의 조회는 `DISPOSED`를 던진다. 구독자 안에서 조회해도 기준은 호출 순간이다. 앞 구독자가 다음 변경을 수락시키면 뒤 구독자는 이전 리비전의 통지를 처리하면서도 새 값을 읽는다. [객체 변경과 수락 순서](../../packages/javascript/docs/README.md#updating-objects) · [구조 조회](../../packages/javascript/src/structure.mjs) · [코어 조회](../../packages/javascript/src/core.mjs) · [뷰어 진단](../../packages/javascript/src/three-viewer.mjs)

## 합쳐서 읽을 때 생기는 모호함

- 기본 예제의 `roof.0.2`는 배치도에서 위치 `(114, 18)`, 크기 `40×56`이고, 트리에서 위치 `(384, 44)`, 크기 `80×28`이다. 트리에 나타나지 않는 셀 `roof.1.0`도 `tree.core.object(id)`로 읽으면 원래 배치 좌표가 나온다. 둘째 결선에도 같은 셀이 속하도록 만든 예제에서는 한 논리 ID에 트리 위치가 두 곳이었다. 클릭 이벤트는 원래 셀 ID를 반환한다. [예제](../../packages/javascript/examples/storage-v1.json) · [트리 투영](../../packages/javascript/src/tree-view.mjs)
- 미배치 설비 `mppt`는 배치도에서 `core.visible('mppt') === false`이고, 트리에서는 노드로 표시돼 `true`다. 배치도에서 숨긴 패널도 똑같이 `false`를 돌려준다. 반면 `string`은 배치도에서 선이 그려지고 입력도 읽을 수 있지만 `core.visible('string')`은 `UNKNOWN_OBJECT`를 던진다. 그래서 이 메서드를 그대로 `objects.isVisible`로 옮기면 반환값만으로 숨김·뷰에 표현 없음·선으로 표시됨을 구별하기 어렵다. [배치 표현 컴파일](../../packages/javascript/src/stored-appearance.mjs)
- 기본 예제의 같은 셀에 `{visible: false, inputs: {output: 0}}`을 한 번 보냈다. 호출 직후 `core.values`와 `core.visible`은 `0`과 `false`였고, `snapshot()`의 노드는 여전히 표시 상태였다. 다음 제출 프레임에서 노드도 숨겨졌다. Chrome의 WebGL2와 WebGPU 모두에서 셀 내부 같은 지점의 픽셀은 호출 직후까지 몸체색 RGB(230, 189, 103)이었고 다음 제출 뒤 배경색 RGB(237, 241, 247)가 됐다. 애니메이션을 켠 막대도 목표 높이와 중간 표시 높이가 다를 수 있다. [프레임 계약](../../packages/javascript/docs/README.md#updating-an-objects-layout)

patch-service의 지도 상세창은 선택 ID를 발전소의 `infoMaps`와 해당 시점의 `overlayData`에 대조한다. 데이터 로딩이 끝나고 제공된 overlay에 ID가 없으면 상세를 표시할 수 없는 상태로 처리한다. 도면에 남은 표시용 입력으로 채우면 조회 시점이 다른 설비 정보를 보여줄 수 있다. 근거는 `patch-service@217eca0ec`의 `src/lib/features/plantmap/runtime/selection-detail.js`와 `docs/capabilities/plant-map/map-page.md`다.

## 제안하는 사용법

```js
// 지금 가능한 호출. 구조 기하는 배치도와 트리에서 같은 의미다.
const panel = viewer.structure.object('roof.0.2');

// 제안. 이 뷰어가 해당 ID에 대해 수락한 최신 입력을 읽는다.
viewer.objects.update('roof.0.2', {inputs: {output: 0}});
const inputs = viewer.objects.getInputs('roof.0.2'); // {output: 0}
```

- **ID와 반환값.** 기존 입력 쓰기가 지원하는 서비스용 ID를 기준으로 한다. 구조 객체·생성 셀·격자·결선, 현재 뷰에서 이름을 가진 입력 가능 장식이 해당한다. 격자 ID의 입력과 셀 ID의 입력은 별개다. 존재하는 대상에 값이 없으면 `{}`, 없는 대상·빈 셀·입력을 받지 않는 계층 행이면 `undefined`를 제안한다. 이는 현재 `core.values`의 예외와 구별되는 새 조회 계약이다. 해제한 뷰어는 기존 방식대로 예외를 유지한다. 반복 노드는 서비스가 이미 받은 논리 ID로 조회한다.
- **값과 비용.** `null`로 지운 키는 결과에서 빠지고 `0`, `false`, 빈 문자열은 유지한다. 정의에서 쓰지 않는 이름도 수락된 입력이면 반환한다. 해당 ID의 입력만 복사해 반환하고 기존 입력 저장소를 그대로 사용한다. 반환값 수정은 뷰어에 영향을 주지 않는다. 배치도와 트리가 서로 다른 뷰어이면 같은 ID의 입력도 독립적이다.
- **다른 대안.** `objects.get(id)`로 한 번에 읽는 형태는 한 화면에서 항상 같은 필드 조합을 쓸 때 간결하다. 현재 상세창은 서비스 데이터를 읽으며, 확인한 사용 사례에서는 구조 기하와 트리 박스와 표시 입력을 매번 함께 복사할 이유가 없다. 종류를 모르는 선택 ID를 구조 레코드로 바꾸는 요구가 반복되면 `structure.get(id)`가 더 직접적인 후보이며, 생성 셀의 종류를 구별하는 반환 형식은 그때 검토한다. 현재 뷰에서 실제 클릭한 곳의 화면 좌표가 필요하면 기존 포인터 이벤트의 `screen`·`world` 좌표가 있는지부터 확인한다. [포인터 이벤트 계약](../../packages/javascript/docs/README.md#selection-and-host-input)

Node 22에서 기존 관련 테스트 36개가 통과했다. 별도 조회 실험으로 기본 v1 예제와 중복 트리 노드 한 쌍의 ID·좌표·가시성, 입력 복사본, 뷰 간 상태 격리, 해제 후 예외를 대조했다. 브라우저 검사는 같은 프레임 안에서의 수락값과 다음 프레임의 표시 상태를 대조했다. 이번 검토는 조회 계약에 집중했으며 성능 벤치를 새로 실행하지 않았다.
