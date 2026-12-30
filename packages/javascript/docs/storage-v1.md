# PatchMap Blueprint 저장 형식

필수 필드는 `structure`와 `appearance`다. 호스트용 `metadata`와 도면 전체의 위치를 지정하는 `georeference`는 선택 사항이다. 빈 배열과 빈 장면을 함께 저장할 수 있다. 형식 변환은 호스트가 담당한다. [SDK 사용법](README.md)

## structure와 appearance의 경계

구조에는 ID, 실제 위치와 형태, 점유 상태, 결선과 계층을 저장한다. 배치도의 `appearance.layoutView.scene`은 구조 ID를 `ref`로 가리킨다. 배열의 앞쪽부터 뒤쪽 순으로 그린다. 하나의 구조를 배치도와 결선 트리가 공유하며 트리의 화면 좌표는 저장하지 않는다.

좌표와 길이는 미터, 각도는 시계 방향 도 단위다. 오른쪽이 +x이고 아래가 +y다. 줌 1에서 1m는 40 CSS px다. `georeference.origin`은 도면 (0,0)의 WGS84 [경도, 위도]이며 `bearing`은 진북에서 도면 위쪽까지 시계 방향으로 잰 각도다. `{"bearing":270}`처럼 origin을 생략하면 방향만 저장한다. 좌표 변환과 GeoJSON 생성에는 origin이 필요하다. georeference를 생략하거나 null로 지정하면 위치와 방향 모두 미설정이다.

| 값 | 저장과 화면의 대응 |
|---|---|
| 좌표, 꼭짓점, 길이, 셀 크기와 간격 | 40 × 80 디자인 px와 간격 4 px는 1 × 2 m와 0.1 m로 저장한다. |
| Point의 box, 요소 frame의 숫자 크기와 오프셋, inset, 트리 노드 크기 | 디자인 px를 40으로 나눈다. 생략한 Point 크기는 요소로 측정하며 저장 시 측정치를 쓰지 않는다. |
| 선·테두리 너비, 각 모서리 반경, 글꼴 크기와 범위, 줄·글자 간격 | 절대 길이는 같은 비율로 환산한다. 글꼴 기본값은 0.35 m, 굵기는 400이다. |
| 회전, 비율, 단계 | 로컬 angle 기본값은 0°다. 퍼센트, auto, heightFraction, alpha, 확대 배율은 변환하지 않는다. |
| 카메라와 포인터 | 중심과 world는 미터로 주고받는다. screen, 여백, 선택 핸들은 CSS px를 유지한다. |

```json
{
  "georeference": {"origin": [127,37], "bearing": 0},
  "structure": [
    {"id":"a","kind":"entity","label":"A","geometry":{"kind":"point","x":0,"y":0}},
    {"id":"g","kind":"grid","rows":1,"columns":2,"geometry":{"x":1,"y":2,"cellBounds":{"width":1,"height":2},"gap":{"x":0.1,"y":0.1}}},
    {"id":"note","kind":"annotation","geometry":{"kind":"point","x":0,"y":4}},
    {"id":"wire","kind":"connection","links":[{"source":"g.0.0","target":"g.0.1"}]},
    {"id":"rel","kind":"hierarchy","source":"a","target":"wire"}
  ],
  "appearance": {
    "definitions":{"tile":{"elements":[{"id":"body","kind":"rect","fill":"#ffffff"}]}},
    "layoutView":{"scene":[
      {"ref":"g","definition":"tile"},
      {"ref":"a","box":{"width":1,"height":1},"elements":[{"id":"body","kind":"rect","fill":"#0077bb"}]},
      {"ref":"note","elements":[{"id":"t","kind":"text","text":"Area A","font":{"size":0.4}}]},
      {"ref":"wire","kind":"line","width":0.05,"color":"#22c55e"}
    ]}
  },
  "metadata": {}
}
```

## 스냅샷에서 정의를 공유하는 방법

공유 정의는 여러 객체의 초기 표현을 저장하는 데 쓰인다. 객체가 같은 정의를 참조해도 뷰어의 객체 편집은 해당 객체에만 적용된다.

