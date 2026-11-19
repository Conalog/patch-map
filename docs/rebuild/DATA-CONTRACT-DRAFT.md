# 데이터 계약 초안: 구조·표현에서 실행 표시까지

**D36 이전의 초안 기록.** 현재 문서 형식·참조·병합·방향 정책은 [v1 저장 계약](STORAGE-V1.md)을 따른다. 아래 예제를 새 저장 파일로 사용하려면 명시적 변환이 필요하다.

작성 2026-11-16, 격자 예시 갱신 2026-11-19. **직사각형 격자의 크기·점유 입력은 D33, 격자 기본 모양과 셀별 예외는 D34로 확정됐다.** 이 문서의 나머지 필드명·타입·기본값에는 초안 가정이 포함된다. [합의 명세](SPEC.md) · [결정 근거](DECISIONS.md)

## 1. 확정 원칙과 이 초안의 가정

**확정:** 저장 데이터는 구조(배치 포함)와 표현 두 영역이다. 표현→구조 참조 방향이며 실행 상태는 세 번째 저장 스키마가 아니다. 코어가 실행 상태를 관리하고 렌더러는 파생 표시 데이터를 유지한다. 논리 객체 ID로 갱신·선택하며 기존 위치 기반 ID를 바꾸지 않는다. 공통 표현과 객체별 예외를 지원한다.

**초안 가정:**
- 두 JSON 문서를 함께 전달하는 예로 설명한다. 두 파일 저장이나 두 API 호출을 강제하지 않는다.
- `format: "patchmap-draft/0"`는 초안 표시일 뿐 릴리스 버전·호환 정책 결정이 아니다. 각각의 버전, 문서 ID, revision 및 상호 호환 확인 방법은 미정이다.
- 예제 공간 좌표는 맵 로컬 단위, 회전은 도 단위로 가정한다. 좌표축·회전 중심·행렬 순서는 아직 계약하지 않는다.
- 구조 예제의 공간 형상은 사각형이다. 모든 객체의 필수 형상을 사각형으로 제한하거나 원·다각형 지원을 확정하지 않는다.
- 저장 문서는 논리 모델이다. GPU 버퍼/TypedArray/인스턴스 슬롯과 1:1일 필요가 없고 전체 JSON 복제도 요구하지 않는다.

## 2. 구조 문서 예시

빈자리, 숨길 패널, 개별 인버터/ESS, 여러 끝점의 관계를 작은 통합 사례에 담는다. **실제 발전소를 그대로 옮긴 데이터가 아니라 경계 사례를 포함한 합성 예제**다. I1/E1은 실제 설비 종류를 엔진이 해석하는 예약 타입이 아니다.

```json
{
  "format": "patchmap-draft/0",
  "objects": [
    { "id": "I1", "placement": { "x": 180, "y": 20, "angle": 0 }, "bounds": { "width": 60, "height": 80 } },
    { "id": "E1", "placement": { "x": 270, "y": 20, "angle": 0 }, "bounds": { "width": 40, "height": 70 } }
  ],
  "grids": [
    {
      "id": "G1",
      "placement": { "x": 20, "y": 20, "angle": 25 },
      "cellBounds": { "width": 40, "height": 80 },
      "gap": { "x": 4, "y": 4 },
      "rows": 1,
      "columns": 3,
      "emptyCells": [[0, 1]]
    }
  ],
  "relations": [
    {
      "id": "R1",
      "links": [
        { "source": "G1.0.0", "target": "I1" },
        { "source": "G1.0.2", "target": "I1" },
        { "source": "I1", "target": "E1" }
      ]
    }
  ]
}
```

