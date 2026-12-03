# createViewer 반환 인터페이스

2026-11-21 · D37에서 `createViewer(host, options)`라는 이름과 아래 반환 인터페이스를 확정했다. `options` 최상위에 `structure`, `appearance`를 전달한다. 각 호출은 컨테이너에 배치도 또는 트리 하나를 만들고 독립적인 핸들을 반환한다. 검토 기준은 `dc9224d97`의 Three.js PoC이며, 2026-11-24 D45에서 입력 바인딩을 요소 ID 직접 갱신으로 교체했으며, 현재 구현된 호출은 [패키지 사용 문서](../../packages/javascript/docs/README.md)에 있다.

## 결정 당시의 문제와 채택한 변경

| 서비스에서 하려는 일 | 기준 구현에서 관찰한 문제 | 채택한 인터페이스 |
|---|---|---|
| 선택한 패널의 위치·모양·마지막 입력 표시 | 구조와 뷰 코어에서 다른 값을 읽는다. 트리에서도 구조 좌표와 트리에 배치된 좌표가 모두 유효해서 `object(id)`만 보고는 구별하기 어렵다. | `objects.get(id)` 한 번으로 `structure`, `appearance`를 구분해 받고 유효한 요소 속성은 `appearance.elements`에서 읽는다. |
| 보고 있던 화면을 저장했다가 복원 | `viewport.snapshot()`에는 중심과 배율이 들어가고 회전은 별도로 읽는다. 애니메이션 중에는 두 읽기의 기준 프레임도 다를 수 있다. | `camera.getState()`와 `camera.setState(pose)`가 중심·배율·회전 한 세트를 주고받는다. |
| 상세창 열기와 선택 개수 표시 | 클릭, 선택 변경, 드래그 진행의 구독 위치가 다르다. 같은 패널의 재클릭과 선택 집합 변경은 다른 사건이다. | 구독은 `on()` 한 곳에서 하고 이벤트 이름으로 의미를 구별한다. |
| 전체 패널에 값 반영 | 일괄 갱신과 개별 setter가 함께 보여 어느 쪽이 전체 검증과 한 번의 변경 통지를 보장하는지 알아야 한다. | `objects.updateMany()`를 일괄 갱신의 공식 경로로 쓴다. |
| 프레임 비용 측정 | 렌더러 통계·캔버스·전체 장면 스냅샷과 서비스용 조회가 나란히 보인다. `snapshot()`은 객체와 요소를 순회한다. | 벤치와 픽셀 검증은 별도 진단 도구로 제공한다. |

