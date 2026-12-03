# PatchMap 저장 문서 v1

2026-11-19 D36에서 확정하고 D70에서 갱신한 1차 저장 계약이다. 저장할 때 하나의 JSON 문서에 `structure` 배열과 `appearance` 객체를 넣으며 선택적 `metadata`를 둘 수 있다. SDK는 현재 구조를 검증하고 읽으며 버전 필드나 버전별 분기를 두지 않는다. 향후 호환되지 않는 저장 형식 변경은 서비스의 명시적 데이터 마이그레이션으로 처리한다. npm 버전과 서비스의 데이터 revision은 별도로 관리한다. 운영 blueprint는 서비스 또는 명시적 변환기를 거쳐 읽는다. [실행 가능한 전체 예제](../../packages/javascript/examples/storage-v1.json) · [배치도 선택 예제](../../packages/javascript/examples/storage-v1.html)

## structure와 appearance의 경계

| 영역 | 저장하는 내용 |
| --- | --- |
| `structure` | 도면 항목의 ID, 도면상의 위치와 크기, 격자와 셀의 구성, 결선 끝점과 부모·자식 관계를 저장한다. `polyline`의 꼭짓점도 도면 좌표로 저장한다. |
| `appearance` | 각 뷰에 표시할 항목과 순서를 정하고, 요소의 모양·텍스트·이미지, 선 스타일, 가시성과 객체의 선택 가능 여부를 저장한다. |

도면에 독립적으로 배치하는 항목은 자체 구조 ID를 갖는다. 구역명 텍스트, 배경 이미지, 독립 사각형은 구조의 `object`에 위치와 크기를 두고 해당 표현을 연결한다. 경계선은 구조의 `polyline`에 `points`를 둔다. 패널의 몸체, 출력값 텍스트, 상태 아이콘처럼 객체에 속한 표현은 그 객체의 `elements`에 두고, 요소 위치와 크기를 객체 기준의 `frame`으로 지정한다.

