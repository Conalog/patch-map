# 진행 상태와 다음 논의

갱신일 2026-11-24. 단일 v1 저장 문서에서 구조 단독 분석, 배치도와 자동 결선 트리 렌더, 공통 셀 ID 선택을 구현했다. D33–35의 격자 점유·모양 예외·초기 시야도 문서 경로에서 사용할 수 있다. 당시 예제와 벤치는 리터럴 속성의 v1 문서와 선택적인 초기 요소 패치를 사용했다. [저장 계약](STORAGE-V1.md) · [당시 배치도 예제](https://github.com/Conalog/patch-map/blob/5e79697f820f6b6a3a42a425d48ff91a6bcb4cbc/packages/javascript/examples/storage-v1.html) · [검증 명령](../../packages/javascript/docs/README.md)

기준 도면 원본을 로컬 변환해 40개 격자·9,336개 패널·389개 결선·8,947개 링크와 인버터 부모 26개를 확인했다. 격자 경계를 넘는 스트링은 15개다. WebGL2와 WebGPU에서 INV01 → STR01의 같은 셀을 배치와 트리에서 실제 클릭하고, 숨기기 전후 픽셀과 원래 구조 좌표를 대조했다. 당시 D47에서 생략한 이미지 tint 29건은 D64에서 지원한다. 원본·이미지·측정 산출물은 로컬에 둔다.

배치와 트리에서 클릭·다중·범위·페인트 선택이 기존 시야를 유지한다. 서비스가 단축키와 연관 설비 규칙을 정하고 두 뷰의 선택 변경을 구독할 수 있다. [사용법과 이벤트](../../packages/javascript/docs/README.md#selection-and-host-input) 결선 트리는 처음부터 표시 대상인 하위 패널까지 펼친다(D78). 객체의 포인터는 투명한 픽셀을 포함해 사각형 영역으로 판정한다(D79). 공개 편집 API는 후속 범위다. 지도 좌표 변환은 호스트 경계로 남아 있다. 장시간 사용과 모든 부하·기기 조합의 성능 인증은 별도다.

## 공통 표현과 이미지 자산

D51–52에 따라 구성·배치가 같고 자산·색상만 다른 표현을 공통 정의와 overrides로 묶는다. 실제 도면의 edge/inverter는 equipment 하나를 참조한다. 공유 이미지 정의는 asset 없이 배치만 저장하고 모든 사용처가 overrides에서 edge/inverter 같은 자산을 지정한다. 실제 바인딩에 자산이 없으면 거절한다. [현재 JSON](../../packages/javascript/artifacts/converted-json-20261124/converted-v1.json) · [검증 기록](../../packages/javascript/artifacts/shared-variants/REPORT.md)

## 변환 표현 이름과 결선 속성

D50에 따라 스트링 결선의 attributes.display와 일반 결선 속성을 보존하고 빈 attributes는 생략한다. 독립 이미지·사각형 요소 ID는 image·rect를 사용하고 공유 정의는 원본 분류에 따른 이름을 쓴다. 실제 도면의 d3/d4/d5는 edge/panel/inverter로 바뀌었고 객체 ID·관계·표현 공유는 유지한다. [현재 JSON](../../packages/javascript/artifacts/converted-json-20261124/converted-v1.json) · [검증 기록](../../packages/javascript/artifacts/converter-names/REPORT.md)

## 구조 이름

D49에 따라 객체·격자·결선·계층 레코드의 선택적 문자열 label을 최상위에 둔다. 구조 조회와 뷰어 객체 조회에서 읽을 수 있고 표현 text와 자동 연결하지 않는다. 변환기는 기존 이름을 승격하고 attributes.label 중복을 제거한다. [현재 JSON](../../packages/javascript/artifacts/converted-json-20261124/converted-v1.json)

## 독립 객체와 변환 정밀도

D48에 따라 독립 이미지·사각형·텍스트의 ID·위치·영역·속성을 모두 structure에 둔다. scene은 ref로 표현을 연결하며 객체형 장식의 appearance 단독 배치를 거절한다. 텍스트는 구조 bounds의 축을 생략해 내용 크기로 표시할 수 있고 위치·크기·요소 갱신은 같은 objects API를 사용한다. 변환 숫자는 소수점 둘째 자리까지 반올림하며 런타임 갱신 정밀도는 유지한다. [현재 JSON](../../packages/javascript/artifacts/converted-json-20261124/converted-v1.json) · [검증 기록](../../packages/javascript/artifacts/structure-objects/REPORT.md)

## 객체·요소 ID로 직접 갱신

객체 안에서 실행 중 그리기 순서는 `elements.move`의 `before`·`after`로 지정한다. 같은 행에서 새 요소를 추가하고 위치도 지정할 수 있다. [실시간 갱신 계약](STORAGE-V1.md#좌표-선택-실시간-입력)

D45에 따라 입력 바인딩을 제거했다. 현재 D77의 `objects.update(객체ID, {elements:{update:[{id:요소ID, …부분 속성}]}})`가 중첩 속성을 병합하며, `null`은 도면 작성값으로 복원한다. `elements.add`와 `elements.remove`로 객체별 요소를 추가·삭제한다. 변환기는 고정 규칙으로 만든 역할별 요소 ID와 초기값을 문서에 쓴다. 공유 정의를 사용하는 다른 객체는 바뀌지 않는다. 기존 도면은 Pixi 변환기를 다시 실행해야 한다. 18,672패널 동일 부하와 실제 서비스의 272패널 대시보드를 WebGL2·WebGPU에서 검증했다. 첫 구현에서 프레임 간격 p95는 기존과 같은 16.8ms이나 갱신 생성·수락 누적 비용은 약 2.6배 증가했다. 정의 공유를 유지하고 초기 입력 JSON을 제거해 같은 원본의 전달 데이터는 약 23% 줄었다. [직접 수정 API 첫 검증](../../packages/javascript/artifacts/direct-elements/REPORT.md)

후속 프로파일에서 변경하지 않은 속성 재검증과 중복 전체 비교를 줄였다. 직접 API를 유지한 동일 72,844건 부하의 누적 생성·수락 시간 중앙값은 WebGL2 382.2→255.4ms, WebGPU 320.4→227.0ms였다. 수정 전 코드를 마지막에 재실행한 결과도 포함했으며, 수정 후 프레임 간격 p95 16.8ms·최종 값 일치·제출 지연 예산을 통과했다. 수정 전 각 백엔드 첫 실행의 제출 예산 초과와 수정 후 WebGPU의 큰 실행 편차도 보존한다. 구형 입력 API의 CPU 비용까지 회복했다고 판단하지 않는다. [최적화 조건과 전체 결과](../../packages/javascript/artifacts/direct-update-perf/REPORT.md)

남은 비용을 대상으로 단일 인덱스 처리·commit 인덱스 재사용·필드별 검증 mask를 추가 비교했으나 반복되는 이득을 확인하지 못했다. 세 실험을 원복하고 위 최적화본을 유지한다. 같은 입력의 새 기준·후보·역순 기준 대조에서 두 백엔드의 값과 제출 예산을 확인했다. [추가 검토와 미채택 근거](../../packages/javascript/artifacts/direct-update-perf-2/REPORT.md)

D46에서 인라인 `definition` 래퍼를 제거했다. 공유 참조는 문자열 `definition`만, 인라인 객체·장식은 ID가 명시된 `elements`만 사용한다. 격자·트리의 기본 표현 상속과 `overrides`는 유지한다. 기존 래퍼와 단일 장식의 암묵적 요소 ID 형식은 받지 않으므로 이전 v1 도면은 다시 변환해야 한다. 원본131개 구조 항목과 객체·요소 ID, 바인딩·실효 상태 및 직접 수정·복원이 동일함을 확인했다. [현재 JSON](../../packages/javascript/artifacts/converted-json-20261124/converted-v1.json) · [검증 기록](../../packages/javascript/artifacts/inline-elements-schema/REPORT.md)

## 뷰어 인터페이스 구현

D67·D70에 따라 `createViewer(host, {structure, appearance, ...options})`로 연다. 조회에서 받은 두 필드를 같은 수준으로 전달하며 실행 옵션을 함께 지정한다. [현재 호출](../../packages/javascript/docs/README.md#open-a-stored-document)

D39에서 공개 진입점을 정리했다. 패키지 루트는 `createViewer`, `/headless`는 읽기 전용 `createStructure`를 제공한다. 기존 blueprint는 `/convert`의 `convertBlueprint`로 초기값을 포함하는 v1 문서를 만든 뒤 뷰어에 전달한다. 열린 뷰에서 위치·크기·가시성·요소 속성을 바꾸려면 `viewer.objects`를 사용한다. [헤드리스 조회 예제](../../packages/javascript/docs/README.md#headless-structure-queries)

세 공개 진입점의 TypeScript 선언을 로컬 ESM tarball에 포함한다. 새 소비자 프로젝트에서 NodeNext와 Bundler 해석으로 타입을 검사하고 Node에서 구조 조회·변환, Chrome WebGL2에서 뷰어 생성·갱신·해제를 실행한다. [로컬 패키지 검증](../../packages/javascript/docs/README.md#local-qualification-and-limits)

이 tarball을 로컬 대시보드에 설치해 기준 도면 9,336패널과 보조 도면 2,844패널의 저장 도면에서 렌더링·클릭·표시 갱신을 확인했다. Chrome 158의 WebGL2와 WebGPU에서 각각 도면을 12회 교체하고 기준 도면를 5분간 갱신한 뒤 해제했다. 두 백엔드 모두 남은 GPU 컨텍스트·device, 캔버스, 추적한 이전 세션 참조가 0개였다. 열린 뷰의 JS 힙은 120초 이후 WebGL2 273.5–275.7 MiB, WebGPU 272.2–274.5 MiB 범위였고, 활성 버퍼는 270초부터 종료까지 각각 2,879→2,924개와 2,641→2,676개로 증가했다. 같은 90개 갱신 배치를 WebGL2에서 세 번 반복해도 버퍼가 2,662→2,717→2,752개로 늘어 개방 중 자원 상한은 미확인이다. [재현 조건과 측정 원본](../../packages/javascript/artifacts/dashboard-typed-qualification/REPORT.md)

이후 숨은 인스턴싱 배치의 재사용 유예를 2초로 두고 계속 유휴 상태인 메시와 geometry를 해제했다. 동일한 기준 도면 갱신을 세 번 재생했을 때 수정본 버퍼는 WebGL2 2,517→2,512→2,517개, WebGPU 2,344→2,349→2,344개였다. 아이콘을 숨긴 뒤 약 3초 유휴 버퍼는 WebGL2 2,632–2,637개에서 1,211개, WebGPU 2,440–2,460개에서 1,021–1,039개로 줄었다. 백엔드별 기준·수정본 독립 2회에서 프레임 콜백 p95는 각각 9.9–10.8→10.2ms와 12.8–13.7→13.1–13.2ms였다. 선택·갱신과 해제 뒤 재표시의 픽셀이 일치했다. [동일 입력 비교](../../packages/javascript/artifacts/idle-batch-retirement/REPORT.md)

2026-11-21 D37의 반환 인터페이스를 배치도와 트리에 적용했다. `createViewer(host, options)`는 동기적으로 `objects`, `structure`, `camera`, `selection`, `interaction`, `highlight`, `on`, `ready`, `dispose`를 제공한다. 객체 조회는 가장 최근 수락된 상태를 읽고, 카메라 조회와 포인터 판정은 마지막으로 제출된 화면을 읽는다. 프레임 측정과 픽셀 캡처는 `/diagnostics` 진입점을 사용한다. [확정 설계](VIEWER-API-PROPOSAL.md) · [패키지 사용법](../../packages/javascript/docs/README.md)

Chrome 158 WebGL2·WebGPU에서 회전 도중의 중심·배율·회전을 복원한 뒤 픽셀과 같은 위치의 클릭 ID가 일치했다. 실제 기준 도면 배치도와 트리에서 같은 셀 `HXuYYJMgaZG2xy9.0.5`를 선택했다. 트리 맞춤은 표시된 격자 노드 자체를 대상으로 삼고, 격자 노드가 없으면 표시된 구성 셀을 사용한다. [공개 인터페이스 검사](../../packages/javascript/tests/viewer-interface-browser.mjs) · [두 뷰 클릭 검사](../../packages/javascript/tests/stored-views-browser.mjs) · [맞춤 범위 검사](../../packages/javascript/tests/view-bounds.test.mjs)

기준 도면 9,336개 입력을 한 번에 수락하면 `objectschange`도 한 번 발생했다. 구독 때문에 렌더러의 입력 키 목록을 복사한 횟수는 0회였다. WebGL2에서 200ms마다 전수 갱신한 두 실행의 프레임 간격 p95는 구현 전 16.7–16.8ms, 구현 후 16.8ms였다. 가시 변경의 첫 제출 p95는 200.4–204.0ms에서 201.0–201.2ms로 측정됐고, 두 버전 모두 미완료와 최종 값 불일치는 0건이었다. 서비스 경로에서 9,336개 범위 선택의 포인터 해제 처리 p95는 8.9–9.2ms에서 8.9–9.1ms로 측정됐다. [전수 갱신 기준선](../../packages/javascript/artifacts/benchmark/2026-11-20T15-53-35.373Z.json) · [전수 갱신 결과](../../packages/javascript/artifacts/benchmark/2026-11-20T16-06-19.523Z.json) · [포인터·휠 측정](../../packages/javascript/artifacts/d37/inputs-baseline-candidate-candidate-baseline.json)

### v1 전용 입력과 벤치

D38에서 구조 조회·코어·뷰어의 구형 문서 입력을 제거했다. 수동 페이지와 CLI는 같은 v1 도면과 초기 입력 배열을 사용한다. 실제 원본에서 다시 생성한 전체·대표 구간 문서와 두 초기 입력 배열은 기존 v1 기준 파일과 바이트 단위로 일치했다. 수동 페이지에서 Three.js와 alpha 모두 같은 첫 셀을 선택했고, Three.js 전수 버튼은 30회에 280,080건을 전달했다. [벤치 실행 방법](../../packages/javascript/docs/README.md#real-map-checks)

Chrome WebGL2에서 9,336패널 혼합·200ms 전수 부하, WebGPU에서 18,672패널 혼합 부하를 각각 두 번 수행했다. 여섯 실행의 프레임 간격 p95는 16.7–16.8ms였고 기한 후 미완료 가시 변경과 최종 값 불일치는 모두 0이었다. [WebGL2 혼합](../../packages/javascript/artifacts/benchmark/2026-11-20T15-36-35.351Z.json) · [WebGL2 전수](../../packages/javascript/artifacts/benchmark/2026-11-20T15-37-29.139Z.json) · [WebGPU 혼합](../../packages/javascript/artifacts/benchmark/2026-11-20T15-40-26.927Z.json)

## 텍스트 프레임 자동 크기

D41의 축별 크기 정책을 v1 저장 문서와 뷰어에 적용했다. 텍스트만 있는 장식은 바깥 크기를 생략할 수 있고, 패널 라벨은 `'auto'`를 지정한 축에서 내용에 맞춰 늘어난다. 값이 바뀌면 텍스트와 확장 선택 영역을 같은 프레임에서 갱신한다. [저장 계약](STORAGE-V1.md#두-뷰의-표현)

Chrome 158의 WebGL2와 WebGPU에서 화면 밖 라벨이 길어지면 나타나는 동작, 세 줄로 늘어나는 장식의 픽셀과 카메라 맞춤, 선택 영역의 확장과 삭제를 확인했다. 기존 9,336패널 텍스트 부하에서 WebGL2 프레임 간격 p95는 변경 전후 모두 16.8ms였고 최종 값 불일치는 0건이었다. 가시 변경의 첫 제출 p95는 변경 전 31.7–40.2ms, 변경 후 41.0–44.8ms로 모두 실행 예산 이내였다. [브라우저 검사](../../packages/javascript/tests/text-layout-browser.mjs)

Pixi 변환에서 독립 텍스트의 작성 원점과 `attrs.rotation`을 반영하고, 크기가 없는 독립 텍스트를 내용 크기의 장식으로 옮긴다. Pixi 장비 라벨의 `tint`는 v1 텍스트의 최종 색인 `fill`로 옮기며, 원본에서 생략하면 흰색으로 변환한다. Chrome 158에서 Pixi alpha.12와 대조한 결과, WebGL2와 WebGPU 모두 2배 확대 시 독립 라벨의 왼쪽 잉크 경계가 Pixi와 같은 x=16px이었다. 크기 없는 라벨의 전체 문구, 중앙 라벨의 흰색과 90° 회전도 확인했다. [변환기 계약](../../packages/javascript/docs/README.md#import-an-existing-blueprint)

## 요소 투명도

D43의 요소 투명도를 사각형·텍스트·이미지에 적용했고, D44에서 요소와 선 스타일의 저장 필드명을 `alpha`로 통일했다. Chrome 158의 WebGL2와 WebGPU에서 고정 선 투명도와 요소 입력을 `0.5` → `0` → 삭제로 바꾸는 경우를 비교했다. 픽셀은 연속 알파 합성 기준에서 채널당 최대 0.5 차이였고, 텍스트 텍스처 업로드는 0회였다. [브라우저 검사](../../packages/javascript/tests/element-opacity-browser.mjs)

기존 9,336패널 혼합 부하의 WebGL2 프레임 간격 p95는 변경 전후 모두 16.7–16.8ms였다. 순서를 바꾼 재실행을 포함한 가시 변경 첫 제출 p95는 기준 95.2–121.9ms, 변경 후 89.6–120.9ms였고 실행 예산과 최종 값 일치 검사도 통과했다.

## 객체 상태 변경

단일 객체에는 `viewer.objects.update(id, patch)`를 쓴다. 여러 객체가 같은 변경을 받으면 `updateMany(ids, patch)`, 서로 다른 변경을 받으면 `updateMany(rows)`를 쓴다. 한 patch에서 `elements`, `visible`, `placement`, `bounds`를 함께 전달할 수 있다. 요소는 ID로 지정하고 하나라도 유효하지 않은 행이 있으면 묶음 전체를 거절한다. 원본 도면에 저장할 변경은 서비스가 반영한다. [API와 예시](../../packages/javascript/docs/README.md#updating-objects)

Chrome 158의 WebGL2와 WebGPU에서 인버터 크기·라벨·클릭 영역·연결선이 같은 제출 프레임에 반영됐다. 대기 중인 라벨의 목표값을 이동과 함께 다시 보내는 경우에도 첫 이동 프레임이 새 라벨을 표시했다. 합성 도면과 실제 기준 도면 배치도·트리에서 같은 셀 ID가 선택됐고 숨김·복원 동작도 확인했다. [프레임 검사](../../packages/javascript/tests/frame-reentry.mjs) · [두 뷰 검사](../../packages/javascript/tests/stored-views-browser.mjs)

숫자 라벨 전용 입력을 바꾸면 한 프레임에 새 값이 표시되고 그리기가 끝난다. 화면 밖에서 받은 0은 프레임을 추가로 제출하지 않고 복귀 첫 프레임에 표시된다. 라벨과 막대 높이가 입력을 공유하면 라벨은 첫 프레임에 목표값을 표시하고 막대만 보간한다. [숫자 라벨·막대 회귀 검사](../../packages/javascript/tests/frame-reentry.mjs)

기준 도면 v1 9,336패널을 같은 WebGL2 실행표로 변경 전후 각 2회 측정했다. 혼합 부하의 프레임 간격 p95는 16.7–16.8 → 16.7ms, 가시 변경의 첫 제출 p95는 99.6–122.7 → 105.6–124.2ms였다. 200ms 전수 갱신의 프레임 간격 p95는 16.7 → 16.7–16.8ms, 첫 제출 p95는 202.8–203.2 → 200.9–201.8ms였다. 전수 입력 한 묶음을 구성·전달하는 평균 비용은 10.8–11.1 → 11.6–12.5ms였다. 네 조건 모두 미완료 및 최종 값 불일치가 0건이었다. [혼합 결과](../../packages/javascript/artifacts/benchmark/2026-11-20T14-43-30.710Z.json) · [전수 결과](../../packages/javascript/artifacts/benchmark/2026-11-20T14-42-53.701Z.json)

### 배치 객체의 위치·크기 변경

배치 객체의 크기만 바꾸면 회전 전 좌상단을 유지한다. 원래 크기를 다시 전달하면 복원된다.

기준 도면의 INV01을 선택해 40×40 → 60×70 → 40×40으로 바꿨다. WebGL2·WebGPU에서 확대된 모서리의 클릭·부분 범위·페인트 선택과 선택 테두리 픽셀이 새 크기를 따랐다. 두 전환 모두 시야와 선택 ID를 유지했고, 객체 갱신은 인버터 1개, 그리기 순서 재구성은 0회였다. 선택 맞춤은 각 크기의 새 중심과 배율을 사용했다. 연결선이 있는 합성 도면에서는 제출 프레임 전후에 클릭 결과·배경 픽셀·연결선이 함께 바뀌는 것을 확인했다. [실제 도면 측정](../../packages/javascript/artifacts/inverter-bounds-check/full-map-results.json) · [프레임 검증](../../packages/javascript/tests/browser.mjs) · [조회값이 대기 중인 라벨 검증](../../packages/javascript/tests/frame-reentry.mjs)

기존 기준 도면 WebGL2 ×1 혼합 갱신과 200ms 전수 갱신 벤치도 각각 2회 통과했다. 네 실행의 프레임 간격 p95는 16.7–16.8ms였고 미완료·최종 값 불일치는 0건이었다. [혼합 부하](../../packages/javascript/artifacts/benchmark/2026-11-20T14-00-53.848Z.json) · [전수 부하](../../packages/javascript/artifacts/benchmark/2026-11-20T14-01-31.558Z.json)

## 패널을 선택한 상태의 조회 시점 전환

기준 도면 배치도의 40개 격자와 9,336개 패널에 공통 표현을 적용했다. 정상값 70%, 실제 0·결측·통신 끊김 각 10%로 합성하고 조회 시점마다 대상 셀을 바꿨다. 서비스가 차트 모드의 0을 8% 막대로, 숫자 모드의 0을 `0 W`로 보낸다. 결측·통신 끊김은 고정 배경과 다른 아이콘으로 표현한다. 두 아이콘은 표시 전환 비용을 재현하는 로컬 SVG다. [조회 시점별 입력과 공유 정의](https://github.com/Conalog/patch-map/blob/5e79697f820f6b6a3a42a425d48ff91a6bcb4cbc/packages/javascript/tools/benchmark-panel-states.mjs)

Apple M2, Node 22, Chrome 158 headless, 1280×800, DPR 1에서 백엔드별로 단순 표현과 상태 표현을 각각 새 페이지 두 개로 순서를 바꿔 측정했다. 단순 표현은 몸체·막대·라벨로 상태색을 표시하고, 상태 표현에는 안쪽 배경과 아이콘 두 개를 추가했다. 같은 입력을 750ms 간격으로 12회 전수 갱신하며 네 번째마다 숫자 모드로 전환했다. 전체 맞춤 배율 0.122에서는 모든 패널이 화면에 있고 숫자 라벨은 LOD로 숨겨진다. 표의 범위는 두 실행의 p95다. 패널별 지연은 조회 요청부터 변경이 처음 반영된 프레임의 그리기 제출까지이며, 높이만 보간되는 패널은 처음 높이가 달라진 제출을 사용한다. 첫 화면은 파싱된 문서로 `createViewer`를 호출하고 초기 입력을 보낸 뒤 첫 제출까지다.

| 백엔드 · 표현 | 첫 화면 (ms) | rAF 간격 p95 (ms) | 패널 변경 제출 p95 (ms) | draw call p95 |
|---|---:|---:|---:|---:|
| WebGL2 · 상태 표현, 개선 전 | 445–448 | 50.1 | 793–809 | 3,927 |
| WebGL2 · 상태 표현, 개선 후 | 444–447 | 16.7–16.8 | 142–150 | 166 |
| WebGL2 · 단순 표현, 개선 후 | 337–341 | 16.7–16.8 | 122–138 | 111 |
| WebGPU · 상태 표현, 개선 전 | 929–930 | 50.1 | 794–798 | 3,927–3,928 |
| WebGPU · 상태 표현, 개선 후 | 465–474 | 16.7–16.8 | 139–142 | 166 |
| WebGPU · 단순 표현, 개선 후 | 348–354 | 16.7–16.8 | 124 | 111 |

반복 이미지가 보일 때마다 사각형 묶음이 끊겨 수천 회의 draw가 발생했다. 같은 블록에서 반복하는 준비된 이미지 두 종류까지 원래 그리기 순서에 그대로 묶자 166회가 됐다. 이 변경만 적용했을 때 패널 변경 제출 p95는 WebGL2 456–519ms, WebGPU 336–343ms였다. 카메라가 정지한 프레임에서 대기 객체가 1,024개를 넘으면 값 준비 시간을 2ms에서 5ms로 늘려 최종 결과를 얻었다. 카메라가 움직이는 프레임과 작은 대기열에는 2ms를 쓴다. [개선 전](../../packages/javascript/artifacts/panel-states/first-visible-summary.json) · [이미지 배칭만 적용](../../packages/javascript/artifacts/panel-states/first-visible-image-batch.json) · [최종 결과와 실행 해시](../../packages/javascript/artifacts/panel-states/summary-final.json)

각 실행에서 화면 표현이 달라지는 111,511건이 모두 제출됐다. 최종 상태 표현에서 조회 시점별 마지막 패널의 제출은 두 백엔드 모두 185ms 이내였고, 최종 입력·표시 불일치와 선택·시야 변경은 0건이었다. 개선 전 상태 표현에서는 이전 작업 종료를 기다리느라 요청 자체가 뒤로 밀려 **예정 시점** 기준 p95가 2.27–2.47초였다. 최종 상태 표현은 같은 기준으로 140–151ms였다. 측정 중에는 전체 스냅샷이나 픽셀을 읽지 않았다. 초기 계측 중 일부 revision의 첫 프레임 전에 대기를 끝낼 수 있던 시도는 진단 파일로 남기고 비교에서 제외했다.

숫자 라벨이 보이는 배율 1에서도 9,336개 입력을 모두 바꿨다. 화면과 일부라도 겹치는 298개 패널 기준으로, 실행당 변화 3,557건이 모두 제출됐다. 패널 변경 제출 p95는 WebGL2에서 단순 표현 99ms·상태 표현 114–134ms, WebGPU에서 단순 표현 98ms·상태 표현 108–113ms였다. 모든 조합의 rAF 간격 p95는 16.7–16.8ms, 최장 간격은 33.4ms였다. 마지막 숫자 모드에서 중앙 선택 셀의 텍스트가 `840 W`로 표시되는 상태와 시야 유지를 확인했다. [확대 화면 결과](../../packages/javascript/artifacts/panel-states/first-visible-readable.json) · [전체 맞춤 측정 스크립트](../../packages/javascript/artifacts/panel-states/run.mjs) · [확대 화면 측정 스크립트](../../packages/javascript/artifacts/panel-states/run-readable.mjs)

별도 검증에서는 전체 도면을 연 채 2배로 확대해 패널을 클릭하고 같은 스트링을 강조했다. 각 백엔드의 8개 시점에서 선택 이벤트는 최초 클릭 한 번, 시야와 셀 ID는 고정이었으며, 선택 셀의 픽셀 캡처 16장은 개선 전후 모두 동일했다. 숫자 0, 최소 막대, 경고·통신 아이콘, 정상 복귀를 확인했다. [실제 도면 검사](https://github.com/Conalog/patch-map/blob/5e79697f820f6b6a3a42a425d48ff91a6bcb4cbc/packages/javascript/tests/panel-states-browser.mjs) · [중첩·투명도·반사·라벨을 포함한 픽셀 대조](../../packages/javascript/tests/ordered-images.mjs)

기존 9초 프로토콜의 ×1 혼합 갱신과 200ms 전 패널 갱신도 두 백엔드에서 각각 2회씩 총 8회 통과했다. rAF p95는 16.7–16.8ms, 가시 변경 제출 p95는 혼합 78–124ms, 전수 202–204ms였고 미완료율과 최종 불일치는 0이었다. [WebGL2 혼합](../../packages/javascript/artifacts/benchmark/2026-11-20T10-50-29.433Z.json) · [WebGL2 전수](../../packages/javascript/artifacts/benchmark/2026-11-20T10-51-07.393Z.json) · [WebGPU 혼합](../../packages/javascript/artifacts/benchmark/2026-11-20T10-51-43.338Z.json) · [WebGPU 전수](../../packages/javascript/artifacts/benchmark/2026-11-20T10-52-19.816Z.json)

상태 표현은 단순 표현보다 최종 첫 제출이 약 0.10–0.13초 더 걸렸다. 초기화 전용 실험으로 같은 정의의 이미지 재질을 공유해 봤다. 백엔드별 세 쌍에서 첫 제출 중앙값은 WebGL2 445→433ms, WebGPU 459→440ms였고 GC 후 JS 힙은 약 9.5MiB 줄었다. 이 실험은 초기 메모리 비용을 줄이는 후속 후보로 기록했다. 위 표의 최종 구현에는 이미지 배칭과 값 처리 시간 조정만 포함한다. [첫 제출·메모리 대조](../../packages/javascript/artifacts/panel-states/startup-results.json)

## 발전소 도면 전환

이번 뷰어 범위에서는 기존 API로 전환할 수 있다. 호스트가 이전 도면을 앞에 둔 상태로 같은 크기의 두 번째 컨테이너에 새 뷰어를 만들고, `await next.ready` 뒤 화면과 입력을 새 도면으로 넘긴 다음 이전 뷰어를 해제한다. 준비 중인 컨테이너는 레이아웃 크기를 유지하고 입력 대상에서 제외했다. 새 문서가 거절되거나 준비 중인 뷰어를 취소한 경우에도 기존 캔버스는 남았다. 전용 문서 교체 API는 보류한다.

기준 도면 9,336패널과 5패널 합성 도면을 왕복했다. Apple M2, Chrome 158 headless, 1100×800, DPR 1에서 JSON을 미리 읽고 기본 전체 맞춤으로 열었다. 아래는 전환 호출부터 Chrome 합성 화면 녹화에 새 도면이 처음 잡힐 때까지의 ms다. 각 조건에서 새 페이지 3개씩 두 차례 실행했고, 표에는 두 차례의 중앙값 범위를 적었다.

| 전환 | WebGL2 먼저 해제 | WebGL2 준비 후 교체 | WebGPU 먼저 해제 | WebGPU 준비 후 교체 |
|---|---:|---:|---:|---:|
| 큰 도면 → 작은 도면 | 86–92 | 86–93 | 77–82 | 79–83 |
| 작은 도면 → 큰 도면 | 261–273 | 261–262 | 261–271 | 267–275 |

WebGPU에서 먼저 해제하면 12회 모두 빈 호스트 배경이 잡혔다. 이 샘플에서 새 도면 샘플까지 작은 도면 진입은 16–17ms, 큰 도면 진입은 66–84ms였다. 준비 후 교체한 WebGPU 12회와 WebGL2의 두 방식에서는 빈 배경이 관측되지 않았다. 녹화는 합성 화면을 표본으로 수집한다. CDP 녹화 프로브의 첫 실행은 결과 생성 전에 멈춰 종료했고, 시간 제한을 둔 후 두 차례 완료했다. [첫 녹화 결과](../../packages/javascript/artifacts/view-switch/screen-default-first.json) · [반복 결과](../../packages/javascript/artifacts/view-switch/screen-default.json)

녹화를 끈 별도 측정에서 큰 도면의 동기 생성과 초기 입력 9,365건 수락에 약 202–222ms, 나가는 큰 뷰어의 동기 해제에 약 51–54ms가 들었다(조건별 중앙값). `ready`는 첫 그리기 제출 시점이다. 호스트 전환 방식은 이 처리 시간을 없애지 않으며 잠시 두 렌더러를 유지한다. [기본 맞춤 측정](../../packages/javascript/artifacts/view-switch/results-fit.json)

두 백엔드 모두 새 도면의 첫 선택 집합은 비어 있었다. 검증 당시 도면별 중심·배율을 저장하고 회전 31°를 첫 프레임 전에 적용했다. 현재는 `camera.getState()`로 세 값을 함께 저장해 마운트의 `camera.initial`로 전달한다. 중심·배율·각도가 첫 제출에서 복원됐고, 자산이 준비된 뒤의 도면은 선택·강조 전 기준 이미지와 픽셀 차이가 0이었다. 같은 대형 문서의 독립 복사본으로 각 백엔드에서 두 번 더 교체해 동일 ID의 선택 격리와 교체 후 캔버스 하나를 확인했다. 실제 서로 다른 대형 발전소 간 전환과 GPU 최대 메모리는 이번 측정 범위 밖이다. [상태·시야·픽셀 검사](../../packages/javascript/artifacts/view-switch/screen-state.json) · [대형 문서 두 인스턴스](../../packages/javascript/artifacts/view-switch/two-large.json)

## 뷰별 하이라이트

서비스가 `viewer.highlight.set(ids, {dimMultiplier})`로 선명하게 남길 논리 ID를 전달한다. 선택 테두리·결선 선·독립 장식은 자신의 표현을 유지한다. 당시 배치도 예제의 **패널 결선 설비 강조**는 호스트에서 선택한 패널의 결선 끝점과 상위 설비를 조회했다. [API](../../packages/javascript/docs/README.md#highlighting-objects-in-a-view) · [당시 수동 예제](https://github.com/Conalog/patch-map/blob/5e79697f820f6b6a3a42a425d48ff91a6bcb4cbc/packages/javascript/examples/storage-v1.html)

Chrome 158의 WebGL2와 WebGPU에서 원래 알파에 배율을 적용한 기준 도면과 픽셀을 비교했다. 사각형·막대·숫자·한글·아이콘이 있는 합성 도면의 최대 채널 차이는 1이었다. 기준 도면에서 두 격자에 걸친 24개 패널의 강조, 배치도와 트리에서 배율 0인 다른 패널을 클릭했을 때의 원래 ID와 시야 유지를 확인했다. [양쪽 백엔드 검사](../../packages/javascript/tests/view-highlight-browser.mjs)

기준 도면 9,336패널의 WebGL2 mixed 부하에서 직전 구현과 강조 진입·교체·해제를 포함한 구현을 각각 새 페이지로 2회 측정했다. 프레임 간격 p95는 16.8ms에서 16.7ms, 가시 값 제출 p95는 105.5–107.6ms에서 96.5–102.9ms였다. 두 조건 모두 미완료와 최종 값 불일치가 0건이었다. 강조 호출 10건은 다음 프레임에 제출됐고 걸린 시간은 10.0–19.4ms였다. [기준 측정](../../packages/javascript/artifacts/highlight-perf/baseline/artifacts/benchmark/2026-11-20T09-27-11.662Z.json) · [강조 부하 측정](../../packages/javascript/artifacts/highlight-perf/candidate/artifacts/benchmark/2026-11-20T09-29-18.827Z.json)

## 카메라 검증

`focus`는 대상 중앙으로 현재 배율을 유지하며 이동하고, `fit`은 대상을 화면 여백 안에 맞춘다. 실제 기준 도면 스트링을 기준으로 배치도에서는 24개 패널의 외곽, 트리에서는 스트링 노드의 외곽과 카메라 결과를 대조했다. Chrome 158의 WebGL2·WebGPU에서 회전된 본체 픽셀, 라벨의 화면 진입·이탈, 모서리 범위 선택, 페인트 방문 순서가 일치했다. [카메라 사용법](../../packages/javascript/docs/README.md#camera-and-viewport) · [회전 브라우저 검사](../../packages/javascript/tests/camera-browser.mjs)

선택·전체 맞춤은 이동과 확대·축소에 같은 smoothstep 곡선을 적용한다. 2배 이내는 320ms이며 배율 차이가 두 배 커질 때마다 20ms를 더해 32배부터 400ms를 사용한다. API로 실행하는 일반 이동·줌·회전은 기본 250ms ease-out이며, 카메라 애니메이션은 뷰별 또는 호출별로 끌 수 있다. 드래그와 휠은 표시 중인 카메라에서 이어진다. 마우스 휠과 트랙패드 줌은 커서 아래의 도면 좌표를 고정하고 입력량을 다음 프레임에 바로 반영한다. 두 백엔드에서 전환 중 픽셀과 선택, 동작 줄이기 설정을 검증했다.

Chrome의 기준 도면 예제에서 같은 패널을 클릭한 뒤 선택 맞춤과 전체 맞춤을 실행했다. 약 79배 선택 맞춤에서 첫 50ms 동안 이동한 거리는 기존 180px에서 16px로, 패널 크기 변화는 8.45배에서 1.21배로 줄었다. 두 백엔드에서 왕복하는 동안 패널 중심은 매 프레임 화면 안에 있었다.

기존 250ms 설정으로 9,336패널의 WebGL2 배치도에서 격자 맞춤, 0.68배 줌, 이동, 회전, 패널 중앙 이동을 3회 반복했을 때 동작별 프레임 간격 p95는 16.7–16.8ms였다. 종료 시 패널 라벨은 233개였으며 이후 180ms 동안 추가 그리기는 0회였다. [조작별 측정](../../packages/javascript/artifacts/camera-motion/motion-final.json)

같은 도면에서 고정 카메라 경로의 기존 mixed 부하도 대조했다. 직전 커밋 `f965b6fb5` 2회와 변경 후 4회에서 프레임 간격 p95는 16.7–16.8ms였고 가시 미완료와 최종 값 불일치는 0건이었다. 가시 갱신 제출 p95는 직전 69.0–84.4ms, 변경 후 88.5–222.3ms였으며 변경 후 재측정 두 회는 88.5ms와 96.7ms였다. 모든 실행이 300ms 예산을 통과했다. [직전 커밋](../../packages/javascript/artifacts/camera-motion/reference.log) · [변경 후](../../packages/javascript/artifacts/camera-motion/mixed-final.log) · [재측정](../../packages/javascript/artifacts/camera-motion/mixed-repeat.log)

기준 도면 9,336패널, 1280×800, DPR 1, WebGL2에서 기존 mixed 부하를 변경 전후 각각 2회 실행했다. 프레임 간격 p95는 모두 16.8ms였다. 가시 갱신 제출 p95는 변경 전 84.7–89.6ms, 변경 후 77.2–91.0ms였다. 최종 값 불일치와 가시 미완료는 0건이었다. 같은 도면의 정적 값에서 1초간 90° 회전을 배율별로 3회 측정했다. 전체 맞춤과 라벨 표시 배율 0.68 모두 프레임 간격 p95가 16.7–16.8ms였다. 0.68에서 종료 시 패널 라벨 233개가 보였고 프레임 CPU p95는 2.4–3.2ms였다. [기준선](../../packages/javascript/artifacts/camera-8bbbf22d/baseline.log) · [변경 후](../../packages/javascript/artifacts/camera-8bbbf22d/candidate.log) · [회전 측정](../../packages/javascript/artifacts/camera-8bbbf22d/rotation-mixed-final.json)

## 포인터 선택 검증

데스크톱 Chrome 158에서 WebGL2와 WebGPU로 실제 클릭·박스·페인트·선택 강조를 검사했다. 드래그 중 단축키 해제, 역방향 페인트의 방문 순서, 포인터 캡처 상실·취소, API 변경의 포인터 이벤트 재전송 방지, 제출 전후 좌표·가시성 판정을 포함한다. 당시 배치도 예제에서는 키보드 없이도 모드와 연산을 바꿀 수 있었다. [브라우저 회귀 검사](../../packages/javascript/tests/selection-browser.mjs) · [당시 호스트 예제](https://github.com/Conalog/patch-map/blob/5e79697f820f6b6a3a42a425d48ff91a6bcb4cbc/packages/javascript/examples/storage-v1.html)

기준 도면 9,336패널 배치, WebGL2, 1280×800, DPR 1에서 실제 마우스 입력을 워밍업 1회 후 6회 반복했다. 전체 범위 선택의 포인터 해제 처리 p95는 8.3ms, 이어지는 강조 프레임 준비 p95는 11.2ms였다. 화면을 20번의 이동으로 가로지른 페인트 선택은 186개 패널을 지나갔고 이동 처리 p95는 1.9ms였다. 두 경우 모두 선택으로 인한 객체·요소 본문 갱신은 0건이었다. [입력별 측정](../../packages/javascript/artifacts/selection/real-input.json)

같은 도면의 기존 mixed 부하에서 최종 구현과 직전 커밋을 각각 2회 직렬 측정했다. 프레임 간격 p95는 최종 16.7–16.8ms, 직전 16.8ms였고 가시 갱신 제출 p95는 최종 109.6ms, 직전 107.0–124.1ms였다. 모두 예산 내였고 결과 불일치와 미완료는 0건이었다. 가시 갱신 제출 지연은 측정 시점에 따라 변동해, 이번 비교로 속도 향상을 판단하기 어렵다. [최종 부하](../../packages/javascript/artifacts/selection/final-current.log) · [비교 커밋 부하](../../packages/javascript/artifacts/selection/final-reference.log)

## 저장 경로 검증 (D36)

Node 22의 전체 단위 테스트 67개가 실제 원본을 포함해 통과했다. 1조 행에 두 셀만 있는 희소 격자, 미배치·고립 설비, 분기와 순환, 방향이 뒤섞인 직렬 링크, 요소별 예외 병합을 포함한다. 합성·원본을 각각 두 뷰에서 렌더해 패널을 클릭했다. Chrome 158의 WebGL2와 WebGPU에서 기존 브라우저 회귀 검사도 통과했다. 45°·135°·반사 조건의 본체·막대·텍스트는 기대 렌더와 픽셀 차이 0이었다. 비대칭 이미지 반사와 확장 hit도 확인했다. alpha.12의 실제 geometry 함수와 비교한 24개 경우 최대 좌표·축 오차는 `2.85e-14` 미만이었다. [코드와 재현 명령](../../packages/javascript/docs/README.md)

기준 도면 9,336패널, 1280×800, DPR 1, WebGL2, 200ms 애니메이션, 기존 mixed 프로토콜에서 각 조건을 두 번 측정했다. 각 열은 실행별 p95의 범위다. 콜백 간격 예산은 20ms, 가시 갱신 제출 지연은 300ms다.

| 입력과 구현 | 프레임 콜백 간격 | 프레임 준비 CPU | 가시 갱신 제출 지연 |
|---|---:|---:|---:|
| 변경 전 PoC | 16.7–16.8ms | 4.3–5.2ms | 66.0–188.9ms |
| 변경 후 기존 PoC 입력 | 16.7–16.8ms | 3.7–4.1ms | 123.8–125.8ms |
| 변경 후 v1 입력 | 16.8ms | 3.9–4.2ms | 122.2–123.5ms |

세 조건 모두 결과 불일치 0, 미완료 비율 0, 최대 draw call 149였다. ×2에서는 입력 순서·값·패널 기하·링크의 동등성을 검사했다. 위 표는 ×1 배치도의 정상 동작 중 측정치다. 트리의 장시간 성능이나 전 부하 매트릭스에는 적용하지 않는다. [기준선](../../packages/javascript/artifacts/benchmark/2026-11-19T10-19-22.792Z.json) · [기존 입력](../../packages/javascript/artifacts/benchmark/2026-11-19T10-39-36.087Z.json) · [v1 입력](../../packages/javascript/artifacts/benchmark/2026-11-19T10-40-13.332Z.json)

전 패널을 200ms마다 갱신하는 v1 `full` 부하도 2회 통과했다. 9,336셀 모두 보이는 상태에서 콜백 p95 16.8ms, 가시 제출 p95 196.9–199.5ms, 불일치와 미완료 0이었다. [full 결과](../../packages/javascript/artifacts/benchmark/2026-11-19T10-41-13.305Z.json)

초기 해석 비용은 별도로 측정했다. 실제 JSON을 이미 읽은 상태에서 Node 22의 동일 프로세스에서 순서를 바꿔가며 워밍업 1회 후 7회 측정한 중앙값이다. 기존 입력의 코어 생성은 17.4ms, v1 배치도 26.3ms, v1 트리 40.7ms였다. GC 후 코어가 추가로 보유한 JS 힙은 각각 약 6.7, 9.0, 10.7MiB였다. 두 뷰를 동시에 열면 뷰마다 구조를 읽는다. JSON 파싱·GPU 초기화·첫 화면 시간은 이 숫자에 포함되지 않는다. [코어 생성 측정](../../packages/javascript/artifacts/schema-v1/admission.json)

## 텍스트 LOD 2단계 결과

기준선은 1단계 커밋 `c010bf42d`다. 숫자 라벨이 처음 보일 때 시스템 글꼴에서 글자를 한 번 그려 뷰어당 512×512 RGBA 페이지를 만들고, 이후 숫자·단위가 바뀌면 원래 표시 순서에서 글자의 위치와 UV를 갱신한다. 숫자가 포함된 한두 줄 문구, 최대 32자, 512요소 블록당 현재 글리프 2,048개까지 적용한다. 한글과 지원하지 않는 색·레이아웃, 압축이 필요한 기본 문자열, 글리프의 확대·축소가 화질 한도를 벗어난 경우에는 같은 프레임에 기존 Canvas로 그린다. 구조 조회와 마지막 제출 프레임을 읽는 선택 경로는 기존 구현을 사용한다.

기준 도면 9,336패널에서 동일한 9초 갱신이 끝난 뒤 중앙에서 실제 휠을 사용해 줌 0.392 → 0.402를 넘었다. Apple M2 16GB, Chrome 157.0.8103.79, 1280×800 창, DPR 1이었다. 백엔드별 3쌍의 새 페이지에서 기준선과 후보를 교대·직렬 실행했다. 표의 CPU는 프레임 준비 시작부터 그리기 제출 반환까지다. 첫 진입은 페이지별 한 번의 중앙값, 재진입은 각 페이지의 이후 두 번의 중앙값을 구한 후 페이지 간 중앙값을 취했다.

| 실제 521종 | 첫 진입 CPU, ms | 재진입 CPU, ms | 첫 진입 다음 rAF, ms | 재진입 다음 rAF, ms | 표시 draw |
| --- | ---: | ---: | ---: | ---: | ---: |
| WebGL2 | 383.2 → 43.0 | 58.5 → 13.5 | 383.3 → 33.3 | 50.0 → 16.6 | 1,572 → 122 |
| WebGPU | 311.4 → 35.2 | 146.1 → 10.8 | 300.0 → 33.2 | 141.6 → 16.6 | 1,572 → 122 |

6쌍 모두 첫 진입 CPU가 개선됐다. 후보의 첫 진입 범위는 WebGL2 38–50ms, WebGPU 25–44ms였다. 같은 문구 한 종류의 대조군은 백엔드별 2쌍으로, 이미 1단계에서 122 draw였다. 첫 진입 CPU는 WebGL2 29.5 → 32.2ms, WebGPU 24.8 → 32.5ms였다. 다음 rAF 중앙값은 네 경우 모두 약 25ms였다. 호스트에 다른 부하가 있었고 첫 확대 33.4ms와 매 프레임 60Hz는 후속 조작 검증의 목표다. [20개 페이지 휠 A/B](../../packages/javascript/artifacts/benchmark/lod-stage2-20261118/wheel-v4.json)

글리프를 사용할 수 없는 대조군에는 서로 다른 한글 이름을 넣었다. 숨김 시 0개, 표시 시 726종의 ID·문구 체크섬이 일치했다. 후보의 글리프 페이지는 0장이고 전후 모두 1,572 draw와 문자열 텍스처 726장을 사용했다. WebGL2 5쌍의 첫 진입 CPU 중앙값은 766 → 685ms였고 쌍별로는 3쌍에서 더 느렸다. 재진입 중앙값은 79 → 130ms였다. WebGPU 2쌍은 첫 진입 1,350 → 1,183ms, 재진입 596 → 527ms였다. 초기 한글 대조 실행의 호스트 1분 평균 부하는 63–64, WebGL2 재시험은 27–31이었다. 고유 이름의 확대 지연은 남았고, 특히 WebGL2 재진입의 비회귀는 확인하지 못했다. [한글 이름 대조](../../packages/javascript/artifacts/benchmark/lod-stage2-20261118/names-v4.json) · [WebGL2 3쌍 재시험](../../packages/javascript/artifacts/benchmark/lod-stage2-20261118/names-repeat-v4.json)

별도 실행에서 실제 텍스처 전송 호출을 셌다. WebGL2의 `texSubImage2D`와 WebGPU의 `copyExternalImageToTexture` 모두 첫 진입 521 → 1회, 재진입 521 → 0회였다. 화면의 726개 라벨은 글리프 인스턴스 2,823개를 사용했다. 표시와 숨김 시점에 뷰어가 확보한 인스턴스 버퍼는 WebGL2 5,616,640 → 5,209,600바이트, WebGPU 5,300,480 → 4,893,440바이트였다. [텍스처 전송·버퍼 측정](../../packages/javascript/artifacts/benchmark/lod-stage2-20261118/diagnostic-v4.json)

기준 도면 ×1의 중앙을 줌 0.402로 표시해, 비교하는 두 버전에서 같은 패널 위치와 문구를 확인했다. 9초 worker의 실제 최종 값과 별도로 고정한 521종 수치를 각각 비교했다. WebGL2와 WebGPU 모두 두 입력에서 726개를 글리프로 표시했다. 904×465 캔버스의 라벨별 잉크 경계를 같은 장면에서 문구만 비운 캡처와 비교했다. 화면 가장자리에 걸친 라벨을 포함해 경계 차이는 최대 1물리픽셀, 참조 잉크에서 한 픽셀을 넘어 떨어진 추가·누락 픽셀은 0개였다. 클릭한 패널 ID도 일치했다. 두 버전의 앤티앨리어싱 차이는 남았다. 실제 worker의 완전히 보이는 602셀에서 배경과 색 차이가 12 이상인 잉크 면적은 약 9.3% 작았다. 전체 프레임의 배경 대비 합은 양쪽 모두 0.7% 컸고, 색 차이 100 이상인 픽셀은 8.6% 많았다. [배경 대비 분포](../../packages/javascript/artifacts/glyph-stage2/20261118-v4-contrast.json) · [실제 worker 픽셀과 선택](../../packages/javascript/artifacts/glyph-stage2/20261118-v4-worker-real-map-quality.json) · [독립 521종 비교](../../packages/javascript/artifacts/glyph-stage2/20261118-v4-forced-real-map-quality.json)

이 11월 18일 측정에서는 기본 28px와 맞춤 64px를 사용했고 맞춤 글자는 1.5배 해상도로 래스터화했다. 현재 텍스트 크기와 배치 규칙은 [텍스트 요소](../../packages/javascript/docs/README.md#text-elements)를 따른다. 두 배로 래스터화한 후보에서는 가늘게 잘린 글자의 잉크 경계가 원본과 3px 달랐다. 최종 후보는 글자당 투명 여백과 추가 간격을 두고 샘플링을 세 번째 밉 레벨까지로 제한했다. 페이지의 Canvas 원본은 기본 픽셀 기준 1,048,576바이트다. RGBA8 GPU 기본 레벨도 1,048,576바이트이고 512→1 전체 밉의 논리적 합은 약 1.33MiB다. 실제 드라이버 상주량이나 패딩은 이 계산에 포함하지 않는다. [이전 화질 후보](../../packages/javascript/artifacts/glyph-stage2/20261118-v2-forced-real-map-quality.json)

18,672패널에 300ms마다 막대와 문구를 함께 갱신하는 기존 부하 시험을 같은 입력으로 실행했다. 변경 전후 각각 백엔드당 2회 모두 통과했다. 각 실행에서 입력 72,844건이 전달됐고 미완료·최종 값 불일치는 0건이었다. 기준은 프레임 콜백 간격 p95 ≤20ms, 예정 입력부터 첫 가시 제출까지 p95 ≤300ms, 가시 미완료율 ≤1%다. 표는 두 실행의 p95 범위다. [×2 혼합 갱신 8회](../../packages/javascript/artifacts/benchmark/lod-stage2-20261118/sustained-v4.json)

| ×2 혼합 갱신 | 콜백 간격 p95, ms | 가시 제출 p95, ms | 최대 draw |
| --- | ---: | ---: | ---: |
| WebGL2 | 16.8 → 16.7 | 140.6–189.9 → 118.9–175.7 | 1,425 → 298 |
| WebGPU | 16.8 → 16.7–16.8 | 116.5–119.3 → 118.6–123.9 | 1,425 → 298 |

브라우저에서 DPR 1·2의 기본·맞춤 문구와 회전·클리핑·선택, 한글 전환을 확인했다. 4×2 크기 요소를 줌 0.4로 표시한 경우에는 기존 Canvas 경로로 그려 참조와 모든 픽셀이 일치했다. 숫자 값과 색을 바꾼 70개 라벨은 추가 텍스처 생성 0회였고, 숫자와 일반 문자열 과반을 세 번 왕복한 뒤 메시 개수는 매번 52개였다. 종료 시 공유 페이지를 한 번 해제하고 글리프 진단 수치가 모두 0이 됐다. [WebGL2 브라우저 검증](../../packages/javascript/artifacts/benchmark/lod-stage2-20261118/v4-browser-webgl2/browser-result.json) · [WebGPU 브라우저 검증](../../packages/javascript/artifacts/benchmark/lod-stage2-20261118/v4-browser-webgpu/browser-result.json)

## 텍스트 LOD 1단계 결과

9,336패널 맵 중앙에서 줌 0.392 → 0.402로 처음 확대했다. 화면에 들어온 726개 라벨이 같은 문구일 때, 두 백엔드 모두 draw가 **1,572회에서 122회**로 줄어 1단계 기준인 265회 이하를 통과했다. 숨김 상태의 120회를 기준으로 라벨 진입에 추가되던 1,452회 중 1,450회를 없앴다. 블록 안에서 같은 텍스처를 쓰는 라벨이 둘 이상이며 과반이면 사각형과 한 번에 그리고, 이미지나 다른 문구를 만나면 그 자리에서 그리기를 나눈다. 다섯 인스턴스 속성은 하나의 버퍼에 기록한다. 글꼴, 줌 임계값, 첫 화면에 표시하는 문구는 그대로다.

| 첫 확대 조건 | 새 페이지 전후 쌍 | draw 전 → 후 | CPU 준비~그리기 제출 반환, ms | 다음 rAF 간격, ms |
| --- | ---: | ---: | ---: | ---: |
| WebGL2 · 문구 1종 | 3 | 1,572 → 122 | 227.5 → 22.3 | 216.6 → 16.6 |
| WebGPU · 문구 1종 | 3 | 1,572 → 122 | 816.5 → 38.1 | 816.6 → 33.3 |
| WebGL2 · 문구 521종 | 4 | 1,572 → 1,572 | 804.1 → 989.5 | 791.6 → 983.3 |
| WebGPU · 문구 521종 | 2 | 1,572 → 1,572 | 1,710.5 → 1,071.3 | 1,699.9 → 1,066.6 |

각 수치는 페이지별 첫 진입 한 번의 중앙값이다. Apple M2 16GB, Chrome 157.0.8103.79, 1280×800 창, DPR 1에서 기준선과 구현본을 교대로 직렬 실행했다. 521종은 같은 seed의 9초 갱신이 끝난 뒤 최초로 중앙 경계를 넘었다. 측정 중 다른 프로세스의 CPU·메모리 부하가 컸다. 같은 문구는 6쌍 모두 빨라졌지만, 521종은 WebGL2 4쌍 중 3쌍이 느려졌고 WebGPU도 쌍별 방향이 달랐다. WebGL2의 기본 장면 ready 중앙값도 356.6 → 416.7ms였다(WebGPU 1,078.4 → 862.9ms). 이 결과로 다양한 문구나 초기화의 비회귀를 확정하기 어렵다. 막대 전용·빈 영역은 각각 백엔드별 한 쌍으로, draw는 전후 각각 102·120회였고 다음 rAF는 16.6–16.7ms였다. [32개 페이지 원자료](../../packages/javascript/artifacts/benchmark/lod-stage1-20261118/packed.json) · [휠 재현 스크립트](../../packages/javascript/artifacts/benchmark/lod-stage1-20261118/probe.mjs)

기본 장면의 첫 확대에서 WebGL2 버퍼 생성 호출은 7,260 → 25회, `bufferSubData`는 3,625 → 264회였다. 첫 표시 후 인스턴스 버퍼 확보량은 5,616,640 → 4,430,080바이트였다. WebGL2에서 센 텍스처 업로드 명령은 같은 문구 전후 1회, 521종 전후 521회였다. 실제 맵의 904×465 캔버스를 비교한 네 조합(백엔드 2개 × 문구 조건 2개) 모두 전체 픽셀 차이가 0이었고 같은 위치에서 패널 `9ASmoMlsZAsAzIS.0.66`이 선택됐다. 별도 합성 장면으로 반투명 겹침, 회전·클리핑, 과반과 예외 문구 전환, 숨김 해제와 첫 재노출도 확인했다. [문구 1종 픽셀·GPU 호출](../../packages/javascript/artifacts/benchmark/lod-stage1-20261118/packed-pixels.json) · [문구 521종](../../packages/javascript/artifacts/benchmark/lod-stage1-20261118/packed-varying-pixels.json) · [WebGL2 브라우저 검증](../../packages/javascript/artifacts/benchmark/lod-stage1-20261118/packed-webgl2/browser-result.json) · [WebGPU 브라우저 검증](../../packages/javascript/artifacts/benchmark/lod-stage1-20261118/packed-webgpu/browser-result.json)

기본 문구 첫 확대는 같은 소스와 입력으로 백엔드별 3쌍씩 재시험했다. 최초 측정을 합친 백엔드별 6쌍, 총 12쌍 모두에서 CPU와 다음 rAF 간격이 줄었다. 전체 첫 진입 중앙값을 ms 단위로 반올림하면 WebGL2는 CPU 297 → 36ms, 다음 rAF 292 → 25ms였고, WebGPU는 각각 540 → 34ms, 533 → 33ms였다. 변경 후 가장 느린 첫 확대의 CPU는 WebGL2 149ms, WebGPU 94ms였다. [기본 문구 재시험 12개 페이지](../../packages/javascript/artifacts/benchmark/lod-stage1-20261118/packed-shared-retry.json)

WebGL2의 521종 첫 진입은 후보를 먼저 실행하는 순서로 3쌍을 추가했다. 페이지 중앙값은 577.1 → 489.0ms였지만, 개별 쌍에서는 3쌍 중 2쌍이 느려졌다. 최초 비교와 합쳐 7쌍 중 5쌍이 느렸고 모든 실행의 draw와 텍스처 수가 같았다. 521종에서는 확대 지연 개선을 확인하지 못했다. [추가 6개 페이지](../../packages/javascript/artifacts/benchmark/lod-stage1-20261118/packed-varying-retry.json)

18,672패널에 300ms 간격으로 막대와 문구를 갱신하는 기존 시험도 같은 실행표로 전후 비교했다. 모든 실행에서 72,844건을 전달했다. 통과 조건은 프레임 콜백 p95 20ms 이하, 예정 입력부터 첫 가시 제출까지 p95 300ms 이하, 가시 미완료율 1% 이하 및 종료 시 값 일치다.

| ×2 혼합 갱신 | 변경 전 통과/실행 | 변경 후 통과/실행 | 관찰 |
| --- | ---: | ---: | --- |
| WebGL2 | 0/3 | 1/3 | 첫 비교는 양쪽 모두 2초 대기 후에도 표시 값 불일치가 남았다. 실행 순서를 바꾼 재시험에서는 네 번 모두 최종 값이 일치했다. 재시험 프레임 p95는 변경 전 33.3–50.0ms, 변경 후 16.8–33.3ms였다. |
| WebGPU | 0/2 | 0/2 | 네 번 모두 프레임 p95가 33.4ms였다. 변경 전 한 번은 최종 값 1,885개가 달랐고 변경 후 두 번은 모두 일치했다. |

×2 혼합 갱신은 기준선도 예산을 재현하지 못했으므로 전체 부하에 대한 채택 판정을 보류한다. [갱신 시험 기준선](../../packages/javascript/artifacts/benchmark/lod-stage1-20261118/cli-baseline/) · [구현본](../../packages/javascript/artifacts/benchmark/lod-stage1-20261118/cli-candidate/) · [실행표](https://github.com/Conalog/patch-map/blob/5e79697f820f6b6a3a42a425d48ff91a6bcb4cbc/packages/javascript/tools/benchmark-protocol.json)

## 11월 18일 리뷰 수정과 검증

- 활성 뷰어 하나를 두고 뷰어 20개를 만들어 해제한 뒤 핸들과 캔버스를 보관했다. 강제 WebGL2, WebGPU, WebGPU 미제공 시 자동 WebGL2에서 활성 뷰어의 갱신 픽셀과 클릭 ID `A`가 유지됐다. 해제한 WebGL2 컨텍스트는 lost, WebGPU 장치는 destroyed였고, 검사한 캔버스의 이벤트 리스너는 0개였다. 초기화 도중 실패·취소와 진단용 코어에서 시작한 해제도 확인했다.
- 카메라 이동, 객체 이동, 두 변경의 조합, 숨김 복귀, 가시 상태의 이동, LOD 복귀, 레이블의 확대·축소·삭제 등 9개 경우에서 첫 프레임과 보간 순서를 확인했다. 화면 밖 레이블이 마지막 텍스처 참조를 놓고, 정지 상태의 같은 객체 문구를 1,000회 바꿔도 추가 프레임 0개와 최신 진단 1건만 남는 것을 확인했다.
- 실행 구조 조회는 코어가 수락한 현재 배치를 읽는다. 독립 구조 조회는 생성 당시 상태를 보존한다. 재진입 변경 통지 순서, 임시 가시성 복원, 서비스 원본 보존을 포함해 실제 기준 도면 원본을 사용한 Node 테스트 25개가 통과했다. 브라우저 결과는 [WebGL2](../../packages/javascript/artifacts/review-fixes-20261118/webgl2/browser-result.json), [WebGPU](../../packages/javascript/artifacts/review-fixes-20261118/webgpu/browser-result.json), [자동 대체](../../packages/javascript/artifacts/review-fixes-20261118/auto-no-webgpu/browser-result.json)에 있다.

Apple M2와 Chrome 157.0.8103.79에서 변경 전 `d1849841d`와 수정본을 각각 같은 혼합 부하로 2회씩 측정했다. 같은 실행표·장면·seed, 18,672패널, 1280×800/DPR 1, 300ms 간격 부분 갱신과 15번째 입력의 전수 갱신, 동일 카메라 경로다. 표는 각 독립 실행의 p95 범위(ms)다. CPU 프레임은 각 프레임의 준비 시작부터 그리기 제출 반환까지 합산한 뒤 p95를 구했다.

| 경로 | rAF 간격 | CPU 프레임 | CPU 준비 | 그리기 제출 호출 | 예정 입력→첫 가시 효과 제출 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [WebGL2 수정 전](../../packages/javascript/artifacts/benchmark/2026-11-18T02-45-39.600Z.json) | 16.8 | 10.5–10.8 | 5.1 | 6.2–6.3 | 108.4–112.2 |
| [WebGL2 수정 후](../../packages/javascript/artifacts/benchmark/2026-11-18T03-00-16.424Z.json) | 16.7–16.8 | 10.9–12.1 | 5.2–5.5 | 6.1–7.2 | 100.7–120.8 |
| [WebGPU 수정 전](../../packages/javascript/artifacts/benchmark/2026-11-18T02-46-17.096Z.json) | 16.8 | 12.5–13.1 | 5.1–5.2 | 7.5–7.7 | 105.9–107.1 |
| [WebGPU 수정 후](../../packages/javascript/artifacts/benchmark/2026-11-18T03-00-55.284Z.json) | 16.8 | 12.4–12.8 | 5.3 | 7.3–7.6 | 101.3–105.5 |

8회 모두 기존 예산을 통과했다. 회당 전달 72,844건, 첫 효과 전 대체 0건, 종료 시 최종 값 불일치 0건이었다. 카메라 체크포인트·대표 픽셀·선택 ID도 일치했다. 수정 후 최대 rAF 간격은 WebGL2 100.0ms, WebGPU 166.7ms였다. 반복당 9초, 경로별 2회이므로 CPU 차이의 원인이나 장시간 지연 분포는 미확정이다. 매 입력의 최종 보간 도달 시각, GPU 실행 시간, 실제 화면 표시 시간은 미측정이다. 200ms 연속 전수 갱신에서 어느 정도의 중간값 대체를 허용할지는 제품에서 결정한다.

## 단계별 실행 근거

| 단계 | 실행 결과 |
| --- | --- |
| 0. 현행 기준선 | Node 22.23.4 코어 7개와 Chrome 157 WebGL2 브라우저 검증을 재현했다. `packages/javascript/artifacts/baseline/`에 원본 화면, 픽셀, 입력 해시, 워크트리 식별 정보를 보존했다. |
| 1. 구조 분리 | 코어와 구조 테스트 10개를 통과했다. Three import를 강제로 막은 패키지 `/core`에서 구조를 조회했고, Chrome 픽셀과 선택을 기준선과 대조했다. |
| 2. 프레임 제출 | 숨김 전후 같은 좌표의 실제 클릭이 B→A로 바뀌었고 픽셀도 해당 객체를 반영했다. 관계 끝점 이동, CSS 크기 변경, LOD/보간, 늦은 자산 콜백과 반복 해제를 검증했다. |
| 3. 실제 맵 연결 | 원본의 격자 40개, 일반 객체 29개, 관계 389개, 패널 9,336개, 링크 8,947개를 순서대로 대조했다. 대표 12셀과 11링크, 실제 아이콘과 클릭 ID를 WebGL2에서 확인했다. `packages/javascript/artifacts/kuchinashi/`에 원본 해시·아이콘 해시·앱 기본 팔레트와 검증 결과가 있다. 조직별 팔레트 정책은 별도 입력이다. |
| 4. WebGL2 비교 | 키별 변경 범위, 순서 보존 인스턴싱, 레이블 화면 경계·텍스처 공유, 부분 버퍼 갱신과 GPU 막대 보간을 적용했다. 원본·×2의 막대/혼합/전체 가시·200ms 전수 조건은 각 2회 통과했다. ×2 텍스트 단독의 초기 제출 p95 549.6–570.2ms를 보완해 원본·×2 텍스트 단독을 모두 통과했고, 영향을 받는 ×2 혼합도 재확인했다. 기준 실행과 보완 이후 결과는 `artifacts/benchmark/2026-11-16T10-38-17.068Z.json`, `10-42-23.808Z`, `10-43-06.730Z`, `10-43-42.693Z`에 있다. |
| 5. 공통 렌더 경로 | 실제 WebGPU, 강제 WebGL2, WebGPU 미제공 시 자동 대체의 브라우저 검증을 통과했다. 합성 픽셀과 선택 ID가 일치했다. 양쪽 시작 실패, 초기화 중 해제, 장치 손실과 비동기 오류 시 정리를 확인했다. 최종 소스로 백엔드별 16회 시험을 통과했다. |

## 최종 부하 결과

Apple M2, Chrome 157 헤드리스에서 원본 9,336패널과 두 복사본 18,672패널을 사용했다. 각 크기의 막대·텍스트·혼합·전체 가시 전수 갱신을 각 2회 실행했다. 장면, 실행표와 런타임 소스 해시를 두 보고서에서 확인했다.

| 백엔드 | 전체 프레임 콜백 p95 | 전체 가시 변경 제출 p95 | 18,672패널을 200ms마다 전수 갱신한 제출 p95 |
| --- | ---: | ---: | ---: |
| WebGL2 | 16.7–16.8ms | 66.2–206.2ms | 204.5–206.2ms |
| WebGPU | 16.7–16.8ms | 49.8–211.6ms | 205.0–206.8ms |

입력 누락, 가시 미완료와 최종 값 불일치는 모두 0건이었다. 같은 카메라에서 가시 패널·막대·텍스트 수, 픽셀과 실제 클릭 ID를 대조했다. 별도 브라우저 확인에서 원본 링크 8,947개와 ×2 링크 17,894개의 제출 좌표와 순서를 원본 끝점과 대조했고, 각 카메라에서 화면과 겹치는 링크 경계 수가 백엔드 간 일치했다.

로컬 결과는 [WebGL2](../../packages/javascript/artifacts/benchmark/2026-11-16T10-53-34.533Z.json), [WebGPU](../../packages/javascript/artifacts/benchmark/2026-11-16T10-56-53.174Z.json), [링크 대조](../../packages/javascript/artifacts/benchmark/relation-checkpoints.json) 및 `packages/javascript/artifacts/backend/`에 있다. 19개 Node 집중 테스트도 최종 소스에서 통과했다. 시간 계측은 그리기 제출 반환까지다. 당시 후속이었던 저장 JSON은 D36에서 확정했다. 공개 SDK와 배포 자격은 후속이다.

## 이전 구현 단계에서 확인한 상태

- 기준 release/1.0 `3ec7687feb00c9dafb0437683fdcd4c721e85d33`, 준비 커밋 `c9f0a65c1`.
- 이번 구현 착수 전 README와 Git 상태에서 기존 JS 구현 제거 및 새 렌더러 미구현 상태를 확인했다. 현재 작은 슬라이스 상태는 아래를 따른다. Flutter/shared 보존과 JSON fixture 한 개 예외는 README에 명시돼 있다.
- 기존 통합 문서·CI·릴리스는 alpha의 역사적 계약이다. 새 라이브러리 완료 검증으로 그대로 사용하지 않는다.

## 실험에서 얻은 근거와 한계

최신 제품 경로 보고서 `next/PRODUCT-PATH-COMPARISON.ko.md`를 직접 읽었다.

- Direct/Three ×1/×2 ×bar/text/mixed ×두 backend ×n=2, 48회 비교. 보고서는 모두 사전 정확성·작업량·성능 예산 통과로 기록한다.
- CPU frame/callback의 차이는 실용 기준보다 작고 갱신 지연 우열은 조건별로 반전한다. Three 추천은 종합 속도 우승이 아니라 SDK 유지보수 부담을 낮추는 기본안이다. Direct는 직접 GPU backend를 소유할 경우 대안으로 남았다.
- API validation→revision 병합→publish→rAF→render의 최소 경로, ID 갱신·z·선택·소규모 grid 이동/회전·연결선·LOD·WebGL2 시작을 실험했다.
- 새 일반 공개 API나 alpha 전체 스키마 구현이 아니다. 큰 grid-parent z 변경, 큰 실제 z batch 성능, 실제 asset 전체, 모든 패널 text 동시 표시, 장시간/다중맵/전체 서비스 위젯은 미검증이다.
- 실험 기준 Apple M2, 1280×800/DPR1, Three 0.187.0. 다른 기기나 새 구현 성능을 자동 보장하지 않는다.
- 18,672패널 mixed의 CPU frame p95 중앙값은 Three GL2 13.25ms/GPU 13.10ms였지만 callback tail/50ms 초과 gap이 남았다. 프레임 무끊김 또는 실제 화면 표시시간을 뜻하지 않는다.
- 3회 생성/해제 controlled-GC는 장기 누수 부재 증명이 아니다. 완성 라이브러리 수명 관리 검증은 필요하다.
- 낮은 bar radius 문제는 lab에서 1-quad analytic 방식으로 보완됐다. nine-slice와 기존 결과는 보존되어 있다. 새 라이브러리에 대한 구현 확정·재현 검증은 별도다.

### 읽어야 할 lab 원자료 안내

위 lab 폴더의 다음 문서를 필요할 때 읽는다. 폴더가 별도이므로 이 문서가 lab 산출물 전체를 저장소 안에 복제했다는 뜻은 아니다.

- `BASELINE-2026-11-13.ko.md`, `CONTRACT.ko.md`: 비교 목적과 조건.
- `THREE-INSTANCING.ko.md`: native instancing 개선 전후. 성능/메모리 해석 제한 포함.
- `RADIUS-ANALYTIC.ko.md`: 낮은 bar 형태와 analytic 경계.
- `FULL-VISIBLE-200MS.ko.md`: 모두 가시, 전체 랜덤 높이, 200ms 별도 부하.
- `ALPHA-VIEWER.ko.md`: 수정 없는 공식 alpha.12 비교 범위와 제약.
- `PRODUCT-PATH-COMPARISON.ko.md`: 최신 Direct/Three 제품 경로 비교 및 근거 파일 링크.
- `fixtures/kuchinashi-original.json`, `fixtures/validation.json`: 사용자 원본/검증. 신규 스키마 명세가 아니라 기존 데이터 근거.

## 이미 결정했으므로 다시 묻지 말 것

1. Three.js 기반 제품 라이브러리 단계로 이동, 우선 뷰어.
2. 비즈니스 로직 및 조회/인증/저장은 서비스.
3. 새 스키마 + alpha 변환 경계.
4. 구조(배치 포함)와 표현의 2분리, 표현에서 구조를 참조.
5. 서비스가 기본 요소를 조합, 공통 조합 재사용 + 객체 예외.
6. 논리 객체 ID 기준 선택/상태 갱신.
7. 개별/격자 배치, 기존 위치 기반 ID 유지. 직사각형 격자는 `rows`·`columns`와 선택적 `emptyCells` 또는 `filledCells`로 작성한다. 빈칸에는 객체가 없고 숨긴 셀은 객체와 ID를 유지한다.
8. 선택 기본 공간 영역 + 필요한 표현 hit, 겹침은 최상단 객체.
9. 변경분/프레임 분할/최신 우선/선택적 애니메이션.
10. 코어/렌더러 역할 분리, 첫 버전 패키지 하나.
11. 코어가 실행 상태를 관리하고 ID 변경을 받아 렌더러 파생 데이터에 반영, 선택 이벤트는 서비스로 전달.
12. 사각형·크기 변화·다중행 텍스트·이미지 아이콘·선분·조합 순서·선택 강조를 첫 버전 표현 능력 기준으로 채택.
13. 값·배치·공통 정의·카메라 변경의 영향 범위를 추적해 필요한 처리를 하며 매 변경의 전체 재구성을 지양.
14. 표현 배열 뒤가 위, 객체 겹침 단위·격자 내외 순서 구분, 숨김의 화면 선택 제외/순서 유지. 첫 버전 숫자 order/zIndex는 보류.

## 남은 설계: 상태를 구분한다

### 상위 설계에 영향을 주어 구현 전 구체화할 일

- 두 데이터 영역→코어 실행 상태→렌더러 파생 데이터의 큰 흐름은 D23으로 확정됐다. 구체적 자원 수명·복사·변경 전달 설계는 남았으며 영구 저장 주체나 실행 상태 소유를 다시 선택하게 하지 않는다.
- D36에 따라 현재 저장 가능한 표현과 구조 bounds가 정해졌다. 추가 공간형상과 공개 SDK 타입은 후속이다.
- 변경 영향 범위 처리 원칙은 D25로 승인됐다. 구체 무효화·인덱스·캐시·GPU 업로드 전략은 구현 설계에서 검증하며 영구 스키마와 렌더 내부 버퍼를 구별한다.

### 구현하며 상세화할 일

공개 SDK·편집 트랜잭션 서명, 세부 오류, 패키지 빌드와 릴리스, 렌더 버퍼·자원 수명·추가 계측. 연결 포트·앵커와 다중 선분 식별, 자산 교체·실패·재시도, 추가 폰트와 독립적인 최대 줄 수 지정은 실제 서비스 요구에 맞춰 검토한다. 고정 글자 크기와 범위 맞춤, 단어 단위 줄바꿈과 넘침 처리는 [저장 스키마](STORAGE-V1.md#두-뷰의-표현)에 반영했다. 저장 필드, 요소 ID 병합과 두 뷰의 표현 순서는 D36을 따르고, 저장된 overrides는 D81을 따른다.

### 명시 보류

편집기 전체, 격자 행열 삽입 정책, Undo/Redo, Flutter 이식, 다중 패키지 배포, alpha 양방향 무손실 변환, GPU loss 무중단 복구, 모든 브라우저/기기 완전 보장. 지도 SDK 연동은 이전 장기 맥락에 있으나 이번 첫 Three 뷰어 세로 구현의 즉시 필수라고 새로 확정하지 않는다.

## 진행 원칙 (이전 설계 단계에서 유지할 사항)

D29까지 반영했다. 구체 데이터 계약 초안을 작성했고 D29 순서 결정을 반영했다. 초안의 경계 사례 검토와 최소 구현 구조 구체화는 이후 작은 뷰어로 이어졌다. 현재 다음 작업은 상단을 따른다. 상위 원칙 질문을 계속 늘리지 않고 회전·빈자리·숨김 등 경계 사례로 초안을 검토한다. 격자 지원 여부·위치 기반 ID 유지·그룹 이동을 다시 선택하게 하지 않는다. 빈자리와 숨김의 의미는 D27, 직사각형 격자의 점유 입력은 D33으로 확정했다. 셀 배치 예외는 미결이다. 행열 삽입/ID 변경 기능은 이번 범위로 끌어오지 않는다. 변경 영향 처리 원칙도 재질문하지 않는다. 기본 요소 조합 여부나 실행 상태 소유는 다시 묻지 않는다. 그 초안이 기존 결정만으로 성립하면 승인 질문을 늘리지 않는다. 구조를 뒤집는 진짜 미결 또는 사용자 취향/업무 판단이 필요한 항목만 하나씩 질문한다.

각 질문 전에 SPEC/DECISIONS/이 문서를 읽고 중복 여부와 단계 적합성을 점검한다. 질문은 STATUS에 '제안/대기'로 기록하고, 답변 후 SPEC과 근거를 갱신한다. 문서에는 제안을 확정처럼 쓰지 않는다. 원래 목적은 실제로 사용할 빠른 라이브러리이지 끝없는 사전 설계나 벤치 확대가 아니다.

## 추가 참고 (미승인·미실행 검증 후보)

검증 후보에는 환산값과 실측값 표시, 화면용 임시 연결, 0과 결측의 구분, 선택 이벤트와 외부 그래프·표 연동이 있다. 계산과 데이터의 출처 판단은 서비스가 담당한다.


## 실제 원본 대조 한계 (2026-11-16)

기준 도면 원본 fixture는 격자 40개 모두 contentOrientation=upright이고 배치 angle 69개가 모두 0이었다. 9,336개 셀은 모두 활성 값 1, 격자별 행 길이는 규칙적이었다. 따라서 이 원본만으로 회전/upright, 빈자리/숨김, 불규칙 격자를 검증했다고 할 수 없다. 관계 389개는 ID와 여러 links를 가진다. ESS 사례는 이 원본이 아니라 기존 서비스 코드가 근거다.

D36 이전 데이터 계약 초안은 v1 계약으로 대체됐다. 미결인 확장 요구는 위의 남은 설계에 기록한다.

## D29 당시의 검증 계획

초안은 중복 숫자 order를 제거하고 표현의 공통 scene 목록과 격자 children 예시로 정정했다. 필드명은 제안이다. alpha zIndex 사용은 실제 맵 전체에서 미확인하므로 변환 전 조사하며, Three 불투명/투명 정렬·반투명 겹침·최상위 선택의 정합성은 실제 구현에서 검증한다. 기존 실험의 제한된 gate를 전체 제품 보장으로 확대하지 않는다.

## 이력: 최소 구현 착수 (2026-11-16)

[최소 구현 구조와 변경 흐름](IMPLEMENTATION-PLAN.md)을 작성했다. 같은 워크트리에서 작은 뷰어 경로 구현·검증에 착수하며, 완료나 성능 통과는 아직 선언하지 않는다. 코드 결과와 실제 테스트 근거는 별도로 기록한다. Flutter/shared와 lab을 보존하고 커밋·푸시하지 않는다.

## 작은 뷰어 경로 1차 확인 (2026-11-16)

- `packages/javascript`에 private `0.0.0-local` 코어/Three WebGL2 슬라이스를 작성했다. [실행법·로컬 계약·미지원](../../packages/javascript/docs/README.md)을 따른다. JSON 초안과 API는 공개 확정이 아니다.
- 합성 fixture의 격자/빈칸/숨김, 인버터·ESS·관계·장식선 표시, ID별 입력 갱신, 0/명시 제거/결측 문구, pan/zoom/선택, resize/dispose 경로가 있다. 실제 운영 데이터 연결이나 대형 맵 성능 검증은 하지 않았다.
- Node 22 core 집중 테스트 7개 통과를 독립 재실행했다. 입력 전체 묶음 검증/ID 불변/개별 상태/배치 변경 관계 영향/배열 순서/숨김/해제 등을 검사한다.
- Chrome 157 headless WebGL2 자동 브라우저 테스트 결과를 확인했다. 클릭·드래그·휠, 실제 0/결측·숨김 전환, 선택, dispose 이후 프레임 중지, pageErrors=[]를 기록했다. 반투명 빨강→파랑 픽셀 [128,0,127,255]와 최상단 B, fill #377ad6 픽셀 [55,122,214,255]를 확인했다.
- `packages/javascript/artifacts/browser-result.json` 및 `small-viewer.png`가 로컬 근거다(artifacts는 Git 제외). 실제 screenshot을 독립 확인했다. 초기 backface culling과 custom shader 색공간 오류를 발견·수정한 후 결과이며, geometry 값만으로 표시 성공을 판단하지 않았다.
- **성능 제품 구현 완료가 아니다.** 현재 요소별 mesh/material·레이블별 texture, hit 선형 탐색이다. WebGPU, instancing, 공유 atlas, 가시영역 culling, GPU dirty range, 프레임 분할, upright, alpha 변환, 전체 표현/공통정의 변경은 미지원이다. 객체 dirty 갱신도 그 객체 요소를 해석하며 완성된 입력 의존성 컴파일러는 아니다.
- 다음은 이 경로의 실제 요구/표현 정확성을 유지하면서 공유 표현→파생 렌더 데이터와 배칭·부분 갱신 구조를 구현하고, 같은 경로에 실제 맵을 넣어 측정하는 일이다. 기존 lab 후보 전체 비교를 반복하지 않는다.
- Flutter/shared/verification 및 보존 fixture는 수정하지 않았고 커밋·푸시하지 않았다. 기존 root release/통합 CI는 여전히 새 SDK의 검증으로 사용할 수 없다.

## 안내/근거 정리 확인 (2026-11-16)

- 서버/브라우저 테스트 기본4319 통일. 테스트는 로컬 서버의 실제 package 경로가 현재 테스트의 경로와 같은지 먼저 검사한다. 잘못된 워크트리 응답에 대한 거부 테스트 통과.
- Node22 집중 테스트7개 및 Chrome157 WebGL2 테스트를 재실행해 통과했다. 새 대형 벤치나 성능 제품 완료 검증은 하지 않았다. 렌더러/코어 구현은 변경하지 않았다.
- 현재 서버를 정리 검증용으로 실행했지만 지속 실행을 보장하지 않는다. 실행 방법은 패키지README를 따른다.

## 이전 객체 리뷰에서 남은 확인 사항

객체 변경 리뷰 `ae4ec46e6`(검토 코드 `50868a0e4`)와 읽기 리뷰 `dc9224d97`(검토 코드 `21c4ad95f`)의 API 제안은 후속 객체 갱신 계약과 D37로 대체해 제거했다. 구독 격리·반복 입력 병합·복합 변경 원자성은 현재 집중 테스트가 다루므로 중복 과제로 두지 않는다. 다음은 과거 코드에서 관측했고 이번 문서 정리에서 현재 재현 여부를 확인하지 않은 사항이다.

- 불리언 표시 바인딩은 첫 입력 전·`null` 삭제 뒤 경고 요소를 표시했다. 초기값 없는 숨김 선언이 필요하면 기본값·자료형 정책을 v1 호환성과 함께 검토한다.