Chrome WebGL2에서 기본 v1 문서를 두 뷰로 열어 확인했다. 최상위 항목은 양쪽 모두 21개였다. `roof.0.2`의 구조 위치·크기는 두 뷰에서 모두 `(114,18), 40×56`이었다. 트리에 그려진 같은 셀은 `(384,44), 80×28`이었다. 두 뷰 모두 첫 프레임 전에 수락한 입력 `{output: 0}`을 유지했고 빈 칸 `roof.0.1`에는 객체가 없었다. [뷰어 반환부](../../packages/javascript/src/three-viewer.mjs) · [당시 배치도 사용 예](https://github.com/Conalog/patch-map/blob/5e79697f820f6b6a3a42a425d48ff91a6bcb4cbc/packages/javascript/examples/storage-v1.html) · [기준 문서](../../packages/javascript/tests/fixtures/storage-v1.json)

## 참고한 인터페이스와 채택 기준

| 공식 레퍼런스 | PatchMap에 적용할 점 |
|---|---|
| OpenLayers의 `View`가 중심·배율·회전·fit·애니메이션을 소유한다. React Flow는 `getViewport()`와 `setViewport()`가 같은 형태의 값을 주고받는다. | PatchMap도 하나의 카메라를 노출한다. 한 프레임의 상태를 다음 마운트와 실행 중 복원에 그대로 재사용한다. [OpenLayers View](https://openlayers.org/en/latest/apidoc/module-ol_View-View.html) · [React Flow Instance](https://reactflow.dev/api-reference/types/react-flow-instance) |
| Cytoscape.js에는 ID 직접 조회와 여러 요소의 스타일 갱신·다시 그리기를 묶는 배치 경로가 있다. | 한 패널을 검사하는 호출과 9,336개 패널에 쓰는 호출의 비용을 분리한다. 배치의 전체 검증과 실패 시 원복은 PatchMap의 기존 계약이다. [ID 조회](https://js.cytoscape.org/#cy.getElementById) · [배치](https://js.cytoscape.org/#cy.batch) |
| MapLibre는 피처의 스타일 입력 상태를 읽는 `getFeatureState()`와 화면에 렌더된 피처를 찾는 `queryRenderedFeatures()`를 구별한다. | 객체 조회는 뷰어가 수락한 값, 포인터 판정은 마지막으로 제출한 화면을 기준으로 한다. 메서드 이름이 두 시점을 감추면 안 된다. [MapLibre Map](https://maplibre.org/maplibre-gl-js/docs/API/classes/Map/) |
| W3C TAG는 목적을 드러내는 이름, 유사 기능의 일관성, 흔한 작업의 간단한 호출을 권한다. | 저장 계약에 이미 있는 `structure`·`appearance` 어휘를 재사용하고, 조회 결과를 수정해 상태가 바뀌는 암묵적인 동작을 피한다. [Web Platform Design Principles](https://www.w3.org/TR/design-principles/) |

## 확정 인터페이스

| 진입점 | 제공하는 작업 |
|---|---|
| `viewer.objects` | `get(id)`, `update(id, patch)`, `updateMany(ids, patch)` 또는 `updateMany(rows)`. 한 ID에서 서비스가 필요로 하는 값을 읽고, 한 번의 호출로 함께 반영할 필드를 보낸다. |
| `viewer.structure` | 구조만 분석할 때 쓰는 `get(id)`, `parentOf(id)`, `childrenOf(id)`, `connectionsOf(id)`, `cellsOf(gridId)`, `serialMembersOf(connectionId)`. DOM 없이 여는 `createStructure(doc)`와 같은 조회 인터페이스다. |
| `viewer.camera` | `getState()`, `setState(pose, options?)`, `focus(targets, options?)`, `fit(targets?, options?)`, `panBy(delta, options?)`, `zoomBy(factor, options?)`, `rotateBy(degrees, options?)`, `rotateTo(degrees, options?)`, `configure(options)`. |
| `viewer.selection` | `get()`, `canSelect(id)`, `set(ids)`, `add(ids)`, `remove(ids)`, `toggle(ids)`, `clear()`. 각 뷰가 선택한 논리 ID 집합을 소유하고, `canSelect(id)`로 프로그램 선택에 포함할 수 있는지 확인한다. |
| `viewer.interaction` | `configure(policy)`, `cancelGesture()`. 툴바가 기본값을 설정하고, 호스트는 `resolveGesture`에서 이번 누름의 드래그 방식과 선택 연산을 함께 결정한다. 진행 중 포인터에는 누른 시점의 정책을 적용한다. |
| `viewer.highlight` | `set(ids, {dimMultiplier})`, `clear()`. 호스트가 고른 ID를 강조한다. 강조해도 선택 집합과 카메라는 유지된다. |
| `viewer.on(type, listener)` | 해제 함수를 반환한다. `click`, `selectionchange`, `objectschange`, `gesture`, `hover`, `tooltip`, `camerasettled`, `listenererror`, `error`를 이벤트별 타입으로 제공한다. |
| `viewer.ready`, `viewer.dispose()` | 핸들은 동기로 반환한다. 첫 성공 프레임에 `ready`가 완료되고 초기화 실패나 조기 해제 시 거부된다. 마운트 중에도 입력 전달과 해제가 가능하다. 반복 해제는 안전하다. |

**왜 객체 조회를 하나로 묶는가.** 선택한 한 셀을 검사할 때 어느 소유자에게 값을 물을지 호출자가 먼저 판별해야 했던 점을 고친다. `objects.get(id)`는 호출 순간의 복사본을 돌려준다. `structure.get(id)`는 그중 구조와 같은 내용을 구조 인덱스에서 직접 읽으므로, 관계 탐색에 뷰 표현이나 입력 복사 비용이 붙지 않는다. 두 호출은 같은 구조 상태를 사용한다. 전체 뷰를 읽는 `getState()`는 한 패널만 필요한 호출에서도 복사 범위가 커진다. 반대로 모든 셀을 수정 가능한 인스턴스로 반환하면 여러 셀의 변경을 원자적으로 검증하는 데 다시 별도 규칙이 필요하다.

- `structure`는 `kind`로 구분하는 구조 레코드다. 생성 셀은 `kind: 'cell'`, `gridId`, `row`, `column`, 도면의 `placement`와 `bounds`를 갖는다. 미배치 설비의 `placement`는 `null`이다. 격자 멤버 열거는 `cellsOf()` 호출에서만 수행한다. 명시적 계층 자식은 `childrenOf()`, 방향을 따르는 직렬 결선 멤버는 `serialMembersOf()`로 읽는다.
- `appearance`는 현재 뷰에서 해당 논리 ID에 적용한 표현이다. 요소 표현은 `{kind: 'elements', visible, elements}`, 결선은 `{kind: 'line', visible, style}`, 좌표 장식선은 `{kind: 'polyline', visible, style}`로 구분한다. 좌표 장식선의 점은 `structure.points`에서 읽는다. 공통 정의와 override, 마지막으로 수락한 패치를 적용한 리터럴 속성을 읽는다. `visible`은 현재 표시 설정이고, 화면 안에 있는지나 애니메이션 중간 높이는 별도의 의미다.
- 해당 뷰에 표현이 없는 구조 ID는 `appearance: undefined`를 반환한다. 존재하지 않는 ID나 빈 셀은 `get()` 전체가 `undefined`다. 같은 논리 ID가 트리에 여러 번 나와도 원래 ID와 공통 노드 표현을 읽는다. 화면상의 개별 위치는 이 조회 결과에 합치지 않는다.
- `update`·`updateMany`는 `elements: {add, update, remove, move}`로 객체별 요소 목록과 그리기 순서를 갱신한다. `update`는 요소 ID별 중첩 부분 패치이며 `null`은 도면 작성값으로 복원한다. `move`는 같은 행의 나머지 요소 작업을 적용한 뒤 해당 객체 안에서 기준 요소 바로 아래나 위에 배치한다. 각 필드가 지원하는 대상 종류, 전체 검증 후 한 번에 수락하는 동작, 결합된 기하·표시 갱신과 대량 입력의 프레임 분산은 [객체 갱신 계약](../../packages/javascript/docs/README.md#updating-objects)을 따른다. 조회는 필요한 ID에서만 수행한다.
- 카메라 값은 `{center: [x, y], zoom, rotation}`이다. 중심은 도면 또는 트리 좌표, 배율은 선형 배수, 회전은 시계방향 도다. `camera.getState()`는 첫 제출 전에는 `undefined`, 이후에는 마지막 제출 프레임 값이다. `camera.initial`, `camera.setState(pose)`, `camerasettled`의 `camera`도 같은 형태다. `focus(id)`는 배율을 유지하고 `fit()`은 전체, `fit([])`은 이동할 대상이 없는 경우다. 명령의 `animate` 기본값은 true이고 휠·트랙패드·드래그는 입력을 직접 따른다. `rotateTo`의 회전 방향·시간·취소 핸들과 `fit`의 여백·필터·빈 결과를 보존한다.
- `click`은 포인터에 잡힌 객체의 `objectId`를 보내며 선택 필터가 제외한 객체나 같은 패널을 다시 눌렀을 때도 발생한다. 잡힌 객체가 없으면 `objectId`는 `null`이다. `selectionchange`는 실제 집합 변경 때만 `selected, added, removed, source, gesture`를 보낸다. `gesture` 종료는 집합 변경이 없어도 최종 후보를 전달한다. 호버와 툴팁 좌표, 오른쪽 클릭 고정, 필터와 호스트 선택 해석기를 이식한다. 이벤트 통합은 기존 통지를 연결하는 일이며 포인터 이동마다 객체 상세를 만들 필요가 없다.
- `camerasettled`의 `worldBounds`는 보이는 영역을 감싸는 도면 좌표의 사각형이며 `[left, top, right, bottom]` 순서다.
- `objectschange`는 수락된 변경의 `revision`과 변경된 `ids`를 전달한다. 상세창이 열려 있을 때 해당 ID가 바뀌면 그 한 건을 다시 읽을 수 있다. 구독자가 후속 변경을 일으킨 경우 이벤트는 원래 리비전을 가리키고, `get()`은 호출한 순간의 최신 값을 읽는다. 개별 객체의 업무 상세와 이력은 서비스가 원래 ID로 조회한다.
- `rotateTo`의 `clockwise`, `counterclockwise`, `shortest` 경로는 최종 프레임이 제출되면 보고하는 각도를 `[0, 360)` 범위로 정리한다. 기본 `raw` 경로는 호출자가 지정한 각도와 회전수를 유지한다.
- 갱신 입력에 오류가 있으면 쓰기 전에 동기 예외를 던진다. 공개 구독자의 예외와 Promise 거부는 `listenererror`의 `{event, error}`로 전달하며 적용된 변경과 후속 구독자 호출을 유지한다. 구독자 오류를 처리할 리스너가 없거나 그 리스너가 실패하면 콘솔에 기록한다. 마운트 후 렌더러 실패는 `error`로 전달한다.

## 서비스 예시

아래는 기본 v1 예제 문서, 크기가 지정된 컨테이너, 선택 맞춤 버튼을 받는 화면 컴포넌트다. 마운트 직후에도 정리 함수를 사용할 수 있다.

```js
import {createViewer} from '@conalog/patch-map';

export function mountLayout(host, doc, fitButton, showDetails, reportError) {
  const viewer = createViewer(host, {...doc, view: 'layoutView'});
  const id = 'roof.0.2';
  viewer.objects.update(id, {elements: {update: [{id: 'bar', frame: {heightFraction: 0}}]}});

  const panel = viewer.objects.get(id);
  console.log(panel.structure.placement); // {x: 114, y: 18, angle: 0}
  console.log(panel.structure.bounds);    // {width: 40, height: 56}
  console.log(panel.appearance.elements.find(e => e.id === 'body').fill); // '#e6bd67'
  console.log(panel.appearance.elements.find(e => e.id === 'bar').frame.heightFraction); // 0

  viewer.on('click', ({objectId}) => {
    showDetails(objectId === null ? undefined : viewer.objects.get(objectId));
  });
  viewer.on('selectionchange', ({selected}) => {
    fitButton.disabled = selected.length === 0;
  });
  viewer.on('error', reportError); // 마운트 이후의 오류
  fitButton.disabled = true;
  const fitSelected = () => viewer.camera.fit(viewer.selection.get());
  fitButton.addEventListener('click', fitSelected);

  let closed = false;
  viewer.ready.catch(error => { if (!closed) reportError(error); });
  return () => {
    closed = true;
    fitButton.removeEventListener('click', fitSelected);
    viewer.dispose(); // 뷰어가 소유한 구독도 해제
  };
}
```

툴바의 선택 모드, 실시간 일괄 갱신, 카메라 저장·복원도 같은 핸들로 처리한다.

```js
// 서비스가 Shift 누름과 해제를 처리하고 그때 적용할 정책을 전달한다.
viewer.interaction.configure({drag: 'box', operation: 'add', partialIntersection: true});
viewer.interaction.configure({drag: 'paint', operation: 'remove'});
viewer.interaction.cancelGesture();

viewer.objects.updateMany(viewer.structure.cellsOf('roof'), {visible: true});
viewer.objects.updateMany([
  {objectId: 'roof.0.0', elements: {update: [{id: 'bar', frame: {heightFraction: 0.72}}]}},
  {objectId: 'roof.0.2', elements: {update: [{id: 'bar', frame: {heightFraction: null}}]}},
]);
viewer.objects.update('inv', {placement: {x: 196}, bounds: {width: 60, height: 70}});
viewer.objects.update('wire', {style: {color: {token: 'primary.dark'}}});
viewer.highlight.set(['roof.0.2', 'inv'], {dimMultiplier: 0.32});

const stop = viewer.on('camerasettled', ({camera}) => saveCamera(camera));
viewer.camera.focus('inv');
viewer.camera.rotateBy(90);
viewer.camera.fit();
// 복원 버튼을 눌렀을 때
viewer.camera.setState(savedCamera, {animate: false});
stop();
```

## 이식 순서와 통과 기준

1. 서비스 예제와 벤치 호출을 나눠 인벤토리를 만든다. `core`의 구조 분석과 객체 갱신은 각각 담당 진입점으로, 이벤트는 `on`으로 옮긴다. 캔버스의 접근성 이름은 생성 옵션 `ariaLabel`로 전달한다. 프레임 관측·통계·전체 스냅샷·픽셀 캡처는 필요한 벤치에서만 여는 진단 도구로 옮긴다. 서비스 예제는 내부 코어와 렌더러에 직접 접근하지 않아야 한다.
2. 기본 문서로 배치·트리 동일 ID, 빈 칸, 미배치 설비, 독립 객체, 결선의 선/트리 노드 차이, 읽은 값을 수정한 뒤 재조회, 첫 제출 전 입력·해제를 검증한다. 입력이 수락된 직후의 조회와 다음 성공 프레임의 클릭을 별도 단언한다. 회전 도중 저장한 중심·배율·회전을 복원하고 화면 좌표와 선택 ID가 일치하는지 확인한다.
3. 실제만큼 많은 패널에 대해 같은 입력·백엔드·카메라 조건에서 변경 전후를 비교한다. 기준 도면 9,336개 일괄 갱신은 한 번의 수락, 기존 부분 재계산·프레임 분산·기존 벤치 예산을 통과해야 한다. 선택·휠 경로의 프레임 비용과 진단 미사용 시 추가 순회 유무도 확인한다. [구현 및 검증 결과](STATUS.md#뷰어-인터페이스-구현)

D37의 범위는 뷰어의 생성 함수와 반환 인터페이스다. D38에서 구형 PoC 입력과 해당 생성 함수를 제거했다. [결정 이력](DECISIONS.md)
