# Three.js 뷰어 구현 책임과 변경 흐름

2026-11-21. 현재 v1 전용 뷰어의 소유권과 검증 경로다. 제품 요구는 [합의 명세](SPEC.md), 저장 형식은 [v1 계약](STORAGE-V1.md), 완료 상태·실행 증거는 [진행 상태](STATUS.md), 실제 API는 [패키지 문서](../../packages/javascript/docs/README.md)를 따른다. 이전 PoC 구현 단계와 제거된 API는 Git 이력에 남아 있다.

서비스는 `viewer.objects.update(id, patch)` 또는 `updateMany`로 요소 속성·표시·배치·크기를 함께 변경한다. `elements: {add, update, remove, move}`로 객체별 요소 목록과 그리기 순서를 갱신한다. 코어는 한 묶음을 전부 검증한 뒤 한 번 수락한다. 표현 정의 전체 교체, 객체 간 그리기 순서 교체, 격자 이동·편집과 영구 저장 API는 후속 범위다.

## 1. 구조 분석과 뷰어 초기화

| 경계 | 입력과 소유권 | 결과 |
| --- | --- | --- |
| 구조 해석 | `src/structure.mjs`에서 v1 객체·격자·결선·계층과 객체→결선 역참조를 한 번 구성한다. 좌표·크기·회전·ID·끝점의 유효성을 검사한다. | 구조 내 ID는 문자열이며 서로 유일하다. 빈 셀은 레코드가 없고 표현에서 숨긴 셀은 구조에 남는다. 관계의 ID와 끝점 배열 순서를 보존한다. |
| 구조 단독 사용 | 패키지 `/headless`의 `createStructure(document)`가 같은 해석을 호출한다. | `get(id)`로 구조를 읽고 `cellsOf`, `connectionsOf`, `serialMembersOf`, `parentOf`, `childrenOf`로 관계를 조회한다. 없는 ID는 종류별 조회에서 `undefined`, 관계 ID 조회에서 빈 배열을 반환한다. 반환 레코드·배열은 내부 자료를 변경할 수 없다. |
| 뷰어 초기화 | 내부 함수 `createDocumentCore(document, view)`가 같은 구조 해석 결과를 실행 상태로 소유한다. 표현만 별도로 검증해 구조 ID와 연결한다. `createViewer`는 이 코어로 시작한다. | 구조 해석과 표현 바인딩이 완료된 뒤 캔버스와 렌더 자원을 생성한다. 한 뷰어 안에 분석용 구조 복제본을 별도로 만들지 않는다. |
| 렌더와 선택 | `src/three-viewer.mjs`는 코어 변경을 구독하고 실제 표시 자원·보간값과 선택에 필요한 표시 경계만 보관한다. | 우선 순위는 코어의 표현 배열에서 한 번 만든다. 뷰어가 같은 순위를 이용해 그리고 선택한다. 서비스는 조회·업무 계산·영구 저장을 담당한다. |

- 구조 표는 정규화한 레코드를 소유한다. 중첩된 격자 셀·관계 끝점도 호출자와 분리한다. 기존 객체/격자 좌상단, 로컬 양의 y 아래, 각도 도 단위 및 회전 행렬을 유지한다.
- `stored-appearance.mjs`와 `tree-view.mjs`가 뷰별 표현을 투영하고 코어가 바인딩을 소유한다. 저장된 `definition`은 문자열 참조만 받고 인라인 객체·장식은 `elements`를 직접 받는다. 상속·예외를 초기화 때 해석한 뒤 동일한 내부 표현으로 정규화하며 실행 중 갱신 경로는 유지한다. 표현 정의는 정의마다 한 번 검증한다. 바인딩은 해당 정의와 예외를 참조한다. 예외는 기존 요소 ID에 따라 필요한 중첩 필드를 병합하고, 바뀐 요소의 자산 및 지원 속성을 검증한다. 예외가 없는 요소 자료는 공유하고 객체별 목표값은 따로 둔다.
- 같은 기준 정의와 같은 overrides는 초기화 때 해석 결과를 공유한다. 키 순서가 달라도 같게 처리하며 캐시는 해당 초기화에만 속한다. 실행 중 수정은 객체별로 분리하고 null 복원은 각 객체의 작성값을 따른다.
- 배치도 scene의 중복 참조와 구조 ID 충돌은 거부한다. 좌표 선의 점은 구조 표가 소유하며 배치도에서 `ref`로 선 스타일을 연결한다. 결선 하나의 여러 링크는 순서대로 그린다. 트리에서는 같은 논리 ID가 여러 곳에 나타날 수 있고, `tree-view.mjs`가 화면 노드와 논리 ID의 대응을 관리한다. 구조 조회와 선택 이벤트는 원래 논리 ID를 유지한다. 표현 없는 구조 객체도 분석할 수 있다.
- `/headless`는 Node에서 Three.js·뷰 상태·표현 모듈을 로드하지 않고, 입력에 `appearance`가 있어도 구조 필드만 읽는다. 뷰어는 루트 진입점에서 제공한다.