`editor.export({compactAppearance: true})`는 배치 객체, 격자와 셀의 표현, 선과 결선, 트리 기본값과 노드에서 반복되는 표현을 찾는다. 정의 종류와 요소의 ID·종류·순서가 같은 표현을 비교하고, 저장 `overrides`를 적용한 값이 원래 값과 같은 후보만 사용한다. 문서 전체 JSON이 줄어들면 기존 정의를 재사용하거나, 여러 정의를 하나로 합치거나, 한 사용처에 표현을 직접 저장할 수 있다. 격자와 트리의 상속 관계는 보존한다. [SDK 사용법](README.md#export-the-edited-map)

## 구조를 저장하는 방법

| `kind` | 필드 | 의미 |
|---|---|---|
| `entity` | `id, geometry, attributes?` | 공간 객체다. 위치가 없으면 geometry를 null로 둔다. |
| `annotation` | `id, geometry` | 안내문, 배경 이미지 등 도면 전용 항목이다. 결선, 계층과 GeoJSON에서 제외한다. |
| `grid` | `id, rows, columns, geometry, attributes?` | 양의 정수 행·열과 셀 크기를 지정한다. `emptyCells`와 `filledCells` 중 하나만 지정하거나 둘 다 생략한다. |
| `connection` | `id, links, attributes?` | 하나 이상의 `{source,target}` 쌍이다. Point나 Rect, 셀, 미배치 entity를 연결한다. |
| `hierarchy` | `id, source, target` | 부모에서 자식으로 연결한다. 부모는 최대 하나이고 순환은 허용하지 않는다. |

- `geometry.kind`가 `point`이면 x와 y만 저장한다. 표현의 `box`는 width, height, angle, anchor를 갖는다. 기본 anchor는 center다. 하나의 텍스트 요소는 자동 측정할 축을 생략할 수 있다.
- `rect`는 x, y, width, height, 선택적 angle을 갖는다. 격자의 geometry에는 kind 없이 x, y, 선택적 angle, cellBounds, gap을 둔다. 둘 다 좌측 상단을 원점으로 회전한다. 간격은 0 이상이다.
- `path`는 두 개 이상의 [x,y]를 points에 저장한다. `polygon`의 rings에는 닫힌 외곽선과 구멍을 순서대로 저장한다. 각 링은 시작점 반복을 포함해 네 점 이상이다. 표현은 각각 `kind: 'line'`과 `kind: 'polygon'`을 사용한다. 다각형에 fill이나 border를 지정한다.

각 구조 레코드의 선택적 `label`은 사람이 읽는 이름인 문자열이다. 생략하면 이름이 없고 빈 문자열과 이름 중복은 허용한다. ID·계층·결선 참조는 label과 무관하다. 격자의 label은 생성 셀에 복사하지 않는다. 이름은 구조 조회와 `objects.get(id).structure.label`에서 읽으며 appearance 텍스트 요소와 자동 연결하지 않는다.

모든 구조 ID와 생성 셀 ID는 같은 이름 공간에서 유일하다. 계층 행의 ID는 불투명 식별자이며, 부모와 자식은 `source`와 `target`으로 읽는다. 참조는 구조 배열에 뒤이어 나오는 행을 가리킬 수 있다.

예를 들어 `{kind:'grid', id:'matrix', rows:2, columns:3, emptyCells:[[0,1]], …}`에서 첫 행의 셀은 `matrix.0.0`과 `matrix.0.2`다. 셀은 0부터 시작하는 `[행, 열]` 정수 쌍으로 지정하며 기본 생성 순서는 행 우선이다. `emptyCells: []`는 모든 셀을 생성하고 `filledCells: []`는 셀을 생성하지 않는다. 두 목록을 함께 지정하거나, 중복·범위 밖 좌표를 지정하거나, 빈칸을 참조하면 검증을 거절한다.

`attributes`는 객체·격자·결선에 속하는 서비스 데이터다. 격자의 속성은 격자 ID로 읽는다. 셀 모델과 도메인 계산은 서비스가 소유한다.

결선 링크는 실제 배선 경로를 저장한다. 배선 순서를 모르는 소속 관계는 계층으로 표현한다. 미배치 객체도 결선 끝점과 계층에 참여할 수 있다. 한 결선에 떨어진 링크 묶음이 있으면 같은 결선 ID를 공유하고 배치도는 각 경로를 따로 그린다.

## 두 뷰의 표현

`appearance` 바로 아래에 `assets`, `palette`, `definitions`, `layoutView`, `treeView`를 둘 수 있다. 표현은 구조 ID를 `ref`로 참조한다. `definition`은 공유 정의의 이름 문자열만 받는다. 공유하지 않는 객체는 `elements`를 직접 작성하고, 결선은 `kind: 'line'`과 스타일을 직접 작성한다. 객체 정의는 순서 있는 `elements`에 `rect`, `text`, `image`를 조합한다. 몸체와 값 막대 모두 `rect`를 사용한다. 외부 이미지는 직접 URL을 적거나 이름을 통해 `assets[name].source`를 참조한다.

사각형의 `radius`는 네 모서리에 공통으로 쓰는 숫자 또는 `{topLeft, topRight, bottomRight, bottomLeft}` 객체다. 각 값은 사각형 자체 좌표계에서의 유한한 0 이상의 길이다. 표시할 때 각 반경은 짧은 변 길이의 절반까지 적용된다. 사각형 채우기를 제거하려면 `fill: '#00000000'`을 사용한다. `border`, 요소 전체의 `alpha`, 사각형의 선택 영역은 그대로 적용된다.

```js
const tile = {elements: [
  {id:'body', kind:'rect', fill:'#d6e4ef'},
  {id:'bar', kind:'rect', fill:'#138476', orientation:'readable',
   frame:{inset:0.075, anchor:'bottom'}, heightFraction:0},
  {id:'name', kind:'text', text:'PV', orientation:'readable'},
]};

const layoutView = {scene: [
  {ref:'matrix', definition:'tile', cellOverrides:[
    {cell:[0,2], overrides:{elements:[{id:'body', fill:'#e6bd67'}]}},
  ]},
  {ref:'S1', definition:'wire'},
]};
// 함께 저장하는 definitions
const definitions = {tile, wire:{kind:'line', color:'#276fa1', width:3, cap:'round', join:'round'}};
```

요소의 `frame.inset`은 소유 객체의 로컬 단위로 표시 영역을 정한다. 숫자는 네 변에 공통이다. `inset: {x:3, y:4}`는 좌우 각각 3, 상하 각각 4를 지정한다. 같은 객체의 `top/right/bottom/left` 값은 그 변의 축 값보다 우선한다. 기준 표현에서 축과 변을 모두 생략한 변은 0이다. 음수는 해당 변 밖으로 확장한다. `width`와 `height`의 퍼센트는 이 영역에 대한 비율이고 `frame.x/y`는 정렬 후 이동량이다. `anchor`는 기본 `center`이며 `top/bottom/left/right`와 `left-top/right-top/left-bottom/right-bottom`으로 변이나 모서리를 지정한다. `none`은 크기 계산에 inset을 쓰고 위치는 객체 원점에서 시작한다. 텍스트의 `align`은 프레임 안에서 각 줄을 가로로 정렬하고 줄 전체를 한 블록으로 세로 정렬한다. 기본은 중앙이며 변·모서리도 지정할 수 있다. 예를 들어 `left-top`이면 모든 줄이 왼쪽에서 시작하고 첫 줄이 위에 놓인다. 긴 줄이 잘려도 짧은 줄은 같은 왼쪽 가장자리에 남는다.

장면·셀·트리의 요소 override는 inset 객체가 지정하는 변만 덮어쓴다. 축 값은 병합 전에 두 변으로 해석한다. 숫자 inset은 네 변을 모두 덮어쓴다.

사각형·텍스트·이미지의 `alpha`는 0부터 1까지의 유한수다. 기본은 1이며 0은 완전 투명이다. 글자색과 이미지 자체 알파에 요소의 `alpha`를 곱한다. 결선과 좌표 선도 같은 범위의 숫자 `alpha`를 지정할 수 있다.

텍스트의 `text`는 빈 문자열을 포함하는 문자열이다. 생략하면 빈 텍스트를 쓴다. `fill`의 기본은 `#10243b`다.

### 색상 팔레트

사각형·텍스트의 `fill`, 사각형의 `border.color`, 결선·폴리라인의 `color`는 직접 색상 문자열 또는 `{token:'primary.base'}` 같은 토큰을 받는다. 선택적인 `appearance.palette`는 `{primary:{base:'#0c73bf', dark:'#083967'}}`처럼 불투명한 `#RRGGBB` 기본색을 중첩된 그룹으로 저장한다. 토큰은 경로의 키를 점으로 잇는다. 개별 키에 점을 쓸 수 없다. 투명도는 기존 `alpha`로 지정한다.

직사각형의 최종 채움색은 `fill`에 저장한다.

뷰어를 열 때 `createViewer(host, {...document, palette:{primary:{base:'#228833'}}})`로 `primary.base`만 덮어쓸 수 있다. 같은 그룹의 나머지 색은 문서 기본색을 사용하며 호스트에만 있는 색 경로는 무시한다. 스타일 예외는 색 필드 전체를 덮어쓴다. 미선언 토큰이나 잘못된 팔레트 값은 초기화에서 거절한다. `objects.update()`와 `updateMany()`의 색 필드도 도면과 같은 `{token:'primary.base'}`를 받는다. 갱신 검증 단계에서 뷰어의 팔레트로 색을 해석하며, 미선언 토큰이 있으면 전체 갱신을 거절한다. `objects.get()`은 실제 적용된 값을 반환한다. `null`은 뷰의 팔레트와 객체별 예외를 적용한 작성색으로 돌아간다.

이미지 `asset`에는 등록 자산 이름, HTTP(S) URL, 루트 상대 경로, 이미지 data URL, blob URL을 쓴다. 새 이미지가 준비되면 해당 요소를 표시한다. 선택 필드 `tint`에는 `#RGB` 또는 `#RRGGBB` 문자열, 24비트 RGB 정수, `{token:'primary.base'}` 같은 팔레트 참조를 쓴다. 원본 픽셀의 RGB에 지정색을 곱한다. 기본 흰색은 원본 색을 유지하고 투명도는 `alpha`가 정한다. 실행 중에도 동일한 색 값을 사용하며 `null`은 도면의 tint를 복원한다.

텍스트 `frame.width`와 `frame.height`는 각 축을 독립적으로 계산한다.

| 축의 값 | 크기 |
|---|---|
| 생략 | inset을 적용한 바깥 크기. 바깥 크기도 생략한 축은 내용에 맞춘다. |
| `'auto'` | 바깥 크기와 관계없이 내용에 맞춘다. |
| 숫자 또는 퍼센트 | 지정한 크기. 퍼센트에는 해당 축의 바깥 크기가 필요하다. |

자동 너비는 직접 작성한 줄 중 가장 넓은 줄을 기준으로 한다. 너비가 정해져 있으면 `wrap`으로 줄을 나누고, 자동 높이는 모든 줄의 높이를 합친다. 바깥 크기가 있는 축의 배치는 `frame.anchor`를 따르고, 바깥 크기가 없는 축은 inset 시작 변과 `x/y` 오프셋을 기준으로 놓는다. 글자가 바뀌면 자동 크기와 확장 선택 영역을 그리는 프레임에서 함께 갱신한다.

텍스트 요소의 `font.size`는 미터 단위다. 생략하면 0.35를 쓴다. 숫자는 고정 크기이며 `{min, max}`는 두 경계 안에서 프레임에 들어가는 가장 큰 크기다. 숫자와 경계는 양의 유한수이고 `min ≤ max`다. 범위 맞춤에는 내용에 의존하지 않고 계산할 수 있는 프레임의 두 축이 필요하다.

`font.weight`는 `300`, `400`, `500`, `600`, `700` 중 하나이며 기본은 `400`이다. 실행 중 `font: {weight: null}`은 해당 요소의 도면 작성값을 복원하며 작성값이 생략된 경우 `400`으로 렌더링한다.

`lineHeight`는 줄 기준선 사이의 거리이며 양의 유한수다. 생략하면 적용된 글자 크기의 1.25배를 쓴다. `letterSpacing`은 글자 사이에 더하는 간격이며 0 이상의 유한수다. 생략하면 0을 쓴다. 두 값의 단위는 도면 로컬 단위다. 줄바꿈, 자동 크기와 선택 영역에도 같은 간격을 적용한다. 실행 중 두 필드의 `null` 패치는 각각 도면에 작성된 값을 복원한다.

`wrap`의 기본값 `'none'`은 직접 작성한 개행만 적용한다. `'word'`는 직접 작성한 개행을 보존하며 나눌 수 있는 공백에서 자동으로 줄을 바꾼다. 긴 단어는 한 줄에 유지한다. 크기와 줄바꿈을 적용한 후에도 넘치면 `overflow: 'clip'`(기본)은 프레임 경계에서 자르고, `'ellipsis'`는 생략되는 줄의 끝에 `…`를 붙인다. 기호 하나도 들어가지 않는 너비에서는 해당 줄이 비어 보인다.

```js
{ id: 'power', kind: 'text', text: '0 W',
  font: {size: {min: 8, max: 14}}, frame: {inset: 4}, wrap: 'none', overflow: 'clip' }
```

지원하지 않는 요소 필드나 프레임 필드는 문서 검증 시 거절한다.

`heightFraction`은 직사각형 전용이며 프레임 높이에 곱한다. 이미지와 텍스트의 프레임 높이는 `frame.height`로 지정한다. 직사각형 요소의 `animate`는 높이 비율 변경 시 애니메이션을 적용할지 결정한다. 기본값은 `true`다. 요소 또는 적용되는 `overrides.elements`에 `animate: false`를 지정하면 높이가 다음 적용 프레임에 즉시 바뀐다. 갱신 행의 `animate: true` 또는 `animate: false`는 그 행에서 갱신하는 높이 비율에 한해 저장값보다 우선한다.

`scene`, `children`, `elements`는 뒤 항목이 앞 항목 위에 그려진다. 각 객체는 배치도에서 한 번만 바인딩된다. 같은 셀을 격자와 별도 scene 항목에서 동시에 참조하면 중복으로 거절한다. 격자 공통 표현과 `cellOverrides`는 행 우선 순서를 사용한다. 표시할 셀이나 순서를 직접 정하려면 공통 정의와 예외 대신 `{ref:'matrix', children:[{ref:'matrix.0.2',definition:'tile'}]}`를 사용한다.

객체 참조의 `visible`과 `interactive`는 scene 항목 → 적용할 표현 → `true` 순서로 결정한다. `interactive: false`인 객체는 포인터가 건너뛴다. 이 객체의 화면 표시와 값 갱신은 계속 동작한다.

격자의 `cellOverrides`에서 가시성을 생략하면 셀은 격자 공통 표현에 적용된 `visible`을 상속한다. 셀의 `visible`, `overrides.visible`, 셀에서 지정한 공유 정의의 `visible` 순서로 가시성을 지정할 수 있다. 격자 scene의 `visible:false`는 모든 셀을 숨긴다.

격자 scene의 `interactive: false`는 공통 표현, `cellOverrides`, `children`, 직접 참조로 표시한 모든 소속 셀에 적용한다. 셀별 `interactive` 설정은 저장본에 그대로 남는다. 격자를 다시 `interactive: true`로 바꾸면 공통 표현을 상속한 셀은 포인터에 반응하고, 개별 바인딩이나 셀의 공유 정의에 지정한 설정은 다시 적용된다.

인라인 `elements`와 공유 `definition`은 배타적이다. `overrides`는 공유 또는 상속한 표현에 적용한다. 기존 요소 ID로 병합하고 생략한 필드와 요소 순서를 상속한다. `kind`는 정의와 요소의 유형을 지정하므로 예외에 쓸 수 없다. 저장 표현에서 요소를 추가·삭제·재정렬하거나 종류를 교체하려면 요소 배열을 작성한다.

공유 정의의 테두리를 숨길 셀은 `border: {width: 0}`을 저장한다. 저장 예외의 `border: null`은 검증 오류다. 실행 중 변경한 테두리 두께에 `width: null`을 보내면 예외까지 적용한 작성값으로 복원한다.

JavaScript에서 사각형의 `border.align`은 안쪽(`inside`) 또는 경계 중심(`center`)으로 지정한다. 생략하면 배치도에서 셀 전체를 채우고 `heightFraction`이 없는 사각형만 경계 중심에 그린다. 나머지는 안쪽에 그린다. 요소 ID는 무관하다. 격자 간격과 셀 크기, 선택 경계는 그대로 유지하고 화면 맞춤에 테두리 바깥쪽을 포함한다.

격자 셀과 트리 노드는 상위 기본 표현을 상속해 `definition` 없이 `overrides`만 지정할 수 있다. 공유 이미지 정의는 자산을 생략하고 각 사용처의 `overrides.elements`에서 채울 수 있다. 실제 배치에 적용된 이미지는 해석 가능한 `asset`이 필요하다.

텍스트 Point의 `box`에서 생략한 축은 표시할 때 내용 크기로 계산하며 카메라 맞춤에도 반영한다. 구조 조회는 작성된 축만 반환하고 계산된 글자 영역을 구조에 덮어쓰지 않는다. 크기가 없는 객체를 결선에서 참조하면 생략한 축의 연결 중심은 객체 원점이다. 비텍스트 요소의 바깥 크기는 두 축 모두 필요하다.

### 선 스타일

좌표 선과 결선은 배치도에서 인라인 선 스타일을 쓰거나 `{ref:'boundary', definition:'wire'}`처럼 공유 선 정의를 참조한다. 결선은 구조의 `connection`을 참조하며 배치된 끝점의 중심을 잇는다. 끝점의 `visible` 상태는 결선의 가시성과 독립적이다.

선 스타일의 `join`은 두 구간이 이어지는 꼭짓점 모양이다. `round`는 둥글게, `bevel`은 직선으로 잘라, `miter`는 바깥 윤곽의 교점까지 뾰족하게 그린다. 기본값은 `miter`다. 꼭짓점에서 뾰족한 팁까지의 거리가 선폭 절반의 네 배를 넘으면 `bevel`을 적용한다. 결선은 같은 끝점 ID에 연결된 링크가 둘일 때 이어서 그린다. 분기점과 미배치 끝점에서는 경로를 나누고 열린 경로 끝에 `cap`을 적용한다. 닫힌 경로는 시작점에서도 `join`을 적용한다. 하나로 이어진 경로의 교차 영역에는 `alpha`를 한 번 적용한다.

### 결선 트리

`treeView.direction`은 `left-to-right`(기본값) 또는 `top-to-bottom`이다. `defaultNode`의 표현과 `size: {width, height}`가 공통 모양과 크기를 주고, `nodes: [{ref, …}]`에서 개별 표현과 크기를 바꾼다. 계층에 속한 루트는 자동으로 나오며 독립 객체는 `roots`로 명시해 포함한다. 트리 좌표는 렌더할 때 계산한다. 결선의 모든 링크가 단일 방향 직렬 경로를 이루면 끝점을 따라 구성원 자식을 파생한다. 단일 자기 연결은 자식 하나를 만든다. 분기, 그 밖의 순환, 떨어진 링크 묶음이 있는 결선은 결선 노드까지만 자동으로 만든다. 트리는 처음부터 표시 대상인 하위 셀 노드까지 펼친다. 클릭한 셀은 어느 뷰에서나 같은 구조 ID를 돌려준다.

## 좌표, 선택, 실시간 입력

요소별 `orientation`은 생략 시 `follow`이며, 객체 배치와 카메라의 회전을 그대로 따른다. `readable` 텍스트는 객체 배치와 카메라 회전을 합친 화면 각도를 기준으로 기울기를 유지하면서 거꾸로 된 글자를 반 바퀴 보정한다. 객체 45°와 카메라 50°가 합쳐지면 글자는 화면에서 −85°가 된다. 수직일 때는 −90°로 읽힌다. 보정은 텍스트 프레임 중심을 기준으로 하며 프레임의 위치와 선택 영역은 유지한다.

`readable` 이미지와 사각형은 객체 배치 각도를 도면 좌표에서 반 바퀴 보정한다. 이미지는 크기와 anchor를 적용한 프레임 중심을 유지한다. 사각형은 객체 중심을 기준으로 보정해 하단 anchor 등 지정한 기준 변을 유지한다. 높이 비율을 처음 지정하거나 변경해도 같은 회전 중심을 사용한다.

선택의 기본 도형은 객체의 표시 영역이다. 요소의 `extendHitArea`는 기본값이 `false`다. `true`로 지정하면 화면에 표시되는 요소의 사각형 프레임을 그 소유 객체의 선택 영역에 포함한다. 영역 안의 투명한 픽셀도 판정에 포함한다. 실제 포인터는 마지막으로 제출한 프레임의 카메라와 표시 상태를 읽는다. 결선은 선택 옵션에 따라, 경로와 다각형은 interactive 설정에 따라 클릭할 수 있다.

실행 중에는 [객체 갱신 API](README.md#updating-objects)에 객체 ID와 요소 ID를 전달한다. 저장 문서는 초기 표현을 정의하고, 실행 중 변경과 영구 저장은 호스트가 별도로 관리한다.
