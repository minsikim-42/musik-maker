# AGENTS.md — AI가 곡을 만들 때 보는 실전 가이드

이 저장소는 **브라우저 작곡(시퀀서) 웹앱**이다(정적, 빌드 없음, 소리 엔진 Tone.js).
코드 구조·함정·개발 규칙은 **[`CLAUDE.md`](CLAUDE.md)** 에 있다 — 코드를 고칠 거면 먼저 읽을 것.

이 문서는 **AI가 이 앱으로 곡을 "만들어 넣는" 방법**만 다룬다. 사람이 쓰든 AI가 쓰든 통로는 하나:
왼쪽 드로어 → **`📋 JSON 내보내기/불러오기 (AI용)`**. 곡을 아래 JSON으로 붙여넣고 "불러오기"하면 새 곡으로 열린다.

- 기계용 스키마: [`schema/song.schema.json`](schema/song.schema.json) (JSON Schema draft-07)
- 완성 예제: [`examples/dungeon-adventure.json`](examples/dungeon-adventure.json) (칩튠 던전 루프, 4트랙)
- 자동 반주 예제: [`examples/chord-progression.json`](examples/chord-progression.json) (C–G–Am–F, 반주·베이스는 `chords`+`pattern`으로 생성)

---

## 최소 곡 (복사해서 시작)

```json
{
  "name": "내 곡", "bpm": 120, "bars": 2, "beatUnit": 4, "barBeats": 4,
  "tracks": [
    { "instrument": "piano", "name": "멜로디",
      "notes": [ {"n":"C5","t":0}, {"n":"E5","t":4}, {"n":"G5","t":8} ] },
    { "type": "drums", "name": "드럼",
      "notes": [ {"n":"킥","t":0}, {"n":"스네어","t":4}, {"n":"하이햇","t":2} ] }
  ]
}
```

## 반드시 지킬 규칙

- **시간축 `t` = 칸 번호(0부터).** 격자 1칸 = 16분음표. **칸 수 = `bars × beatUnit × barBeats`** → `t`는 `0 ~ 칸수-1`.
  - 한 박 = `beatUnit`칸(기본 4). 한 마디 = `barBeats`박(기본 4). 즉 기본값에서 **한 마디 = 16칸**.
  - 예: `bars:4` → 64칸 → `t`는 0~63. 범위를 넘는 `t`는 **무시**되고 리포트에 집계된다.
- **음이름 `n`**
  - 멜로디: `"C5"`, `"F#4"` 같은 표기. **음역은 C3~C6**(이 밖은 배치 안 됨).
  - 드럼(`type:"drums"` 트랙): `"킥"`, `"스네어"`, `"하이햇"` — `kick`/`snare`/`hihat`/`hh` 별칭도 허용.
- **반박자**: 음에 `"h":true`를 주면 그 칸의 32분음표 뒤에 찍힌다(오프비트).
- **화음**: 같은 `t`에 여러 음을 넣으면 동시에 울린다.
- **모르는 음이름·범위 밖 `t`는 조용히 삼키지 않는다.** 불러오면 "N개 배치, M개 무시(…)" 리포트가 뜬다 → 자기 실수를 즉시 확인할 것.

## 조성(키·스케일) — 넣어 두는 것을 권장

곡 최상위에 **`"key"`**(근음)와 **`"scale"`**(종류)을 주면, 화면에서 **조성 밖 줄은 어둡게·근음 줄은 파랗게** 보인다.
사람이 이어서 편집할 때 조성에 맞는 음을 찾기 쉽고, `🧲 스냅`을 켜면 조성 밖에 찍은 음이 가장 가까운 조성 음으로 붙는다.

```json
{ "name": "던전", "bpm": 112, "bars": 4, "key": "D", "scale": "minor", "tracks": [ ... ] }
```

- `key`: `"A"` · `"F#"` · `"Bb"`(플랫은 샵으로 바뀜). `"A minor"`·`"Am"`처럼 스케일을 붙여 써도 된다. key만 있으면 장조.
- `scale`: `major`(장조) · `minor`(단조) · `majPenta`(장조 5음계) · `minPenta`(단조 5음계) · `blues` · `dorian` · `harmMinor`(화성 단조) · `none`.
  `"minor pentatonic"`·`"harmonic minor"`·`"장조"`·`"단조"` 같은 표기도 받는다.