## 2. 변경 수락과 같은 프레임의 표시·선택

### 입력 묶음과 표시 목표

1. 코어는 목록의 ID와 각 입력을 먼저 전부 검증한다. 잘못된 항목이 하나라도 있으면 코어 값·리비전·변경 통지가 모두 그대로다. 유효한 묶음은 한 리비전으로 반영한다. 같은 묶음에 ID가 반복되면 목록 순서대로 키를 병합한다. 여러 호출은 코어가 수락한 순서를 따른다.
2. 요소 ID별 중첩 속성은 부분 병합한다. 누락은 유지, `null`은 도면 기본값 복원, 숫자 0과 false는 실제 값이다. 바인딩 없이 `elements` 패치를 받으며 요소 종류·ID·순서는 고정이다.
   최초 수락 때 전체 정의를 검증하고, 실행 중에는 이미 검증한 불변 하위 자료를 공유하며 변경된 필드만 재검증한다. 프레임과 글꼴 맞춤처럼 서로 의존하는 제약은 함께 확인한다. 병합 결과의 참조가 같으면 변경이 없으며, 같은 묶음에서 반복 수정한 요소가 원래 값으로 돌아가는 경우에만 전체 값 동등성을 확인한다.
3. 정규화된 목표값은 코어 한 곳에서 유지한다. 뷰어는 변경 통지에서 ID와 영향을 모으고 프레임에서 해당 객체의 최신 목표를 읽는다. 같은 프레임 전에 막대 높이와 텍스트가 여러 번 바뀌면 요소별 최신 목표를 함께 적용한다. 그릴 값이 같으면 프레임 작업을 추가하지 않는다.
4. 보간이 켜져 있으면 숫자 목표가 바뀔 때 마지막으로 그린 표시값에서 새 목표로 시작한다. 숫자 삭제와 비수치 값은 적용 대상 프레임에 즉시 적용한다. 문구만 바뀐 경우 진행 중인 막대 보간을 재시작하지 않는다. 숨김·LOD 중에도 코어는 최신 입력을 수락한다. 숨겼던 객체나 LOD로 가린 텍스트가 다시 보이는 첫 프레임에는 그동안 가렸던 요소의 최신 목표값을 즉시 표시한다.

### 프레임 발행과 입력

뷰어의 기존 단일 rAF를 발행 지점으로 쓴다. 변경 통지, 리사이즈 관찰, 휠·드래그는 예정 변경만 기록한다. 프로젝션과 `renderer.setSize`를 입력 핸들러나 resize 콜백에서 직접 적용하면 아직 발행하지 않은 화면을 선택이 참조하거나 이전 캔버스가 먼저 지워질 수 있다.

| 시점 | 수행하는 일 |
| --- | --- |
| 프레임 시작 | 예정 카메라·논리 뷰포트를 적용한다. 변경된 객체의 배치·가시성·선택 경계와 그 배치를 참조하는 관계선 끝점을 같은 프레임에서 갱신한다. 표시값과 보간도 이번 프레임 몫을 함께 계산한다. |
| 그리기 성공 | 그리기 호출이 성공하면 해당 프레임의 카메라·논리 뷰포트·객체 경계·가시성·순위를 발행한다. 이 기준은 SDK 그리기 제출까지이며 OS 합성 시각은 별도다. |
| 포인터 `up` | 드래그가 아니면 현재 캔버스 CSS 사각형 안의 좌표를 마지막 발행 프레임의 논리 뷰포트로 비례 환산한 뒤, 그 프레임의 이동·배율·회전을 역적용한다. 크기가 0이거나 첫 성공 프레임 전·해제 이후에는 입력을 처리하지 않는다. 유효한 포인터는 발행된 표시 순위·경계와 활성 선택 모드로 판정한다. 모드·이벤트 계약은 패키지 문서의 선택 API를 따른다. |
| 실패·해제 | 그리기 실패 뒤에는 발행 상태를 무효화하고 입력을 닫은 뒤 해제한다. 첫 프레임 실패는 초기화 실패로 처리한다. 해제 중·이후의 포인터나 자산 콜백은 상태를 발행하지 않는다. |

