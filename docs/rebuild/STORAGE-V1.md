# PatchMap 저장 문서 v1

2026-11-19 D36에서 확정한 1차 저장 계약이다. 저장할 때 하나의 JSON 문서에 정수 `schemaVersion: 1`, `structure` 배열, `appearance` 객체를 넣는다. 호환되지 않는 해석 변경이 생길 때만 정수 버전을 올린다. npm 버전과 서비스의 데이터 revision은 별도로 관리한다. 지원하지 않는 버전은 로딩 단계에서 거절한다. 운영 blueprint는 서비스 또는 명시적 변환기를 거쳐 읽는다. [실행 가능한 전체 예제](../../packages/javascript/examples/storage-v1.json) · [배치도 선택 예제](../../packages/javascript/examples/storage-v1.html)

## 구조를 저장하는 방법

| `kind` | 필드 | 의미 |
|---|---|---|
| `object` | `id, placement, bounds?, attributes?` | 배치된 객체에는 양수 `width, height`가 필요하다. 좌표 없는 설비는 `placement: null`로 저장하고 구조 분석이나 트리에서 참조한다. |
| `grid` | `id, placement, rows, columns, cellBounds, gap, attributes?` | 양의 정수 행·열 수와 셀 크기를 저장한다. `emptyCells` 또는 `filledCells` 중 하나를 쓸 수 있다. 둘 다 생략하면 전체를 채운다. |
| `connection` | `id, links: [{source, target}, …]` | 실제 객체·셀 끝점을 잇는 하나의 연결 성분이다. 분기와 일반 결선의 순환을 표현할 수 있다. |
| `hierarchy` | `id, source, target` | 부모에서 자식으로 향한다. 한 자식에 부모 하나, 여러 루트 허용, 순환 금지. 결선 ID 자체도 노드가 될 수 있다. |

모든 구조 ID와 생성 셀 ID는 같은 이름 공간에서 유일하다. 계층 행의 ID는 불투명 식별자이며, 부모와 자식은 `source`와 `target`으로 읽는다. 참조는 구조 배열에 뒤이어 나오는 행을 가리킬 수 있다. 좌표는 로컬 단위이며 x는 오른쪽, y는 아래쪽이다. 객체·격자·장식의 `placement` 필드는 `x`, `y`, 선택적 `angle`이다. 회전 기준은 좌상단이고 양의 각도는 시계방향 도다. 객체 크기는 `bounds`, 격자 셀 크기는 `cellBounds`에 저장한다. 자동 트리의 박스 크기는 별도로 정한다.

예를 들어 `{kind:'grid', id:'roof', rows:2, columns:3, emptyCells:[[0,1]], …}`에서 첫 행의 패널은 `roof.0.0`과 `roof.0.2`다. 셀을 구조에 별도로 나열할 필요가 없다. 좌표는 0부터 시작하며 빈칸을 참조하면 오류다. `filledCells`는 명시한 좌표만 생성한다. `attributes`는 객체나 격자 소유의 불투명 서비스 데이터다. 격자의 `tiltDeg` 등을 셀에 복사하거나 렌더 입력으로 사용하지 않는다. 패널 모델은 서비스 레지스트리가 소유한다.

결선의 링크는 실제 배선을 저장한다. 순서를 모르는 소속만 확인됐을 때 배선을 만들어 넣지 않는다. MPPT가 실제 설비라면 미배치 객체가 될 수 있고, 스트링 S1은 결선 행 하나로 충분하다. 단일 패널 스트링의 과거 자기 연결은 이관 시 해당 스트링과 관련 참조만 제거할 수 있다. 다른 결선 및 패널은 유지한다.

## 두 뷰의 표현

`appearance` 바로 아래에 `assets`, `definitions`, `layoutView`, `treeView`를 둔다. 표현은 구조 ID를 `ref`로 참조한다. `definition`은 정의 이름이나 인라인 객체를 받는다. 객체 정의는 순서 있는 `elements`에 `rect`, `text`, `image`를 조합한다. 몸체와 값 막대 모두 `rect`를 사용한다. 외부 이미지는 직접 URL을 적거나 이름을 통해 `assets[name].source`를 참조한다. 내장 SVG는 `image.asset` 또는 입력 바인딩의 `fallback`에 `builtin:object`, `builtin:device`, `builtin:loading`, `builtin:warning`, `builtin:wifi`를 지정한다.