- D33에 따라 1행 3열 중 `[0, 1]`을 비운다. 나머지 두 칸은 위치로 식별하는 독립 객체 `G1.0.0`과 `G1.0.2`다. 같은 셀을 `objects`에 다시 정의할 필요가 없다. [격자 입력 규칙](SPEC.md#직사각형-격자-입력-d33)
- 빈칸에는 `G1.0.1` 객체가 없어 선택·갱신·관계 끝점으로 쓰지 않는다. 셋째 칸은 `G1.0.2`를 유지한다.
- `G1.0.2`는 뒤의 표현에서 숨기지만 객체·ID·R1 연결은 유지한다. 구조의 빈칸으로 바꾸지 않는다.
- 격자 이동/회전은 배치 변경이며 셀 ID를 다시 계산하는 기능이 아니다. 실제 기존 ID는 변환 시 보존한다. ID 문자열을 엔진이 파싱해야 하는지는 별도 구현 선택이다.
- R1은 세 선분의 단일 관계다. 관계 자체의 ID를 없애거나 선마다 새 업무 관계를 만들지 않는다. `links`는 연결 정보이며 선의 굽힘 좌표·색은 아니다. 방향의 업무 의미도 서비스가 해석한다.
- 끝점의 연결 포트/앵커, 다중 선분 식별, 순환/자기연결, 숨긴 끝점에 연결된 선의 기본 표시, 없는 ID 처리 방식은 미결이다. 원본의 links를 단순 트리로 제한하지 않는다.
- 이름·업무 metadata 보관 위치/불투명 확장 필드는 미정이다. 엔진 예약 `inverter`/`ESS` 클래스를 만들 필요는 없다.

## 3. 표현 문서 예시

한 객체에 여러 요소, 이름/값처럼 같은 종류의 요소 둘, 공통 정의/예외, 관계 표시와 장식선을 구별한다. 배열 기반 계층 순서 원칙은 D29로 확정했다. 격자에 정의를 연결하는 문법은 D34를 따른다. `kind`, `frame`, `input` 등 다른 필드에는 설명용 제안이 포함된다. `input`은 전달된 표시값을 꽂는 이름일 뿐 수식/쿼리/업무 계산 언어가 아니다.

```json
{
  "format": "patchmap-draft/0",
  "assets": { "battery": { "source": "service-supplied-battery-asset" }, "warning": { "source": "service-supplied-warning-asset" } },
  "definitions": {
    "panel": {
      "elements": [
        { "id": "frame", "kind": "rect", "frame": { "width": "100%", "height": "100%" }, "radius": 6, "fill": "#ffffff" },
        { "id": "fill", "kind": "rect", "frame": { "inset": 3, "anchor": "bottom", "heightFraction": { "input": "level" } }, "radius": 3, "fill": "#377ad6" },
        { "id": "value", "kind": "text", "text": { "input": "valueText" }, "frame": { "anchor": "center" } }
      ]
    },
    "inverter": {
      "elements": [
        { "id": "frame", "kind": "rect", "frame": { "width": "100%", "height": "100%" }, "fill": "#ffffff" },
        { "id": "fill", "kind": "rect", "frame": { "inset": { "top": 20, "right": 4, "bottom": 4, "left": 4 }, "anchor": "bottom", "heightFraction": { "input": "level" } }, "radius": 3, "fill": "#377ad6" },
        { "id": "name", "kind": "text", "text": "INV", "frame": { "anchor": "top" } },
        { "id": "value", "kind": "text", "text": { "input": "valueText" }, "frame": { "anchor": "center" } },
        { "id": "status", "kind": "image", "asset": "warning", "visible": { "input": "warningVisible" }, "frame": { "anchor": "center" } }
      ]
    },
    "battery": {
      "elements": [
        { "id": "shell", "kind": "image", "asset": "battery", "frame": { "width": "100%", "height": "100%" } },
        { "id": "fill", "kind": "rect", "frame": { "inset": { "top": 7, "right": 4, "bottom": 4, "left": 4 }, "anchor": "bottom", "heightFraction": { "input": "level" } }, "radius": 3, "fill": "#377ad6" },
        { "id": "value", "kind": "text", "text": { "input": "valueText" }, "frame": { "anchor": "center" } },
        { "id": "status", "kind": "image", "asset": "warning", "visible": { "input": "warningVisible" }, "frame": { "anchor": "center" } }
      ]
    }
  },
  "scene": [
    { "relationId": "R1", "kind": "line", "visible": true, "width": 2, "color": "#808080" },
    {
      "gridId": "G1",
      "children": [
        { "objectId": "G1.0.0", "definition": "panel" },
        { "objectId": "G1.0.2", "definition": "panel", "visible": false }
      ]
    },
    { "objectId": "I1", "definition": "inverter", "elementOverrides": { "name": { "text": "INV-01" } } },
    { "objectId": "E1", "definition": "battery" },
    { "id": "divider", "kind": "polyline", "points": [[0, 120], [340, 120]], "width": 1, "color": "#aaaaaa" }
  ]
}
```

### 예의 읽는 법과 미결

- 공통 정의는 공유하지만 `level`/`valueText`는 객체별 실행 값이다. 한 패널 갱신으로 다른 패널 값이 바뀌면 안 된다.
- 예제는 숨긴 셀의 표시 상태를 `children`에 명시한다. 모든 셀에 공통 정의를 적용하고 특정 셀의 정의만 바꾸는 경우에는 D34의 기본 모양과 `cellOverrides` 형식을 사용한다. [격자 표현 명세](SPEC.md#격자-기본-모양과-셀별-예외-d34)
- `elementOverrides.name.text`는 I1만의 저장 예외 예시다. 객체별 다른 definition 선택도 가능하다. 삭제·배열 병합·동일 ID 충돌 및 실행 값과 예외의 최종 우선순위는 아직 확정하지 않는다.
- `heightFraction`은 콘텐츠 영역 높이의 비율이라는 제안이다. `0.6`을 60%로 표시할 뿐 발전량/최댓값 계산은 하지 않는다. 단위, 범위초과, inset이 크기보다 클 때 처리도 세부 계약 대상이다.
- 낮은 높이에서 radius를 어떻게 제한하고 0을 그릴지 별도 시각 검증한다. 세로 scale만 바꿔 모서리를 찌그러뜨리는 구현을 계약으로 삼지 않는다.
- D29에 따라 `scene` 공통 목록에서 관계·격자·객체·장식을 함께 표시하고, 배열 뒤의 항목이 앞의 항목 위에 온다. 내부 `elements`도 배열 순서다. 숫자 `order`/`zIndex`는 첫 버전에서 보류한다.
- 객체는 하나의 겹침 단위다. `[A, B]`이면 A 내부 요소 전체 다음에 B 내부 요소 전체가 온다. A의 글자만 B 배경 위에 끼우는 전역 교차 순서를 지원하는 계약이 아니다. G1 내부 셀 순서는 `children`에서, G1과 외부 객체 사이 순서는 `scene`에서 구분한다.
- 위 `gridId`/`children`은 D34의 명시형이다. 배치는 구조의 G1에서 가져오며 목록에 적은 셀만 순서대로 그린다. 빈칸은 목록에 없고, 숨긴 `G1.0.2`는 목록에서 자신의 순서를 유지한다.
- 숨긴 객체는 표시·화면 선택에서 빠지되 ID·관계·상태·목록 순서는 유지한다. 표시된 겹침에서는 가장 앞의 선택 가능한 객체를 고른다. 투명 영역의 정확한 hit 경계는 미결이다.
- Three.js의 불투명/투명 정렬과 depth 설정 때문에 배열을 `renderOrder` 숫자로 바꾸는 것만으로 시각 계약을 보장할 수 없다. 배칭도 계층 순서를 지키는 범위에서 수행하고, 반투명·객체/요소 겹침·선택 일치를 별도 검증한다.
- alpha의 선택적 zIndex 사용을 모든 맵에서 조사한 것은 아니다. 마이그레이션 전 확인하여 실제 순서가 배열로 보존되는지 검토한다. 값을 무조건 버리는 변환은 승인되지 않았다.
- 배터리는 shell→fill→value/status 순서가 중요하다. 기존 서비스의 opaque 배경에 bar가 가려지는 사례를 회귀 후보로 삼는다. 실제 자산이 같은 순서로 올바른지 검증해야 한다.
- 자산 로딩/교체/실패, SVG 표시 방식, texture 공유/해제, 텍스트 폰트·줄바꿈·크기맞춤·LOD는 구현 계약이 남아 있다. 위 자산 문자열은 외부 요청 가능한 URL이 아니라 자리표시자다.
- **upright 필드는 의도적으로 넣지 않았다.** D28은 배치 회전과 내용 방향 분리 요구까지만 확정했다. 어떤 요소를 부모 회전에서만 분리할지, 카메라에도 똑바르게 할지, 선택 영역을 어떻게 맞출지는 미결이다. 예제 G1의 25도 회전은 이 결정을 검토할 테스트 입력이지 이미 지원한다는 표시가 아니다.
- R1을 숨겨도 구조 links는 남는다. `divider`는 구조 R1과 무관한 장식이며 발전소 관계 분석에 들어가지 않는다. 장식선의 선택 가능 여부는 본 예에서 보장하지 않는다.
- 프로그램 선택·강조·숨긴 끝점의 연결선과의 정확한 상호작용은 아직 상세 계약이다. D29의 숨긴 객체 화면 선택 제외와 구별한다.

## 4. 런타임 표시값과 변경 흐름: 저장 문서가 아님

설명용 입력 묶음이다. 실제 API 이름과 객체/입력/요소/속성 중 외부 변경 단위를 **지금 확정하지 않는다**. element 직접 patch 대신 의미 없는 입력 슬롯을 두는 안을 우선 예시로 써서 서비스가 내부 draw 구조를 알 필요를 줄인다. 슬롯 타입/검증과 더 낮은 수준 갱신 지원은 검토가 필요하다.

```json
{
  "updates": [
    { "objectId": "G1.0.0", "inputs": { "level": 0.4, "valueText": "40\nW" } },
    { "objectId": "I1", "inputs": { "level": 0.6, "valueText": "60\nkW", "warningVisible": false } },
    { "objectId": "E1", "inputs": { "level": 0.8, "valueText": "80%", "warningVisible": true } }
  ]
}
```

1. 서비스가 맵과 표현을 전달하고 코어가 ID/참조를 해석한다. 렌더러는 그 결과에서 표시 데이터를 구성한다.
2. 서비스가 위 목표 표시값을 전달한다. 코어의 값 변화→해당 입력을 사용하는 표현→관련 renderer dirty 범위로 전달한다. 매번 전체 구조/표현 JSON을 다시 전달하지 않는다.
3. 위치·크기 변경은 구조 배치, hit 영역 및 관련 연결선으로 전파한다. 공통 정의 변경은 참조 객체들로 전파한다. 이런 갱신은 위 값 묶음과 같은 공개 API여야 한다는 뜻이 아니다.
4. 렌더러는 최신 목표와 현재 표시값으로 선택적 애니메이션한다. 중간에 새 목표가 오면 현재 화면값에서 이어간다. 여러 프레임 처리/최신 우선/일시적 신구혼재 합의를 유지한다.
5. 선택 이벤트는 논리 객체 ID를 서비스에 전달한다. 외부 그래프 유지/필터링/상세 패널 갱신은 서비스가 판단한다. mapID와 설비ID의 대응도 서비스 책임이다.

**예외를 숨기지 않는다:**
- 실제 0은 `level: 0`으로 표시 가능해야 한다. 결측은 서비스가 문구·아이콘·bar 표시 여부를 정해 전달한다. 이 초안의 예제만으로 null/삭제/누락/전체교체 의미를 결정하지 않는다. 결측→0→정상 전환에서 오래된 값이 남지 않는 추가 예제가 필요하다.
- 비표시 `G1.0.2`에 새 값이 와도 객체는 존재하므로 상태를 유지하는 방향이다. 재표시 시 최신 상태를 쓰는 처리와 애니메이션 시작점은 검증한다. 빈칸 ID 변경 요청은 유효 객체 변경과 구별해야 한다.
- 입력 순서/오래된 네트워크 값 처리는 서비스와 코어의 경계 정의가 필요하다. 최신 우선 합의만으로 timestamp/version 자동 비교가 구현된 것은 아니다.
- 유효하지 않은 ID/definition/asset/순환 참조, 부분 적용 vs 묶음 거부, 오류 반환, 초기화 실패 복구는 별도 상세 계약이다. 조용히 무시하는 것으로 확정하지 않는다.
- 선택 상태·카메라 상태·현재 보간값은 실행 개념이다. 저장/복원 기능과 데이터 형식은 이번 초안의 범위 밖이다.

## 5. 원본과 대조한 근거 및 필요한 작은 검증

2026-11-16 아래 소스와 샘플을 읽기 전용으로 대조했다. 모든 운영 맵이나 새 구현의 성공 증명은 아니다.

|근거|초안에 보존한 요구|아직 검증하지 못한 것|
|---|---|---|
|lab `next/fixtures/kuchinashi-original.json`의 grid/item/relations|위치 기반 끝점 ID, grid 반복, 공통 component, 퍼센트 크기·padding·bottom bar, 관계 ID와 여러 links|40grid/9,336cell 모두 활성, angle 모두 0. 빈칸/숨김/회전 검증 아님|
|patch-service `src/lib/dashboard/widgets/plant-map/initial-state.js`|패널 bar/icon/text, 인버터 name/value 구분, ESS 비율 bar·padding·asset·다중행|새 렌더러의 폰트/자산 호환성·layout 정확성|
|동 경로 `display/ess/object.js`|배경/bar/value/icon 표시 순서|일반화된 전체 z/hit 계약|
|patch-service `src/lib/patch-map/relation-graph.js`|relation links와 자체 식별, 여러 끝점·순서|자동 경로 탐색을 요구하는 근거는 아님|
||0/결측, 환산값의 서비스 책임, 선택 후 외부 위젯 독립 동작|운영 화면 재현·최신 상태 확인 아님|

작은 통합 검증부터 하며 전체 후보 벤치를 다시 늘리지 않는다:
- G1.0.0은 표시/갱신/선택, 빈칸은 없음, G1.0.2는 ID·관계 보존 후 재표시.
- I1과 E1의 크기가 달라도 상대 bar/문구/아이콘 배치, 내부 순서가 일관됨. 이름만 바꾸는 예외가 값 갱신에 소실되지 않음.
- 25도 격자에서 채택할 내용 방향 정책에 맞는 표시와 hit, 인접 객체 겹침의 최상단 선택.
- 관계 숨김/객체 배치 변경과 장식선이 서로 독립. 여러 끝점 중 하나 이동 시 관계는 갱신하되 무관한 표현은 불필요하게 재구성하지 않음.
- 서비스의 0/결측/정상 전환과 애니메이션 중 새 값, 선택 이벤트, resize/dispose를 실제 경로로 연결.

## 6. 다음 한 단계

이 초안을 작은 fixture와 validation/컴파일 경계 설계로 구체화한다. 우선 두 저장 영역→코어 ID/참조 해석→표현 바인딩→렌더러 파생 데이터의 흐름을 확인한다. `inputs` 슬롯, 저장 형식, 우선순위 등 **초안 선택이 기존 합의의 자연스러운 구현인지** 검토하며, upright 범위처럼 실제 시각 결과가 달라지는 미결만 필요할 때 사용자에게 질문한다. 코어/렌더러 역할이나 구조/표현 분리를 다시 결정하지 않는다.