- B가 A를 겹쳐 그린 상태에서 B 숨김을 수락하면 다음 프레임 전 클릭은 B를, 그 프레임 성공 후 동일 위치 클릭은 A를 선택한다. B 배치·크기 변경, 뷰포트 크기, 카메라 이동·회전도 같은 규칙을 적용한다. 숨김 때문에 기존 선택 ID를 해제하는 이벤트는 발행하지 않으며 표시 중인 선택 객체에만 강조를 그린다.
- 테스트·진단용 `core.hit`는 코어 최신 상태를 보는 기존 동작을 유지한다. 뷰어 포인터와 그리기는 렌더 자원 옆에 저장한 프레임 상태를 사용한다. 선택 판정과 확장 hit의 기하는 기존 `element-geometry.mjs`, `selection-picking.mjs`, `selection-region.mjs`를 사용한다. 선·장식은 선택 대상이 아니다.
- CSS 크기가 화면 제출 전에 바뀌어 기존 캔버스가 늘어난 경우 현재 CSS 사각형에서 이전 논리 뷰포트로 먼저 환산한다. DPR은 렌더 해상도에만 사용한다.
- JS 메인 스레드의 같은 프레임 작업에서 변경 레코드와 카메라만 적용하고, 성공 뒤 발행 번호를 바꾼다. 프레임마다 전체 맵 복사본을 만들 필요가 없다. 공식 브라우저 선택 경로는 이 번호에 해당하는 표시 레코드만 읽는다.

## 3. 변경 소유자와 집중 검증

경로와 명령은 `packages/javascript/` 기준이다. Node 22에서 `npm ci --ignore-scripts`로 준비한다. 브라우저 검증은 `npm run serve`로 띄운 같은 워크트리 서버를 사용한다.

| 경계 | 소유 소스 | 집중 검증 |
| --- | --- | --- |
| v1 구조, ID, 격자 점유, 결선·계층 | `src/structure.mjs` | `node --test tests/storage-structure.test.mjs` |
| 저장 표현, 두 뷰, 기하와 입력 수락 | `src/stored-appearance.mjs`, `src/tree-view.mjs`, `src/core.mjs`, `src/geometry-reader.mjs` | `node --test tests/core.test.mjs tests/stored-views.test.mjs tests/schema-geometry.test.mjs tests/object-updates.test.mjs` |
| 카메라와 대상 맞춤 | `src/viewport.mjs`, `src/camera-geometry.mjs`, `src/view-bounds.mjs` | `tests/viewport.test.mjs`, `tests/camera-geometry.test.mjs`, `tests/view-bounds.test.mjs`. 화면 변경 시 `npm run test:browser` |
| 선택, 포인터와 뷰별 강조 | `src/selection-*.mjs`, `src/pointer-observation.mjs`, `src/view-highlight.mjs` | 해당 `tests/*.test.mjs`; 화면 변경 시 `tests/selection-browser.mjs`, `tests/view-highlight-browser.mjs` |
| 프레임 발행·배칭·글리프·이미지 아틀라스·백엔드 수명 | `src/three-viewer.mjs`, `src/rect-batch.mjs`, `src/glyph-atlas.mjs`, `src/image-atlas.mjs`, `src/three-backend.mjs` | `npm run test:browser`; 영향에 따라 `tests/frame-reentry.mjs`, `tests/schema-geometry-browser.mjs`, `tests/ordered-images.mjs` |
| 좌표 선·결선 모서리 | `src/line-stroke.mjs`, `src/three-viewer.mjs`, `src/rect-batch.mjs` | `tests/line-stroke.test.mjs`, `npm run test:browser`의 모서리 픽셀·선 이동·표시 순서 검증 |
| 공개 blueprint → v1 변환 | `src/convert.mjs` (`@conalog/patch-map/convert`), `src/conversion-precision.mjs`, `src/blueprint-label.mjs`, `src/conversion-definitions.mjs`, `src/conversion-assets.mjs` | `node --test tests/convert.test.mjs`와 패키지 소비 위젯 검증 |
| 로컬 배포본의 공개 ESM·타입 | `package.json`, `types/`, `tools/pack-local.mjs` | `npm run test:package`로 별도 소비자에 설치하고 Node·Chrome에서 확인 |
| 기준 도면 기준 fixture 생성 | `tools/kuchinashi.mjs`, `tools/kuchinashi-v1.mjs` | `node --test tests/kuchinashi.test.mjs tests/kuchinashi-v1.test.mjs`와 원본 변환 손실 보고 |