```js
const panel = {elements: [
  {id:'body', kind:'rect', fill:'#d6e4ef'},
  {id:'bar', kind:'rect', fill:'#138476', orientation:'readable',
   frame:{inset:3, anchor:'bottom', heightFraction:{input:'output'}}},
  {id:'name', kind:'text', text:'PV', orientation:'readable'},
]};

const layoutView = {scene: [
  {ref:'roof', definition:'panel', cellOverrides:[
    {cell:[0,2], overrides:{elements:[{id:'body', fill:'#e6bd67'}]}},
  ]},
  {ref:'S1', definition:'wire'},
]};
// 함께 저장하는 definitions
const definitions = {panel, wire:{kind:'line', color:'#276fa1', width:3, cap:'round', join:'round'}};
```

요소의 `frame.inset`은 소유 객체의 로컬 단위로 표시 영역을 정한다. 숫자는 네 변에 공통이며 `{top, right, bottom, left}`에서는 생략한 변이 0이다. 음수는 해당 변 밖으로 확장한다. `width`와 `height`의 퍼센트는 이 영역에 대한 비율이고 `x/y`는 정렬 후 이동량이다. `anchor`는 기본 `center`이며 `top/bottom/left/right`와 `left-top/right-top/left-bottom/right-bottom`으로 변이나 모서리를 지정한다. `none`은 크기 계산에 inset을 쓰고 위치는 객체 원점에서 시작한다. 텍스트의 `fitAlign`은 프레임 안에서 각 줄을 가로로 정렬하고 줄 전체를 한 블록으로 세로 정렬한다. 기본은 중앙이며 변·모서리도 지정할 수 있다. 예를 들어 `left-top`이면 모든 줄이 왼쪽에서 시작하고 첫 줄이 위에 놓인다. 긴 줄이 잘려도 짧은 줄은 같은 왼쪽 가장자리에 남는다.

여백은 `frame.inset`으로 지정한다. 정의와 장면·셀·트리의 요소 override는 지정한 변만 덮어쓴다.

사각형·텍스트·이미지의 `alpha`는 `0`부터 `1`까지의 숫자 또는 `{input: 'fade'}`다. 기본은 `1`이며 `0`은 완전 투명이다. 연결한 값은 다음 표시 갱신에 적용하고, 범위를 벗어난 숫자는 가장 가까운 경계로 제한한다. 값이 없거나 숫자가 아니면 `1`을 쓴다. 글자색과 이미지의 자체 알파에 요소의 `alpha`를 곱한다. 선택 영역과 가시성은 `visible` 등의 기존 규칙을 따른다. 결선과 좌표 선은 스타일에 같은 범위의 숫자 `alpha`를 지정할 수 있다.

텍스트 요소의 `text`는 빈 문자열을 포함한 문자열 또는 정확히 `{input: 비어 있지 않은 문자열}`이다. 생략하면 빈 텍스트로 취급한다. 바인딩으로 전달되는 런타임 값에는 이 저장 형식 제한을 적용하지 않는다.

글자색은 `fill`에 최종 CSS 색 문자열 또는 `{input: 'labelColor'}`로 지정한다. 기본색은 `#10243b`다. Pixi 원본의 독립 텍스트 `style.fill`과 장비 라벨 `tint`는 변환기에서 v1 `fill`로 옮긴다.

이미지의 `asset`은 이미지 참조 또는 `{input: 'iconSource', fallback: '/images/default-icon.svg'}`다. 고정값, `fallback`, 실행 중 입력은 모두 등록 자산 이름, 내장 참조, HTTP(S) URL, 루트 상대 경로, 이미지 data URL, blob URL을 지원한다. `fallback`은 생략할 수 있다. `tint`는 이미지 색에 곱하는 색이며 `{input: 'iconColor', fallback: '#fff'}`로 갱신할 수 있다. 기본은 흰색이다. 사용 중인 새 이미지가 준비되면 해당 요소를 표시한다.

텍스트 `frame.width`와 `frame.height`는 각 축을 독립적으로 계산한다.