- **조성은 음 배치를 바꾸지 않는다**(하이라이트·스냅용). 조성 밖 음도 그대로 찍힌다 — 경과음·이끈음은 정상이다.
- 인식 못 한 key/scale은 조성 끔으로 두고 리포트에 경고가 뜬다.
- **자기 점검**: `validateFriendlyJSON(obj).offScale` = 조성 밖 멜로디 음 수. 의도치 않게 크면 음을 잘못 고른 것이다.

## 코드 진행 → 자동 반주 (화음·베이스 음을 하나하나 계산하지 말 것)

반주 음을 직접 찍으면 수백 개를 계산하다 틀리기 쉽다. 곡 최상위에 **`"chords"`**(코드 진행)를 두고,
반주 트랙에 **`"pattern"`**(반주 모양)만 주면 앱이 음을 만들어 넣는다. 멜로디는 평소처럼 `notes`로 직접 쓴다.

```json
{ "name": "데모", "bpm": 96, "bars": 8, "key": "C", "scale": "major",
  "chords": ["C", "G", "Am", "F"],
  "tracks": [
    { "name": "멜로디", "instrument": "piano", "notes": [ {"n":"E5","t":0}, {"n":"G5","t":4} ] },
    { "name": "반주",   "instrument": "pluck", "pattern": "arp",      "volume": -8 },
    { "name": "베이스", "instrument": "bass",  "pattern": "bass-alt", "volume": -4 }
  ] }
```

- **`chords` 형태**
  - `["C","G","Am","F"]` — 마디마다 하나. **마디 수보다 짧으면 반복**(위 예: 8마디 = 진행 2번).
  - 한 마디에 두 코드: `["C G", "Am F"]` → 그 마디를 반씩. 쉼: `null` 또는 `"-"`.
  - 문자열도 된다: `"C G Am F"`(공백=마디) · `"C G | Am F"`(`|`=마디, 공백=마디 안 나눔).
  - 칸 위치 지정: `[{"c":"Am","t":0}, {"c":"F","t":8}]` — 다음 코드 전까지 이어짐(반복 없음).
- **코드 표기**: `C` `Cm` `C7` `Cmaj7`(`CM7`) `Cm7` `Cdim` `Cdim7` `Cm7b5`(`Cø`) `Caug`(`C+`) `Csus2` `Csus4` `C7sus4` `C5` `C6` `Cm6` `Cadd9` `C9` `Cm9` `Cmaj9` `CmM7`.
  플랫 OK(`Bb`, `Ebm`). 슬래시 `C/E` = 베이스음 E(bass 계열 패턴에 반영). 로마 숫자(`I–V–vi–IV`)는 아직 안 됨 → 코드 이름으로.
- **`pattern`**

  | 값 | 모양 | 기본 옥타브 |
  |---|---|---|
  | `whole` | 코드가 바뀔 때(+매 마디 첫 칸) 화음 한 번 | 4 |
  | `beats` | 매 박 화음 | 4 |
  | `offbeat` | 박 사이(엇박) 화음 — 레게·스카 | 4 |
  | `arp` | 화음 음을 아래→위로 8분음표씩 | 4 |
  | `arp-updown` | 위로 갔다 아래로 | 4 |
  | `bass` | 매 박 근음 | 3 |
  | `bass-alt` | 1·3박 근음, 2·4박 5도 | 3 |
  | `bass-octave` | 근음–옥타브 위 8분음표 번갈아(디스코) | 3 |

