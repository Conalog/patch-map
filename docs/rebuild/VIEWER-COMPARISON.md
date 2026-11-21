# PatchMap alpha.12와 Three.js 뷰어 기능 비교

2026-11-21 D37 뷰어 인터페이스 반영. 같은 패키지명과 버전(`@conalog/patch-map@1.0.0-alpha.12`)을 쓰는 PixiJS 배포본과 현재 워크트리의 Three.js 구현을 비교한다. 마지막 열은 제품 요구와 설계 후보를 구별한다. [alpha API 안내](https://github.com/Conalog/patch-map/blob/js-v1.0.0-alpha.12/packages/javascript/docs/README.md) · [Three.js 구현 범위](../../packages/javascript/docs/README.md) · [첫 제품 범위](SPEC.md#1-목적과-첫-범위)

| 사용 시나리오 | 기존 alpha.12 | 현재 Three.js | 서비스 필요성 · 남은 설계 |
|---|---|---|---|
| **Grid로 패널 반복 배치** | `cells`와 `item` 템플릿 하나로 배치. 활성 셀 ID를 `격자ID.행.열`로 생성 | 행·열과 점유 목록으로 셀 ID 자동 생성. 공통 모양·셀 예외·명시적 순서 지원 | v1 구현 및 실제 맵 검증 완료. 격자 편집은 후속 |
| 맵 열기·교체·구조 조회 | `mount`, 실행 중 `data.replace/replaceAsync`, 저장용 `snapshot/serialize`, `targets.get/query` | `createStructure`로 DOM 없이 구조 조회. 도면 전환은 호스트가 새 `createViewer`의 `ready` 뒤 화면을 교체하고 이전 뷰어를 `dispose()`하는 방법으로 검증했다. | 선택·강조는 뷰별로 독립적이고 시야는 도면별 복원이 가능하다. 전용 교체 API는 보류한다. [측정과 근거](STATUS.md#발전소-도면-전환) |
| 패널·인버터·ESS 모양 조합 | `item` 안에 `background/bar/icon/text`. 독립 `rect/text/image`와 중첩 `group`도 배치 | 공통 정의에 `rect/text/image`를 조합하고 객체별 예외 적용. 상대 크기·여백·하단 막대 지원. 일반 중첩 그룹은 미구현 | 대표 설비 조합은 가능. 중첩 그룹이 있는 원본을 변환할 때 필요한 배치·표시 동작 확인 |
| 겹치는 객체 그리기 | 같은 부모 내 `zIndex`, 동률은 작성 순서. 아이템 내부 순서도 구분 | 장면·격자 자식·객체 요소의 배열 순서로 그림. 객체 하나가 겹침 단위 | 배열 순서는 합의됨. alpha 맵 변환 시 동률과 부모 안팎의 순서가 유지되는지 대조 |
| 객체 이동·회전·크기 변경, 라벨 방향 유지 | 아이템의 `size` 변경, 그룹·격자 자식에 변환 적용. 아이템과 격자 템플릿에 `contentOrientation: 'upright'` 지원 | 개별 객체는 `objects.update`의 `placement`·`bounds`로 위치·각도·크기를 함께 변경. 격자는 초기 이동·회전 지원. 요소별 `readable`과 반사 지원 | 인버터의 40×40 ↔ 60×70 전환에 사용. 실행 중 격자 전체 이동은 후속. [객체 기하 변경](../../packages/javascript/docs/README.md#updating-an-objects-layout) |
| 관계 조회·연결선 표시 | `relations.links`가 ID 쌍들을 연결하고 선 색·두께·투명도 지정 | 관계 ID·복수 링크·객체별 역조회 지원. 객체 중심 간 연결선과 장식용 `polyline` 표시. 숨긴 끝점도 연결 유지 | 패널 클릭 후 관련 설비를 찾을 수 있음. 끝점 위치·선 선택이 필요한 화면은 별도 판단 |
| 값·문구·상태 일괄 갱신 | `update/updateBatch`로 막대·텍스트 등을 변경하고 막대 높이 보간. 격자 셀별 표시값도 변경 | `objects.updateMany`의 `inputs`로 ID별 변경을 묶어 전달. 막대·색·문구·표시 여부를 공통 정의의 입력에 연결. 중간 갱신 시 표시 중인 값부터 보간 | 조회 시점이 바뀌어도 선택과 시야를 유지한다. 9,336패널에서 고정 배경·상태별 이미지의 표시 입력으로 실제 0과 결측·통신 끊김 전환을 검증했다. [조회 시점 전환 측정](STATUS.md#패널을-선택한-상태의-조회-시점-전환) |
| 객체 숨김·관련 대상 강조 | 셀별 표시 속성과 키별 투명도 레이어 지원. 레이어의 투명도 0은 클릭 대상 자격 유지 | `objects.update(id, {visible})`는 객체 표시와 화면 선택을 함께 제어한다. 뷰별 `highlight.set/clear`는 대상 밖 노드의 불투명도를 조절한다. 흐려진 객체도 기존 방식으로 선택할 수 있다. | 서비스가 선택·필터·연관 설비를 합쳐 논리 ID를 넘긴다. [하이라이트 API](../../packages/javascript/docs/README.md#highlighting-objects-in-a-view) |
| 클릭·호버·다중 선택 | 단일·다중·박스·프로그램 선택, 호버·툴팁 위치·고정 이벤트 | 단일·다중·박스·연속 페인트, ID별 교체·추가·제거·토글. 제출 프레임의 객체와 확장 영역 판정. `on()`으로 클릭·선택 변경·드래그 진행·호버·툴팁 구독 | 서비스가 단축키와 연관 설비를 정하고 뷰어의 모드·연산을 설정. [런타임 API](../../packages/javascript/docs/README.md#selection-and-host-input) |
| 카메라 이동·확대·맞춤 | 선택 시 시야 유지. `focus`는 현재 배율로 중앙 이동, `fit`은 대상 범위에 위치·배율 맞춤. 카메라 저장·복원과 맵 회전 지원 | 선택 시 시야 유지. `focus/fit`(전체 도면은 `fit()`), 화면 단위 이동·커서 기준 줌, 배율 제한, 시야 저장·복원, 안정화 이벤트, 맵 회전 지원. 선택·전체 맞춤은 320–400ms smoothstep, 일반 이동·줌·회전 명령은 250ms ease-out이며 뷰별 또는 호출별로 끌 수 있다. 휠과 드래그는 다음 프레임에 바로 반영한다 | D35의 최초 한 번 맞춤을 유지한다. 대상 맞춤은 v1 구조 bounds를 사용한다. 배치 결선은 배치된 끝점 설비, 트리 결선은 투영된 노드가 기준이다. [카메라 API](../../packages/javascript/docs/README.md#camera-and-viewport) |
| 텍스트 배치·확대 시 가독성 | 여러 줄·줄바꿈·자동 글꼴 크기·최대 줄 수와 폰트 선택 | 고정·범위·상하한 없는 프레임 맞춤, 단어·글자 단위 줄바꿈, 잘라내기·말줄임, 확대율별 표시와 숫자 글리프 재사용 | 독립적인 최대 줄 수와 폰트 선택은 후속. [텍스트 옵션](../../packages/javascript/docs/README.md#text-elements) |
| 이미지·아이콘·색상 | 내장 아이콘, 에셋 별칭·직접 소스·등록 정책, 인스턴스별 테마 | 서비스 제공 이미지 참조와 SVG 아이콘, 색과 테두리, 에셋별 실패 조회. 실제 맵의 색상 토큰은 변환 시 해석 | 서비스 자산으로 표시 가능. 테마 전환·자산 교체가 필요한 시점을 확인 |
| 화면 캡처·이미지 출력 | 뷰어의 `capture.png()`가 자산 준비까지 기다림. 별도 이미지 세션으로 PNG/JPEG 출력 | `capture: true`와 `frameCanvas`로 마지막 제출 프레임 검사. 인코딩·자산 준비를 보장하는 캡처 API는 없음 | 리포트·썸네일이 필요하면 출력 크기, 자산 대기, 실패 의미를 함께 설계 |
| 키보드·보조기술로 탐색 | 화면 대상에 대응하는 접근성 버튼·포커스·활성화 지원 | 서비스가 단축키로 모드 변경과 ID 선택 가능. 객체별 접근성 트리와 키보드 포커스 경로는 없음 | 키보드로 패널을 선택해야 하는 화면에서 포커스 순서·이름·활성화 정의 |
| 뷰어 시작·크기 변경·해제 | 비동기 `mount/destroy`, 자동·수동 리사이즈. 기본 검증 경로는 WebGL2 | `createViewer/ready/dispose`, 자동 리사이즈. 데스크톱 Chrome에서 WebGPU, 강제 WebGL2, 시작 시 WebGL2 대체 검증 | 뷰어 수명과 두 백엔드는 기존 검증 유지. npm 소비용 타입·빌드·배포 검증은 별도 작업 |

편집기 도구, 행·열 삽입, Undo/Redo는 첫 뷰어 범위 밖이다. [보류 항목과 측정 기록](STATUS.md)

## 셀 ID를 쓰지 않고 격자 작성

합의한 ID는 **격자ID.행.열**이며 행·열은 0부터 센다. alpha의 `0`은 설정에 따라 건너뛰거나 숨긴 셀로 남는다. D33은 직사각형 격자의 크기와 점유를 확정했다. 아래 예제는 가운데 한 칸을 `emptyCells`로 비운다. 숨김은 표시 상태로 다룬다. [alpha 격자 파서](https://github.com/Conalog/patch-map/blob/js-v1.0.0-alpha.12/packages/javascript/src/parsing/index.ts#L285-L340) · [식별과 빈칸 합의](SPEC.md#6-반복-배치와-식별) · [v1 저장 계약](STORAGE-V1.md)

### 확정한 격자 입력 예제

다음 예제는 셀 ID를 생성하거나 나열할 필요 없이 셋째 열만 다른 색으로 그린다. 크기가 지정된 `#map` 요소에 연결한다.

```js
import {createViewer} from '@conalog/patch-map';

const viewer = createViewer(document.querySelector('#map'), {
  document: {
    schemaVersion: 1,
    structure: [{kind:'grid', id:'roof', rows:1, columns:3, emptyCells:[[0,1]],
      placement:{x:16,y:16}, cellBounds:{width:48,height:80}, gap:{x:8,y:8}}],
    appearance: {
      definitions: {panel:{elements:[{id:'body',kind:'rect',fill:'#dbe5ef'}]}},
      layoutView: {scene:[{ref:'roof',definition:'panel',cellOverrides:[
        {cell:[0,2],overrides:{elements:[{id:'body',fill:'#e6bd67'}]}},
      ]}]},
    },
  },
});
viewer.on('click', ({objectId}) => console.log(objectId));
await viewer.ready;
```

### 통과 기준

- 1행 3열 격자의 `emptyCells: [[0, 1]]`에서 구조 단독 조회, 관계 끝점, 실제 클릭이 모두 `roof.0.0`과 `roof.0.2`를 사용한다. 빈칸에는 객체가 없고, 숨긴 셀은 ID·관계·최신 값을 유지한다. 생성 ID와 기존 객체·관계 ID가 충돌하면 입력 수락 전에 실패한다.
- 축약 표현은 행 우선 순서로 활성 셀에만 공통 정의를 적용한다. 명시적 `children`으로 같은 순서를 적은 맵과 픽셀·선택·겹침이 같아야 한다. 셀별 예외나 다른 순서가 필요한 맵은 기존 명시형으로도 열 수 있어야 한다.
- 구조 해석과 표현 연결은 초기화 때 한 번 수행한다. 개별 값 갱신·카메라 이동 시 점유 배열을 다시 펼치지 않는다. 같은 실제 맵의 명시형·축약형에서 ID·관계·표시 개수를 먼저 대조하고 초기화 시간과 메모리를 비교한다. 프레임 경로가 바뀌면 기존 라벨 표시 배율·전체 패널 갱신 부하도 대조한다.

### 격자 기본 모양과 셀별 예외 검토

2026-11-19 D34로 확정했다. 격자마다 기본 `definition` 하나를 쓰고, 저장할 모양이 다른 셀만 좌표로 지정한다. 아래 예제에서 `roof.0.2`는 `specialPanel`의 요소를 사용하고 다른 셀은 계속 `panel`의 요소를 사용한다.

```js
const gridAppearance = {
  ref: 'roof',
  definition: 'panel',
  cellOverrides: [{ cell: [0, 2], definition: 'specialPanel' }],
};
```

- `cellOverrides`의 `definition`은 그 셀이 참조할 정의 하나를 고른다. `overrides.elements`로 기존 요소의 색상 등 필요한 필드만 바꿀 수 있다. 실시간 발전량·경보에 따른 색상은 공통 정의의 입력에 연결하고 `objects.update` 또는 `updateMany`의 `inputs`로 갱신한다.
- 좌표는 소속 격자 안에서 실제 채워진 셀을 가리킨다. 빈칸·범위 밖·중복 좌표와 등록되지 않은 정의는 구조와 표현을 처음 연결할 때 오류로 처리한다. 예외 목록의 순서는 그리기 순서에 영향을 주지 않는다.
- 일부 셀만 그리거나 순서를 직접 정할 때는 기존 `children`을 쓴다. 한 격자 항목에서 `children`과 기본 모양 표기를 함께 쓰면 생략한 셀의 표시 여부와 순서가 모호해지므로 두 형식을 택일한다. 두 입력 모두 초기화 시 같은 셀별 바인딩과 그리기 순서를 만들 수 있다.

기준 도면 변환본에서는 40개 격자 모두 격자 안의 정의가 하나였고, 셀 9,336개의 바인딩이 행 우선 순서였다. 격자별 기본 정의 40개로 줄인 뒤 기존 바인딩 전체를 동일하게 복원했다. 격자 장면 항목들만 모은 JSON 배열은 공백 없는 UTF-8 기준 769,581 → 2,401바이트, gzip 레벨 6에서 29,489 → 710바이트였다. 이 맵에는 셀별 모양 예외가 없었다. 별도의 2행 3열 합성 격자로 빈칸 하나와 역순으로 적은 모양 예외 두 개를 기존 형식으로 펼쳐 동일한 그리기 계획, 코어 좌표 선택 결과, 숨김·복귀 뒤 관계와 값 보존을 확인했다. 이후 D36 문서의 직접 로딩과 실제 프레임 측정은 [진행 상태](STATUS.md)에 기록했다. [현재 v1 변환본](../../packages/javascript/artifacts/kuchinashi/full-v1.json) · [현재 표현 연결](../../packages/javascript/src/stored-appearance.mjs)