| 축의 값 | 크기 |
|---|---|
| 생략 | inset을 적용한 바깥 크기. 바깥 크기도 생략한 축은 내용에 맞춘다. |
| `'auto'` | 바깥 크기와 관계없이 내용에 맞춘다. |
| 숫자 또는 퍼센트 | 지정한 크기. 퍼센트에는 해당 축의 바깥 크기가 필요하다. |

자동 너비는 직접 작성한 줄 중 가장 넓은 줄을 기준으로 한다. 너비가 정해져 있으면 `wrap`으로 줄을 나누고, 자동 높이는 모든 줄의 높이를 합친다. `heightFraction`이 있으면 계산한 높이에 곱한 뒤 넘침을 처리한다. 바깥 크기가 있는 축의 배치는 `frame.anchor`를 따르고, 바깥 크기가 없는 축은 inset 시작 변과 `x/y` 오프셋을 기준으로 놓는다. 글자가 바뀌면 자동 크기와 확장 선택 영역을 그리는 프레임에서 함께 갱신한다.

텍스트 요소의 `font.size`는 도면 로컬 단위다. 생략하면 14를 쓴다. 숫자는 고정 크기, `{min, max}`는 두 경계 안에서 프레임에 들어가는 가장 큰 크기, `'contain'`은 상하한 없이 프레임에 맞추기다. 숫자와 경계는 양의 유한수이고 `min ≤ max`다. `{min, max}`와 `'contain'`에는 내용에 의존하지 않고 계산할 수 있는 프레임의 두 축이 필요하다.

`wrap`은 기본 `'none'`이며 직접 작성한 개행을 보존한다. `'word'`는 나눌 수 있는 공백에서 줄을 바꾸고 긴 한 단어는 유지한다. `'char'`는 한글이나 결합 이모지 같은 한 글자 단위로 줄을 바꿀 수 있다. 크기와 줄바꿈을 적용한 후에도 넘치면 `overflow: 'clip'`(기본)은 프레임 경계에서 자르고, `'ellipsis'`는 생략되는 줄의 끝에 `…`를 붙인다. 기호 하나도 들어가지 않는 너비에서는 해당 줄이 비어 보인다.

`font.size`, `wrap`, `overflow`도 `{input, fallback}`으로 연결할 수 있다. 실행 중 글자 크기에는 양의 유한수를 전달한다. 값이 없거나 잘못되면 작성한 `fallback` 또는 필드 기본값을 사용한다. `font.size`의 fallback에는 고정 크기와 프레임 맞춤 설정을 쓸 수 있다.

```js
{ id: 'power', kind: 'text', text: {input: 'watts'},
  font: {size: {min: 8, max: 14}}, frame: {inset: 4}, wrap: 'none', overflow: 'clip' }
```

지원하지 않는 요소 필드나 프레임 필드는 문서 검증 시 거절한다.

`scene`과 `elements`는 뒤 항목이 앞 항목 위에 그려진다. `overrides`는 필요한 객체 필드만 병합하며, `elements`는 기존 element ID로 찾아 순서와 나머지 필드를 보존한다. 요소 추가·삭제·재정렬·종류 교체는 새 정의로 표현한다. 격자에서 순서나 표시 대상을 직접 정하려면 공통 정의 대신 `{ref:'roof', children:[{ref:'roof.0.2',definition:'panel'}]}`를 쓴다.

구역명·배경·범례 같은 독립 장식은 `{id, placement, bounds, definition}`으로 배치한다. 예를 들어 `definition: 'zoneTitle'`로 이름 있는 정의를 재사용하거나 `definition: {elements: [{id:'bg', kind:'rect', fill:'#ccc'}, {id:'label', kind:'text', text:'A 구역'}]}`로 배경 위에 구역명을 그릴 수 있다. 장식의 `overrides`도 기존 요소 ID를 기준으로 적용한다. 장식 자체는 선택 대상에서 제외된다.

단일 장식은 `rect/text/image`를 직접 지정할 수 있고, 좌표 선은 `kind:'polyline'`과 로컬 좌표 `points`로 저장한다. `line` 정의는 결선과 좌표 선에서 이름이나 인라인으로 재사용할 수 있다. 결선은 양 끝점이 모두 배치된 선분만 그린다. 가운데 설비에 좌표가 없으면 그 앞뒤를 건너 이어 그리지 않는다. `visible`은 각 뷰의 표현에 속한다. 숨긴 설비의 결선, 구조 분석, 다른 뷰의 노드는 각각 유지된다.