- 선택: `"octave"`(3~5, 근음 옥타브) · `"step"`(몇 칸마다 칠지. 기본=박마다, `arp`·`bass-octave`는 반 박). C3~C6을 넘는 음은 옥타브를 옮겨 넣는다(잘리지 않음).
- 생성된 음은 그 트랙의 `notes`와 **합쳐진다**(반주 위에 장식음 추가 가능). 드럼 트랙엔 `pattern`을 못 쓴다.
- **불러오기 전용 생성기**: 곡에는 결과 음만 남고, 내보내기(`songToJSON`)에도 `chords` 없이 음으로 나온다.
- **볼륨**: 화음 패턴은 한 칸에 음이 여럿 겹쳐 크다 → 반주 트랙은 `"volume": -6 ~ -10` 권장. `renderActiveSongStats()`의 `clippedSamples`가 0인지 확인.
- 점검: `validateFriendlyJSON(obj).generated` = 자동 생성된 음 수. 모르는 코드·패턴은 `warnings`에 뜬다.

## 악기 고르기

- **내장 악기**(트랙에 `"instrument"`): `piano` · `synth` · `pluck` · `bass` · `guitar` · `wind`(클라리넷).
- **커스텀 신스**: 최상위 `"sounds"`에 소리를 정의하고, 트랙에서 `"sound":"<그 소리 name>"`으로 참조.
  파라미터는 스키마의 `sound` 정의 참고(파형·ADSR·필터·이펙트).

### 레트로/칩튠을 만들려면 (중요)

내장 악기는 "리얼 악기 근사"라 밋밋하게 들린다. **8비트/칩튠 느낌의 핵심은 파형과 이펙트**다:

- `wave`: **`square`**(50% 듀티) 또는 **`pulse`**(`pulseWidth`로 25%/12.5% 듀티) — 이게 칩튠의 정체성.
- **`filterOn: false`** → 필터 없는 **생 오실레이터**(순수 파형). Web Audio 원음처럼 필터 색이 안 섞인 소리가 필요하면 이걸 쓴다. `true`(기본)면 `cutoff`로 밝기를 다듬는다(로우패스가 원본 마스터 필터의 따뜻함 역할).
- `bitcrush`: 0.1~0.3 → 해상도를 낮춘 8비트 특유의 거친 질감.
- **공간감(잔향/에코)**: 가장 확실한 꼬리는 **트랙에 `"reverb": true`**(내장 리버브, decay 3.6s). 여기에 소리의 `delay`(0.3~0.4)를 더하면 리듬 에코까지. 던전 느낌엔 둘 다 켜라 — delay만(≤0.22)으로는 잔향이 약해 잘 안 들린다.
- 베이스는 `triangle`(NES 베이스), 리드는 `pulse`, 드럼은 `type:"drums"`(노이즈 기반).

칩튠 소리는 UI 프리셋에도 있다(소리 만들기·편집 → 프리셋): **칩 리드(펄스)/칩 리드(사각)/칩 베이스(삼각)/칩 아르페지오/칩 오르간**.
바로 쓰려면 [`examples/dungeon-adventure.json`](examples/dungeon-adventure.json)의 `sounds` 블록을 복사해 파라미터를 참고하라.

## 코드로 검증하기 (브라우저 콘솔 / 에이전트)

대부분 함수가 전역이다. 상태를 **안 바꾸고** 먼저 점검:

```js
validateFriendlyJSON(obj)
// → { ok, placed, generated, dropped, badNames:[], oob:[], steps, key, scale, offScale, warnings:[], errors:[] }
```

실제로 새 곡으로 불러오려면:

```js
loadFriendlyJSON(obj)   // 새 세션으로 담고 연다. { placed, generated, bad, oob, warnings } 리포트 반환
```

소리 품질(피크·하드클리핑)은 `Tone.Offline`로 오프라인 렌더해 파형을 재서 확인한다(자세한 방법 `CLAUDE.md`).

## 하면 안 되는 것

- **오디오 샘플의 실제 오디오는 JSON에 안 담긴다**(파라미터만). 오디오는 UI로 넣어야 한다.
- **공유 링크(URL 해시)에는 확장 신스 파라미터(필터/이펙트/모듈레이션/`pulseWidth`/`delay`/디튠)가 안 실린다** — 파형·ADSR·컷오프·볼륨만.
  온전한 소리는 **세션 저장**이나 **이 JSON**으로 주고받을 것.