`tests/structure.test.mjs`가 공개 진입점과 구조 단독 조회의 모듈 의존성을 검사한다. 초기화 실패·초기화 중 해제·자동 WebGL2 대체는 브라우저 검증 대상이다. 화면과 hit가 바뀌면 WebGL2와 WebGPU에서 제출 전후 픽셀·포인터를 대조한다. 구체 변경 위험에 맞는 검사만 선택한다.

fixture 생성기는 `tools/`, 브라우저 회귀용 입력은 `tests/fixtures/`에 둔다. Flutter·공용 자산·보존 fixture는 이 뷰어 구현의 변경 범위 밖이다.

## 4. 재현 가능한 성능 비교

비교할 두 실행에 같은 v1 문서, 초기 요소 값과 입력 일정을 적용한다. 입력은 `objects.updateMany`로 전달하며, 카메라 변경은 기존 뷰포트 프레임 경로를 사용한다. 장면을 증설할 때는 복제한 객체의 ID·참조·상대 배치를 일관되게 유지한다. 프레임 시간을 측정할 때는 전체 스냅샷과 픽셀 readback을 끈다. 정확성에 실패하면 대형 측정을 멈추고 수정한다. 아래 표는 Three.js 재구축 당시 성능 비교에 사용한 조건이다. [당시 실행기와 프로토콜](https://github.com/Conalog/patch-map/tree/5e79697f820f6b6a3a42a425d48ff91a6bcb4cbc/packages/javascript/tools)

| 실행표 항목 | 초기 비교 설정과 통과 기준 |
| --- | --- |
| 일반 부하 | 원본 9,336·×2 18,672, 1280×800 CSS/DPR 1, seed 20261113. 막대/텍스트/혼합 각각 300ms마다 활성 셀의 올림 10% 갱신, 15번째 tick에 전수 갱신. 동일 overview→pan→zoom 경로로 실행한다. 텍스트 즉시, 막대 200ms quadratic ease-out. |
| 별도 전수 부하 | 각 규모에서 최소 여백을 남겨 모든 패널을 띄운다. 모든 패널이 화면에 남는 범위에서 이동하며 200ms마다 전수에 독립적으로 생성한 막대 목표값을 전달한다. 목표가 이전 값과 같으면 다음 값으로 바꿔 갱신 분모를 보존한다. 막대 보간 시간은 200ms로 시작하며 입력 간격과 별도 필드로 기록한다. |
| 입력·정확성 | 같은 카메라 체크포인트에서 가시 객체·막대·텍스트·선 개수, 순서와 LOD, 픽셀·선택을 대조한다. 예정 입력 누락 0, 큐를 비운 뒤 ID별 목표값·가시 표현 불일치 0. 레퍼런스와 동일 폰트·자산·입력량으로만 전후를 비교한다. 성능 실행 중 픽셀 readback은 끈다. |
| 측정·판정 | 1초 준비 후 9초, 설정당 독립 페이지 2회. 프레임/callback p95·p99, 예정 입력→표시 변경의 제출 반환 p95, 미완료 가시 변경, 리소스·메모리와 반복 해제를 기록한다. 노출 중 대체되거나 화면을 벗어난 변경은 제출 성공과 별도 집계한다. 마지막 입력 후 2초 내 큐와 보간이 종료돼야 한다. 첫 비교 예산은 기존 lab의 callback p95 ≤20ms, 가시 변경 제출 p95 ≤300ms, 가시 미완료율 ≤1%를 참고한 로컬 목표다. 두 실행 각각에서 검사한다. 시각 계측의 한계는 그리기 제출까지다. |
| 결과 | 장면·실행표·소스 해시, 장치·브라우저·실제 백엔드, 프레임별 가시·갱신·draw 수, 합격/실패 이유를 `artifacts/benchmark/`에 보존한다. 충돌·누락·정리 실패는 결과로 기록한다. |

300ms와 200ms는 각각 부하의 입력 간격이다. 위 예산은 성능 비교용 초기 기준이며 배포 성능 계약은 제품 자격 검증에서 결정한다. [과거 lab 결과의 범위](STATUS.md#실험에서-얻은-근거와-한계)

## 5. 남은 검증과 범위

시작 시 자동 백엔드 선택은 WebGPU를 우선 시도하고 가용성 실패에 한해 WebGL2로 대체한다. 데이터 검증 오류는 대체 이유가 아니다. 첫 성공 제출 뒤 `ready`가 해결되며 실패·해제 시 자원을 정리한다. 실행 중 device loss 무중단 전환, 장시간 누수, 공개 편집 SDK와 패키지 배포 자격은 완료로 선언하지 않는다. 현재 결과와 미결은 [STATUS](STATUS.md)를 따른다.