배치도의 `scene[].ref`는 구조 ID 또는 격자의 생성 셀 ID를 가리킨다. 배치도와 결선 트리는 같은 구조를 사용하며, 각각의 표현은 뷰별로 정한다. `createStructure(document)`는 [구조 조회 API](../../packages/javascript/docs/README.md#headless-structure-queries)로 구조만 읽는다.

```json
{
  "structure": [
    { "id": "zone-a", "kind": "object", "placement": { "x": 20, "y": 16 } },
    {
      "id": "boundary",
      "kind": "polyline",
      "points": [[10, 48], [160, 48], [160, 140]]
    }
  ],
  "appearance": {
    "layoutView": {
      "scene": [
        { "ref": "boundary", "kind": "line", "width": 2, "color": "#94a3b8" },
        { "ref": "zone-a", "elements": [{ "id": "caption", "kind": "text", "text": "A 구역" }] }
      ]
    }
  }
}
```

## 구조를 저장하는 방법

| `kind` | 필드 | 의미 |
|---|---|---|
| `object` | `id, label?, placement, bounds?, attributes?` | 명시한 크기 축은 양수다. 텍스트 표현의 내용 맞춤에는 한 축 또는 두 축을 생략할 수 있다. 좌표 없는 설비는 `placement: null`로 저장하고 구조 분석이나 트리에서 참조한다. |
| `grid` | `id, label?, placement, rows, columns, cellBounds, gap, attributes?` | 양의 정수 행·열 수와 셀 크기를 저장한다. `emptyCells` 또는 `filledCells` 중 하나를 쓸 수 있다. 둘 다 생략하면 전체를 채운다. |
| `connection` | `id, label?, links: [{source, target}, …], attributes?` | 실제 객체·셀 끝점 사이의 링크를 한 결선 ID로 묶는다. 분기, 순환, 서로 이어지지 않은 링크 묶음을 표현할 수 있다. |
| `polyline` | `id, label?, points: [[x, y], …]` | 배치도에 독립적으로 놓이는 꺾은선이다. 도면 좌표로 된 유한수 쌍을 두 개 이상 순서대로 저장한다. |
| `hierarchy` | `id, label?, source, target` | 부모에서 자식으로 향한다. 한 자식에 부모 하나, 여러 루트 허용, 순환 금지. 결선 ID 자체도 노드가 될 수 있다. |

각 구조 레코드의 선택적 `label`은 사람이 읽는 이름인 문자열이다. 생략하면 이름이 없고 빈 문자열과 이름 중복은 허용한다. ID·계층·결선 참조는 label과 무관하다. 격자의 label은 생성 셀에 복사하지 않는다. 이름은 구조 조회와 `objects.get(id).structure.label`에서 읽으며 appearance 텍스트 요소와 자동 연결하지 않는다. 변환기는 기존 `label` → `attrs.label` → `attrs.metadata.label` 순서로 이름을 골라 최상위에 저장하고 `attributes.label` 중복은 제거한다.

모든 구조 ID와 생성 셀 ID는 같은 이름 공간에서 유일하다. 계층 행의 ID는 불투명 식별자이며, 부모와 자식은 `source`와 `target`으로 읽는다. 참조는 구조 배열에 뒤이어 나오는 행을 가리킬 수 있다. 좌표는 로컬 단위이며 x는 오른쪽, y는 아래쪽이다. 객체와 격자의 `placement` 필드는 `x`, `y`, 선택적 `angle`이다. 회전 기준은 좌상단이고 양의 각도는 시계방향 도다. 객체 크기는 `bounds`, 격자 셀 크기는 `cellBounds`에 저장한다. 자동 트리의 박스 크기는 별도로 정한다.

예를 들어 `{kind:'grid', id:'roof', rows:2, columns:3, emptyCells:[[0,1]], …}`에서 첫 행의 패널은 `roof.0.0`과 `roof.0.2`다. 셀을 구조에 별도로 나열할 필요가 없다. 좌표는 0부터 시작하며 빈칸을 참조하면 오류다. `filledCells`는 명시한 좌표만 생성한다. `attributes`는 객체·격자·결선 소유의 불투명 서비스 데이터다. 격자의 `tiltDeg` 등을 셀에 복사하거나 렌더 입력으로 사용하지 않는다. 패널 모델은 서비스 레지스트리가 소유한다.

결선의 링크는 실제 배선을 저장한다. 순서를 모르는 소속만 확인됐을 때 배선을 만들어 넣지 않는다. MPPT가 실제 설비라면 미배치 객체가 될 수 있고, 스트링 S1은 결선 행 하나로 충분하다. 같은 레거시 스트링에 떨어진 링크 묶음이 있으면 스트링 ID와 계층 참조를 유지하고 배치도에 각 경로를 따로 그린다. 단일 패널 스트링의 과거 자기 연결은 이관 시 해당 스트링과 관련 참조만 제거할 수 있다. 다른 결선 및 패널은 유지한다.

## 두 뷰의 표현

`appearance` 바로 아래에 `assets`, `palette`, `definitions`, `layoutView`, `treeView`를 둘 수 있다. 표현은 구조 ID를 `ref`로 참조한다. `definition`은 공유 정의의 이름 문자열만 받는다. 공유하지 않는 객체는 `elements`를 직접 작성하고, 결선은 `kind: 'line'`과 스타일을 직접 작성한다. 객체 정의는 순서 있는 `elements`에 `rect`, `text`, `image`를 조합한다. 몸체와 값 막대 모두 `rect`를 사용한다. 외부 이미지는 직접 URL을 적거나 이름을 통해 `assets[name].source`를 참조한다. 변환기는 PlantMap 아이콘 별칭을 공용 file-service의 SVG URL로 해석한다. 사용자 이미지 주소는 원본 도면의 `source`에서 읽는다.

```js
const panel = {elements: [
  {id:'body', kind:'rect', fill:'#d6e4ef'},
  {id:'bar', kind:'rect', fill:'#138476', orientation:'readable',
   frame:{inset:3, anchor:'bottom', heightFraction:0}},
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

요소의 `frame.inset`은 소유 객체의 로컬 단위로 표시 영역을 정한다. 숫자는 네 변에 공통이다. `inset: {x:3, y:4}`는 좌우 각각 3, 상하 각각 4를 지정한다. 같은 객체의 `top/right/bottom/left` 값은 그 변의 축 값보다 우선한다. 기준 표현에서 축과 변을 모두 생략한 변은 0이다. 음수는 해당 변 밖으로 확장한다. `width`와 `height`의 퍼센트는 이 영역에 대한 비율이고 `frame.x/y`는 정렬 후 이동량이다. `anchor`는 기본 `center`이며 `top/bottom/left/right`와 `left-top/right-top/left-bottom/right-bottom`으로 변이나 모서리를 지정한다. `none`은 크기 계산에 inset을 쓰고 위치는 객체 원점에서 시작한다. 텍스트의 `align`은 프레임 안에서 각 줄을 가로로 정렬하고 줄 전체를 한 블록으로 세로 정렬한다. 기본은 중앙이며 변·모서리도 지정할 수 있다. 예를 들어 `left-top`이면 모든 줄이 왼쪽에서 시작하고 첫 줄이 위에 놓인다. 긴 줄이 잘려도 짧은 줄은 같은 왼쪽 가장자리에 남는다.

장면·셀·트리의 요소 override는 inset 객체가 지정하는 변만 덮어쓴다. 축 값은 병합 전에 두 변으로 해석한다. 숫자 inset은 네 변을 모두 덮어쓴다.

사각형·텍스트·이미지의 `alpha`는 0부터 1까지의 유한수다. 기본은 1이며 0은 완전 투명이다. 글자색과 이미지 자체 알파에 요소의 `alpha`를 곱한다. 결선과 좌표 선도 같은 범위의 숫자 `alpha`를 지정할 수 있다.

텍스트의 `text`는 빈 문자열을 포함하는 문자열이다. 생략하면 빈 텍스트를 쓴다. `fill`의 기본은 `#10243b`다. Pixi 텍스트의 색은 변환기에서 `fill`로 옮긴다.

### 색상 팔레트

사각형·텍스트의 `fill`, 사각형의 `border.color`, 결선·폴리라인의 `color`는 직접 색상 문자열 또는 `{token:'primary.base'}` 같은 토큰을 받는다. 선택적인 `appearance.palette`는 `{primary:{base:'#0c73bf', dark:'#083967'}}`처럼 불투명한 `#RRGGBB` 기본색을 중첩된 그룹으로 저장한다. 토큰은 경로의 키를 점으로 잇는다. 개별 키에 점을 쓸 수 없다. 투명도는 기존 `alpha`로 지정한다.

직사각형의 최종 채움색은 `fill`에 저장한다. Pixi의 직사각형 채움색과 tint는 변환할 때 합친다.

뷰어를 열 때 `createViewer(host, {...document, palette:{primary:{base:'#228833'}}})`로 `primary.base`만 덮어쓸 수 있다. 같은 그룹의 나머지 색은 문서 기본색을 사용하며 호스트에만 있는 색 경로는 무시한다. 스타일 예외는 색 필드 전체를 덮어쓴다. 미선언 토큰이나 잘못된 팔레트 값은 초기화에서 거절한다. `objects.update()`와 `updateMany()`의 색 필드도 도면과 같은 `{token:'primary.base'}`를 받는다. 갱신 검증 단계에서 뷰어의 팔레트로 색을 해석하며, 미선언 토큰이 있으면 전체 갱신을 거절한다. `objects.get()`은 실제 적용된 값을 반환한다. `null`은 뷰의 팔레트와 객체별 예외를 적용한 작성색으로 돌아간다.

Pixi 변환기는 기본 `primary.light/base/dark`, `gray.base/dark`, `red.base`, `black`, `white`를 `appearance.palette`에 모두 저장한다. `convertBlueprint(blueprint)`는 원본 도면 하나를 받으며, 저장할 팔레트를 바꾸려면 변환 후 `appearance.palette`를 편집한다. Pixi 원본 색 이름은 가져올 때 현재 토큰 키로 옮긴다. 순백색 곱셈 항이 중립일 때는 나머지 색 토큰을 보존한다. 조합이나 원본 채움 투명도로 단일 토큰을 보존할 수 없으면 기본 팔레트로 계산한 색 문자열을 저장한다. 표현을 공유할 때 토큰 이름을 비교한다.

이미지 `asset`에는 등록 자산 이름, HTTP(S) URL, 루트 상대 경로, 이미지 data URL, blob URL을 쓴다. 새 이미지가 준비되면 해당 요소를 표시한다. 선택 필드 `tint`에는 `#RGB` 또는 `#RRGGBB` 문자열, 24비트 RGB 정수, `{token:'primary.base'}` 같은 팔레트 참조를 쓴다. 원본 픽셀의 RGB에 지정색을 곱한다. 기본 흰색은 원본 색을 유지하고 투명도는 `alpha`가 정한다. 변환기는 지원되는 Pixi 이미지 tint를 보존한다. 실행 중에도 동일한 색 값을 사용하며 `null`은 도면의 tint를 복원한다.

텍스트 `frame.width`와 `frame.height`는 각 축을 독립적으로 계산한다.

| 축의 값 | 크기 |
|---|---|
| 생략 | inset을 적용한 바깥 크기. 바깥 크기도 생략한 축은 내용에 맞춘다. |
| `'auto'` | 바깥 크기와 관계없이 내용에 맞춘다. |
| 숫자 또는 퍼센트 | 지정한 크기. 퍼센트에는 해당 축의 바깥 크기가 필요하다. |

자동 너비는 직접 작성한 줄 중 가장 넓은 줄을 기준으로 한다. 너비가 정해져 있으면 `wrap`으로 줄을 나누고, 자동 높이는 모든 줄의 높이를 합친다. 바깥 크기가 있는 축의 배치는 `frame.anchor`를 따르고, 바깥 크기가 없는 축은 inset 시작 변과 `x/y` 오프셋을 기준으로 놓는다. 글자가 바뀌면 자동 크기와 확장 선택 영역을 그리는 프레임에서 함께 갱신한다.

텍스트 요소의 `font.size`는 도면 로컬 단위다. 생략하면 14를 쓴다. 숫자는 고정 크기이며 `{min, max}`는 두 경계 안에서 프레임에 들어가는 가장 큰 크기다. 숫자와 경계는 양의 유한수이고 `min ≤ max`다. 범위 맞춤에는 내용에 의존하지 않고 계산할 수 있는 프레임의 두 축이 필요하다.

`font.weight`는 `300`, `400`, `500`, `600`, `700` 중 하나이며 기본은 `600`이다. 변환기는 같은 범위의 Pixi `style.fontWeight`를 숫자로 옮긴다. 실행 중 `font: {weight: null}`은 해당 요소의 도면 작성값을 복원하며 작성값이 생략된 경우 `600`으로 렌더링한다.

`wrap`의 기본값 `'none'`은 직접 작성한 개행만 적용한다. `'word'`는 직접 작성한 개행을 보존하며 나눌 수 있는 공백에서 자동으로 줄을 바꾼다. 긴 단어는 한 줄에 유지한다. 크기와 줄바꿈을 적용한 후에도 넘치면 `overflow: 'clip'`(기본)은 프레임 경계에서 자르고, `'ellipsis'`는 생략되는 줄의 끝에 `…`를 붙인다. 기호 하나도 들어가지 않는 너비에서는 해당 줄이 비어 보인다.

텍스트 스타일도 요소 ID별로 직접 갱신한다. `font.size`, `font.weight`, `wrap`, `overflow`에는 저장 규격의 값을 전달한다.

```js
{ id: 'power', kind: 'text', text: '0 W',
  font: {size: {min: 8, max: 14}}, frame: {inset: 4}, wrap: 'none', overflow: 'clip' }
```

지원하지 않는 요소 필드나 프레임 필드는 문서 검증 시 거절한다.

`frame.heightFraction`은 직사각형 전용이며 프레임 높이에 곱한다. 이미지와 텍스트의 프레임 높이는 `frame.height`로 지정한다. 직사각형 요소의 `animate`는 높이 비율 변경 시 애니메이션을 적용할지 결정한다. 기본값은 `true`다. 요소 또는 적용되는 `overrides.elements`에 `animate: false`를 지정하면 높이가 다음 적용 프레임에 즉시 바뀐다. 갱신 행의 `animate: true` 또는 `animate: false`는 그 행에서 갱신하는 높이 비율에 한해 저장값보다 우선한다.

`scene`과 `elements`는 뒤 항목이 앞 항목 위에 그려진다. `overrides`는 필요한 객체 필드만 병합하며, `elements`는 기존 element ID로 찾아 순서와 나머지 필드를 보존한다. 정의와 요소의 `kind`는 overrides에 지정하지 않는다. 같은 종류를 다시 쓰는 것도 거절한다. 요소 추가·삭제·재정렬·종류 교체는 새 정의로 표현한다. 격자에서 순서나 표시 대상을 직접 정하려면 공통 정의 대신 `{ref:'roof', children:[{ref:'roof.0.2',definition:'panel'}]}`를 쓴다.

객체 참조의 `visible`과 `interactive`는 scene 항목 → 적용할 정의 → `true` 순서로 결정한다. `interactive: false`인 객체는 포인터가 건너뛴다. 클릭·호버·툴팁·우클릭 고정과 선택의 대상에서 제외하며 화면 표시와 값 갱신은 지원한다. 변환기는 레거시 `locked: true`인 객체, 잠긴 그룹의 자식, 잠긴 격자 또는 격자 템플릿과 독립 장식에 `interactive: false`를 기록한다. 기본값인 `true`는 생략한다.

격자의 `cellOverrides`에서 가시성을 생략하면 셀은 격자 공통 표현에 적용된 `visible`을 상속한다. 셀의 `visible`, `overrides.visible`, 셀에서 지정한 공유 정의의 `visible` 순서로 가시성을 지정할 수 있다. 격자 scene의 `visible:false`는 모든 셀을 숨긴다.

변환기는 완성된 요소에서 기본 동작과 같은 `visible:true`, `alpha:1`, 0 오프셋·여백, 중심 anchor, `radius:0`, 기본 wrap/overflow/align을 생략한다. 네 변의 여백이 같으면 숫자 하나로 저장하고, 같은 값을 가진 반대편 두 변은 `x` 또는 `y`를 사용한다. 0도 placement 각도와 불투명 선의 `alpha:1`도 생략한다. 색·문구·글자 크기·명시된 크기(100% 포함)와 막대의 `heightFraction`은 도면 데이터로 유지한다. `overrides`의 명시값은 기본값과 같아도 상속값을 바꾸는 의미가 있으므로 생략하지 않는다.

저장된 `overrides`는 생략한 필드를 상속하고 명시한 유효값을 적용한다(D81). 예를 들어 공유 정의의 테두리를 숨길 셀은 `border: {width: 0}`을 저장한다. `border: null`은 검증 오류다. 실행 중 변경한 테두리 두께에 `width: null`을 보내면 overrides까지 적용한 작성값으로 복원한다.

공유하지 않는 객체는 scene의 `elements`에 직접 저장한다. `definition`과 `elements`는 함께 지정할 수 없고 인라인 표현에는 `overrides`를 붙일 수 없다. 격자 셀과 트리 노드는 상위 기본 표현을 상속해 `definition` 없이 `overrides`만 지정할 수 있다. 변환기는 한 번 쓰는 정의를 인라인으로 옮기고 여러 객체나 셀에 쓰는 정의만 `definitions`에 남긴다. 이때 객체·요소 ID는 유지한다.

원본에서 `style.color`가 생략된 결선과 폴리라인은 `primary.light` 토큰을 사용한다. 변환된 결선은 `width`, `cap`, `join`, `alpha`가 같으면 공통 line 정의를 참조하고 색상 차이는 `overrides.color`로 쓴다. 같은 그룹의 색이 전부 같으면 그 색도 정의에 한 번 저장한다. 공유하지 않는 결선은 `kind:'line'`과 스타일을 직접 작성한다.

텍스트 객체의 `bounds`에서 생략한 축은 표시할 때 내용 크기로 계산하며 카메라 맞춤에도 반영한다. 구조 조회는 작성된 축만 반환하고 계산된 글자 영역을 구조에 덮어쓰지 않는다. 크기가 없는 객체를 결선에서 참조하면 생략한 축의 연결 중심은 객체 원점이다. 비텍스트 요소의 바깥 크기는 두 축 모두 필요하다.

좌표 선과 결선은 배치도에서 인라인 선 스타일을 쓰거나 `{ref:'boundary', definition:'wire'}`처럼 공유 선 정의를 참조한다. 이전에 scene에 직접 저장한 좌표 선은 [구조와 표현을 연결하는 형식](#structure와-appearance의-경계)으로 옮긴다. 결선은 구조의 `connection`을 참조하며 배치된 끝점만 그린다. 숨긴 객체의 구조·계층·다른 뷰 표현은 유지된다.

선 스타일의 `join`은 두 구간이 이어지는 꼭짓점 모양이다. `round`는 둥글게, `bevel`은 직선으로 잘라, `miter`는 바깥 윤곽의 교점까지 뾰족하게 그린다. 기본값은 `miter`다. 꼭짓점에서 뾰족한 팁까지의 거리가 선폭 절반의 네 배를 넘으면 `bevel`을 적용한다. 결선은 같은 끝점 ID에 연결된 링크가 둘일 때 이어서 그린다. 분기점과 미배치 끝점에서는 경로를 나누고 열린 경로 끝에 `cap`을 적용한다. 닫힌 경로는 시작점에서도 `join`을 적용한다. 하나로 이어진 경로의 교차 영역에는 `alpha`를 한 번 적용한다.

변환기의 `type:'polyline'` 입력은 로컬 `points`에 항목과 부모의 이동·회전을 적용해 도면 좌표를 만든다. 순서와 표시 여부를 보존하며 결선과 같은 방법으로 인라인 선 스타일을 쓰거나 공통 정의를 참조한다.

변환된 스트링 결선은 `attributes.display:'string'`을 유지하고 `attributes.color`와 `attributes.parent`를 생략한다. 선 색은 appearance에 저장하며 원본 부모 참조는 hierarchy를 생성할 때 사용한다. 결선의 일반 속성도 구조 조회에서 읽으며, 변환기는 위치·각도·alpha·label을 속성에서 제거하고 나머지 metadata를 풀어 보존한다. 독립 사각형과 텍스트의 `attributes.display`는 각각 `rect`, `text`로 저장한다. 값이 없는 `attributes`는 저장하지 않는다. 독립 이미지의 요소 ID는 `image`, 독립 사각형의 요소 ID는 `rect`이며 객체 내부의 `icon`, `background` 역할은 유지한다. 변환기는 v1 문서를 직접 반환한다. 요소 ID와 인버터 배치, 상태 이미지 변형은 변환기의 고정 규칙으로 결정한다. 반복 역할은 `role:<URL 인코딩한 컴포넌트 ID>`를 쓰고, 이름이 없으면 `role:@<그리기 순서>`를 쓴다. 순서는 0부터 센다. 이미지 변형은 요소 ID 뒤에 `:image:<URL 인코딩한 원본 별칭>`을 붙인다. 서비스는 도면에 저장된 요소 ID로 갱신 대상을 찾는다.

공유 객체 정의 이름은 `edge`, `combiner`, `inverter`, `panel`처럼 원본 분류를 우선하고 분류가 없으면 도형 종류를 쓴다. 같은 이름의 서로 다른 표현은 숫자 접미사로 구분한다. 서로 다른 분류가 같은 표현을 공유하면 공통 `equipment` 또는 `object` 이름을 쓰며 공유 자체는 유지한다. 정의 이름은 객체 ID가 아니다.

요소 ID·종류·순서·배치·텍스트·글꼴·alpha·visible이 같고 이미지 asset, fill, border.color만 다른 정의는 공통 정의와 기존 `overrides.elements`로 묶는다. 각 스타일 필드의 존재 여부도 같아야 하며 크기·구성이 다른 정의는 따로 둔다. edge·inverter·combiner·ess·device 간 공통 표현 이름은 equipment, 그 밖의 혼합 역할은 object다. 색상은 첫 표현이 기본값을 제공하고 차이만 지정한다. 공유 정의의 이미지에는 asset을 두지 않고 모든 scene 사용처의 overrides.elements에서 자산을 지정한다. 공유 이미지 템플릿은 asset을 생략할 수 있지만 실제 적용된 이미지에는 자산이 반드시 있어야 한다. 이미지 자산이 해결되지 않은 바인딩은 로딩 단계에서 거절한다. 반복 자산 이름은 edge·inverter처럼 원본 역할에서 정하고 충돌 시 숫자 접미사를 붙인다. 실행 중 null 복원은 공통 기본값이 아니라 각 객체에 override까지 적용한 도면 작성값으로 돌아간다. 이미지 자산 집계는 저장된 정의·인라인·override 필드를 기준으로 한다. 새 정의 상속 문법은 추가하지 않는다.

변환 결과의 숫자 필드는 구조·표현·속성에서 소수점 둘째 자리까지 반올림한다. 정확히 중간인 십진수는 0에서 먼 쪽으로 반올림한다(`10.075 → 10.08`, `-10.075 → -10.08`). ID·문구·URL은 문자열 그대로 보존하며, 실행 중 API 입력의 정밀도는 제한하지 않는다. 양수여야 하는 크기나 글자 크기가 반올림 후 0이 되면 변환을 거절한다.

`treeView.direction`은 `left-to-right` 또는 `top-to-bottom`이다. `defaultNode: {definition, size:{width,height}}`가 공통 모양과 표시 크기를 주고 `nodes: [{ref, …}]`에서 개별 요소·크기 일부를 바꾼다. 계층에 속한 루트는 자동으로 나오며 독립 설비는 `roots`로 명시해 포함한다. 트리 좌표는 렌더할 때 사용할 파생 기하다. 결선의 모든 링크가 단일 방향 직렬 경로를 이루면 끝점을 따라 구성원 자식을 파생한다. 분기, 순환, 떨어진 링크 묶음이 있는 결선은 결선 노드까지만 자동으로 만든다. 직렬 결선의 구성원 목록이나 패널별 hierarchy를 저장할 필요가 없다. 트리는 처음부터 표시 대상인 하위 패널 노드까지 펼친다(D78). 클릭한 패널은 어느 뷰에서나 같은 구조 ID를 돌려준다.

## 좌표, 선택, 실시간 입력

요소별 `orientation`은 생략 시 `follow`이며, 객체 배치와 카메라의 회전을 그대로 따른다. `readable` 텍스트는 객체 배치와 카메라 회전을 합친 화면 각도를 기준으로 기울기를 유지하면서 거꾸로 된 글자를 반 바퀴 보정한다. 객체 45°와 카메라 50°가 합쳐지면 글자는 화면에서 −85°가 된다. 수직일 때는 −90°로 읽힌다. 보정은 텍스트 프레임 중심을 기준으로 하며 프레임의 위치와 선택 영역은 유지한다.

`readable` 이미지와 사각형은 객체 배치 각도를 도면 좌표에서 반 바퀴 보정한다. 이미지는 크기와 anchor를 적용한 프레임 중심을 유지한다. 작성한 표현에 높이 비율이 있는 사각형 막대는 보정 후에도 하단 anchor 등 지정한 기준 변을 따른다. 저장된 override까지 적용한 표현이 회전 중심을 결정하고, 실행 중 높이 비율을 바꾸거나 복원해도 이 기준을 사용한다.

선택의 기본 도형은 구조 bounds다. 요소의 `extendHitArea`는 기본값이 `false`다. `true`로 지정하면 화면에 표시되는 요소의 사각형 프레임을 그 소유 객체의 선택 영역에 포함한다. 영역 안의 투명한 픽셀도 판정에 포함한다(D79). 실제 포인터는 마지막으로 제출한 프레임의 카메라와 표시 상태를 읽는다. 배치도의 결선 선은 직접 클릭 선택 대상에서 제외한다(D80).

실시간 변경은 `objects.update(객체ID, {elements:{update:[{id:요소ID, …속성}]}})`로 전달한다. `elements.add`에는 인라인 요소 정의, `elements.remove`에는 제거할 요소 ID 배열을 넣는다. 각 작업은 선택 사항이며 저장 문서의 `elements` 배열은 그대로 사용한다. 추가 요소는 기본적으로 객체의 기존 요소 위에 배열 순서대로 그린다. 이미 있는 ID를 추가하거나 한 행의 `add`, `update`, `remove` 중 서로 다른 작업에 같은 ID를 사용하면 전체 배치를 거절한다. 반복 수정은 순서대로 병합하고 이미 없는 ID의 삭제는 성공한다. 두 `updateMany` 형식 모두 객체 ID가 중복되어도 행 순서대로 적용할 상태를 검증한다.

`elements.move`는 해당 행의 나머지 작업을 적용한 요소 목록에 배열 순서대로 실행한다. `{id, before}`는 기준 요소 바로 아래, `{id, after}`는 바로 위에 그린다. 각 이동에는 같은 객체의 서로 다른 두 ID가 필요하다. 같은 행에서 추가하거나 수정한 요소를 이동할 수 있고 새 요소를 기준으로 삼을 수 있다. 존재하지 않는 ID, 자기 자신을 기준으로 하는 이동, 두 위치 필드를 함께 쓰거나 모두 생략한 이동은 전체 배치를 거절한다. `objects.get(id).appearance.elements`에서 수락된 그리기 순서를 조회한다. 트리의 반복 등장은 같은 논리 객체의 순서를 함께 따르며, 다른 객체의 장면 순서는 보존한다. 순서만 바꾸면 기존 이미지 로딩과 애니메이션이 이어진다.

숫자 0과 false는 실제 값이며 생략한 속성은 유지한다. 중첩 속성의 `null`은 도면에 작성한 해당 속성으로 복원한다. 추가한 요소는 처음 추가한 정의를 복원 기준으로 사용하며 원본에 없는 속성은 필드 기본값으로 돌아간다. `frame.inset` 객체는 지정하지 않은 변의 기존 값을 유지한다. 축에 `null`을 전달하면 그 축의 두 변을 각각 작성값으로 복원하며, 같은 패치에 명시한 개별 변 값이 우선한다. 실행 중 구조화된 inset은 변별 값으로 조회된다. 공유 정의와 다른 객체는 수정하지 않는다. 입력 바인딩과 `inputs` 갱신은 지원하지 않는다. 코어는 한 배치를 전부 검증한 뒤 한 리비전으로 반영하고 변경 요소만 렌더러에 전달한다.

`objects.get(id).appearance.kind`가 `elements`인 객체는 숨김 상태와 빈 요소 목록에서도 추가·수정·삭제를 받는다. 마지막 요소를 삭제해도 객체는 남는다. 지운 ID를 뒤의 행이나 다른 호출에서 다시 추가하면 새로운 요소가 되며 이전 이미지 로딩·높이 애니메이션은 새 요소에 영향을 주지 않는다. 같은 객체의 구성과 배치·크기·표시를 함께 바꾸면 그리기와 클릭 판정은 같은 제출 프레임을 사용한다.

배치 뷰에 표현이 있는 결선과 폴리라인의 색은 `objects.update(선ID, {style:{color:{token:'primary.base'}}})`로 변경한다. `style.color`는 직접 색상 문자열도 받으며 `null`은 해당 선의 작성색을 복원한다. 같은 `updateMany()` 호출에 선과 요소의 갱신을 함께 전달할 수 있다.

지도 통합 시 문서 차원의 서비스 `metadata.georeference` 두 앵커를 사용할 수 있다. 도면 로컬 ↔ 지도 좌표 변환과 화면 고정 UI는 호스트 책임이다. 지도 어댑터는 그리기와 선택에 같은 변환을 사용해야 한다. 현재 PoC에서 위성지도는 렌더하지 않는다.

## 적용 범위

추후 구조·표현 편집은 두 영역을 원자적으로 검증하고 끊어진 참조가 남으면 전체 변경을 거절하는 방향이다. add는 새 ID, replace는 기존 행 전체 교체, 삭제는 명시한다. scene은 기본 끝 추가와 필요한 위치 삽입을 고려한다. 임시 편집과 영구 저장은 별개다. 1차 산출물은 저장·읽기·표시·분석 경로다. 공개 편집 API, draft/export 수명, 동일 scene ref의 중복 사용, 바의 후속 성능 정책은 미확정이다.
