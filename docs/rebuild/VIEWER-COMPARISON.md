# PatchMap alpha.12와 Three.js 뷰어 기능 비교

2026-11-18 기준. 배포본 `@conalog/patch-map@1.0.0-alpha.12`와 현재 워크트리 `0.0.0-local`의 뷰어 동작을 비교했다. 마지막 열은 제품 요구와 설계 후보를 구별한다. [alpha API 안내](https://github.com/Conalog/patch-map/blob/js-v1.0.0-alpha.12/packages/javascript/docs/README.md) · [Three.js 구현 범위](../../packages/javascript/docs/README.md) · [첫 제품 범위](SPEC.md#1-목적과-첫-범위)

| 사용 시나리오 | 기존 alpha.12 | 현재 Three.js | 서비스 필요성 · 남은 설계 |
|---|---|---|---|
| **Grid로 패널 반복 배치** | `cells`와 `item` 템플릿 하나로 배치. 활성 셀 ID를 `격자ID.행.열`로 생성 | 셀 크기·간격·회전·빈칸을 지원. 코어 입력은 셀 ID 문자열, 공통 모양도 `children`에서 셀별로 연결. 실제 맵 변환기가 둘 다 생성 | **설계 확정, 구현 대기.** D33의 점유 입력과 D34의 기본 모양·셀별 예외를 사용한다. 아래 예시 참조 |
| 맵 열기·교체·구조 조회 | `mount`, 실행 중 `data.replace/replaceAsync`, 저장용 `snapshot/serialize`, `targets.get/query` | `createViewer`에 구조와 표현을 전달. `createStructure`로 DOM 없이 객체·격자·관계 조회. 실행 중 전체 데이터 교체 API는 없음 | 최초 로딩과 구조 조회는 가능. 맵 전환 시 카메라·선택 유지가 필요한 화면에서 교체 계약을 결정 |
| 패널·인버터·ESS 모양 조합 | `item` 안에 `background/bar/icon/text`. 독립 `rect/text/image`와 중첩 `group`도 배치 | 공통 정의에 `rect/text/image`를 조합하고 객체별 예외 적용. 상대 크기·여백·하단 막대 지원. 일반 중첩 그룹은 미구현 | 대표 설비 조합은 가능. 중첩 그룹이 있는 원본을 변환할 때 필요한 배치·표시 동작 확인 |
| 겹치는 객체 그리기 | 같은 부모 내 `zIndex`, 동률은 작성 순서. 아이템 내부 순서도 구분 | 장면·격자 자식·객체 요소의 배열 순서로 그림. 객체 하나가 겹침 단위 | 배열 순서는 합의됨. alpha 맵 변환 시 동률과 부모 안팎의 순서가 유지되는지 대조 |
| 객체 이동·회전, 라벨 방향 유지 | 그룹·격자의 자식에 변환 적용. 아이템과 격자 템플릿에 `contentOrientation: 'upright'` 지원 | 격자의 초기 이동·회전과 개별 객체의 `setPlacement` 지원. 실행 중 격자 이동과 내용의 `upright`는 미구현 | 격자 단위 이동은 요구사항. 회전 시 어떤 내용이 똑바로 보여야 하는지는 회전한 맵으로 결정 |
| 관계 조회·연결선 표시 | `relations.links`가 ID 쌍들을 연결하고 선 색·두께·투명도 지정 | 관계 ID·복수 링크·객체별 역조회 지원. 객체 중심 간 연결선과 장식용 `polyline` 표시. 숨긴 끝점도 연결 유지 | 패널 클릭 후 관련 설비를 찾을 수 있음. 끝점 위치·선 선택이 필요한 화면은 별도 판단 |
| 값·문구·상태 일괄 갱신 | `update/updateBatch`로 막대·텍스트 등을 변경하고 막대 높이 보간. 격자 셀별 표시값도 변경 | `setInputs`로 ID별 변경을 묶어 전달. 막대·색·문구·표시 여부를 공통 정의의 입력에 연결. 중간 갱신 시 표시 중인 값부터 보간 | 실시간 부하의 기준선. 셀을 숨겼다 다시 보여도 최신 값과 실제 0이 보이는지 유지 |
| 객체 숨김·관련 대상 강조 | 셀별 표시 속성과 키별 투명도 레이어 지원. 레이어의 투명도 0은 클릭 대상 자격 유지 | `setVisible`로 객체 표시와 화면 선택을 함께 제어. 클릭한 객체의 강조 표시 지원. 대상 집합별 투명도 레이어는 없음 | 관련 설비만 강조할 때 서비스가 대상을 정하고, 흐리게 표시한 객체의 선택 정책을 결정 |
| 클릭·호버·다중 선택 | 단일·다중·박스·프로그램 선택, 호버 이벤트, 툴팁 위치·고정 이벤트 | 마지막으로 그린 프레임에서 맨 위의 선택 가능한 객체 사각형을 판정해 `onSelect({objectId})` 전달. 다중·박스·호버 이벤트는 없음 | 패널 클릭과 외부 위젯 연동 가능. 다중 선택·툴팁·사각형 밖 콘텐츠 선택은 사용 화면별 검토 |
| 카메라 이동·확대·맞춤 | 선택 시 시야 유지. `focus`는 현재 배율로 중앙 이동, `fit`은 대상 범위에 위치·배율 맞춤. 카메라 저장·복원과 맵 회전 지원 | 드래그·휠, `setCamera({pan, zoom})`, 현재 카메라 조회. 벤치가 직접 맞춤 좌표를 계산함 | D35는 지정 시야 우선, 생략 시 최초 한 번 전체 맞춤. 선택·`focus`·`fit`의 결과는 alpha와 대조해 검증한다. |
| 텍스트 배치·확대 시 가독성 | 여러 줄·줄바꿈·자동 글꼴 크기·최대 줄 수와 폰트 선택 | 명시적 여러 줄, `fit: 'contain'`, 확대율에 따른 표시, 숫자 라벨 재사용. 자동 줄바꿈·폰트 로더는 없음 | 실시간 숫자는 기존 LOD 벤치를 유지. 긴 장치명과 한글 레이블은 실제 문구로 확인 |
| 이미지·아이콘·색상 | 내장 아이콘, 에셋 별칭·직접 소스·등록 정책, 인스턴스별 테마 | 서비스 제공 이미지 참조와 SVG 아이콘, 색과 테두리, 에셋별 실패 조회. 실제 맵의 색상 토큰은 변환 시 해석 | 서비스 자산으로 표시 가능. 테마 전환·자산 교체가 필요한 시점을 확인 |
| 화면 캡처·이미지 출력 | 뷰어의 `capture.png()`가 자산 준비까지 기다림. 별도 이미지 세션으로 PNG/JPEG 출력 | `capture: true`와 `frameCanvas`로 마지막 제출 프레임 검사. 인코딩·자산 준비를 보장하는 캡처 API는 없음 | 리포트·썸네일이 필요하면 출력 크기, 자산 대기, 실패 의미를 함께 설계 |
| 키보드·보조기술로 탐색 | 화면 대상에 대응하는 접근성 버튼·포커스·활성화 지원 | 캔버스 포인터 선택만 제공. 객체별 접근성 트리와 키보드 포커스 경로는 없음 | 키보드로 패널을 선택해야 하는 화면에서 포커스 순서·이름·활성화 정의 |
| 뷰어 시작·크기 변경·해제 | 비동기 `mount/destroy`, 자동·수동 리사이즈. 기본 검증 경로는 WebGL2 | `createViewer/ready/dispose`, 자동 리사이즈. 데스크톱 Chrome에서 WebGPU, 강제 WebGL2, 시작 시 WebGL2 대체 검증 | 뷰어 수명과 두 백엔드는 기존 검증 유지. npm 소비용 타입·빌드·배포 검증은 별도 작업 |

편집기 도구, 행·열 삽입, Undo/Redo는 첫 뷰어 범위 밖이다. [보류 항목과 측정 기록](STATUS.md)

## 셀 ID를 쓰지 않고 격자 작성

합의한 ID는 **격자ID.행.열**이며 행·열은 0부터 센다. alpha의 `0`은 설정에 따라 건너뛰거나 숨긴 셀로 남는다. D33은 직사각형 격자의 크기와 점유를 확정했다. 아래 예제는 가운데 한 칸을 `emptyCells`로 비운다. 숨김은 표시 상태로 다룬다. [alpha 격자 파서](https://github.com/Conalog/patch-map/blob/js-v1.0.0-alpha.12/packages/javascript/src/parsing/index.ts#L285-L340) · [식별과 빈칸 합의](SPEC.md#6-반복-배치와-식별) · [저장 형식 초안](DATA-CONTRACT-DRAFT.md)

### 확정한 격자 입력 예제

구조의 격자 점유 입력(D33)과 표현의 기본 모양 지정(D34)은 확정됐으며 두 축약 문법 모두 구현 대기다. 예제에는 크기가 지정된 `#map` 요소가 필요하다.

```js
import { createViewer } from '@conalog/patch-map-rebuild';

const grid = {
  id: 'roof',
  placement: { x: 16, y: 16 },
  cellBounds: { width: 48, height: 80 },
  gap: { x: 8, y: 8 },
  rows: 1,
  columns: 3,
  emptyCells: [[0, 1]],
};
const panel = {
  elements: [
    { id: 'body', kind: 'rect', fill: '#dbe5ef' },
    { id: 'bar', kind: 'rect', fill: '#2563eb',
      frame: { inset: 3, anchor: 'bottom', heightFraction: { input: 'level' } } },
  ],
};
const viewer = createViewer(document.querySelector('#map'), {
  structure: { grids: [grid] },
  appearance: {
    definitions: { panel },
    scene: [{ gridId: 'roof', definition: 'panel' }],
  },
  onSelect: ({ objectId }) => console.log(objectId),
});
await viewer.ready;
viewer.setInputs([{ objectId: 'roof.0.2', inputs: { level: 0.75 } }]);
```

첫 칸을 클릭하면 `roof.0.0`을 받는다. 가운데는 비어 있고, 마지막 줄은 셋째 칸의 막대만 75%로 바꾼다.

### 현재 버전에서 같은 예제 실행

위 예제의 `createViewer` 호출을 다음으로 교체한다. 이 예제의 크기와 빈칸 목록을 현재 코어의 셀 배열로 한 번 펼친다. [현재 코어](../../packages/javascript/src/structure.mjs) · [같은 ID를 생성하는 변환기](../../packages/javascript/tools/kuchinashi.mjs)

```js
const { rows, columns, emptyCells, ...layout } = grid;
const cells = Array.from({ length: rows }, (_, row) =>
  Array.from({ length: columns }, (_, column) => `${grid.id}.${row}.${column}`));
for (const [row, column] of emptyCells) cells[row][column] = null;
const children = cells.flat()
  .filter(id => id !== null)
  .map(objectId => ({ objectId, definition: 'panel' }));

const viewer = createViewer(document.querySelector('#map'), {
  structure: { grids: [{ ...layout, cells }] },
  appearance: {
    definitions: { panel },
    scene: [{ gridId: grid.id, children }],
  },
  onSelect: ({ objectId }) => console.log(objectId),
});
```

Chrome의 WebGPU에서 이 명시형 예제를 실행했다. 왼쪽·오른쪽·가운데 클릭 결과는 각각 `roof.0.0`, `roof.0.2`, `null`이었고, 75% 입력 후 오른쪽 막대 높이는 내부 높이 74의 75%인 55.5였다.

### 통과 기준

- 1행 3열 격자의 `emptyCells: [[0, 1]]`에서 구조 단독 조회, 관계 끝점, 실제 클릭이 모두 `roof.0.0`과 `roof.0.2`를 사용한다. 빈칸에는 객체가 없고, 숨긴 셀은 ID·관계·최신 값을 유지한다. 생성 ID와 기존 객체·관계 ID가 충돌하면 입력 수락 전에 실패한다.
- 축약 표현은 행 우선 순서로 활성 셀에만 공통 정의를 적용한다. 명시적 `children`으로 같은 순서를 적은 맵과 픽셀·선택·겹침이 같아야 한다. 셀별 예외나 다른 순서가 필요한 맵은 기존 명시형으로도 열 수 있어야 한다.
- 구조 해석과 표현 연결은 초기화 때 한 번 수행한다. 개별 값 갱신·카메라 이동 시 점유 배열을 다시 펼치지 않는다. 같은 실제 맵의 명시형·축약형에서 ID·관계·표시 개수를 먼저 대조하고 초기화 시간과 메모리를 비교한다. 프레임 경로가 바뀌면 기존 라벨 표시 배율·전체 패널 갱신 부하도 대조한다.

### 격자 기본 모양과 셀별 예외 검토

2026-11-19 D34로 확정했다. 격자마다 기본 `definition` 하나를 쓰고, 저장할 모양이 다른 셀만 좌표로 지정한다. 아래 예제에서 `roof.0.2`는 `specialPanel`의 요소를 사용하고 다른 셀은 계속 `panel`의 요소를 사용한다.

```js
const gridAppearance = {
  gridId: 'roof',
  definition: 'panel',
  cellOverrides: [{ cell: [0, 2], definition: 'specialPanel' }],
};
```

- `cellOverrides`의 `definition`은 그 셀이 참조할 정의 하나를 고른다. 기존 명시형은 고정 색상 같은 요소 속성에 `elementOverrides`를 지원한다. 좌표별 예외 안에서 개별 속성을 병합하는 문법은 별도 설계 대상이다. 실시간 발전량·경보에 따른 색상은 공통 정의의 입력에 연결하고 `setInputs`로 갱신한다.
- 좌표는 소속 격자 안에서 실제 채워진 셀을 가리킨다. 빈칸·범위 밖·중복 좌표와 등록되지 않은 정의는 구조와 표현을 처음 연결할 때 오류로 처리한다. 예외 목록의 순서는 그리기 순서에 영향을 주지 않는다.
- 일부 셀만 그리거나 순서를 직접 정할 때는 기존 `children`을 쓴다. 한 격자 항목에서 `children`과 기본 모양 표기를 함께 쓰면 생략한 셀의 표시 여부와 순서가 모호해지므로 두 형식을 택일한다. 두 입력 모두 초기화 시 같은 셀별 바인딩과 그리기 순서를 만들 수 있다.

기준 도면 변환본에서는 40개 격자 모두 격자 안의 정의가 하나였고, 셀 9,336개의 바인딩이 행 우선 순서였다. 격자별 기본 정의 40개로 줄인 뒤 기존 바인딩 전체를 동일하게 복원했다. 격자 장면 항목들만 모은 JSON 배열은 공백 없는 UTF-8 기준 769,581 → 2,401바이트, gzip 레벨 6에서 29,489 → 710바이트였다. 이 맵에는 셀별 모양 예외가 없었다. 별도의 2행 3열 합성 격자로 빈칸 하나와 역순으로 적은 모양 예외 두 개를 기존 형식으로 펼쳐 동일한 그리기 계획, 코어 좌표 선택 결과, 숨김·복귀 뒤 관계와 값 보존을 확인했다. 새 문법의 직접 로딩과 프레임 성능은 구현 후 검증 항목이다. [변환된 맵](../../packages/javascript/artifacts/kuchinashi/full.json) · [현재 표현 연결](../../packages/javascript/src/core.mjs#L63)