텍스트만 있는 장식은 `bounds`의 한 축 또는 두 축을 생략할 수 있다. 예를 들어 `{id:'zone-a', kind:'text', placement:{x:20,y:16}, text:'A 구역'}`은 좌표에서 시작하는 내용 크기의 프레임을 그린다. 카메라 맞춤에는 장식의 자동 프레임이 포함된다.

`treeView.direction`은 `left-to-right` 또는 `top-to-bottom`이다. `defaultNode: {definition, size:{width,height}}`가 공통 모양과 표시 크기를 주고 `nodes: [{ref, …}]`에서 개별 요소·크기 일부를 바꾼다. 계층에 속한 루트는 자동으로 나오며 독립 설비는 `roots`로 명시해 포함한다. 트리 좌표는 렌더할 때 사용할 파생 기하다. 결선의 링크가 단일 방향 직렬 경로면 끝점을 따라 구성원 자식을 파생한다. 분기·비선형 결선에서는 결선 노드까지만 자동으로 만든다. 구성원 목록이나 패널별 hierarchy를 저장할 필요가 없다. 클릭한 패널은 어느 뷰에서나 같은 구조 ID를 돌려준다. PoC는 파생 자식을 그려서 검증하며 제품의 초기 펼침 정책은 열려 있다.

## 좌표, 선택, 실시간 입력

요소별 `orientation`은 생략 시 `follow`다. `readable`은 도면 좌표를 기준으로 기울기를 유지하면서 뒤집힌 방향을 반 바퀴 보정한다. 예를 들어 객체가 135°이면 글자는 도면에서 −45°가 된다. 카메라는 보정된 도면 전체를 회전시킨다. 도면에서 수평인 글자도 카메라를 180° 돌리면 화면에서 180° 돌아간다. alpha.12의 기본 upright 아이템을 옮길 때 몸체는 배치를 따르고 텍스트·아이콘·막대는 보정을 받는다. 텍스트와 이미지는 높이와 anchor를 적용한 프레임의 중심을 유지한다. 따라서 `heightFraction: 1`은 생략했을 때와 표시·선택 위치가 같다. 높이 비율을 쓰는 사각형 막대는 회전 후에도 하단 anchor 등 지정한 기준 변을 따른다. 선택의 기본 도형은 구조 bounds다. 요소의 `extendHitArea:true`는 그 소유 객체의 선택 영역을 확장한다. 실제 포인터는 마지막으로 제출한 프레임의 카메라와 표시 상태를 읽는다.

실시간 값은 문서 밖에서 서비스가 구조 ID별로 전달한다. 예시 `output`은 작성자가 정한 입력 이름이다. 막대 높이는 정의에서 계산한 최대 높이 × 비율이다. patch에서 키를 생략하면 유지, `null`이면 지우기, `0`이면 실제 0이다. 비율이 없으면 그 막대만 숨긴다. 정의별 입력 의존성은 공유하고 바뀐 ID와 키에 종속된 요소만 갱신한다.

지도 통합 시 문서 차원의 서비스 `metadata.georeference` 두 앵커를 사용할 수 있다. 도면 로컬 ↔ 지도 좌표 변환과 화면 고정 UI는 호스트 책임이다. 지도 어댑터는 그리기와 선택에 같은 변환을 사용해야 한다. 현재 PoC에서 위성지도는 렌더하지 않는다.

## 적용 범위

추후 구조·표현 편집은 두 영역을 원자적으로 검증하고 끊어진 참조가 남으면 전체 변경을 거절하는 방향이다. add는 새 ID, replace는 기존 행 전체 교체, 삭제는 명시한다. scene은 기본 끝 추가와 필요한 위치 삽입을 고려한다. 임시 편집과 영구 저장은 별개다. 1차 산출물은 저장·읽기·표시·분석 경로다. 공개 편집 API, draft/export 수명, 동일 scene ref의 중복 사용, overrides의 null 의미, 정밀 hit와 겹침, 초기 펼침과 바의 후속 성능 정책은 미확정이다.
