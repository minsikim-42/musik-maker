// musik-maker — 3단계: 곡을 "세션"처럼 저장/전환 (왼쪽 드로어 = 내 곡 목록)
// 세션 = 곡 하나(트랙·악기·격자·템포·마디). 브라우저 localStorage에 저장된다.
// 목록에서 곡을 누르면 그 곡이 열린다. 저장은 '저장' 버튼을 누를 때만 한다(자동 저장 없음).

// ── 음/드럼 줄 정의 ─────────────────────────────────────────────
// 멜로디 음역: C6(맨 위) ~ C3(맨 아래). 격자는 이 중 일부만 보여주고 세로 스크롤한다.
function buildMelodyNotes(lowOct, highOct) {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const asc = [];
  for (let o = lowOct; o <= highOct; o++) {
    for (const n of names) { asc.push(n + o); if (n === "C" && o === highOct) break; } // highOct는 C까지만
    if (o === highOct) break;
  }
  return asc.reverse(); // 위(높은 음)부터
}
const MELODY_NOTES = buildMelodyNotes(3, 6); // C6..C3 (37음)
// 예전 저장(13줄, C5..C4)을 새 음역으로 옮길 때 쓰는 기준
const LEGACY_MELODY_NOTES = ["C5", "B4", "A#4", "A4", "G#4", "G4", "F#4", "F4", "E4", "D#4", "D4", "C#4", "C4"];
const DEFAULT_TOP_NOTE = "C5"; // 기본으로 보이는 맨 윗줄(예전 화면과 같은 위치)

const DRUM_ROWS = ["하이햇", "스네어", "킥"];
const isSharp = (n) => n.includes("#");

// ── 현재 편집 중인 곡의 런타임 상태 ─────────────────────────────
// 박자 = n×m: 한 박 = beatUnit칸(얕은 선), 한 마디 = barBeats박(굵은 선). 셀 타이밍(16분음표)은 그대로.
let bars = 2;
let beatUnit = 4;   // n: 한 박이 몇 칸인지
let barBeats = 4;   // m: 한 마디에 몇 박인지
const barCells = () => beatUnit * barBeats; // 한 마디 = 몇 칸
let steps = bars * barCells();
let trackSeq = 0;
const tracks = []; // { id, type, instrument, name, muted, grid, synth, cellEls }

// 커스텀 "소리(신스 프리셋)" 라이브러리 — 현재 곡의 것. 트랙은 instrument="snd:<id>"로 참조한다.
// 소리 = { id, name, wave, attack, decay, sustain, release, cutoff, volume }
let soundLib = [];
function genSoundId() { return "snd" + Date.now() + Math.floor(Math.random() * 1000); }
function findSound(id) { return soundLib.find((s) => s.id === id) || null; }
function newSound(name) {
  const s = { id: genSoundId(), name: name || ("소리 " + (soundLib.length + 1)), ...defaultParams() };
  soundLib.push(s);
  return s;
}
// 트랙이 참조하는 소리(없으면 null). 소리 객체 자체가 params 필드를 갖는다.
function trackSound(track) {
  return track.instrument && track.instrument.startsWith("snd:") ? findSound(track.instrument.slice(4)) : null;
}

// 오디오 샘플 소리: { id, name, kind:"sample", audio:<dataURL>, baseNote:"C4", baseAuto, volume }
// 디코드된 버퍼는 여기 캐시한다(id → Tone.ToneAudioBuffer). 로드는 비동기.
// 재생은 샘플러(Tone.Sampler): baseNote = 이 파일이 원래 내는 음. 그 음에 찍으면 원본 그대로,
// 다른 음은 그만큼 올려/내려 재생. baseNote가 실제 음과 맞아야 하므로 로드 시 자동 감지로 채운다
// (baseAuto=true). 자동 감지가 틀리면 편집기에서 사용자가 고칠 수 있다(그때 baseAuto=false).
const sampleBuffers = {};
function loadSampleBuffer(sound) {
  if (!sound || sound.kind !== "sample" || !sound.audio) return;
  const cached = sampleBuffers[sound.id];
  if (cached && cached.loaded) return;
  const buf = new Tone.ToneAudioBuffer(
    sound.audio,
    () => { // 로드되면: (1) 음높이 자동 감지 (2) 이 소리를 쓰는 트랙 신스를 다시 만든다
      if (sound.baseAuto !== false) {
        const nm = freqToNoteName(detectSampleFreq(buf));
        if (nm) sound.baseNote = nm;
      }
      for (const t of tracks) if (t.instrument === "snd:" + sound.id) t.synth = buildSynth(t);
      if (sampleEditorOpenId === sound.id) openSampleEditor(sound); // 편집기 열려 있으면 갱신
    },
    (e) => console.warn("샘플 로드 실패:", e)
  );
  sampleBuffers[sound.id] = buf;
}

// ── 음높이(기준 음) 자동 감지 ──────────────────────────────────
// 자기상관으로 기본 주파수를 찾는다. 피아노처럼 배음이 강하면 옥타브가 흔들릴 수 있지만,
// 재생은 원본 그대로라 이 값은 '참고 라벨'일 뿐이라 정확도가 소리를 좌우하지 않는다(사용자가 수정 가능).
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
function freqToNoteName(f) {
  if (!f || f <= 0) return null;
  const midi = Math.round(69 + 12 * Math.log2(f / 440));
  return NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}
function detectSampleFreq(toneBuf) {
  let ab = null;
  try { ab = toneBuf && toneBuf.get ? toneBuf.get() : toneBuf; } catch (e) {}
  if (!ab || !ab.getChannelData) return null;
  const sr = ab.sampleRate, ch = ab.getChannelData(0), N = ch.length;
  const s = Math.min(Math.floor(0.15 * sr), Math.max(0, N - 1)); // 어택 뒤 안정 구간
  const e = Math.min(Math.floor(0.55 * sr), N);
  if (e - s < sr / 50) return null;
  let mean = 0; for (let i = s; i < e; i++) mean += ch[i]; mean /= (e - s);
  const minLag = Math.max(2, Math.floor(sr / 1000)), maxLag = Math.floor(sr / 60); // 60~1000Hz
  let best = -Infinity, bestLag = 0;
  for (let lag = minLag; lag < maxLag; lag++) {
    let sum = 0;
    for (let i = s; i + lag < e; i += 2) sum += (ch[i] - mean) * (ch[i + lag] - mean);
    if (sum > best) { best = sum; bestLag = lag; }
  }
  return (bestLag > 0 && best > 0) ? sr / bestLag : null;
}

// ══════════════════════════════════════════════════════════════
//  악기(신스)
// ══════════════════════════════════════════════════════════════
// 마스터: 여러 트랙이 겹쳐도 깨끗하게. 두 가지가 핵심이다.
//  1) 헤드룸(TRIM -6dB): 정상 믹스(2~4트랙)가 천장(0.9) 아래에 머물러 마스터가 손대지 않음(왜곡 0).
//  2) 넓은 범위 소프트 클립: 무거운 믹스가 넘쳐도 tanh로 부드럽게 포화(하드클리핑 없음).
//     WaveShaper는 입력이 ±1을 넘으면 곡선 끝값에 '평평하게 잘라'(=퍼벅) 버리므로,
//     입력을 1/DRIVE로 축소해 넣고 곡선이 실제로는 ±DRIVE까지 다루게 설계한다.
const MASTER_TRIM = 0.5;  // -6dB 헤드룸
const MASTER_DRIVE = 6;   // 소프트 클립이 다루는 입력 범위(±6까지 매끄럽게)
const REVERB_WET = 0.55;  // 트랙 잔향 켰을 때 젖음 비율(0=드라이, 1=완전 잔향)
function softShape(s) {    // 0.9 이하는 그대로, 그 위는 tanh로 완만히 굽혀 ~1.0에서 멈춘다
  const t = 0.9, a = Math.abs(s), sg = Math.sign(s);
  return a <= t ? s : sg * (t + (1 - t) * Math.tanh((a - t) / (1 - t)));
}
function makeMaster() {
  const ws = new Tone.WaveShaper((x) => softShape(x * MASTER_DRIVE), 4096);
  ws.oversample = "2x";
  ws.toDestination();
  // pre 게인 = TRIM/DRIVE → 출력 = softShape(TRIM * 신호). 트랙은 이 게인 입력에 붙는다.
  return new Tone.Gain(MASTER_TRIM / MASTER_DRIVE).connect(ws);
}

// 재생용 마스터: 모든 트랙이 이 소프트 클리퍼를 거쳐 출력된다.
let masterNode = null;
function realtimeMaster() {
  if (!masterNode) masterNode = makeMaster();
  return masterNode;
}

const dbToGain = (db) => Math.pow(10, db / 20);
// 엔벨로프(빠른 어택 + 지수 감쇠)를 입힌 노이즈 버스트 버퍼. 시작·끝이 0이라 클릭 없음.
// 타격마다 이 버퍼로 새 ToneBufferSource를 만들어 폴리포닉하게 재생한다(드럼 파열음/충돌 방지).
function makeNoiseBurst(seconds, tau, peak) {
  const ctx = Tone.getContext().rawContext || Tone.getContext();
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(seconds * sr));
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const atk = Math.max(1, Math.floor(0.001 * sr));
  for (let i = 0; i < len; i++) {
    const env = i < atk ? i / atk : Math.exp(-((i - atk) / sr) / tau);
    d[i] = (Math.random() * 2 - 1) * env * peak;
  }
  const fade = Math.min(64, len); // 끝을 확실히 0으로
  for (let k = 0; k < fade; k++) d[len - 1 - k] *= k / fade;
  return buf;
}
// 킥 버퍼: 사인이 고→저로 떨어지는 스윕 + 지수 감쇠(MembraneSynth를 폴리포닉 원샷으로 대체)
function makeKickBuffer(peak) {
  const ctx = Tone.getContext().rawContext || Tone.getContext();
  const sr = ctx.sampleRate;
  const len = Math.floor(0.34 * sr);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const f0 = 150, f1 = 50, pitchTau = 0.03, ampTau = 0.11;
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const f = f1 + (f0 - f1) * Math.exp(-t / pitchTau);
    phase += (2 * Math.PI * f) / sr;
    d[i] = Math.sin(phase) * Math.exp(-t / ampTau) * peak;
  }
  const fade = Math.min(128, len);
  for (let k = 0; k < fade; k++) d[len - 1 - k] *= k / fade;
  return buf;
}

// 트랙에 맞는 신스 노드를 만든다(현재 Tone 컨텍스트 기준). 저장/해제는 하지 않는다.
// out = 최종 출력 노드(마스터 리미터). → 재생용(buildSynth)과 WAV 오프라인 렌더가 공유한다.
function createVoices(track, out) {
  out = out || realtimeMaster();
  // 체인: 신스 → 트랙 볼륨 → 트랙 잔향(리버브) → 마스터.
  // 리버브 wet=0이면 완전 드라이(꺼짐), 켜면 꼬리가 붙어 소리가 더 오래 울린다.
  // 라이브 토글·해제 때 접근하려고 vol에 리버브 참조를 달아 둔다(반환 객체마다 안 달아도 되게).
  const reverb = new Tone.Reverb({ decay: 3.6, preDelay: 0.02, wet: track.reverb ? REVERB_WET : 0 }).connect(out);
  const vol = new Tone.Volume(track.volume ?? 0).connect(reverb);
  vol._reverb = reverb;

  if (track.type === "drums") {
    // 세 드럼 모두 '타격마다 새 원샷(폴리포닉)'으로 재생한다.
    // 모노포닉 신스(NoiseSynth·MembraneSynth)를 자주 치면 소스/자동화 재시작이 충돌해
    // 'Start time...'·RangeError + 파열음이 났다 → 미리 구운 버퍼를 매 타격마다 새 소스로 재생.
    const snareOut = new Tone.Filter(350, "highpass").connect(vol);   // 저역(폭발음) 제거 → 또렷한 스네어
    const hatOut = new Tone.Filter(7000, "highpass").connect(vol);    // 고역만 → 하이햇
    const kickBuf = makeKickBuffer(dbToGain(5)); // 킥을 더 크게
    const snareBuf = makeNoiseBurst(0.16, 0.032, dbToGain(-6));       // 길이, 감쇠 시정수, 피크
    const hatBuf = makeNoiseBurst(0.06, 0.010, dbToGain(-13));
    const oneShot = (buf, dest, time) => {
      try {
        const src = new Tone.ToneBufferSource(buf).connect(dest);
        const t = (time == null) ? Tone.now() : Math.max(0, time);
        src.start(t);
        src.stop(t + buf.duration + 0.02); // 명시적 정지로 내부 자동정지 계산(미세 음수) 회피
        setTimeout(() => { try { src.dispose(); } catch (e) {} }, (buf.duration + 0.4) * 1000);
      } catch (e) { /* 무시 */ }
    };
    return {
      kind: "drums", snareOut, hatOut, vol,
      hitKick: (time) => oneShot(kickBuf, vol, time),
      hitSnare: (time) => oneShot(snareBuf, snareOut, time),
      hitHat: (time) => oneShot(hatBuf, hatOut, time),
    };
  }

  // 커스텀 소리(라이브러리 참조)
  const snd = trackSound(track);
  if (snd && snd.kind === "sample") {
    // 오디오 샘플: 한 녹음을 '기준음' 기준으로 음정 이식(Tone.Sampler = 샘플러).
    // 기준음에 찍으면 원본 그대로, 다른 음은 그만큼 빨리/느리게 감아 올리거나 내려 재생한다.
    // 기준음은 로드 시 자동 감지로 채워지므로 '기준음에 찍으면 원본'이 실제로 맞는다.
    const buf = sampleBuffers[snd.id];
    if (buf && buf.loaded) {
      const sampler = new Tone.Sampler({ urls: { [snd.baseNote || "C4"]: buf } }).connect(vol);
      sampler.volume.value = snd.volume ?? -6;
      // 각 음을 16분음표로 자르지 않고 '녹음 전체 길이'만큼 울리게 한다(피아노가 자연 감쇠하도록).
      // noteDur가 있는 보이스는 트리거 시 이 길이를 쓴다.
      return { kind: "melody", poly: sampler, vol, noteDur: buf.duration };
    }
    loadSampleBuffer(snd); // 아직 로딩 전 → 무음, 로드되면 재생성
    const silent = new Tone.PolySynth(Tone.Synth).connect(vol);
    silent.volume.value = -60;
    return { kind: "melody", poly: silent, vol };
  }
  if (snd) {
    // 신스 소리: 사용자가 만든 음색. filterOn=false면 필터 없는 생 오실레이터(Tone.Synth)로 —
    // AI Web Audio 아티팩트와 동일 구조(순수 파형). 아니면 MonoSynth로 필터(공명)+필터엔벨로프 내장.
    // 둘 다 뒤에 이펙트 체인(디스토션·비트크러셔·코러스·딜레이·비브라토·트레모로)을 단다.
    const poly = snd.filterOn === false
      ? new Tone.PolySynth(Tone.Synth, rawSynthOpts(snd))
      : new Tone.PolySynth(Tone.MonoSynth, monoSynthOpts(snd));
    poly.volume.value = snd.volume;
    const fx = buildFxChain(poly, snd, vol);
    return { kind: "melody", poly, fx, vol };
  }

  // 모든 악기는 PolySynth(Tone.Synth) 기반(화음 가능). PluckSynth/NoiseSynth는 Monophonic이 아니라
  // PolySynth에 못 넣는다(Tone 14.8) — 그래서 플럭도 Synth 엔벨로프로 '뜯는 느낌'을 흉내낸다.
  let poly;
  if (track.instrument === "pluck") {
    poly = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "triangle" },
      envelope: { attack: 0.002, decay: 0.2, sustain: 0, release: 0.15 },
    });
  } else if (track.instrument === "guitar") {
    // 통기타: FM으로 배음 많은 뜯는 줄. 빠른 어택 + 긴 감쇠로 자연스럽게 잦아든다.
    poly = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 3, modulationIndex: 14,
      oscillator: { type: "sine" },
      envelope: { attack: 0.003, decay: 1.4, sustain: 0.02, release: 0.7 },
      modulation: { type: "square" },
      modulationEnvelope: { attack: 0.002, decay: 0.25, sustain: 0, release: 0.2 },
    });
  } else if (track.instrument === "bass") {
    poly = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "square" },
      envelope: { attack: 0.01, decay: 0.2, sustain: 0.4, release: 0.4 },
    });
  } else if (track.instrument === "wind") {
    // 클라리넷: FM으로 홀수 배음의 목관 소리. 부드러운 어택 + 긴 지속.
    poly = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 2, modulationIndex: 6,
      oscillator: { type: "sine" },
      envelope: { attack: 0.07, decay: 0.1, sustain: 0.85, release: 0.35 },
      modulation: { type: "sine" },
      modulationEnvelope: { attack: 0.1, decay: 0.2, sustain: 0.9, release: 0.35 },
    });
  } else if (track.instrument === "synth") {
    poly = new Tone.PolySynth(Tone.Synth);
  } else {
    poly = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "triangle" },
      envelope: { attack: 0.005, decay: 0.2, sustain: 0.2, release: 0.6 },
    });
  }
  poly.connect(vol);
  poly.volume.value = track.instrument === "wind" ? -4 : -6; // 사인은 살짝 작게 들려 보정
  return { kind: "melody", poly, vol };
}

function buildSynth(track) {
  if (track.synth) disposeSynth(track.synth);
  return createVoices(track);
}

// 커스텀 음색 기본값. 새 필드는 모두 0/중립값이라, 예전에 만든 소리는 소리가 그대로 유지된다.
function defaultParams() {
  return {
    wave: "sawtooth", attack: 0.01, decay: 0.2, sustain: 0.4, release: 0.6,
    cutoff: 2000, volume: -8,
    // 펄스 폭(파형이 pulse일 때만 의미. 0.5=사각과 동일, 0.25/0.125=클래식 칩튠 듀티)
    pulseWidth: 0.25,
    // 필터
    filterOn: true,   // false면 필터 없는 '생 오실레이터'(레트로 원음). AI가 만든 순수 파형까지 재현
    filterType: "lowpass", resonance: 1, filterEnvAmount: 0, filterDecay: 0.3,
    // 두께(유니즌 디튠, 0=끔)
    detune: 0,
    // 이펙트 (0=끔)
    distortion: 0, bitcrush: 0, chorus: 0, delay: 0,
    // 모듈레이션 (0=끔)
    vibrato: 0, tremolo: 0,
  };
}
// ── 오케스트라 대표 악기 근사 프리셋 ──────────────────────────
// 빼기식 신스(MonoSynth) 파라미터로 각 악기의 '느낌'을 흉내낸다(진짜 샘플이 아니라 근사).
// 참고: 공유 링크(코덱 v5)엔 파형·ADSR·컷오프·볼륨만 실린다 → 링크로 열면 고급 필드
// (필터 엔벨로프·비브라토·코러스·디튠 등)는 빠지고 기본 신스로 들린다. 세션 저장엔 전부 담긴다.
const INSTRUMENT_PRESETS = [
  { emoji: "🎹", name: "피아노",       p: { wave: "triangle", attack: 0.004, decay: 1.4,  sustain: 0.0,  release: 0.9,  cutoff: 4200, resonance: 0.6, filterEnvAmount: 1.2, filterDecay: 1.1, volume: -7 } },
  { emoji: "🎸", name: "베이스",       p: { wave: "sawtooth", attack: 0.02,  decay: 0.25, sustain: 0.55, release: 0.25, cutoff: 700,  resonance: 1.2, filterEnvAmount: 0.5, filterDecay: 0.2, volume: -5 } },
  { emoji: "🎻", name: "바이올린",     p: { wave: "sawtooth", attack: 0.16,  decay: 0.2,  sustain: 0.9,  release: 0.4,  cutoff: 3200, resonance: 0.8, vibrato: 0.35, chorus: 0.25, detune: 8, volume: -10 } },
  { emoji: "🎻", name: "첼로",         p: { wave: "sawtooth", attack: 0.12,  decay: 0.2,  sustain: 0.85, release: 0.5,  cutoff: 1600, resonance: 0.9, vibrato: 0.25, detune: 6, volume: -8 } },
  { emoji: "🎵", name: "플루트",       p: { wave: "sine",     attack: 0.09,  decay: 0.1,  sustain: 0.92, release: 0.3,  cutoff: 5000, resonance: 0.4, vibrato: 0.18, volume: -7 } },
  { emoji: "🎺", name: "금관(트럼펫)", p: { wave: "sawtooth", attack: 0.05,  decay: 0.18, sustain: 0.85, release: 0.22, cutoff: 2600, resonance: 1.4, filterEnvAmount: 1.6, filterDecay: 0.14, volume: -9 } },
  { emoji: "🎹", name: "오르간",       p: { wave: "square",   attack: 0.01,  decay: 0.05, sustain: 1.0,  release: 0.08, cutoff: 3500, resonance: 0.5, chorus: 0.15, volume: -12 } },
  { emoji: "🥁", name: "팀파니",       p: { wave: "sine",     attack: 0.003, decay: 0.7,  sustain: 0.0,  release: 0.5,  cutoff: 900,  resonance: 1.5, filterEnvAmount: 0.8, filterDecay: 0.3, distortion: 0.08, volume: -3 } },
  // ── 레트로/칩튠 팩(NES·게임보이 사운드칩 느낌) ──────────────
  // '날것'의 pulse/square/triangle 파형 + 살짝 닫은 필터(cutoff~5000)로 원본 Web Audio 톤의 따뜻함을,
  // delay로 던전 공간감을 재현한다. bitcrush는 원본에 없어 0(편집기에서 원하면 올릴 수 있음).
  // 밝기(고역 에너지비)를 원본과 오프라인 렌더로 대조해 cutoff를 맞췄다(0.317 ≈ 원본 0.320).
  { emoji: "👾", name: "칩 리드(펄스)",   p: { wave: "pulse",    pulseWidth: 0.25,  attack: 0.005, decay: 0.10, sustain: 0.85, release: 0.06, cutoff: 5000, resonance: 0.3, vibrato: 0.03, delay: 0.30, volume: -9 } },
  { emoji: "🎮", name: "칩 리드(사각)",   p: { wave: "square",                      attack: 0.004, decay: 0.08, sustain: 0.9,  release: 0.05, cutoff: 5000, resonance: 0.3, vibrato: 0.03, delay: 0.26, volume: -10 } },
  { emoji: "🔺", name: "칩 베이스(삼각)", p: { wave: "triangle",                    attack: 0.004, decay: 0.12, sustain: 0.7,  release: 0.08, cutoff: 3000, resonance: 0.3, volume: -4 } },
  { emoji: "✨", name: "칩 아르페지오",   p: { wave: "pulse",    pulseWidth: 0.125, attack: 0.001, decay: 0.10, sustain: 0.0,  release: 0.05, cutoff: 5000, resonance: 0.3, delay: 0.36, volume: -10 } },
  { emoji: "🏰", name: "칩 오르간(사각)", p: { wave: "square",                      attack: 0.008, decay: 0.04, sustain: 1.0,  release: 0.06, cutoff: 5000, resonance: 0.3, chorus: 0.2,   delay: 0.15, volume: -12 } },
];
// 프리셋으로 새 소리 하나 만들고 편집기를 연다(만든 뒤 슬라이더로 더 다듬을 수 있게).
function addPresetSound(preset) {
  const s = { id: genSoundId(), name: preset.name, ...defaultParams(), ...preset.p };
  soundLib.push(s);
  markDirty(); render();
  openSoundEditor(s);
}

const FILTER_TYPES = [["lowpass", "로우패스 (두껍게)"], ["highpass", "하이패스 (얇게)"], ["bandpass", "밴드패스 (가운데)"]];
// 커스텀 소리 → Tone.MonoSynth 옵션. detune>0면 fat 오실레이터(유니즌)로 두껍게.
function synthOscOpts(s) {
  const det = s.detune ?? 0;
  // 펄스는 duty(width)를 갖는다. Tone엔 "fatpulse"가 없어 디튠은 무시하고 폭만 준다.
  if (s.wave === "pulse") return { type: "pulse", width: s.pulseWidth ?? 0.25 };
  return det > 0 ? { type: "fat" + s.wave, count: 3, spread: det } : { type: s.wave };
}
// 필터 없는 생 오실레이터 옵션(Tone.Synth용). filterOn=false일 때 씀 — AI 아티팩트와 동일한 구조.
function rawSynthOpts(s) {
  return {
    oscillator: synthOscOpts(s),
    envelope: { attack: s.attack, decay: s.decay, sustain: s.sustain, release: s.release },
  };
}
function monoSynthOpts(s) {
  return {
    oscillator: synthOscOpts(s),
    envelope: { attack: s.attack, decay: s.decay, sustain: s.sustain, release: s.release },
    filter: { type: s.filterType || "lowpass", Q: s.resonance ?? 1, rolloff: -12 },
    // 필터 엔벨로프: octaves=0이면 컷오프가 고정(=예전 동작), >0면 소리 나는 동안 밝기가 열림
    filterEnvelope: {
      attack: 0.01, decay: s.filterDecay ?? 0.3, sustain: 0.35, release: s.release,
      baseFrequency: s.cutoff ?? 2000, octaves: s.filterEnvAmount ?? 0, exponent: 2,
    },
  };
}
// 이펙트 체인 노드 5개를 만들어 poly 뒤에 잇는다(항상 존재, 값 0이면 사실상 통과).
// 반환: {vib, dist, crush, chorus, trem} — 값 갱신·해제에 쓴다.
function buildFxChain(poly, s, out) {
  const vib = new Tone.Vibrato({ frequency: 5.5, depth: s.vibrato ?? 0 });
  const dist = new Tone.Distortion(0.6); dist.wet.value = s.distortion ?? 0;
  const crush = new Tone.BitCrusher({ bits: 4 }); crush.wet.value = s.bitcrush ?? 0;
  const chorus = new Tone.Chorus({ frequency: 2.2, delayTime: 3.2, depth: 0.7, wet: s.chorus ?? 0 }).start();
  const trem = new Tone.Tremolo({ frequency: 6, depth: s.tremolo ?? 0 }).start();
  // 딜레이(에코): 점8분음표 피드백. 던전·우주 같은 공간감. 0=끔.
  const delay = new Tone.FeedbackDelay({ delayTime: "8n.", feedback: 0.28, wet: s.delay ?? 0 });
  poly.chain(vib, dist, crush, chorus, trem, delay, out);
  return { vib, dist, crush, chorus, trem, delay };
}
function applyFxValues(fx, s) {
  fx.vib.depth.value = s.vibrato ?? 0;
  fx.dist.wet.value = s.distortion ?? 0;
  fx.crush.wet.value = s.bitcrush ?? 0;
  fx.chorus.wet.value = s.chorus ?? 0;
  fx.trem.depth.value = s.tremolo ?? 0;
  if (fx.delay) fx.delay.wet.value = s.delay ?? 0;
}
// 소리를 편집할 때: 그 소리를 쓰는 트랙 신스에 즉시 반영(재생성 없이)
function applyParamsLive(track) {
  const s = track.synth;
  if (!s || s.kind !== "melody" || !s.poly.set) return;
  const p = trackSound(track);
  if (!p || p.kind === "sample") return;
  // filterOn 자체가 바뀌면 신스 클래스(Synth↔MonoSynth)가 달라져 set으로 못 바꾼다 → rebuildTracksUsing로 재생성.
  // 여기서는 같은 클래스 안에서의 파라미터만 라이브 반영한다.
  s.poly.set(p.filterOn === false ? rawSynthOpts(p) : monoSynthOpts(p));
  s.poly.volume.value = p.volume;
  if (s.fx) applyFxValues(s.fx, p);
}
// 소리 하나를 편집하면 그 소리를 쓰는 모든 트랙에 반영
function applySoundToTracks(sound) {
  for (const t of tracks) if (t.instrument === "snd:" + sound.id) applyParamsLive(t);
}

function disposeSynth(s) {
  if (!s) return;
  if (s.kind === "drums") { s.snareOut.dispose(); s.hatOut.dispose(); }
  else {
    s.poly.dispose();
    if (s.filt) s.filt.dispose();
    if (s.fx) for (const k in s.fx) { try { s.fx[k].dispose(); } catch (e) {} }
  }
  const rv = s.vol && s.vol._reverb;
  if (s.vol) s.vol.dispose();
  if (rv) rv.dispose();
}

// 트랙 볼륨을 라이브로 조절(재생성 없이)
function setTrackVolume(track, db) {
  track.volume = db;
  if (track.synth && track.synth.vol) track.synth.vol.volume.value = db;
}

// 트랙 잔향(리버브) 켜고 끄기를 라이브로(재생성 없이). wet만 바꾼다.
function setTrackReverb(track, on) {
  track.reverb = !!on;
  const rv = track.synth && track.synth.vol && track.synth.vol._reverb;
  if (rv) rv.wet.value = on ? REVERB_WET : 0;
}

// 한 격자(grid 또는 half)의 col 열에 켜진 노트를 time에 울린다.
function playCellsAt(track, gridArr, col, time) {
  const rows = track.type === "drums" ? DRUM_ROWS : MELODY_NOTES;
  if (track.type === "drums") {
    for (let r = 0; r < rows.length; r++) {
      if (!gridArr[r][col]) continue;
      const s = track.synth;
      if (rows[r] === "킥") s.hitKick(time);
      else if (rows[r] === "스네어") s.hitSnare(time);
      else s.hitHat(time);
    }
  } else {
    const notesOn = [];
    for (let r = 0; r < rows.length; r++) if (gridArr[r][col]) notesOn.push(rows[r]);
    if (notesOn.length) track.synth.poly.triggerAttackRelease(notesOn, track.synth.noteDur || "16n", time);
  }
}
const HALF_STEP = () => Tone.Time("32n").toSeconds(); // 반칸 = 한 칸(16분음표)의 절반(32분음표)
function triggerTrack(track, col, time) {
  if (trackSilenced(track)) return; // 음소거, 또는 다른 트랙이 솔로 중
  playCellsAt(track, track.grid, col, time);
  if (track.half) playCellsAt(track, track.half, col, time + HALF_STEP()); // 반칸 노트는 32분음표 뒤에
}

// r = 행 번호, 또는 (멜로디) 행 번호 배열 = 화음을 동시에 미리듣기(코드 스탬프).
function preview(track, r) {
  if (Tone.context.state !== "running") return;
  if (Array.isArray(r)) {
    if (track.type !== "drums") track.synth.poly.triggerAttackRelease(r.map((i) => MELODY_NOTES[i]), track.synth.noteDur || "16n");
    return;
  }
  const rows = track.type === "drums" ? DRUM_ROWS : MELODY_NOTES;
  if (track.type === "drums") {
    const s = track.synth;
    if (rows[r] === "킥") s.hitKick();
    else if (rows[r] === "스네어") s.hitSnare();
    else s.hitHat();
  } else {
    track.synth.poly.triggerAttackRelease(rows[r], track.synth.noteDur || "16n");
  }
}

// ══════════════════════════════════════════════════════════════
//  트랙 만들기/추가/삭제
// ══════════════════════════════════════════════════════════════
// data가 있으면(불러오기) 그 값으로, 없으면 빈 트랙으로 만든다.
function makeTrackObj(type, data) {
  const rows = type === "drums" ? DRUM_ROWS : MELODY_NOTES;
  let instrument = data?.instrument ?? (type === "drums" ? null : "piano");
  // 구버전 마이그레이션: instrument "custom" + params → 소리 라이브러리로 옮기고 참조로 바꾼다
  if (instrument === "custom") {
    const snd = { id: genSoundId(), name: (data?.name ? data.name + " 소리" : "소리 " + (soundLib.length + 1)),
      ...defaultParams(), ...(data?.params || {}) };
    soundLib.push(snd);
    instrument = "snd:" + snd.id;
  }
  const track = {
    id: ++trackSeq,
    type,
    instrument,
    name: data?.name ?? ("트랙 " + trackSeq),
    // 트랙 색(TRACK_COLORS 인덱스). 옛 곡엔 없으므로 '지금까지 만든 트랙 수'로 순서대로 배정(불러오기 순서 = 위치).
    color: Number.isInteger(data?.color) ? ((data.color % TRACK_COLORS.length) + TRACK_COLORS.length) % TRACK_COLORS.length
      : (data ? tracks.length % TRACK_COLORS.length : leastUsedTrackColor()),
    solo: false,         // 솔로(이 트랙만 듣기) — 듣기용 임시 상태라 저장하지 않는다
    muted: data?.muted ?? false,
    collapsed: data?.collapsed ?? false,
    volume: data?.volume ?? 0,
    reverb: data?.reverb ?? false,
    grid: null,
    half: null,          // 반칸(32분음표) 노트: half[r][c] = 칸 c의 중간(32분음표 뒤)에 노트 시작
    synth: null,
    cellEls: null,
  };
  // 격자: 빈 격자를 만들고, 저장값이 있으면 채운다.
  track.grid = rows.map(() => new Array(steps).fill(false));
  track.half = rows.map(() => new Array(steps).fill(false));
  const src = data?.grid;
  if (src) {
    // 예전 저장은 멜로디가 13줄(C5..C4)이었다. 줄 수가 다르면 음이름으로 새 음역에 맞춰 옮긴다.
    const legacy = type === "melody" && src.length === LEGACY_MELODY_NOTES.length && rows.length !== src.length;
    const sh = data?.half; // 반칸 격자(있으면 grid와 같은 줄 배치). 레거시 곡엔 없음.
    for (let sr = 0; sr < src.length; sr++) {
      const tr = legacy ? rows.indexOf(LEGACY_MELODY_NOTES[sr]) : sr;
      if (tr < 0 || tr >= rows.length) continue;
      const savedRow = src[sr] || [];
      for (let c = 0; c < steps && c < savedRow.length; c++) track.grid[tr][c] = !!savedRow[c];
      const savedHalf = (sh && sh[sr]) || null;
      if (savedHalf) for (let c = 0; c < steps && c < savedHalf.length; c++) track.half[tr][c] = !!savedHalf[c];
    }
  }
  track.synth = buildSynth(track);
  return track;
}

// ── 트랙 색 — GarageBand·FL·BandLab처럼 트랙마다 다른 색(헤더 왼쪽 띠 + 노트 색)으로 한눈에 구분 ──
// 어두운 배경에서 서로 잘 갈리는 8색. 고스트(옅은 보라)와 헷갈리지 않게 보라 계열은 뺐다.
const TRACK_COLORS = ["#6ea8fe", "#f472b6", "#34d399", "#fbbf24", "#22d3ee", "#fb923c", "#f87171", "#a3e635"];
function leastUsedTrackColor() { // 새 트랙: 지금 가장 적게 쓰인 색(같으면 앞 순서)
  const used = TRACK_COLORS.map((_, i) => tracks.filter((t) => t.color === i).length);
  return used.indexOf(Math.min(...used));
}
const trackColor = (t) => TRACK_COLORS[(t.color ?? 0) % TRACK_COLORS.length];

function addTrack(type) {
  tracks.push(makeTrackObj(type));
  render();
  markDirty();
}

// 트랙 복제(GarageBand·BandLab의 'Duplicate Track') — 같은 소리·음으로 바로 아래에. 변주를 만들 때 처음부터 다시 찍지 않게.
function duplicateTrack(track) {
  const i = tracks.indexOf(track);
  if (i < 0) return;
  const copy = makeTrackObj(track.type, {
    instrument: track.instrument, name: track.name + " 복사", muted: track.muted, collapsed: false,
    volume: track.volume, reverb: track.reverb, color: leastUsedTrackColor(),
    grid: track.grid.map((row) => row.slice()), half: (track.half || []).map((row) => row.slice()),
  });
  copy._scrollTop = track._scrollTop; copy._scrollLeft = track._scrollLeft; // 보던 위치 그대로
  tracks.splice(i + 1, 0, copy);
  render();
  markDirty();
  showToast(`"${track.name}" 트랙을 복제했습니다`);
}

// 솔로: 하나라도 켜지면 솔로인 트랙만 들린다(재생·미리듣기 확인용). 저장·WAV 내보내기엔 영향 없음(전체 믹스).
const soloActive = () => tracks.some((t) => t.solo);
const trackSilenced = (t) => t.muted || (soloActive() && !t.solo);

function removeTrack(id) {
  const i = tracks.findIndex((t) => t.id === id);
  if (i < 0) return;
  disposeSynth(tracks[i].synth);
  tracks.splice(i, 1);
  render();
  markDirty();
}

// 트랙 순서 이동(위 -1 / 아래 +1)
function moveTrack(track, dir) {
  const i = tracks.indexOf(track);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= tracks.length) return;
  tracks.splice(i, 1);
  tracks.splice(j, 0, track);
  render();
  markDirty();
}

// 트랙 이름 인라인 변경
function startTrackRename(head, nameSpan, renBtn, track) {
  const input = document.createElement("input");
  input.className = "t-rename";
  input.value = track.name;
  nameSpan.replaceWith(input);
  if (renBtn) renBtn.style.display = "none";
  input.focus(); input.select();
  const commit = () => { track.name = input.value.trim() || track.name; render(); markDirty(); };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") commit(); else if (e.key === "Escape") render(); });
  input.addEventListener("blur", commit);
}

function resizeAll() {
  steps = bars * barCells();
  for (const t of tracks) {
    for (const g of [t.grid, t.half]) {
      if (!g) continue;
      for (let r = 0; r < g.length; r++) {
        const row = g[r];
        if (row.length < steps) while (row.length < steps) row.push(false);
        else row.length = steps;
      }
    }
  }
  render();
  rebuildSequence();
  updateTimeline(); // 마디 수가 바뀌면 타임라인 눈금도 갱신
  markDirty();
}

// 런타임 트랙 전부 비우기(곡 전환 시)
function clearTracks() {
  for (const t of tracks) disposeSynth(t.synth);
  tracks.length = 0;
}

// ══════════════════════════════════════════════════════════════
//  화면 그리기
// ══════════════════════════════════════════════════════════════
const tracksEl = document.getElementById("tracks");

// ── 작은 팝업 메뉴(트랙 ⋯ 메뉴 등) — 버튼 아래(공간 없으면 위)에 화면 고정 위치로 띄운다 ──
// items: [{ label, action, disabled?, danger? } | "-"(구분선)]. 같은 버튼을 다시 누르면 닫힌다.
let popMenuEl = null;
function closePopMenu() { if (popMenuEl) { popMenuEl.remove(); popMenuEl = null; } }
function openPopMenu(anchor, items) {
  const sameAnchor = popMenuEl && popMenuEl._anchor === anchor;
  closePopMenu();
  if (sameAnchor) return;
  const m = document.createElement("div");
  m.className = "popmenu";
  m.setAttribute("role", "menu");
  m._anchor = anchor;
  for (const it of items) {
    if (it === "-") { m.appendChild(Object.assign(document.createElement("div"), { className: "popmenu-sep" })); continue; }
    const b = document.createElement("button");
    b.type = "button"; b.textContent = it.label; b.disabled = !!it.disabled;
    b.setAttribute("role", "menuitem");
    if (it.danger) b.classList.add("danger");
    b.addEventListener("click", () => { closePopMenu(); it.action(); });
    m.appendChild(b);
  }
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  const left = Math.min(window.innerWidth - m.offsetWidth - 8, Math.max(8, r.right - m.offsetWidth));
  let top = r.bottom + 4;
  if (top + m.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - m.offsetHeight - 4);
  m.style.left = left + "px"; m.style.top = top + "px";
  popMenuEl = m;
  const first = m.querySelector("button:not(:disabled)");
  if (first) first.focus({ preventScroll: true });
}
// 메뉴 밖을 누르거나, Esc, 창 크기 변경·페이지 스크롤이면 닫는다(고정 위치라 버튼과 어긋나므로).
document.addEventListener("pointerdown", (e) => {
  if (popMenuEl && !popMenuEl.contains(e.target) && !popMenuEl._anchor.contains(e.target)) closePopMenu();
}, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePopMenu(); });
window.addEventListener("resize", closePopMenu);
window.addEventListener("scroll", closePopMenu);

// ── 고스트 노트: 다른 멜로디 트랙의 음을 흐리게 겹쳐 보여 준다(FL Studio 'Ghost notes') ──
// 멜로디·베이스·화음이 서로 어떻게 맞물리는지, 트랙을 오가며 눈으로 맞추지 않고 바로 보면서 찍게 하려고.
// 뷰 설정이라 곡이 아니라 브라우저에 저장. 드럼은 줄 의미가 달라 대상·출처 모두에서 뺀다.
const LS_GHOST = "musik-maker.ghost";
let ghostOn = lsGet(LS_GHOST) === "1";
let ghostRaf = 0;
function scheduleGhosts() { // 한 프레임에 한 번만(연속 변경·재그리기를 묶음)
  if (ghostRaf) return;
  ghostRaf = requestAnimationFrame(() => { ghostRaf = 0; refreshGhosts(); });
}
// 칸마다 '음이 있는 멜로디 트랙 수'를 한 번 세고, 트랙별로 (전체 − 자기 것) > 0 인 칸을 고스트로.
// 바뀐 칸만 class를 고친다(t._ghost=지금 칠해진 칸 키 Set). 다시 그려져 칸 요소가 새것이면 처음부터 칠한다.
function refreshGhosts() {
  const melody = tracks.filter((t) => t.type === "melody" && t.grid);
  const cnt = new Map(); // key(r*100000+c) → 그 칸에 음이 있는 멜로디 트랙 수
  const own = (t, r, c) => !!(t.grid[r] && t.grid[r][c]) || !!(t.half && t.half[r] && t.half[r][c]);
  if (ghostOn && melody.length > 1) {
    for (const t of melody) for (let r = 0; r < t.grid.length; r++) for (let c = 0; c < t.grid[r].length; c++) {
      if (own(t, r, c)) { const k = r * 100000 + c; cnt.set(k, (cnt.get(k) || 0) + 1); }
    }
  }
  for (const t of tracks) {
    if (!t.cellEls) continue;
    const prev = t._ghostEls === t.cellEls && t._ghost ? t._ghost : new Set();
    const next = new Set();
    if (t.type === "melody") for (const [k, n] of cnt) {
      const r = Math.floor(k / 100000), c = k % 100000;
      if (n - (own(t, r, c) ? 1 : 0) > 0) next.add(k);
    }
    for (const k of prev) if (!next.has(k)) { const el = t.cellEls[Math.floor(k / 100000)]?.[k % 100000]; if (el) el.classList.remove("ghost"); }
    for (const k of next) if (!prev.has(k)) { const el = t.cellEls[Math.floor(k / 100000)]?.[k % 100000]; if (el) el.classList.add("ghost"); }
    t._ghost = next; t._ghostEls = t.cellEls;
  }
}
const ghostBtn = document.getElementById("ghostBtn");
function updateGhostUI() {
  if (!ghostBtn) return;
  ghostBtn.classList.toggle("active", ghostOn);
  ghostBtn.textContent = ghostOn ? "👻 고스트 ●" : "👻 고스트 ○";
}
if (ghostBtn) ghostBtn.addEventListener("click", () => {
  ghostOn = !ghostOn;
  lsSet(LS_GHOST, ghostOn ? "1" : "0");
  updateGhostUI();
  refreshGhosts();
  showToast(ghostOn ? "고스트 켜짐 — 다른 멜로디 트랙의 음이 옅은 띠로 보입니다" : "고스트 꺼짐");
});
updateGhostUI();

function render() {
  tracksEl.innerHTML = "";
  for (const track of tracks) tracksEl.appendChild(renderTrack(track));
  // 트랙 목록 맨 아래에도 '＋ 트랙 추가'(GarageBand·BandLab처럼 — 마지막 트랙 다음이 새 트랙을 찾는 자리)
  const addBottom = document.createElement("button");
  addBottom.className = "add-track-bottom";
  addBottom.type = "button";
  addBottom.textContent = "＋ 트랙 추가";
  addBottom.addEventListener("click", () => {
    if (!editMode) { hintLocked(); return; } // CSS 잠금은 마우스만 막는다 — Tab+Enter 우회 방지
    addTrack("melody");
    // 새 트랙 머리(이름·악기)가 고정 상단바 바로 아래 보이게. scrollIntoView는 트랙이 화면보다 길면
    // 머리를 상단바 뒤에 숨기므로 직접 계산한다. 이미 보이면 화면을 흔들지 않는다.
    const last = [...tracksEl.querySelectorAll(".track")].pop();
    const sticky = document.querySelector(".topsticky");
    if (last) {
      const offset = (sticky ? sticky.getBoundingClientRect().height : 0) + 8;
      const top = last.getBoundingClientRect().top;
      if (top < offset || top > innerHeight - 120) window.scrollBy({ top: top - offset, behavior: "smooth" });
    }
  });
  tracksEl.appendChild(addBottom);
  scheduleGhosts();             // 새 칸 요소에 고스트 다시 칠하기
  prevPlayheadCol = -1;         // 셀이 새로 그려졌으니 노란 열 다시 칠한다
  if (typeof markPlayheadColumn === "function") markPlayheadColumn();
  prevEditCol = -1;             // 초록 편집 열도 다시 칠한다
  if (typeof markEditColumn === "function") markEditColumn();
}

function renderTrack(track) {
  const rows = track.type === "drums" ? DRUM_ROWS : MELODY_NOTES;
  const collapsed = !!track.collapsed;
  const wrap = document.createElement("section");
  wrap.className = "track" + (trackSilenced(track) ? " muted" : "") + (track.solo ? " soloed" : "") + (collapsed ? " collapsed" : "");
  // 트랙 색: 헤더 왼쪽 띠·노트·반칸 노트가 이 변수를 쓴다(드럼도 같은 색)
  const tcol = trackColor(track);
  wrap.style.setProperty("--track-color", tcol);
  wrap.style.setProperty("--on", tcol);
  wrap.style.setProperty("--on-drum", tcol);

  // 헤더: 자주 쓰는 것(사운드·볼륨·음소거·솔로·잔향·선택이동)만 두고, 드문 것(이름·순서·복제·색·삭제)은 ⋯ 메뉴로
  // (GarageBand·BandLab의 트랙 헤더 방식 — 버튼이 많아 두세 줄로 접히던 것을 한 줄에 가깝게).
  const head = document.createElement("div");
  head.className = "track-head";

  // 접기/펼치기 토글
  const toggle = document.createElement("button");
  toggle.className = "t-collapse";
  toggle.textContent = collapsed ? "▸" : "▾";
  toggle.title = collapsed ? "펼치기" : "접기";
  toggle.addEventListener("click", () => { track.collapsed = !track.collapsed; render(); markDirty(); });
  head.appendChild(toggle);

  // 이름 — 더블클릭하면 이름 변경(⋯ 메뉴에도 있음)
  const nameSpan = document.createElement("span");
  nameSpan.className = "name";
  nameSpan.textContent = track.name;
  nameSpan.title = "더블클릭해서 이름 변경";
  nameSpan.addEventListener("dblclick", () => { if (!editMode) { hintLocked(); return; } startTrackRename(head, nameSpan, null, track); });
  head.appendChild(nameSpan);

  head.appendChild(Object.assign(document.createElement("span"), { className: "spacer" }));

  // 사운드(악기) 선택 — 모든 트랙 공통. 기본 악기 + 내가 만든 소리 + 드럼.
  // 드럼↔멜로디는 격자 줄 구성이 달라서 바꾸면 그 트랙의 격자는 새로 시작된다.
  const sel = document.createElement("select");
  sel.className = "t-sound";
  sel.title = "이 트랙의 소리(악기)";
  const curVal = track.type === "drums" ? "drums" : track.instrument;
  const addOpt = (val, lbl) => {
    const o = document.createElement("option");
    o.value = val; o.textContent = lbl;
    if (val === curVal) o.selected = true;
    sel.appendChild(o);
  };
  for (const [val, lbl] of [["piano", "피아노"], ["synth", "신스"], ["pluck", "플럭"], ["bass", "베이스"], ["guitar", "기타(통기타)"], ["wind", "클라리넷"]]) addOpt(val, lbl);
  for (const snd of soundLib) addOpt("snd:" + snd.id, (snd.kind === "sample" ? "🎵 " : "🎹 ") + snd.name);
  addOpt("__manage", "🎹 소리 만들기·편집…");
  addOpt("drums", "드럼");

  sel.addEventListener("change", () => {
    const v = sel.value;
    if (v === "__manage") { sel.value = curVal; openSoundManager(); return; } // 관리자만 열고 트랙은 그대로
    const newType = v === "drums" ? "drums" : "melody";
    if (newType !== track.type) {
      // 줄 의미가 달라지므로 격자를 새로 시작(빈 격자)
      track.type = newType;
      const nrows = newType === "drums" ? DRUM_ROWS : MELODY_NOTES;
      track.grid = nrows.map(() => new Array(steps).fill(false));
      track.half = nrows.map(() => new Array(steps).fill(false));
    }
    track.instrument = newType === "drums" ? null : v; // v는 기본악기 또는 "snd:<id>"
    track.synth = buildSynth(track);
    render();       // 격자·'음색' 버튼 갱신
    markDirty();
  });
  head.appendChild(sel);

  // 커스텀 소리를 쓰는 트랙이면 그 소리를 바로 편집하는 버튼(펼친 상태에서만)
  if (!collapsed && track.type === "melody" && trackSound(track)) {
    const toneBtn = document.createElement("button");
    toneBtn.textContent = "🎹 음색";
    toneBtn.addEventListener("click", () => openSoundEditor(trackSound(track)));
    head.appendChild(toneBtn);
  }

  // 트랙 볼륨(소리 크기) — 접힘/펼침 모두 표시(믹싱). 숫자 + 초기화 버튼 포함.
  const fmtDb = (v) => (v > 0 ? "+" : "") + Math.round(v) + "dB";
  const volWrap = document.createElement("div");
  volWrap.className = "t-vol";
  volWrap.title = "트랙 소리 크기 (더블클릭하면 0dB)";
  const volIn = document.createElement("input");
  volIn.type = "range"; volIn.min = -30; volIn.max = 6; volIn.step = 1;
  volIn.value = track.volume ?? 0;
  const volVal = document.createElement("span");
  volVal.className = "t-vol-val";
  volVal.textContent = fmtDb(track.volume ?? 0);
  volIn.addEventListener("input", () => { setTrackVolume(track, Number(volIn.value)); volVal.textContent = fmtDb(volIn.value); markDirty(); });
  // 초기화 버튼 대신 DAW 관례대로 더블클릭 = 0dB(헤더 폭 절약)
  volIn.addEventListener("dblclick", () => { volIn.value = 0; setTrackVolume(track, 0); volVal.textContent = fmtDb(0); markDirty(); });
  volWrap.appendChild(Object.assign(document.createElement("span"), { className: "t-vol-ico", textContent: "🔊" }));
  volWrap.appendChild(volIn);
  volWrap.appendChild(volVal);
  head.appendChild(volWrap);

  // 음소거·솔로 — 편집 잠금 상태에서도 쓸 수 있다(듣기/믹싱 컨트롤). 아이콘은 GarageBand와 같은 스피커·헤드폰.
  const muteBtn = document.createElement("button");
  muteBtn.className = "t-mute" + (track.muted ? " active" : "");
  muteBtn.textContent = "🔇";
  muteBtn.title = track.muted ? "음소거 해제" : "음소거";
  muteBtn.setAttribute("aria-pressed", String(!!track.muted));
  muteBtn.addEventListener("click", () => { track.muted = !track.muted; render(); markDirty(); });
  head.appendChild(muteBtn);

  const soloBtn = document.createElement("button");
  soloBtn.className = "t-solo" + (track.solo ? " active" : "");
  soloBtn.textContent = "🎧";
  soloBtn.title = track.solo ? "솔로 해제" : "솔로 — 이 트랙만 듣기(여러 트랙 가능, 저장 안 됨)";
  soloBtn.setAttribute("aria-pressed", String(!!track.solo));
  soloBtn.addEventListener("click", () => { track.solo = !track.solo; render(); }); // 듣기 상태라 저장·실행취소 대상 아님
  head.appendChild(soloBtn);

  // 트랙 잔향(리버브) 토글 — 켜면 소리에 꼬리가 붙어 더 오래 울린다. 재생성 없이 라이브 적용.
  const revBtn = document.createElement("button");
  const setRevLabel = () => {
    revBtn.textContent = track.reverb ? "잔향 ●" : "잔향 ○";
    revBtn.classList.toggle("active", !!track.reverb);
  };
  revBtn.className = "t-rev";
  setRevLabel();
  revBtn.title = "이 트랙에 잔향(리버브)을 켜고 끕니다";
  revBtn.addEventListener("click", () => { setTrackReverb(track, !track.reverb); setRevLabel(); markDirty(); });
  head.appendChild(revBtn);

  if (!collapsed) {
    // 이 트랙만의 노트 이동 모드. 다른 트랙이 이동 모드면 이 버튼은 잠근다(한 번에 한 트랙).
    const moveTBtn = document.createElement("button");
    const activeHere = moveMode && mvTrack === track;
    moveTBtn.className = "t-move" + (activeHere ? " active" : "");
    moveTBtn.textContent = activeHere ? "✥ 선택이동 중" : "✥ 선택이동";
    moveTBtn.title = "이 트랙에서 노트 범위를 골라 옮깁니다";
    if (moveMode && !activeHere) moveTBtn.disabled = true; // 다른 트랙 이동 중
    moveTBtn.addEventListener("click", () => {
      if (moveMode && mvTrack === track) exitMoveMode(true);
      else if (!moveMode) enterMoveMode(track);
    });
    head.appendChild(moveTBtn);
  }

  // ⋯ 트랙 메뉴: 이름 변경·순서·복제·색·삭제(드물게 쓰는 것)
  const idx = tracks.indexOf(track);
  const moreBtn = document.createElement("button");
  moreBtn.className = "t-icon t-more";
  moreBtn.textContent = "⋯";
  moreBtn.title = "트랙 메뉴 (이름 변경·순서·복제·색·삭제)";
  moreBtn.setAttribute("aria-haspopup", "menu");
  moreBtn.addEventListener("click", () => openPopMenu(moreBtn, [
    { label: "✎ 이름 변경", action: () => startTrackRename(head, nameSpan, null, track) },
    { label: "▲ 위로", disabled: idx <= 0, action: () => moveTrack(track, -1) },
    { label: "▼ 아래로", disabled: idx >= tracks.length - 1, action: () => moveTrack(track, 1) },
    { label: "⧉ 트랙 복제", action: () => duplicateTrack(track) },
    { label: "🎨 색 바꾸기", action: () => { track.color = ((track.color ?? 0) + 1) % TRACK_COLORS.length; render(); markDirty(); } },
    "-",
    { label: "🗑 트랙 삭제", danger: true, action: () => { if (confirm(`"${track.name}" 트랙을 삭제할까요?\n(실행 취소 ↶로 되돌릴 수 있어요)`)) removeTrack(track.id); } },
  ]));
  head.appendChild(moreBtn);

  wrap.appendChild(head);

  track.cellEls = []; track.rulerEls = []; track.labelEls = []; track._hover = null;
  if (collapsed) return wrap; // 접힘: 헤더(이름·음원·음소거·순서)만, 격자는 그리지 않음

  const grid = document.createElement("div");
  grid.className = "grid in-scroller" + (splitOn() ? " zoomed" : ""); // 스크롤은 바깥 hscroll/vscroll이 맡는다
  grid.style.gridTemplateColumns = `auto repeat(${steps}, ${zoomW}px)`; // 가로 줌: 칸 너비 고정 → 넘치면 가로 스크롤
  grid.style.setProperty("--cell-h", zoomH + "px"); // 세로 줌: 칸 높이

  // 마디 번호 눈금자(GarageBand·FL·BeepBox) — 격자 맨 윗줄에 고정(sticky)돼 세로로 스크롤해도 보인다.
  // 지금 몇 마디인지 바로 알 수 있고, 누르면 재생 위치를 그 칸으로 옮긴다(재생 중이면 거기서 이어 재생).
  const corner = document.createElement("div");
  corner.className = "ruler-corner";
  grid.appendChild(corner);
  track.rulerEls = [];
  for (let c = 0; c < steps; c++) {
    const rc = document.createElement("div");
    const isBar = c % barCells() === 0;
    rc.className = "ruler-cell" + (isBar ? " bar" : c % beatUnit === 0 ? " beat" : "");
    if (isBar) rc.textContent = String(c / barCells() + 1);
    rc.title = stepToPos(c) + " — 눌러서 재생 위치를 여기로";
    rc._c = c;
    grid.appendChild(rc);
    track.rulerEls[c] = rc;
  }
  grid.addEventListener("click", (e) => {
    const rc = e.target.closest(".ruler-cell");
    if (!rc || grid._dragged) return; // 드래그 스크롤 끝의 click은 무시
    seekTo(rc._c);
  });

  // 조성이 켜지면 멜로디 줄은 '검은건반' 대신 '조성 안/밖'으로 구분한다(근음 줄은 강조).
  const useScale = track.type === "melody" && scaleOn();
  track.labelEls = [];
  rows.forEach((rowName, r) => {
    const rowOff = useScale && !inScale(rowName);
    const rowRoot = useScale && isScaleRoot(rowName);
    const label = document.createElement("div");
    label.className = "label-cell playable"
      + (track.type === "melody" && !useScale && isSharp(rowName) ? " sharp" : "")
      + (rowOff ? " off-scale" : "") + (rowRoot ? " root-row" : "");
    label.textContent = rowName;
    label.title = "눌러서 이 음 소리 듣기";
    // 음 이름을 누르면 그 줄의 소리를 미리 듣는다(편집 잠금과 무관 — 수정이 아니라 소리 확인).
    label.addEventListener("click", async () => { await Tone.start(); preview(track, r); });
    grid.appendChild(label);
    track.labelEls[r] = label;

    track.cellEls[r] = [];
    for (let c = 0; c < steps; c++) {
      const cell = document.createElement("div");
      cell.className = "cell";
      if (track.type === "drums") cell.classList.add("drum");
      else if (useScale) cell.classList.add(rowOff ? "off-scale" : rowRoot ? "root-row" : "in-scale");
      else if (isSharp(rowName)) cell.classList.add("black-key");
      // 마디선(굵게, barCells칸마다)이 박자선(얕게, beatUnit칸마다)보다 우선
      if (c % barCells() === 0) cell.classList.add("bar");
      else if (c % beatUnit === 0) cell.classList.add("beat");
      if (track.grid[r][c]) cell.classList.add("on");
      if (track.half && track.half[r][c]) cell.classList.add("half-on"); // 반칸(32분음표) 노트 — 줌과 무관하게 항상 표시
      cell._r = r; cell._c = c; cell._track = track; // 탭 위임·이동 모드에서 좌표/트랙 조회
      grid.appendChild(cell);
      track.cellEls[r][c] = cell;
    }
  });

  // 격자 오른쪽 끝: 곡 길이(마디) ＋/－. 오른쪽으로 스크롤하면 나온다. 위에 고정(sticky)돼 세로로 스크롤해도 보임.
  const barCtl = document.createElement("div");
  barCtl.className = "bar-ctl";
  const barPlus = document.createElement("button");
  barPlus.textContent = "＋"; barPlus.title = "1마디 늘리기";
  barPlus.addEventListener("click", () => changeBars(1));
  const barLabel = document.createElement("span");
  barLabel.className = "bar-ctl-label";
  barLabel.textContent = bars + "마디";
  const barMinus = document.createElement("button");
  barMinus.textContent = "－"; barMinus.title = "1마디 줄이기"; barMinus.disabled = bars <= 1;
  barMinus.addEventListener("click", () => changeBars(-1));
  barCtl.append(barPlus, barLabel, barMinus);

  // 가로·세로를 한 컨테이너에서 스크롤(양축 touch-action 허용). 멜로디는 tall(세로 스크롤).
  const box = document.createElement("div");
  box.className = "gridscroll" + (track.type === "melody" ? " tall" : "") + (moveMode && mvTrack === track ? " move-active" : "");
  box.appendChild(grid);
  box.appendChild(barCtl); // 격자 오른쪽에 이어 붙음(flex row)
  track._hscroll = box; // '트랙 고정' 가로 동기화 대상(같은 요소가 세로도 스크롤)
  box.addEventListener("scroll", () => {
    track._scrollTop = box.scrollTop;
    track._scrollLeft = box.scrollLeft;
    syncTracksHorizontally(box); // '트랙 고정'이 켜져 있으면 나머지 트랙 가로도 맞춘다
  });
  enableDragScroll(box, grid, track); // 마우스 가로·세로 드래그 스크롤(grid._dragged로 클릭 취소)
  enableCellTap(grid, track); // 관대한 탭으로 음 찍기(살짝 움직이거나 오래 눌러도 인식)
  // 마우스를 올린 칸의 음 이름·마디 눈금을 밝힌다(FL 피아노롤처럼 — 몇 번째 줄·칸인지 눈으로 따라가지 않게)
  grid.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse") return;
    const cell = e.target.closest(".cell");
    setGridHover(track, cell ? cell._r : -1, cell ? cell._c : -1);
  });
  grid.addEventListener("pointerleave", () => setGridHover(track, -1, -1));
  // 사용자가 직접 격자를 움직이면 잠깐 '재생 따라가기'를 멈춘다(손으로 보는 곳을 빼앗지 않게)
  const userTouch = () => { followPausedUntil = Date.now() + FOLLOW_PAUSE_MS; };
  box.addEventListener("wheel", userTouch, { passive: true });
  box.addEventListener("pointerdown", userTouch);

  const rowH = zoomH + 2; // 셀 높이 + 간격 2 (세로 줌 반영)
  const defTop = track.type === "melody" ? Math.max(0, MELODY_NOTES.indexOf(DEFAULT_TOP_NOTE) * rowH) : 0;
  requestAnimationFrame(() => {
    box.scrollTop = track._scrollTop != null ? track._scrollTop : defTop;
    if (track._scrollLeft != null) box.scrollLeft = track._scrollLeft;
  });
  wrap.appendChild(box);
  return wrap;
}

// 마우스로 격자를 끌면 스크롤(가로=시간 이동, 세로=음역 이동). 터치는 브라우저 기본 스크롤(pan-x pan-y)에 맡긴다.
// 이동 문턱(10px)을 넘어야 드래그로 보고 셀 탭(음 찍기)을 취소한다(flagEl._dragged).
// 문턱을 6→10으로 키운 이유: 클릭할 때 손이 살짝 흔들려도(≤10px) 음이 찍히도록.
function enableDragScroll(scrollEl, flagEl, track) {
  let st = null;
  scrollEl.addEventListener("pointerdown", (e) => {
    if (moveMode && mvTrack === track) return;             // 이동 중인 트랙만 드래그=선택/이동(다른 트랙은 정상 스크롤)
    if (noteAt(e.clientX, e.clientY, track)) return; // 노트(한 칸/반칸, 반칸 넘침 영역 포함) 위에서 시작 → 노트 끌기(스크롤 안 함)
    if (e.pointerType !== "mouse" || e.button !== 0) return; // 터치/펜은 기본 스크롤
    st = { x: e.clientX, y: e.clientY, left: scrollEl.scrollLeft, top: scrollEl.scrollTop, moved: false };
    flagEl._dragged = false;
  });
  scrollEl.addEventListener("pointermove", (e) => {
    if (!st) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y;
    if (!st.moved && Math.hypot(dx, dy) < 10) return;
    st.moved = true;
    flagEl._dragged = true;
    scrollEl.scrollLeft = st.left - dx;
    scrollEl.scrollTop = st.top - dy;
    try { scrollEl.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
  });
  const end = () => {
    if (st && st.moved) setTimeout(() => { flagEl._dragged = false; }, 0);
    st = null;
  };
  scrollEl.addEventListener("pointerup", end);
  scrollEl.addEventListener("pointercancel", end);
}

// 셀 '탭'으로 음 찍기 — 네이티브 click 대신 포인터로 판정해 관대하게 인식한다.
// grid에 위임: pointerdown에서 셀을 기억 → pointerup 때 이동이 TAP_SLOP 이내면 그 셀을 토글.
// 이 방식의 장점: (1) 홀드 시간 제한 없음(오래 눌러도 찍힘), (2) 살짝 움직여도(≤슬롭) 찍힘,
// (3) 터치에서 실제 스크롤이 시작되면 브라우저가 pointercancel을 주므로 스크롤과 확실히 구분된다.
// ══════════════════════════════════════════════════════════════
//  편집 모드 — 켜야만 노트/트랙을 수정할 수 있다(실수 편집 방지). 시작은 잠금.
//  재생·스크롤·공유·저장은 잠금 상태에서도 된다. 곡 내용엔 저장하지 않는 UI 상태.
// ══════════════════════════════════════════════════════════════
let editMode = false;
const editBtn = document.getElementById("editMode");
function setEditMode(on) {
  editMode = !!on;
  document.body.classList.toggle("locked", !editMode);
  editBtn.classList.toggle("active", editMode);
  editBtn.textContent = editMode ? "✏️ 편집 중" : "✏️ 편집";
  editBtn.title = editMode ? "편집 모드 켜짐 — 눌러서 잠급니다 (E)" : "편집 모드 꺼짐 — 눌러서 수정 허용 (E)";
  if (!editMode && moveMode) exitMoveMode(false); // 잠그면 진행 중인 이동 모드는 취소
}
editBtn.addEventListener("click", () => setEditMode(!editMode));
let _lockHintAt = 0;
function hintLocked() { // 잠금 상태에서 편집을 시도하면 안내(과도한 토스트 방지로 스로틀)
  const now = Date.now();
  if (now - _lockHintAt < 2000) return;
  _lockHintAt = now;
  showToast("편집모드 비활성화");
}

// ══════════════════════════════════════════════════════════════
//  가로 줌 — 칸(노트) 너비를 조절. 일정 이상 확대되면 칸을 반으로 쪼개(32분음표)
//  '반칸' 노트를 넣을 수 있다(칸 가운데 얇은 선 + 오른쪽 절반 클릭). 곡 내용 아닌 뷰 상태.
// ══════════════════════════════════════════════════════════════
const ZOOM_WIDTHS = [28, 36, 44, 60, 84, 120]; // 칸 너비 단계(px)
const SPLIT_MIN = 60;   // 이 너비 이상이면 반칸 분할이 켜진다
let zoomIdx = 2;        // 기본 44px
let zoomW = ZOOM_WIDTHS[zoomIdx];
const splitOn = () => zoomW >= SPLIT_MIN; // 반칸(32분음표) 넣기 가능 여부
function applyZoom() {
  zoomW = ZOOM_WIDTHS[zoomIdx];
  render();
  updateZoomUI();
  markDirty();
}
function zoomStep(dir) {
  const ni = Math.max(0, Math.min(ZOOM_WIDTHS.length - 1, zoomIdx + dir));
  if (ni === zoomIdx) return;
  zoomIdx = ni;
  applyZoom();
}
const zoomOutBtn = document.getElementById("zoomOut");
const zoomInBtn = document.getElementById("zoomIn");
const zoomLbl = document.getElementById("zoomLbl");
function updateZoomUI() {
  if (zoomOutBtn) zoomOutBtn.disabled = zoomIdx <= 0;
  if (zoomInBtn) zoomInBtn.disabled = zoomIdx >= ZOOM_WIDTHS.length - 1;
  if (zoomLbl) zoomLbl.textContent = splitOn() ? "반박자 ✓" : "노트 폭";
}
if (zoomOutBtn) zoomOutBtn.addEventListener("click", () => zoomStep(-1));
if (zoomInBtn) zoomInBtn.addEventListener("click", () => zoomStep(1));

// ── 세로 줌 — 칸(노트) 높이를 조절(음역을 더 크게 보거나, 더 많은 음을 한눈에). 뷰 상태.
const ZOOM_HEIGHTS = [16, 20, 24, 30, 38, 48]; // 칸 높이 단계(px)
let zoomHIdx = 2;      // 기본 24px
let zoomH = ZOOM_HEIGHTS[zoomHIdx];
function applyZoomV() {
  zoomH = ZOOM_HEIGHTS[zoomHIdx];
  render();
  updateZoomVUI();
  markDirty();
}
function zoomStepV(dir) {
  const ni = Math.max(0, Math.min(ZOOM_HEIGHTS.length - 1, zoomHIdx + dir));
  if (ni === zoomHIdx) return;
  zoomHIdx = ni;
  applyZoomV();
}
const zoomVOutBtn = document.getElementById("zoomVOut");
const zoomVInBtn = document.getElementById("zoomVIn");
function updateZoomVUI() {
  if (zoomVOutBtn) zoomVOutBtn.disabled = zoomHIdx <= 0;
  if (zoomVInBtn) zoomVInBtn.disabled = zoomHIdx >= ZOOM_HEIGHTS.length - 1;
}
if (zoomVOutBtn) zoomVOutBtn.addEventListener("click", () => zoomStepV(-1));
if (zoomVInBtn) zoomVInBtn.addEventListener("click", () => zoomStepV(1));

// ══════════════════════════════════════════════════════════════
//  조성(키·스케일) — 멜로디 격자에서 조성 밖 줄을 어둡게, 근음 줄을 강조(FL 스케일 하이라이트 방식).
//  37줄 반음이 전부 같아 보이면 초보자가 조성에 안 맞는 음을 찍기 쉬워서. 곡 내용이라 저장·공유에 담긴다.
//  스냅(선택)은 편집 도구 설정이라 곡이 아니라 브라우저에 저장한다.
// ══════════════════════════════════════════════════════════════
// ⚠ 순서 = 공유 코덱(v8)의 스케일 인덱스. 새 스케일은 맨 뒤에만 추가할 것(중간 삽입 시 옛 링크가 다른 스케일로 열림).
const SCALE_LIST = [
  { id: "none",      name: "조성 끔",   steps: null },
  { id: "major",     name: "장조",      steps: [0, 2, 4, 5, 7, 9, 11] },
  { id: "minor",     name: "단조",      steps: [0, 2, 3, 5, 7, 8, 10] },
  // chordParent: 7음이 아닌 스케일은 '한 칸 건너 쌓기'가 안 되므로 화음은 부모 7음 스케일에서 만든다(코드 스탬프).
  { id: "majPenta",  name: "장조 5음계", steps: [0, 2, 4, 7, 9], chordParent: "major" },
  { id: "minPenta",  name: "단조 5음계", steps: [0, 3, 5, 7, 10], chordParent: "minor" },
  { id: "blues",     name: "블루스",    steps: [0, 3, 5, 6, 7, 10], chordParent: "minor" },
  { id: "dorian",    name: "도리안",    steps: [0, 2, 3, 5, 7, 9, 10] },
  { id: "harmMinor", name: "화성 단조", steps: [0, 2, 3, 5, 7, 8, 11] },
];
let scaleRoot = 0;       // 근음 음높이(0=C … 11=B)
let scaleType = "none";  // SCALE_LIST의 id
const LS_SNAP = "musik-maker.scaleSnap";
let scaleSnap = lsGet(LS_SNAP) === "1";

const scaleOn = () => scaleType !== "none";
const pitchClassOf = (noteName) => NOTE_NAMES.indexOf(String(noteName).replace(/-?\d+$/, ""));
function inScale(noteName) {
  const sc = SCALE_LIST.find((s) => s.id === scaleType);
  if (!sc || !sc.steps) return true;
  return sc.steps.includes((pitchClassOf(noteName) - scaleRoot + 12) % 12);
}
const isScaleRoot = (noteName) => scaleOn() && pitchClassOf(noteName) === scaleRoot;
// 멜로디 행 r이 조성 밖이면 가장 가까운 조성 행으로. 같은 거리면 낮은 음(r+1 쪽) — 행 0이 가장 높은 음(C6).
function snapRow(r) {
  if (!scaleOn() || inScale(MELODY_NOTES[r])) return r;
  for (let d = 1; d < 12; d++) {
    if (r + d < MELODY_NOTES.length && inScale(MELODY_NOTES[r + d])) return r + d;
    if (r - d >= 0 && inScale(MELODY_NOTES[r - d])) return r - d;
  }
  return r;
}

const scaleRootSel = document.getElementById("scaleRoot");
const scaleTypeSel = document.getElementById("scaleType");
const scaleSnapBtn = document.getElementById("scaleSnap");
if (scaleRootSel) NOTE_NAMES.forEach((n, i) => scaleRootSel.appendChild(Object.assign(document.createElement("option"), { value: i, textContent: n })));
if (scaleTypeSel) SCALE_LIST.forEach((s) => scaleTypeSel.appendChild(Object.assign(document.createElement("option"), { value: s.id, textContent: s.name })));
function updateScaleUI() {
  if (scaleRootSel) { scaleRootSel.value = String(scaleRoot); scaleRootSel.disabled = !scaleOn(); }
  if (scaleTypeSel) scaleTypeSel.value = scaleType;
  if (scaleSnapBtn) {
    scaleSnapBtn.disabled = !scaleOn();
    scaleSnapBtn.classList.toggle("active", scaleSnap && scaleOn());
    scaleSnapBtn.textContent = scaleSnap ? "🧲 스냅 ●" : "🧲 스냅 ○";
  }
}
function setScale(root, type) {
  scaleRoot = ((Number(root) % 12) + 12) % 12;
  scaleType = SCALE_LIST.some((s) => s.id === type) ? type : "none";
  updateScaleUI();
  render();      // 행 색(조성 안/밖·근음) 다시 칠하기
  markDirty();
}
if (scaleRootSel) scaleRootSel.addEventListener("change", () => setScale(scaleRootSel.value, scaleType));
if (scaleTypeSel) scaleTypeSel.addEventListener("change", () => setScale(scaleRoot, scaleTypeSel.value));
if (scaleSnapBtn) scaleSnapBtn.addEventListener("click", () => {
  scaleSnap = !scaleSnap;
  lsSet(LS_SNAP, scaleSnap ? "1" : "0");
  updateScaleUI();
  showToast(scaleSnap ? "스냅 켜짐 — 조성 밖 줄에 찍으면 가장 가까운 조성 음으로 붙습니다" : "스냅 꺼짐");
});
updateScaleUI();

// ── 코드 스탬프: 빈 칸을 한 번 누르면 그 음을 근음으로 화음을 통째로 찍는다(FL Chord stamp 방식) ──
// 화음을 음 하나씩 맞춰 찍는 건 초보자에게 가장 어려운 부분이라서. 조성이 켜져 있으면 '스케일 음을 한 칸씩 건너'
// 쌓아(다이어토닉) 저절로 조성에 맞는 장/단/감화음이 되고, 꺼져 있으면 장3화음·속7화음으로 쌓는다.
// 편집 도구 설정이라 곡이 아니라 브라우저에 저장한다(스냅과 같음). 드럼·노트 드래그·선택이동엔 적용 안 함.
const CHORD_MODES = [
  { id: "single", name: "단음" },
  { id: "triad",  name: "3화음" },
  { id: "seventh", name: "7화음" },
  { id: "power",  name: "파워(1·5)" },
  { id: "octave", name: "옥타브" },
];
const LS_CHORD = "musik-maker.chordMode";
let chordMode = CHORD_MODES.some((m) => m.id === lsGet(LS_CHORD)) ? lsGet(LS_CHORD) : "single";
// 화음을 쌓을 7음 스케일(근음 기준 반음 목록). 조성 끔이면 null.
function chordScaleSteps() {
  const sc = SCALE_LIST.find((s) => s.id === scaleType);
  if (!sc || !sc.steps) return null;
  if (sc.steps.length === 7) return sc.steps;
  const parent = SCALE_LIST.find((s) => s.id === sc.chordParent);
  return parent ? parent.steps : null;
}
// 근음 대비 반음 간격 목록(근음=0). 근음이 조성 밖이거나 조성 끔이면 장3화음/속7화음.
function chordOffsets(rootNoteName) {
  if (chordMode === "power") return [0, 7];
  if (chordMode === "octave") return [0, 12];
  if (chordMode !== "triad" && chordMode !== "seventh") return [0];
  const n = chordMode === "seventh" ? 4 : 3;
  const steps = chordScaleSteps();
  const deg = steps ? steps.indexOf((pitchClassOf(rootNoteName) - scaleRoot + 12) % 12) : -1;
  if (deg < 0) return [0, 4, 7, 10].slice(0, n);
  const offs = [];
  for (let k = 0; k < n; k++) {
    const idx = deg + 2 * k; // 스케일 음을 한 칸씩 건너뛴다(1·3·5·7도)
    offs.push(steps[idx % 7] + 12 * Math.floor(idx / 7) - steps[deg]);
  }
  return offs;
}
// 근음 행 r에서 찍을 행 목록(근음 먼저). 행 0이 가장 높은 음이라 위로 쌓으면 r - 반음.
// 맨 위(C6)를 넘는 음은 한 옥타브 내려 자리바꿈으로 넣는다(화음이 잘려 나가지 않게). 겹치면 한 번만.
function chordRows(r) {
  const out = [];
  for (const s of chordOffsets(MELODY_NOTES[r])) {
    let row = r - s;
    while (row < 0) row += 12;
    if (row < MELODY_NOTES.length && !out.includes(row)) out.push(row);
  }
  return out;
}
const chordModeSel = document.getElementById("chordMode");
if (chordModeSel) {
  CHORD_MODES.forEach((m) => chordModeSel.appendChild(Object.assign(document.createElement("option"), { value: m.id, textContent: m.name })));
  chordModeSel.value = chordMode;
  chordModeSel.addEventListener("change", () => {
    chordMode = CHORD_MODES.some((m) => m.id === chordModeSel.value) ? chordModeSel.value : "single";
    lsSet(LS_CHORD, chordMode);
    updateControlsSummary();
    if (chordMode === "single") showToast("단음 — 한 번에 한 음씩 찍습니다");
    else showToast(`${chordModeSel.selectedOptions[0].textContent} — 빈 칸을 누르면 그 음 위로 화음이 한 번에 찍힙니다` +
      (scaleOn() || chordMode === "power" || chordMode === "octave" ? "" : " (조성을 켜면 조성에 맞게 쌓아요)"));
  });
}

const TAP_SLOP = 12; // 이 픽셀 이내로 움직인 손뗌은 탭으로 본다(스크롤/드래그와 구분).
const HOLD_MS = 600; // 기존 노트를 이만큼 '길게 눌러야' 드래그 이동(수정)이 켜진다(실수 이동 방지).
function clearHold(tap) { // 길게누르기 타이머 해제 + '이동 준비' 표시 제거
  if (!tap) return;
  if (tap.holdTimer) { clearTimeout(tap.holdTimer); tap.holdTimer = null; }
  if (tap.cell) tap.cell.classList.remove("note-armed");
}
function enableCellTap(grid, track) {
  let tap = null;
  grid.addEventListener("pointerdown", (e) => {
    if (moveMode && mvTrack === track) { moveDown(e, grid, track); return; } // 이 트랙 이동 모드
    const cell = e.target.closest(".cell");
    // 잠금 상태에서도 탭을 추적한다(스크롤과 구분) — 실제로 찍으려 한 탭에서만 pointerup에서 안내한다.
    // 누른 위치의 '노트'를 콕 집는다(반칸이 다음 칸으로 넘쳐 보이는 것까지 감안). 없으면 null.
    const hit = cell ? noteAt(e.clientX, e.clientY, track) : null;
    tap = cell ? { id: e.pointerId, x: e.clientX, y: e.clientY, cell, moved: false, hit, armed: false, holdTimer: null } : null;
    // 노트 위(한 칸/반칸)를 누르면 HOLD_MS 뒤 '이동 준비'(armed) — 그때부터 드래그하면 그 노트만 옮겨진다. (편집 모드에서만)
    if (editMode && tap && tap.hit && !moveMode) {
      tap.holdTimer = setTimeout(() => { if (tap) { tap.armed = true; tap.cell.classList.add("note-armed"); } }, HOLD_MS);
    }
  });
  grid.addEventListener("pointermove", (e) => {
    if (moveDrag && moveDrag.grid === grid) { moveMoveEv(e); return; }
    if (noteDrag && noteDrag.grid === grid && noteDrag.id === e.pointerId) { noteDragMove(e); return; }
    if (!tap || e.pointerId !== tap.id) return;
    if (Math.abs(e.clientX - tap.x) > TAP_SLOP || Math.abs(e.clientY - tap.y) > TAP_SLOP) {
      // 잡은 노트를 '길게 누른 뒤(armed)' 드래그하면 그 노트 하나만 끌어 옮긴다.
      if (tap.hit && !moveMode && tap.armed) {
        clearHold(tap);
        startNoteDrag(e, grid, track, tap.hit); // 잡은 노트({r,c,isHalf})를 끈다
        tap = null;
      }
      else { clearHold(tap); tap.moved = true; } // 아직 준비 전 움직임 → 스크롤로 취급(노트 안 옮김)
    }
  });
  grid.addEventListener("pointercancel", () => { clearHold(tap); tap = null; }); // 스크롤 시작 등 → 탭 취소
  grid.addEventListener("pointerup", async (e) => {
    if (moveDrag && moveDrag.grid === grid) { moveUpEv(e, grid); return; }
    if (noteDrag && noteDrag.grid === grid && noteDrag.id === e.pointerId) { noteDragUp(e, grid); return; }
    if (!tap || e.pointerId !== tap.id) return;
    const t = tap; clearHold(t); tap = null;
    if (t.armed) return; // 길게 눌러 '집었다가' 제자리에서 뗌 → 삭제/토글 없이 그대로 둔다
    if (t.moved || grid._dragged) return; // 드래그(스크롤)면 음 안 찍음
    const cell = t.cell, r = cell._r, c = cell._c;
    if (r == null || c == null) return;
    // 진짜 탭(움직임 없는 손뗌)인데 편집이 잠겨 있으면 → 여기서만 안내(스크롤/터치엔 안 뜸).
    if (!editMode) { hintLocked(); return; }
    // 1) 누른 자리에 '보이는 노트'가 있으면 그 노트를 지운다(반칸 넘침까지 정확히 판정).
    if (t.hit) {
      (t.hit.isHalf ? track.half : track.grid)[t.hit.r][t.hit.c] = false;
      const hc = track.cellEls[t.hit.r] && track.cellEls[t.hit.r][t.hit.c];
      if (hc) hc.classList.toggle(t.hit.isHalf ? "half-on" : "on", false);
      markDirty();
      return;
    }
    // 2) 빈 자리 → 놓기. 반박자 분할(splitOn)이고 칸 오른쪽 절반이면 반칸, 아니면 한 칸.
    const rect = cell.getBoundingClientRect();
    const useHalf = splitOn() && (t.x >= rect.left + rect.width / 2);
    // 스냅이 켜져 있으면 조성 밖 줄에 찍은 음을 가장 가까운 조성 음 줄로 옮겨 놓는다(가로 위치는 그대로).
    const sr = track.type === "melody" && scaleSnap ? snapRow(r) : r;
    // 코드 스탬프: 멜로디면 근음(sr) 위로 화음 행들을 함께 찍는다(단음 모드면 [sr] 하나). 반칸이면 화음 전체가 반칸.
    const rowsToSet = track.type === "melody" ? chordRows(sr) : [sr];
    const arr = useHalf ? track.half : track.grid;
    for (const row of rowsToSet) {
      arr[row][c] = true;
      const target = (track.cellEls[row] && track.cellEls[row][c]) || (row === r ? cell : null);
      if (target) target.classList.toggle(useHalf ? "half-on" : "on", true);
    }
    showEditMarker(c); // 찍은 칸이 플레이바 어디인지 별도 표식(재생 핸들은 안 옮김)
    // pointerup은 사용자 제스처 → 오디오 컨텍스트를 켠 뒤 미리듣기(첫 음 무음 방지).
    await Tone.start(); preview(track, rowsToSet.length > 1 ? rowsToSet : sr);
    markDirty();
  });
}

// ── 기존 노트 한 개를 끌어 옮기기(일반 모드) ──────────────────
// 잡은 노트(hit)를 들어내고, 끄는 동안 현재 위치에 '실제로' 다시 찍어 미리보기한다(반박자 위치까지).
// gridSnap/halfSnap은 드래그 시작 시점의 격자 복사 — 매 이동마다 복원 후 다시 찍어 지나온 자리를 안 망친다.
let noteDrag = null; // { id, grid, track, srcR, srcC, srcHalf, curR, curC, curHalf, gridSnap, halfSnap }
function startNoteDrag(e, grid, track, hit) {
  noteDrag = {
    id: e.pointerId, grid, track,
    srcR: hit.r, srcC: hit.c, srcHalf: hit.isHalf,
    curR: hit.r, curC: hit.c, curHalf: hit.isHalf,
    gridSnap: track.grid.map((row) => row.slice()),
    halfSnap: track.half ? track.half.map((row) => row.slice()) : null,
  };
  try { grid.setPointerCapture(e.pointerId); } catch (x) {}
  e.preventDefault();
  stampNoteDrag(); // 시작 즉시 미리보기(원 위치에 그대로) 렌더
}
// 스냅샷 복원 → 원래 노트 들어냄 → 현재 위치에 다시 찍기 → 화면 갱신
function stampNoteDrag() {
  const t = noteDrag.track;
  for (let r = 0; r < t.grid.length; r++) for (let c = 0; c < t.grid[r].length; c++) {
    t.grid[r][c] = noteDrag.gridSnap[r][c];
    if (t.half && noteDrag.halfSnap) t.half[r][c] = noteDrag.halfSnap[r][c];
  }
  (noteDrag.srcHalf ? t.half : t.grid)[noteDrag.srcR][noteDrag.srcC] = false; // 원래 노트 들어냄
  const rr = noteDrag.curR, cc = noteDrag.curC;
  if (rr >= 0 && rr < t.grid.length && cc >= 0 && cc < steps) {
    (noteDrag.curHalf ? t.half : t.grid)[rr][cc] = true; // 현재 위치에 놓기(겹치면 덮어씀)
  }
  refreshTrackCells(t);
}
function noteDragMove(e) {
  const hitAt = cellAt(e.clientX, e.clientY, noteDrag.track);
  if (!hitAt) return; // 격자 밖·스크롤바 위 → 마지막 위치 유지
  // 스냅: 끌어서 조성 밖 줄로 가면 가장 가까운 조성 줄에 미리보기/놓기
  const at = noteDrag.track.type === "melody" && scaleSnap ? { r: snapRow(hitAt.r), c: hitAt.c } : hitAt;
  // 반박자 활성(splitOn)이면 칸 오른쪽 절반=반칸 위치로 → 반박자 단위 미리보기. 아니면 한 칸.
  let half = false;
  if (splitOn()) {
    const cel = noteDrag.track.cellEls[at.r] && noteDrag.track.cellEls[at.r][at.c];
    if (cel) { const rc = cel.getBoundingClientRect(); half = e.clientX >= rc.left + rc.width / 2; }
  }
  if (at.r === noteDrag.curR && at.c === noteDrag.curC && half === noteDrag.curHalf) return;
  noteDrag.curR = at.r; noteDrag.curC = at.c; noteDrag.curHalf = half;
  stampNoteDrag(); // 현재 위치에 실제로 다시 찍어(반박자 포함) 미리보기
}
function noteDragUp(e, grid) {
  try { grid.releasePointerCapture(e.pointerId); } catch (x) {}
  const nd = noteDrag; noteDrag = null;
  // 미리보기 stamp가 이미 최종 위치에 노트를 놓아 둔 상태 → 그대로 확정만 하면 된다.
  showEditMarker(nd.curC);
  markDirty();
}

// ══════════════════════════════════════════════════════════════
//  노트 이동 모드 — 사각 범위 선택 → 드래그/화살표로 이동, 확인/취소로 종료
// ══════════════════════════════════════════════════════════════
// 모델: 선택하면 그 사각 안의 '켜진 노트'를 들어올리고(notes), 원본에서 지운 격자를 base로 둔다.
// 이동할 때마다 track.grid = base + notes를 (r,c) 위치에 다시 찍는다 → 격자가 바로 갱신돼 재생도 옮긴 대로 난다.
let moveMode = false;
let mvTrack = null; // 이동 모드가 적용되는 '한 트랙'(이 트랙 안에서만 선택/이동)
// 노트를 [행오프셋, 반박자오프셋(dh)]로 들어올린다. dh=짝수→한 칸(grid), 홀수→반칸(half) 위치.
// 블록 왼쪽 위치 cHalf(반박자 단위)를 옮기면 각 노트가 cHalf+dh에 다시 찍힌다(짝/홀로 grid/half 결정).
let moveSel = null;   // { track, notes:[[dr,dh]], h, w, r, cHalf, c, base, halfBase }
let moveDrag = null;  // { mode:'select'|'move', grid, id, lastX, lastY, ... }
let moveHalfStep = false; // 이동 단위 토글: false=1노트(한 칸), true=반박자(반 칸)
let moveSnapshot = null;     // mvTrack.grid 복사 — 취소 복원용
let moveSnapshotHalf = null; // mvTrack.half 복사 — 취소 복원용(반박자)
const clampi = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const trackRowCount = (t) => (t.type === "drums" ? DRUM_ROWS : MELODY_NOTES).length;

function clearMoveSelClasses(track) {
  if (!track.cellEls) return;
  for (const row of track.cellEls) for (const el of row) if (el) el.classList.remove("move-sel");
}
function paintSelRect(track, r0, c0, r1, c1) {
  clearMoveSelClasses(track);
  const ra = Math.min(r0, r1), rb = Math.max(r0, r1), ca = Math.min(c0, c1), cb = Math.max(c0, c1);
  for (let r = ra; r <= rb; r++) for (let c = ca; c <= cb; c++) {
    const el = track.cellEls[r] && track.cellEls[r][c];
    if (el) el.classList.add("move-sel");
  }
}
function refreshTrackCells(t) {
  if (!t.cellEls) return;
  for (let r = 0; r < t.cellEls.length; r++) for (let c = 0; c < steps; c++) {
    const el = t.cellEls[r] && t.cellEls[r][c];
    if (!el) continue;
    el.classList.toggle("on", !!t.grid[r][c]);
    el.classList.toggle("half-on", !!(t.half && t.half[r][c])); // 반박자도 함께 갱신
  }
}
// 들어올린 블록을 base 위에 현재 (r,c)로 다시 찍는다(격자 데이터 갱신 → 재생 반영).
function stampBlock() {
  if (!moveSel) return;
  const t = moveSel.track, g = t.grid, base = moveSel.base, hg = t.half, hbase = moveSel.halfBase;
  for (let r = 0; r < g.length; r++) for (let c = 0; c < g[r].length; c++) {
    g[r][c] = base[r][c];
    if (hg && hbase) hg[r][c] = hbase[r][c];
  }
  for (const [dr, dh] of moveSel.notes) {
    const H = moveSel.cHalf + dh;            // 절대 반박자 위치
    const rr = moveSel.r + dr, cc = Math.floor(H / 2), isHalf = H & 1; // 짝수=한 칸, 홀수=반칸
    if (rr < 0 || rr >= g.length || cc < 0 || cc >= steps) continue;   // 밖으로 나간 노트는 버림(잘림)
    if (isHalf) { if (hg) hg[rr][cc] = true; } else g[rr][cc] = true;  // 겹치면 덮어씀(합쳐짐)
  }
  refreshTrackCells(t);
  const c0 = Math.floor(moveSel.cHalf / 2);
  moveSel.c = c0; // 파생: 강조·경계 계산용 셀 왼쪽
  paintSelRect(t, moveSel.r, c0, moveSel.r + moveSel.h - 1, c0 + moveSel.w - 1 + (moveSel.cHalf & 1));
}
function finalizeSelection(d) {
  const r0 = Math.min(d.r0, d.r1), r1 = Math.max(d.r0, d.r1);
  const c0 = Math.min(d.c0, d.c1), c1 = Math.max(d.c0, d.c1);
  const t = mvTrack, notes = [];
  const base = t.grid.map((row) => row.slice());
  const halfBase = t.half ? t.half.map((row) => row.slice()) : null;
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    if (t.grid[r][c]) { notes.push([r - r0, 2 * (c - c0)]); base[r][c] = false; }        // 한 칸 → 짝수 dh
    if (t.half && t.half[r][c]) { notes.push([r - r0, 2 * (c - c0) + 1]); halfBase[r][c] = false; } // 반칸 → 홀수 dh
  }
  moveSel = { track: t, notes, h: r1 - r0 + 1, w: c1 - c0 + 1, r: r0, cHalf: 2 * c0, c: c0, base, halfBase };
  stampBlock();
}
function cellAt(x, y, track) {
  const el = document.elementFromPoint(x, y);
  const cell = el && el.closest ? el.closest(".cell") : null;
  return (cell && cell._track === track && cell._r != null) ? { r: cell._r, c: cell._c } : null;
}
// 포인터 위치 아래의 '노트'를 콕 집는다 → {r, c, isHalf} 또는 null.
// 반칸 노트는 칸 중앙에서 시작해 다음 칸 절반까지(보이는 대로) 그려지므로, 그 시각 영역으로 판정한다.
// 칸 안 위치 frac(0~1): frac≥0.5면 이 칸(c)의 반칸, frac<0.5면 이전 칸(c-1)의 반칸이 여기까지 넘쳐 보임.
// 반칸(위에 그려짐)을 한 칸 노트보다 우선한다.
function noteAt(x, y, track) {
  const el = document.elementFromPoint(x, y);
  const cell = el && el.closest ? el.closest(".cell") : null;
  if (!cell || cell._track !== track || cell._r == null) return null;
  const r = cell._r, c = cell._c;
  const rect = cell.getBoundingClientRect();
  const frac = rect.width > 0 ? (x - rect.left) / rect.width : 0;
  const hc = frac >= 0.5 ? c : c - 1; // 이 위치에 보이는 반칸의 실제 칸
  if (track.half && hc >= 0 && track.half[r] && track.half[r][hc]) return { r, c: hc, isHalf: true };
  if (track.grid[r] && track.grid[r][c]) return { r, c, isHalf: false };
  return null;
}
function moveDown(e, grid, track) {
  const cell = e.target.closest(".cell");
  if (!cell || cell._r == null) return;
  e.preventDefault();
  try { grid.setPointerCapture(e.pointerId); } catch (x) {}
  const r = cell._r, c = cell._c;
  const wCells = moveSel ? moveSel.w + (moveSel.cHalf & 1) : 0; // 반박자로 밀리면 한 칸 더 걸침
  const inBlock = moveSel &&
    r >= moveSel.r && r < moveSel.r + moveSel.h && c >= moveSel.c && c < moveSel.c + wCells;
  if (inBlock) {
    let startHalf = 2 * c;
    if (moveHalfStep) { const rc = cell.getBoundingClientRect(); if (e.clientX >= rc.left + rc.width / 2) startHalf += 1; }
    moveDrag = { mode: "move", grid, id: e.pointerId, startR: r, startHalf, origR: moveSel.r, origCHalf: moveSel.cHalf, lastX: e.clientX, lastY: e.clientY };
  } else {
    moveSel = null; clearMoveSelClasses(track);
    moveDrag = { mode: "select", grid, id: e.pointerId, r0: r, c0: c, r1: r, c1: c, lastX: e.clientX, lastY: e.clientY };
    paintSelRect(track, r, c, r, c);
  }
}
// 포인터 위치로 선택/이동을 갱신. 트랙 뷰포트 밖으로 나가면 가장자리 칸으로 물려 계산한다.
function applyDragAt(x, y) {
  if (!moveDrag || !mvTrack || !mvTrack._hscroll) return;
  const r = mvTrack._hscroll.getBoundingClientRect();
  // 오른쪽·아래 24px는 스크롤바 영역이라 elementFromPoint가 셀을 못 잡는다 → 그만큼 안으로 물려 조회
  const cx = clampi(x, r.left + LABEL_W, r.right - 24), cy = clampi(y, r.top + 3, r.bottom - 24);
  const at = cellAt(cx, cy, mvTrack);
  if (!at) return;
  if (moveDrag.mode === "select") {
    moveDrag.r1 = at.r; moveDrag.c1 = at.c;
    paintSelRect(mvTrack, moveDrag.r0, moveDrag.c0, at.r, at.c);
  } else {
    // 포인터의 반박자 위치(반박자 모드면 칸 오른쪽 절반=+1). delta만큼 블록을 옮긴다.
    let curHalf = 2 * at.c;
    if (moveHalfStep) {
      const cel = mvTrack.cellEls[at.r] && mvTrack.cellEls[at.r][at.c];
      if (cel) { const rc = cel.getBoundingClientRect(); if (cx >= rc.left + rc.width / 2) curHalf += 1; }
    }
    const newCHalf = moveDrag.origCHalf + (curHalf - moveDrag.startHalf);
    const p = clampBlockPosHalf(moveDrag.origR + (at.r - moveDrag.startR), newCHalf);
    moveSel.r = p.r; moveSel.cHalf = p.cHalf;
    stampBlock();
    markDirty();
  }
}
// 이동 위치 클램프: 블록이 가장자리를 넘어가는 것을 허용하되(밖으로 나간 노트는 stampBlock이 버려 '잘림'),
// 최소 1칸은 격자에 남겨 다시 잡을 수 있게 한다.
function clampBlockPosHalf(r, cHalf) {
  const rows = trackRowCount(mvTrack);
  return { r: clampi(r, 1 - moveSel.h, rows - 1), cHalf: clampi(cHalf, 1 - 2 * moveSel.w, 2 * steps - 1) };
}
function moveMoveEv(e) {
  if (!moveDrag || e.pointerId !== moveDrag.id) return;
  moveDrag.lastX = e.clientX; moveDrag.lastY = e.clientY;
  applyDragAt(e.clientX, e.clientY);
  updateEdgeScroll(e.clientX, e.clientY); // 가장자리면 자동 스크롤 시작/정지
}
function moveUpEv(e, grid) {
  if (!moveDrag || e.pointerId !== moveDrag.id) return;
  try { grid.releasePointerCapture(e.pointerId); } catch (x) {}
  stopEdgeScroll();
  if (moveDrag.mode === "select") finalizeSelection(moveDrag);
  moveDrag = null;
}

// ── 드래그가 트랙 가장자리에 닿으면 그쪽으로 자동 스크롤(넘어가며 선택/이동 확장) ──
let edgeTimer = null;
const EDGE = 34, EDGE_SPEED = 16, LABEL_W = 60; // LABEL_W: 왼쪽 고정 라벨 폭 보정
function updateEdgeScroll(x, y) {
  const box = mvTrack && mvTrack._hscroll; if (!box) { stopEdgeScroll(); return; }
  const r = box.getBoundingClientRect();
  const near = x < r.left + LABEL_W + EDGE || x > r.right - EDGE || y < r.top + EDGE || y > r.bottom - EDGE;
  if (near) startEdgeScroll(); else stopEdgeScroll();
}
function startEdgeScroll() { if (!edgeTimer) edgeTimer = setInterval(edgeTick, 30); }
function stopEdgeScroll() { if (edgeTimer) { clearInterval(edgeTimer); edgeTimer = null; } }
function edgeTick() {
  if (!moveDrag || !mvTrack || !mvTrack._hscroll) { stopEdgeScroll(); return; }
  const box = mvTrack._hscroll, r = box.getBoundingClientRect();
  const x = moveDrag.lastX, y = moveDrag.lastY;
  let vx = 0, vy = 0;
  if (x < r.left + LABEL_W + EDGE) vx = -EDGE_SPEED;
  else if (x > r.right - EDGE) vx = EDGE_SPEED;
  if (y < r.top + EDGE) vy = -EDGE_SPEED;
  else if (y > r.bottom - EDGE) vy = EDGE_SPEED;
  if (!vx && !vy) { stopEdgeScroll(); return; }
  const bl = box.scrollLeft, bt = box.scrollTop;
  box.scrollLeft += vx; box.scrollTop += vy;
  if (box.scrollLeft === bl && box.scrollTop === bt) { stopEdgeScroll(); return; } // 더 못 감
  applyDragAt(x, y); // 새로 드러난 칸까지 선택/이동을 이어간다
}
// 전체 선택: 이 트랙 전 범위를 골라 모든 노트를 들어올린다.
function selectAllInMove() {
  if (!moveMode || !mvTrack) return;
  finalizeSelection({ r0: 0, c0: 0, r1: trackRowCount(mvTrack) - 1, c1: steps - 1 });
}
// dcHalf = 가로 이동량(반박자 단위). 화살표는 1노트=±2, 반박자모드=±1을 넘긴다.
function moveNudge(dr, dcHalf) {
  if (!moveMode || !moveSel) return;
  const p = clampBlockPosHalf(moveSel.r + dr, moveSel.cHalf + dcHalf);
  moveSel.r = p.r; moveSel.cHalf = p.cHalf;
  stampBlock();
  ensureBlockVisible();
  markDirty();
}
// 화살표로 시야 밖까지 옮겨도 따라가 보이게
function ensureBlockVisible() {
  const t = mvTrack; if (!t || !t._hscroll || !moveSel) return;
  const rr = clampi(moveSel.r, 0, trackRowCount(t) - 1), cc = clampi(moveSel.c, 0, steps - 1);
  const el = t.cellEls && t.cellEls[rr] && t.cellEls[rr][cc]; if (!el) return;
  const sc = t._hscroll, cr = el.getBoundingClientRect(), sr = sc.getBoundingClientRect();
  if (cr.left < sr.left + LABEL_W) sc.scrollLeft -= (sr.left + LABEL_W - cr.left);
  else {
    const right = cr.left + cr.width * moveSel.w;
    if (right > sr.right - 8) sc.scrollLeft += (right - (sr.right - 8));
  }
  if (cr.top < sr.top) sc.scrollTop -= (sr.top - cr.top);
  else {
    const bottom = cr.top + cr.height * moveSel.h;
    if (bottom > sr.bottom) sc.scrollTop += (bottom - sr.bottom);
  }
}
function enterMoveMode(track) {
  if (moveMode) return;
  moveMode = true; mvTrack = track; moveSel = null; moveDrag = null;
  moveSnapshot = track.grid.map((row) => row.slice()); // 이 트랙만 스냅샷(취소 복원)
  moveSnapshotHalf = track.half ? track.half.map((row) => row.slice()) : null;
  if (moveBar) moveBar.hidden = false;
  if (typeof updateMvHalfLabel === "function") updateMvHalfLabel(); // 토글 라벨을 현재 상태와 맞춤
  render(); // 활성 트랙 버튼·스타일 반영(다른 트랙 이동 버튼 잠금 포함)
}
function exitMoveMode(commit) {
  if (!moveMode) return;
  const t = mvTrack;
  if (!commit && moveSnapshot && t) { // 취소: 복원(반박자 포함)
    t.grid = moveSnapshot.map((row) => row.slice());
    if (moveSnapshotHalf) t.half = moveSnapshotHalf.map((row) => row.slice());
  }
  moveMode = false; mvTrack = null; moveSel = null; moveDrag = null; moveSnapshot = null; moveSnapshotHalf = null;
  stopEdgeScroll();
  if (moveBar) moveBar.hidden = true;
  render(); // 격자 다시 그려 선택 표시·버튼 상태 정리
  if (commit) markDirty();
}

// ══════════════════════════════════════════════════════════════
//  재생
// ══════════════════════════════════════════════════════════════
let seq = null;

function rebuildSequence() {
  if (seq) { seq.dispose(); seq = null; }
  seq = new Tone.Sequence(
    (time, col) => {
      for (const t of tracks) triggerTrack(t, col, time);
      Tone.Draw.schedule(() => highlightColumn(col), time);
    },
    [...Array(steps).keys()],
    "16n"
  );
  if (Tone.Transport.state === "started") seq.start(0);
}
// Tone 14.8: 일시정지 뒤 Transport.stop() 직후 seq.stop()이 -1e-12 같은 부동소수 오차로 RangeError를 던질 때가 있다.
// 그러면 곡 열기(deserialize)·재생(playFrom)이 중간에 끊긴다(loading이 true로 남는 등). 바로 뒤 rebuildSequence가
// 시퀀스를 버리고 새로 만드므로 여기서의 실패는 무해 → 삼킨다.
function stopSeqSafely() {
  if (!seq) return;
  try { seq.stop(); } catch (e) { /* 무해: 곧 새 시퀀스로 교체됨 */ }
}

// 재생 중 매 스텝(Tone.Draw로 화면 타이밍에 맞춰) 호출 — 현재 위치를 플레이헤드로 옮긴다.
function highlightColumn(col) {
  playheadStep = col;
  updateTimeline(); // 핸들 이동 + 노란 열 표시
  followPlayhead(col);
}

// 눈금자 클릭: 재생 위치를 그 칸으로. 재생 중이면 거기서 바로 이어 재생(GarageBand 눈금자와 같은 동작).
function seekTo(step) {
  if (playing) playFrom(step);
  else setPlayhead(step); // 일시정지 중이면 pausedStep과 달라져 다음 재생은 여기서 시작
}

// ── 재생 따라가기(GarageBand·FL의 자동 스크롤) ─────────────────
// 재생 위치가 격자 화면 밖으로 나가면 그 칸이 왼쪽 가까이 오도록 '페이지 넘기듯' 옮긴다(매 칸 미세 스크롤보다 덜 어지럽다).
// 사용자가 격자를 직접 스크롤·클릭하면 FOLLOW_PAUSE_MS 동안 멈춘다. 보기 설정이라 브라우저에 저장(기본 켜짐).
const LS_FOLLOW = "musik-maker.follow";
const FOLLOW_PAUSE_MS = 2000;
let followOn = lsGet(LS_FOLLOW) !== "0";
let followPausedUntil = 0;
function followPlayhead(col) {
  if (!followOn || !playing || Date.now() < followPausedUntil) return;
  for (const t of tracks) {
    const box = t._hscroll, cell = t.cellEls && t.cellEls[0] && t.cellEls[0][col];
    if (!box || !cell || !box.isConnected) continue;
    const br = box.getBoundingClientRect(), cr = cell.getBoundingClientRect();
    const labelW = t.labelEls && t.labelEls[0] ? t.labelEls[0].getBoundingClientRect().width : 56; // 왼쪽 고정 음이름 칸
    const viewL = br.left + labelW, viewR = br.right - 12;
    if (cr.left >= viewL && cr.right <= viewR) continue; // 이미 보임
    box.scrollLeft += cr.left - viewL - cr.width; // 재생 칸이 왼쪽에서 한 칸 들어온 자리에 오도록
  }
}
const followBtn = document.getElementById("followBtn");
function updateFollowUI() {
  if (!followBtn) return;
  followBtn.classList.toggle("active", followOn);
  followBtn.setAttribute("aria-pressed", String(followOn));
  followBtn.title = followOn ? "재생 따라가기 켜짐 — 재생 위치가 화면 밖으로 나가면 격자가 따라 넘어갑니다(누르면 끔)"
    : "재생 따라가기 꺼짐 — 누르면 재생 위치를 따라 격자가 자동으로 넘어갑니다";
}
if (followBtn) followBtn.addEventListener("click", () => {
  followOn = !followOn;
  lsSet(LS_FOLLOW, followOn ? "1" : "0");
  updateFollowUI();
  followPausedUntil = 0;
  if (followOn && playing) followPlayhead(playheadStep);
  showToast(followOn ? "재생 따라가기 켜짐" : "재생 따라가기 꺼짐");
});
updateFollowUI();

// 마우스를 올린 칸 → 그 줄 음 이름 + 그 열 눈금을 밝힌다(바뀐 것만 class 교체)
function setGridHover(track, r, c) {
  const prev = track._hover;
  if (prev && prev.r === r && prev.c === c) return;
  if (prev) {
    if (track.labelEls && track.labelEls[prev.r]) track.labelEls[prev.r].classList.remove("hover");
    if (track.rulerEls && track.rulerEls[prev.c]) track.rulerEls[prev.c].classList.remove("hover");
  }
  track._hover = r >= 0 ? { r, c } : null;
  if (r >= 0) {
    if (track.labelEls && track.labelEls[r]) track.labelEls[r].classList.add("hover");
    if (track.rulerEls && track.rulerEls[c]) track.rulerEls[c].classList.add("hover");
  }
}

// ── 재생 위치(플레이헤드) + 타임라인 ────────────────────────────
let playheadStep = 0;   // '현재 시점' — 여기서 재생 시작. 재생 중엔 진행 위치를 따라 움직인다.
let playing = false;
let pausedStep = -1;    // 일시정지한 위치. 다시 재생할 때 핸들이 그대로면 이어서, 옮겼으면 그 자리부터.
const timelineEl = document.getElementById("timeline");
const tlFill = document.getElementById("tlFill");
const tlHandle = document.getElementById("tlHandle");
const tlPos = document.getElementById("tlPos");
const tlEdit = document.getElementById("tlEdit");
// 노트 찍는(편집) 위치: 플레이바 초록 표식 + 격자에서 그 열을 옅은 초록으로 칠한다(재생 핸들은 안 건드림).
let editCol = -1, prevEditCol = -1;
function markEditColumn() {
  const col = editCol;
  for (const t of tracks) {
    if (!t.cellEls) continue;
    for (let r = 0; r < t.cellEls.length; r++) {
      if (prevEditCol >= 0 && t.cellEls[r][prevEditCol]) t.cellEls[r][prevEditCol].classList.remove("edit-col");
      if (col >= 0 && t.cellEls[r][col]) t.cellEls[r][col].classList.add("edit-col");
    }
  }
  prevEditCol = col;
}
function showEditMarker(col) {
  const pct = steps > 0 ? (col / steps) * 100 : 0;
  if (tlEdit) { tlEdit.style.left = pct + "%"; tlEdit.hidden = false; }
  editCol = col; markEditColumn();
}
function hideEditMarker() {
  if (tlEdit) tlEdit.hidden = true;
  editCol = -1; markEditColumn();
}

function stepToPos(step) {
  const bc = barCells();
  const bar = Math.floor(step / bc) + 1;
  const beat = Math.floor((step % bc) / beatUnit) + 1; // 한 박 = beatUnit칸, 한 마디 = bc칸
  return `${bar}마디 ${beat}박`;
}
let prevPlayheadCol = -1;
// 핸들 위치 열을 노란색으로(정지·재생 모두). 바뀐 두 열만 갱신.
function markPlayheadColumn() {
  const col = playheadStep;
  for (const t of tracks) {
    if (!t.cellEls) continue;
    if (t.rulerEls) { // 눈금자에도 재생 위치 표시
      if (prevPlayheadCol >= 0 && t.rulerEls[prevPlayheadCol]) t.rulerEls[prevPlayheadCol].classList.remove("playhead");
      if (t.rulerEls[col]) t.rulerEls[col].classList.add("playhead");
    }
    for (let r = 0; r < t.cellEls.length; r++) {
      if (prevPlayheadCol >= 0 && t.cellEls[r][prevPlayheadCol]) t.cellEls[r][prevPlayheadCol].classList.remove("playhead-col");
      if (t.cellEls[r][col]) t.cellEls[r][col].classList.add("playhead-col");
    }
  }
  prevPlayheadCol = col;
}
function updateTimeline() {
  if (playheadStep > steps - 1) playheadStep = 0;
  const pct = steps > 0 ? (playheadStep / steps) * 100 : 0;
  tlHandle.style.left = pct + "%";
  tlFill.style.width = pct + "%";
  tlPos.textContent = stepToPos(playheadStep);
  markPlayheadColumn();
}
function setPlayhead(step) {
  playheadStep = Math.max(0, Math.min(steps - 1, Math.round(step)));
  updateTimeline();
}
function tlStepFromEvent(e) {
  const rect = timelineEl.getBoundingClientRect();
  return ((e.clientX - rect.left) / rect.width) * steps;
}
let tlDragging = false;
timelineEl.addEventListener("pointerdown", (e) => {
  if (playing) return;                 // 재생 중엔 핸들이 진행을 따라가므로 드래그 막음
  tlDragging = true;
  try { timelineEl.setPointerCapture(e.pointerId); } catch (err) {}
  setPlayhead(tlStepFromEvent(e));
});
timelineEl.addEventListener("pointermove", (e) => { if (tlDragging) setPlayhead(tlStepFromEvent(e)); });
const tlEnd = () => { tlDragging = false; };
timelineEl.addEventListener("pointerup", tlEnd);
timelineEl.addEventListener("pointercancel", tlEnd);

// ══════════════════════════════════════════════════════════════
//  세션 저장소 (곡 목록) — localStorage
// ══════════════════════════════════════════════════════════════
const LS_SESSIONS = "musik-maker.sessions";
const LS_ACTIVE = "musik-maker.activeId";
const LS_SYNC = "musik-maker.syncScroll";
// music-maker → musik-maker 이름 변경(2026). GitHub Pages 프로젝트 사이트는 같은 origin이라
// 예전 키가 그대로 읽힌다 → 새 키가 비어 있으면 예전 키 값을 한 번 옮겨 저장한 곡을 잃지 않게 한다.
function migrateOldStorageKeys() {
  const pairs = [
    ["music-maker.sessions", LS_SESSIONS],
    ["music-maker.activeId", LS_ACTIVE],
    ["music-maker.syncScroll", LS_SYNC],
  ];
  for (const [oldK, newK] of pairs) {
    try {
      if (localStorage.getItem(newK) == null) {
        const v = localStorage.getItem(oldK);
        if (v != null) localStorage.setItem(newK, v);
      }
    } catch {}
  }
}

let sessions = [];   // [{ id, name, updatedAt, data }]
let activeId = null;
let loading = false;   // 곡을 불러오는 동안 markDirty가 끼어들지 않게(불러오기는 '변경'이 아님)
let hasLoaded = false; // 첫 곡을 아직 안 열었으면 이탈 가드가 빈 편집기를 건드리지 않게

function genId() { return "s" + Date.now() + Math.floor(Math.random() * 1000); }

function lsGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function lsSet(key, val) { try { localStorage.setItem(key, val); return true; } catch { return false; /* 용량 초과 등 → 저장 실패 */ } }

function loadSessionsFromStorage() {
  migrateOldStorageKeys(); // 예전(music-maker) 저장을 새 키로 옮긴 뒤 읽는다
  const raw = lsGet(LS_SESSIONS);
  if (raw) { try { sessions = JSON.parse(raw) || []; } catch { sessions = []; } }
  activeId = lsGet(LS_ACTIVE);
}
function persistSessions() { return lsSet(LS_SESSIONS, JSON.stringify(sessions)); }

// 현재 편집 상태 → 저장용 데이터
function serialize() {
  return {
    bpm: Number(bpm.value),
    bars,
    beatUnit,
    barBeats,
    zoom: zoomIdx,   // 가로 줌 단계(뷰 상태) — 공유 링크엔 안 담김
    zoomV: zoomHIdx, // 세로 줌 단계(뷰 상태)
    scaleRoot,       // 조성 근음(0=C…11=B) — 곡 내용(공유 v8에도 담김)
    scaleType,       // 조성 종류(SCALE_LIST id, "none"=끔)
    sounds: soundLib.map((s) => ({ ...s })), // 커스텀 소리 라이브러리
    tracks: tracks.map((t) => ({
      type: t.type,
      instrument: t.instrument, // 기본악기 | null(드럼) | "snd:<id>"
      name: t.name,
      muted: t.muted,
      collapsed: !!t.collapsed,
      color: t.color ?? 0,      // 트랙 색(보기용) — 공유 링크엔 안 담김(받는 쪽은 순서대로 배정)
      volume: t.volume ?? 0,
      reverb: !!t.reverb,
      grid: t.grid.map((row) => row.slice()),
      half: (t.half || []).map((row) => row.slice()), // 반칸(32분음표) 노트
    })),
  };
}

// 저장용 데이터 → 편집 상태로 복원
function deserialize(data) {
  loading = true;
  Tone.Transport.stop();
  stopSeqSafely();
  clearTracks();

  // 소리 라이브러리 먼저 복원(트랙이 참조하므로). 누락 필드는 기본값으로 채운다.
  soundLib = (data.sounds || []).map((s) => ({ ...defaultParams(), ...s }));
  for (const s of soundLib) loadSampleBuffer(s); // 오디오 샘플은 미리 디코드

  bars = data.bars || 2;
  beatUnit = data.beatUnit || 4;
  barBeats = data.barBeats || 4;
  zoomIdx = Math.max(0, Math.min(ZOOM_WIDTHS.length - 1, data.zoom ?? 2)); // 가로 줌 복원(뷰)
  zoomW = ZOOM_WIDTHS[zoomIdx];
  zoomHIdx = Math.max(0, Math.min(ZOOM_HEIGHTS.length - 1, data.zoomV ?? 2)); // 세로 줌 복원(뷰)
  zoomH = ZOOM_HEIGHTS[zoomHIdx];
  updateZoomUI(); updateZoomVUI();
  // 조성 복원(옛 곡엔 없음 → 끔). render() 전에 정해야 첫 그리기부터 행 색이 맞는다.
  scaleRoot = ((Number(data.scaleRoot) || 0) % 12 + 12) % 12;
  scaleType = SCALE_LIST.some((s) => s.id === data.scaleType) ? data.scaleType : "none";
  updateScaleUI();
  steps = bars * barCells();
  if (beatInput) beatInput.value = beatUnit;
  if (barInput) barInput.value = barBeats;
  updateFooterHint();
  setBpm(data.bpm || 120, { silent: true }); // 곡 로드 시 템포 반영(저장 유발 안 함)

  for (const td of data.tracks || []) tracks.push(makeTrackObj(td.type, td));
  render();
  rebuildSequence();
  playheadStep = 0; playing = false; pausedStep = -1; updateTimeline(); hideEditMarker(); // 곡을 열면 재생 위치는 처음으로
  updateControlsSummary(); // 접힌 곡 설정 요약도 이 곡 값으로
  loading = false;
}

// 새 빈 곡의 기본 구성: 트랙 하나(피아노), 소리 라이브러리는 비어 있음.
function freshSongData() {
  return {
    bpm: 120,
    bars: 2,
    beatUnit: 4,
    barBeats: 4,
    sounds: [],
    tracks: [
      { type: "melody", instrument: "piano", name: "트랙 1", muted: false, grid: null },
    ],
  };
}

function newSong(switchTo = true) {
  const n = sessions.length + 1;
  const s = { id: genId(), name: "새 곡 " + n, updatedAt: Date.now(), data: freshSongData() };
  sessions.unshift(s);
  persistSessions();
  if (switchTo) openSession(s.id);
  else renderSessionList();
  return s;
}

function activeSession() { return sessions.find((s) => s.id === activeId) || null; }

// 저장은 '저장' 버튼을 누를 때만 한다(자동 저장 없음). markDirty는 '저장 안 됨' 표시만 켠다.
let dirty = false;
let saveFailed = false; // 마지막 저장이 용량 초과 등으로 실패했는가(성공했다고 착각하지 않게)
function markDirty() {
  if (loading) return;
  dirty = true;
  updateSaveButton();
  updateControlsSummary(); // 접힌 곡 설정의 한 줄 요약(템포·박자·조성)
  scheduleGhosts(); // 음이 바뀌었으면 다른 트랙의 고스트도 갱신
  historyTouch(); // 실행 취소 기록(잠깐 뒤에 한 번에 — 슬라이더 드래그 같은 연속 변경은 한 단계로 묶임)
}
function saveActive() {
  const s = activeSession();
  if (!s) return false;
  s.data = serialize();
  s.updatedAt = Date.now();
  // 최근 수정한 곡을 목록 맨 위로
  sessions = [s, ...sessions.filter((x) => x.id !== s.id)];
  const ok = persistSessions(); // 실제 localStorage 기록 성공 여부
  renderSessionList();
  saveFailed = !ok;
  if (ok) dirty = false;        // 실패면 dirty 유지 → '저장됨'으로 속이지 않음
  updateSaveButton();
  return ok;
}

// 저장 버튼: 실패=빨강 경고, 변경 있음=파랑 '저장 *', 저장됨='저장됨'
const saveBtn = document.getElementById("saveSong");
function updateSaveButton() {
  if (!saveBtn) return;
  if (saveFailed) {
    saveBtn.textContent = "⚠ 저장 실패";
    saveBtn.style.background = "#c0392b"; saveBtn.style.color = "#fff";
    saveBtn.title = "저장 공간이 가득 찼습니다 — 오디오 샘플이나 곡을 줄여 보세요";
  } else if (dirty) {
    saveBtn.textContent = "💾 저장 *";
    saveBtn.style.background = "#3b6ef0"; saveBtn.style.color = "#fff";
    saveBtn.title = "저장하지 않은 변경이 있습니다 — 눌러서 저장";
  } else {
    saveBtn.textContent = "💾 저장됨";
    saveBtn.style.background = ""; saveBtn.style.color = "";
    saveBtn.title = "저장된 상태입니다";
  }
}
if (saveBtn) saveBtn.addEventListener("click", () => {
  if (!activeSession()) return;
  if (saveActive()) showToast("저장됨 ✓");
  else showToast("저장 실패 — 저장 공간이 가득 찼어요. 오디오 샘플을 줄이거나 곡을 지워 보세요.");
});

// 저장 안 된 변경이 있으면 곡을 떠나기 전 물어본다(확인=저장, 취소=버림). 어느 쪽이든 이동은 진행.
function guardUnsaved() {
  if (!dirty) return;
  if (confirm("저장하지 않은 변경이 있습니다.\n\n[확인] 저장하고 이동   [취소] 저장하지 않고 이동")) saveActive();
  else { dirty = false; updateSaveButton(); }
}
// 창을 닫거나 새로고침할 때 저장 안 된 변경이 있으면 브라우저 기본 경고를 띄운다.
window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

// ══════════════════════════════════════════════════════════════
//  실행 취소/다시 실행(Undo/Redo) — 곡 내용 스냅샷 스택. 곡을 열 때마다 새로 시작(곡별 기록 아님).
//  변경 지점마다 코드를 심는 대신 markDirty → (HISTORY_MS 뒤) 현재 상태를 찍어 직전과 다르면 한 단계로 쌓는다.
//  → 모든 편집(노트·트랙·소리·박자·조성)이 자동으로 기록되고, 연속 변경(슬라이더·드래그)은 한 단계로 묶인다.
// ══════════════════════════════════════════════════════════════
const HISTORY_MAX = 100;
const HISTORY_MS = 350;
const undoHist = { past: [], future: [], cur: null, timer: null };
const historyAudio = new Map(); // 샘플 소리 id → 오디오 data URL(최대 1.5MB) — 스냅샷마다 복사하지 않으려고 따로 보관
// 격자는 '켜진 칸 번호' 문자열로 압축(빈 줄은 "") — 긴 곡 × 100단계도 메모리를 적게 쓰게.
function histPackGrid(g) {
  return (g || []).map((row) => { let s = ""; for (let i = 0; i < row.length; i++) if (row[i]) s += (s ? "," : "") + i; return s; });
}
function histUnpackGrid(rows, len) {
  return (rows || []).map((s) => { const a = new Array(len).fill(false); if (s) for (const i of s.split(",")) a[+i] = true; return a; });
}
// 줌은 뷰 상태라 기록하지 않는다(실행 취소가 화면 확대를 되돌리면 혼란스러움).
function historySnapshot() {
  const d = serialize();
  delete d.zoom; delete d.zoomV;
  d.sounds = d.sounds.map((s) => {
    if (!s.audio) return s;
    historyAudio.set(s.id, s.audio);
    return { ...s, audio: "@" + s.id };
  });
  d.tracks = d.tracks.map((t) => ({ ...t, len: t.grid[0] ? t.grid[0].length : 0, grid: histPackGrid(t.grid), half: histPackGrid(t.half) }));
  return JSON.stringify(d);
}
function historyCommit() {
  if (undoHist.timer) { clearTimeout(undoHist.timer); undoHist.timer = null; }
  if (undoHist.cur == null) return;
  // 선택이동·노트 드래그 중엔 중간 상태라 기록하지 않고, 끝난 뒤로 미룬다.
  if (moveMode || noteDrag) { historyTouch(); return; }
  const snap = historySnapshot();
  if (snap === undoHist.cur) { updateHistoryButtons(); return; } // 결과적으로 바뀐 게 없음(예: 이동 취소)
  undoHist.past.push(undoHist.cur);
  if (undoHist.past.length > HISTORY_MAX) undoHist.past.shift();
  undoHist.cur = snap;
  undoHist.future = [];
  updateHistoryButtons();
}
function historyTouch() {
  if (undoHist.cur == null) return;
  if (undoHist.timer) clearTimeout(undoHist.timer);
  undoHist.timer = setTimeout(historyCommit, HISTORY_MS);
  updateHistoryButtons(); // 기록 대기 중에도 ↶는 바로 누를 수 있게
}
function historyReset() { // 곡을 연 직후의 상태를 기준점으로
  if (undoHist.timer) { clearTimeout(undoHist.timer); undoHist.timer = null; }
  undoHist.past = []; undoHist.future = [];
  undoHist.cur = historySnapshot();
  updateHistoryButtons();
}
function historyData(snap) {
  const d = JSON.parse(snap);
  d.sounds = (d.sounds || []).map((s) =>
    typeof s.audio === "string" && s.audio.startsWith("@") ? { ...s, audio: historyAudio.get(s.audio.slice(1)) || "" } : s);
  d.tracks = (d.tracks || []).map((t) => ({ ...t, grid: histUnpackGrid(t.grid, t.len), half: histUnpackGrid(t.half, t.len) }));
  return d;
}
// 스냅샷 적용. 트랙 구성·소리·박자가 같으면(대부분의 노트 편집) 격자만 갈아 끼워 재생·신스를 그대로 둔다.
// 다르면(트랙 추가/삭제·악기·잔향·소리·박자 변경) 곡을 다시 짓되 줌·스크롤·재생 위치는 유지.
function historyApply(fromSnap, toSnap) {
  const from = JSON.parse(fromSnap), to = JSON.parse(toSnap);
  const d = historyData(toSnap);
  const sameShape = from.bars === to.bars && from.beatUnit === to.beatUnit && from.barBeats === to.barBeats &&
    JSON.stringify(from.sounds) === JSON.stringify(to.sounds) &&
    from.tracks.length === to.tracks.length && tracks.length === to.tracks.length &&
    to.tracks.every((t, i) => t.type === from.tracks[i].type && t.instrument === from.tracks[i].instrument && t.reverb === from.tracks[i].reverb);
  if (sameShape) {
    tracks.forEach((t, i) => {
      const td = d.tracks[i];
      t.grid = td.grid; t.half = td.half;
      t.name = td.name; t.muted = !!td.muted; t.collapsed = !!td.collapsed;
      if (Number.isInteger(td.color)) t.color = td.color;
      setTrackVolume(t, td.volume ?? 0);
    });
    setBpm(d.bpm || 120, { silent: true });
    scaleRoot = d.scaleRoot || 0;
    scaleType = SCALE_LIST.some((s) => s.id === d.scaleType) ? d.scaleType : "none";
    updateScaleUI();
    render();
  } else {
    const keep = tracks.map((t) => [t._scrollTop, t._scrollLeft, t.solo]);
    const ph = playheadStep;
    d.zoom = zoomIdx; d.zoomV = zoomHIdx;
    deserialize(d);
    tracks.forEach((t, i) => {
      if (!keep[i]) return;
      [t._scrollTop, t._scrollLeft] = keep[i];
      t.solo = !!keep[i][2]; // 솔로(듣기 상태)는 되돌리기와 무관하게 유지
      if (t._hscroll) { if (keep[i][0] != null) t._hscroll.scrollTop = keep[i][0]; if (keep[i][1] != null) t._hscroll.scrollLeft = keep[i][1]; }
    });
    if (soloActive()) render(); // 되살린 솔로 표시(다른 트랙 흐리게)를 반영
    playheadStep = Math.min(ph, steps - 1); updateTimeline(); updateTransportButtons();
  }
  dirty = true; updateSaveButton(); // 되돌린 결과도 '저장 안 된 변경'(저장본과 같아졌더라도 안전하게 저장 유도)
  updateControlsSummary(); // 빠른 경로는 markDirty를 안 거친다 — 접힌 요약의 템포·조성이 옛 값으로 남지 않게
}
function canHistoryEdit() {
  if (!editMode) { hintLocked(); return false; }
  if (moveMode) { showToast("선택이동 중에는 실행 취소할 수 없어요 — 먼저 ✓확인 또는 ✕취소"); return false; }
  return true;
}
function historyUndo() {
  if (!canHistoryEdit()) return;
  historyCommit(); // 아직 기록 대기 중인 변경부터 확정(바로 그 변경을 되돌리도록)
  if (!undoHist.past.length) { showToast("더 되돌릴 변경이 없어요"); return; }
  const prev = undoHist.past.pop();
  undoHist.future.push(undoHist.cur);
  historyApply(undoHist.cur, prev);
  undoHist.cur = prev;
  updateHistoryButtons();
  showToast(`↶ 실행 취소${undoHist.past.length ? "" : " (처음 상태)"}`);
}
function historyRedo() {
  if (!canHistoryEdit()) return;
  historyCommit(); // 새 변경이 있으면 다시 실행할 미래가 사라진다(일반 편집기와 같은 규칙)
  if (!undoHist.future.length) { showToast("다시 실행할 변경이 없어요"); return; }
  const next = undoHist.future.pop();
  undoHist.past.push(undoHist.cur);
  historyApply(undoHist.cur, next);
  undoHist.cur = next;
  updateHistoryButtons();
  showToast("↷ 다시 실행");
}
const undoBtn = document.getElementById("undoBtn");
const redoBtn = document.getElementById("redoBtn");
function updateHistoryButtons() {
  if (undoBtn) undoBtn.disabled = !undoHist.past.length && !undoHist.timer;
  if (redoBtn) redoBtn.disabled = !undoHist.future.length;
}
// 새 조작(누름)이 시작되면 대기 중인 변경을 먼저 확정 → 빠르게 연달아 찍은 음도 각각 한 단계가 된다.
// (슬라이더를 끄는 동안의 연속 변경은 누름 한 번 안이라 계속 한 단계로 묶인다.)
document.addEventListener("pointerdown", () => { if (undoHist.timer) historyCommit(); }, true);
if (undoBtn) undoBtn.addEventListener("click", historyUndo);
if (redoBtn) redoBtn.addEventListener("click", historyRedo);

// ── 키보드 단축키 ────────────────────────────────────────────
// Space=재생/정지 · Ctrl/⌘+Z=실행 취소 · Ctrl/⌘+Shift+Z 또는 Ctrl+Y=다시 실행 · Ctrl/⌘+S=저장.
// 글자 입력 중(텍스트 칸·선택 상자)이나 팝업·드로어가 열려 있을 땐 가로채지 않는다(입력칸 자체 실행 취소 등을 살림).
function isTypingTarget(el) {
  if (!el) return false;
  if (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  return el.tagName === "INPUT" && !["range", "checkbox", "radio", "button"].includes(el.type);
}
document.addEventListener("keydown", (e) => {
  if (isTypingTarget(e.target)) return; // 입력창 안의 Esc(이름 변경 취소 등)는 그 입력창 처리기가 쓴다
  if (e.key === "Escape" && !e.isComposing) { // 창·드로어 닫기(✕와 같음)
    if (!modal.hidden) { closeModal(); return; }
    if (drawer.classList.contains("open")) { closeDrawer(); return; }
  }
  if (!modal.hidden || drawer.classList.contains("open")) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = (e.key || "").toLowerCase();
  if (mod && !e.altKey && k === "z") { e.preventDefault(); if (e.shiftKey) historyRedo(); else historyUndo(); return; }
  if (mod && !e.altKey && !e.shiftKey && k === "y") { e.preventDefault(); historyRedo(); return; }
  if (mod && !e.altKey && !e.shiftKey && k === "s") { e.preventDefault(); if (saveBtn) saveBtn.click(); return; }
  // ?=단축키 도움말, E=편집 모드 토글. 한글 입력 상태에서도 되게 e.code(물리 키)로 본다.
  // ?는 배열마다 물리 키가 달라(독일식=Shift+ß) 글자(e.key)로도 받는다.
  if (!mod && !e.altKey && (e.key === "?" || (e.shiftKey && e.code === "Slash"))) { e.preventDefault(); openShortcutsModal(); return; }
  if (!mod && !e.altKey && !e.shiftKey && e.code === "KeyE" && !e.repeat) {
    e.preventDefault();
    setEditMode(!editMode);
    showToast(editMode ? "✏️ 편집 모드 켜짐" : "🔒 편집 모드 꺼짐(잠금)");
    return;
  }
  if (!mod && !e.altKey && e.code === "Space") {
    e.preventDefault(); // 페이지 스크롤 방지
    if (e.repeat) return;
    // 포커스된 버튼이 Space로 '눌리지' 않게(방금 누른 재생 버튼이면 두 번 토글됨) 포커스를 뺀다.
    if (document.activeElement && document.activeElement.tagName === "BUTTON") document.activeElement.blur();
    togglePlay();
  }
});

function openSession(id) {
  const s = sessions.find((x) => x.id === id);
  if (!s) return;
  // 전환 전에 '나가는' 곡의 저장 안 된 변경을 처리(저장할지 버릴지 물어봄)
  if (hasLoaded) guardUnsaved();
  activeId = id;
  lsSet(LS_ACTIVE, id);
  deserialize(s.data);
  historyReset(); // 실행 취소 기록은 곡마다 새로(다른 곡의 상태로 되돌아가지 않게)
  hasLoaded = true;
  songNameEl.textContent = s.name;
  renderSessionList();
  dirty = false; saveFailed = false; updateSaveButton(); // 방금 불러온 곡은 저장된 상태
}

function deleteSession(id) {
  const idx = sessions.findIndex((s) => s.id === id);
  if (idx < 0) return;
  const removed = sessions[idx];
  sessions.splice(idx, 1);
  persistSessions();

  // 활성 곡을 지웠으면 다른 곡으로 이동(없으면 새로 하나 만든다)
  if (activeId === id) {
    if (sessions.length === 0) newSong(true);
    else openSession(sessions[0].id);
  } else {
    renderSessionList();
  }

  // 실행취소 토스트
  showToast(`「${removed.name}」 삭제됨`, "실행취소", () => {
    sessions.splice(Math.min(idx, sessions.length), 0, removed);
    persistSessions();
    renderSessionList();
  });
}

function renameSession(id, newName) {
  const s = sessions.find((x) => x.id === id);
  if (!s) return;
  s.name = newName.trim() || s.name;
  s.updatedAt = Date.now();
  persistSessions();
  if (id === activeId) songNameEl.textContent = s.name;
  renderSessionList();
}

// ── 세션 목록 그리기 ────────────────────────────────────────────
const sessionListEl = document.getElementById("sessionList");

function relTime(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 10) return "방금 전";
  if (s < 60) return s + "초 전";
  const m = Math.floor(s / 60); if (m < 60) return m + "분 전";
  const h = Math.floor(m / 60); if (h < 24) return h + "시간 전";
  const d = Math.floor(h / 24); return d + "일 전";
}

function renderSessionList() {
  sessionListEl.innerHTML = "";
  if (sessions.length === 0) {
    const empty = document.createElement("p");
    empty.style.cssText = "color:var(--muted);font-size:13px;padding:8px;";
    empty.textContent = "곡이 없습니다. ＋ 새 곡을 눌러 시작하세요.";
    sessionListEl.appendChild(empty);
    return;
  }
  for (const s of sessions) {
    const item = document.createElement("div");
    item.className = "session-item" + (s.id === activeId ? " active" : "");

    const main = document.createElement("button");
    main.className = "s-main";
    main.innerHTML = `<span class="s-name">${escapeHtml(s.name)}</span><span class="s-time">${relTime(s.updatedAt)}</span>`;
    main.addEventListener("click", () => { openSession(s.id); });
    item.appendChild(main);

    // 이름 변경(인라인)
    const renameBtn = document.createElement("button");
    renameBtn.className = "s-act";
    renameBtn.textContent = "✎";
    renameBtn.title = "이름 변경";
    renameBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      startInlineRename(item, main, s);
    });
    item.appendChild(renameBtn);

    const delBtn = document.createElement("button");
    delBtn.className = "s-act";
    delBtn.textContent = "🗑";
    delBtn.title = "삭제";
    delBtn.addEventListener("click", (e) => { e.stopPropagation(); deleteSession(s.id); });
    item.appendChild(delBtn);

    sessionListEl.appendChild(item);
  }
}

function startInlineRename(item, mainBtn, s) {
  const input = document.createElement("input");
  input.className = "s-rename";
  input.value = s.name;
  mainBtn.replaceWith(input);
  input.focus();
  input.select();
  const commit = () => { renameSession(s.id, input.value); };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { commit(); }
    else if (e.key === "Escape") { renderSessionList(); }
  });
  input.addEventListener("blur", commit);
}

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ══════════════════════════════════════════════════════════════
//  컨트롤 배선
// ══════════════════════════════════════════════════════════════
const bpm = document.getElementById("bpm");
const bpmNum = document.getElementById("bpmNum");
const songNameEl = document.getElementById("songName");

// 박자: 몇 칸마다 얕은 구분선을 그릴지. 바꾸면 격자 다시 그리고 안내문 갱신.
const beatInput = document.getElementById("beatNum");
const barInput = document.getElementById("barNum");
function updateFooterHint() {
  const el = document.getElementById("gridHint");
  if (el) el.textContent = `가로 = 시간(왼→오), 세로 = 음 높이 / 드럼 종류 · 한 박=${beatUnit}칸(얕은 선), 한 마디=${barBeats}박(굵은 선)`;
}
// 박(n) 또는 마디당 박수(m) 변경 → 마디 칸 수(barCells)가 바뀌므로 격자 길이도 다시 맞춘다(resizeAll).
// 마디 칸 수가 바뀌면 전체 길이(칸)를 최대한 유지하도록 마디 수(bars)를 다시 잡은 뒤 리사이즈한다.
function applyMeterChange() {
  bars = Math.max(1, Math.round(steps / barCells()));
  resizeAll();
  updateFooterHint();
}
function setBeatUnit(v, opts = {}) {
  v = Math.max(1, Math.min(12, Math.round(Number(v) || 4)));
  beatUnit = v;
  if (beatInput && !opts.keepInput) beatInput.value = String(v);
  applyMeterChange();
}
function setBarBeats(v, opts = {}) {
  v = Math.max(1, Math.min(16, Math.round(Number(v) || 4)));
  barBeats = v;
  if (barInput && !opts.keepInput) barInput.value = String(v);
  applyMeterChange();
}
if (beatInput) {
  beatInput.value = String(beatUnit);
  beatInput.addEventListener("input", () => { const n = Number(beatInput.value); if (n >= 1 && n <= 12) setBeatUnit(n, { keepInput: true }); });
  beatInput.addEventListener("change", () => setBeatUnit(beatInput.value));
}
if (barInput) {
  barInput.value = String(barBeats);
  barInput.addEventListener("input", () => { const n = Number(barInput.value); if (n >= 1 && n <= 16) setBarBeats(n, { keepInput: true }); });
  barInput.addEventListener("change", () => setBarBeats(barInput.value));
}

// 노트 이동 모드 툴바(진입 버튼은 트랙마다 있음). 확인/취소·화살표는 활성 트랙에 작용.
const moveBar = document.getElementById("moveBar");
const mvHalfBtn = document.getElementById("mvHalf");
function updateMvHalfLabel() {
  if (!mvHalfBtn) return;
  mvHalfBtn.textContent = moveHalfStep ? "이동: 반박자" : "이동: 1노트";
  mvHalfBtn.classList.toggle("active", moveHalfStep);
}
mvHalfBtn?.addEventListener("click", () => { moveHalfStep = !moveHalfStep; updateMvHalfLabel(); });
document.getElementById("mvAll")?.addEventListener("click", selectAllInMove);
document.getElementById("mvConfirm")?.addEventListener("click", () => exitMoveMode(true));
document.getElementById("mvCancel")?.addEventListener("click", () => exitMoveMode(false));
document.getElementById("mvUp")?.addEventListener("click", () => moveNudge(-1, 0));
document.getElementById("mvDown")?.addEventListener("click", () => moveNudge(1, 0));
document.getElementById("mvLeft")?.addEventListener("click", () => moveNudge(0, moveHalfStep ? -1 : -2));
document.getElementById("mvRight")?.addEventListener("click", () => moveNudge(0, moveHalfStep ? 1 : 2));

// 곡 길이(마디) 조절 — 트랙 격자 오른쪽 끝 ＋/－ 버튼이 부른다. 상한 없음, 최소 1마디.
function changeBars(delta) {
  const next = bars + delta;
  if (next < 1) return;
  bars = next;
  for (const t of tracks) t._scrollLeft = 1e9; // 조절 후에도 오른쪽 끝(버튼)이 보이게
  resizeAll();
}

// 템포 설정: 슬라이더·숫자입력을 함께 맞추고 Transport에 반영(40~220 클램프)
function setBpm(v, opts = {}) {
  v = Math.max(40, Math.min(220, Math.round(Number(v) || 120)));
  bpm.value = String(v);
  if (!opts.keepNum) bpmNum.value = String(v);
  Tone.Transport.bpm.value = v;
  if (!opts.silent) markDirty();
}

const btnPlayHere = document.getElementById("playHere");
// 라벨: 재생 중이면 '정지'(누르면 일시정지), 멈춰 있으면 '재생'.
function updateTransportButtons() {
  btnPlayHere.textContent = playing ? "⏸ 정지" : "▶ 재생";
}
// '정지' = 일시정지: 위치를 그대로 둔 채 멈춘다. 다시 재생하면 그 자리부터 이어진다.
function pausePlayback() {
  Tone.Transport.pause();
  playing = false;
  pausedStep = playheadStep; // 멈춘 위치 기억(다시 재생 때 이어질지 판단)
  updateTimeline();          // 핸들은 멈춘 자리 그대로
  updateTransportButtons();
}
// 지정 위치부터 새로 재생.
async function playFrom(fromStep) {
  await Tone.start();
  Tone.Transport.bpm.value = Number(bpm.value);
  Tone.Transport.stop();
  stopSeqSafely();
  rebuildSequence();
  const N = Math.max(0, Math.min(steps - 1, Math.round(fromStep)));
  setPlayhead(N);
  playing = true;
  pausedStep = -1;
  seq.start("+0.06");                 // 첫 이벤트를 살짝 뒤로 → 시작 순간 '과거 시각' 스케줄 경고 방지
  // 시작 위치 = N번째 16분음표(초 단위). 시각 격자(마디/박)와 무관하게 셀은 항상 16분음표다.
  Tone.Transport.start("+0.05", N * Tone.Time("16n").toSeconds());
  updateTransportButtons();
}
// 재생 버튼(하나): 재생 중이면 일시정지, 멈춰 있으면 재생/이어서.
async function togglePlay() {
  if (playing) { pausePlayback(); return; }
  // 일시정지 상태에서 핸들을 안 옮겼으면 끊김 없이 이어서
  if (Tone.Transport.state === "paused" && playheadStep === pausedStep) {
    await Tone.start();
    playing = true; pausedStep = -1;
    Tone.Transport.start("+0.05");
    updateTransportButtons();
    return;
  }
  // 처음 재생, 또는 일시정지 중 핸들을 옮겼으면 그 위치부터 새로
  playFrom(playheadStep);
}
btnPlayHere.addEventListener("click", togglePlay);
bpm.addEventListener("input", () => setBpm(bpm.value));
// 숫자 입력: 타이핑 중엔 필드를 건드리지 않고(범위 내면 반영), 확정(blur/Enter) 때 클램프
bpmNum.addEventListener("input", () => {
  const n = Number(bpmNum.value);
  if (n >= 40 && n <= 220) setBpm(n, { keepNum: true });
});
bpmNum.addEventListener("change", () => setBpm(bpmNum.value));
// 트랙 추가: 일단 만들고, 사운드(악기·드럼)는 트랙에서 고른다
document.getElementById("addTrack").addEventListener("click", () => {
  if (!editMode) { hintLocked(); return; } // CSS 잠금은 마우스만 막는다 — Tab+Enter 우회 방지
  addTrack("melody");
});

// ── 곡 설정 패널 접기/펼치기 ─────────────────────────────────
// 템포·박자·조성·화음은 곡 초반에 정하고 나면 거의 안 바꾸는데 화면 위쪽을 크게 차지한다(특히 모바일).
// Song Maker·BeepBox처럼 필요할 때만 펼치고, 접으면 한 줄 요약(♩ 120 · 4박×4칸 · C 장조…)만 보인다.
// 보기 설정이라 브라우저에 저장. 처음엔 넓은 화면만 펼친다.
const LS_CONTROLS = "musik-maker.controlsOpen";
const controlsEl = document.getElementById("controls");
const controlsToggle = document.getElementById("controlsToggle");
const controlsSummary = document.getElementById("controlsSummary");
let controlsOpen = lsGet(LS_CONTROLS) != null ? lsGet(LS_CONTROLS) === "1" : window.innerWidth >= 700;
function updateControlsSummary() {
  if (!controlsSummary) return;
  const sc = SCALE_LIST.find((s) => s.id === scaleType);
  const parts = [`♩ ${bpm.value}`, `${barBeats}박×${beatUnit}칸`, `${bars}마디`, scaleOn() && sc ? `${NOTE_NAMES[scaleRoot]} ${sc.name}` : "조성 끔"];
  const cm = CHORD_MODES.find((m) => m.id === chordMode);
  if (cm && chordMode !== "single") parts.push(cm.name);
  controlsSummary.textContent = parts.join(" · ");
}
function setControlsOpen(open) {
  controlsOpen = !!open;
  if (controlsEl) controlsEl.classList.toggle("collapsed", !controlsOpen);
  if (controlsToggle) controlsToggle.setAttribute("aria-expanded", String(controlsOpen));
  updateControlsSummary();
}
if (controlsToggle) controlsToggle.addEventListener("click", () => { setControlsOpen(!controlsOpen); lsSet(LS_CONTROLS, controlsOpen ? "1" : "0"); });
setControlsOpen(controlsOpen);
document.getElementById("newSong").addEventListener("click", () => newSong(true));

// ── 트랙 고정(모든 트랙 가로 이동을 함께) ──────────────────────
let syncScroll = lsGet(LS_SYNC) === "1";
let syncingScroll = false;
function syncTracksHorizontally(sourceHscroll) {
  if (!syncScroll || syncingScroll) return;
  syncingScroll = true;
  const x = sourceHscroll.scrollLeft;
  for (const t of tracks) if (t._hscroll && t._hscroll !== sourceHscroll) t._hscroll.scrollLeft = x;
  syncingScroll = false;
}
const syncBtn = document.getElementById("syncScroll");
function updateSyncBtn() { syncBtn.classList.toggle("active", syncScroll); }
syncBtn.addEventListener("click", () => {
  syncScroll = !syncScroll;
  updateSyncBtn();
  lsSet(LS_SYNC, syncScroll ? "1" : "0");
  if (syncScroll) { // 켜는 순간 모든 트랙을 첫 트랙 위치로 맞춘다
    const first = tracks.find((t) => t._hscroll);
    if (first) syncTracksHorizontally(first._hscroll);
  }
});
updateSyncBtn();

// ══════════════════════════════════════════════════════════════
//  왼쪽 드로어 + 도구 메뉴
// ══════════════════════════════════════════════════════════════
// action이 있으면 실제로 동작하는 항목(잠금 아님), tag만 있으면 준비 중.
const MENU = [
  { ico: "🔗", name: "링크로 공유 (다른 기기)", action: () => { closeDrawer(); openShareModal(); } },
  { ico: "🎹", name: "신디사이저 (소리 만들기·편집)", action: () => { closeDrawer(); openSoundManager(); } },
  { ico: "⚙️", name: "환경설정", tag: "준비 중" },
  { ico: "📤", name: "WAV로 내보내기", action: () => { closeDrawer(); exportWav(); } },
  { ico: "🎼", name: "오선지 악보 보기", action: () => { closeDrawer(); openScoreModal(); } },
  { ico: "📋", name: "JSON 내보내기/불러오기 (AI용)", action: () => { closeDrawer(); openJsonModal(); } },
  { ico: "🎵", name: "MIDI 내보내기/불러오기", action: () => { closeDrawer(); openMidiModal(); } },
  { ico: "⌨️", name: "단축키·조작법 (?)", action: () => { closeDrawer(); openShortcutsModal(); } },
];


const drawer = document.getElementById("drawer");
const scrim = document.getElementById("scrim");
const menuList = document.getElementById("menuList");
const toast = document.getElementById("toast");
let toastTimer = null;

for (const item of MENU) {
  const btn = document.createElement("button");
  if (item.action) {
    btn.className = "menu-item";
    btn.innerHTML = `<span class="ico">${item.ico}</span>
      <span class="name">${item.name}</span>
      <span class="tag">사용 가능</span>`;
    btn.addEventListener("click", item.action);
  } else {
    btn.className = "menu-item locked";
    btn.innerHTML = `<span class="ico">${item.ico}</span>
      <span class="name">${item.name}</span>
      <span class="tag">🔒 ${item.tag}</span>`;
    btn.addEventListener("click", () => showToast(`"${item.name}"은(는) ${item.tag} — 곧 추가됩니다`));
  }
  menuList.appendChild(btn);
}

function openDrawer() {
  renderSessionList(); // 열 때마다 시간 표시 갱신
  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  scrim.hidden = false;
}
function closeDrawer() {
  drawer.classList.remove("open");
  drawer.setAttribute("aria-hidden", "true");
  scrim.hidden = true;
}
document.getElementById("hamburger").addEventListener("click", openDrawer);
document.getElementById("drawerClose").addEventListener("click", closeDrawer);
scrim.addEventListener("click", closeDrawer);

// 액션 버튼(실행취소 등)을 받을 수 있는 토스트
function showToast(msg, actionLabel, onAction) {
  toast.innerHTML = "";
  const span = document.createElement("span");
  span.textContent = msg;
  toast.appendChild(span);
  if (actionLabel && onAction) {
    const b = document.createElement("button");
    b.className = "toast-action";
    b.textContent = actionLabel;
    b.addEventListener("click", () => { onAction(); toast.hidden = true; if (toastTimer) clearTimeout(toastTimer); });
    toast.appendChild(b);
  }
  toast.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), actionLabel ? 4500 : 2200);
}

// ══════════════════════════════════════════════════════════════
//  링크 공유 (다른 기기) — 곡을 URL에 통째로 담는다 (서버 없음)
// ══════════════════════════════════════════════════════════════
// 격자가 불리언이라 그대로 JSON에 담으면 링크가 너무 길어진다.
// → 비트로 패킹해 base64로 만들어 링크를 짧게 유지한다.
const INSTR_LIST = ["piano", "synth", "pluck", "bass", "custom"]; // v1/v2 레거시 디코드용
const BUILTIN = ["piano", "synth", "pluck", "bass", "guitar", "wind"]; // v3+ 기본 악기(0..)
// ⚠ 코덱은 파형을 이 배열의 인덱스로 저장한다. 새 파형은 반드시 "끝에 append" 해야
// 옛 인덱스(0~3)가 그대로 유지돼 하위호환이 깨지지 않는다(버전 업 불필요).
const WAVE_LIST = ["sine", "triangle", "square", "sawtooth", "pulse"];
// 커스텀 음색 파라미터를 바이트로 양자화(공유 링크에 싣기 위해). [min,max]
const PARAM_RANGES = { attack: [0, 2], decay: [0, 2], sustain: [0, 1], release: [0, 3], cutoff: [200, 8000], volume: [-30, 0] };
const q8 = (v, [lo, hi]) => Math.max(0, Math.min(255, Math.round(((v - lo) / (hi - lo)) * 255)));
const dq8 = (b, [lo, hi]) => lo + (b / 255) * (hi - lo);

function bytesToB64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlToBytes(str) {
  str = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
// gzip 압축/해제(브라우저 내장 CompressionStream). 긴 곡의 공유 링크를 줄이는 데 쓴다.
// 격자는 대부분 0이라 압축이 아주 잘 된다. 지원 안 하는 브라우저면 무압축(#song=)으로 폴백.
const gzipSupported = () => typeof CompressionStream !== "undefined" && typeof DecompressionStream !== "undefined";
async function gzipBytes(u8) {
  const cs = new CompressionStream("gzip");
  const w = cs.writable.getWriter(); w.write(u8); w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}
async function gunzipBytes(u8) {
  const ds = new DecompressionStream("gzip");
  const w = ds.writable.getWriter(); w.write(u8); w.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

function pushName(bytes, s) {
  const nB = Array.from(new TextEncoder().encode(s || "")).slice(0, 255);
  bytes.push(nB.length, ...nB);
}
function pushSoundParams(bytes, s) {
  bytes.push(Math.max(0, WAVE_LIST.indexOf(s.wave)));
  bytes.push(q8(s.attack, PARAM_RANGES.attack));
  bytes.push(q8(s.decay, PARAM_RANGES.decay));
  bytes.push(q8(s.sustain, PARAM_RANGES.sustain));
  bytes.push(q8(s.release, PARAM_RANGES.release));
  bytes.push(q8(s.cutoff, PARAM_RANGES.cutoff));
  bytes.push(q8(s.volume, PARAM_RANGES.volume));
}

const TRACK_VOL = [-30, 6]; // 트랙 볼륨 dB 범위(공유 링크 양자화용)

// 격자(불리언 2차원)를 비트로 패킹 — 트랙마다 바이트 정렬(readGrid가 ceil(rows*steps/8)바이트로 읽음).
function packGrid(bytes, grid) {
  let cur = 0, nb = 0;
  for (let r = 0; r < grid.length; r++)
    for (let c = 0; c < grid[r].length; c++) {
      cur = (cur << 1) | (grid[r][c] ? 1 : 0);
      if (++nb === 8) { bytes.push(cur); cur = 0; nb = 0; }
    }
  if (nb > 0) bytes.push(cur << (8 - nb));
}

// 버전 8: bars 뒤에 조성(근음 1B + 스케일 인덱스 1B). (v1~v7 링크도 decodeShare가 계속 연다)
// 원시 바이트(base64 전)를 돌려준다 — 공유 URL 만들 때 필요하면 gzip으로 압축한다.
function encodeShareBytes(name, data) {
  const bytes = [];
  bytes.push(8);
  pushName(bytes, name);
  bytes.push(Math.max(0, Math.min(255, data.bpm || 120)));
  bytes.push(data.bars);
  bytes.push(((Number(data.scaleRoot) || 0) % 12 + 12) % 12);                       // v8: 조성 근음
  bytes.push(Math.max(0, SCALE_LIST.findIndex((s) => s.id === (data.scaleType || "none")))); // v8: 스케일 인덱스

  // 소리 라이브러리
  const sounds = data.sounds || [];
  bytes.push(sounds.length);
  for (const s of sounds) { pushName(bytes, s.name); pushSoundParams(bytes, { ...defaultParams(), ...s }); }

  // 트랙
  bytes.push(data.tracks.length);
  for (const t of data.tracks) {
    let ib;
    if (t.type === "drums") ib = 200;
    else if (t.instrument && t.instrument.startsWith("snd:")) {
      const idx = sounds.findIndex((s) => s.id === t.instrument.slice(4));
      ib = idx < 0 ? 0 : 100 + idx;
    } else ib = Math.max(0, BUILTIN.indexOf(t.instrument));
    bytes.push(ib);
    bytes.push(t.muted ? 1 : 0);
    bytes.push(q8(t.volume ?? 0, TRACK_VOL)); // v5: 트랙 볼륨
    bytes.push(t.reverb ? 1 : 0);             // v7: 트랙 잔향(리버브)
    pushName(bytes, t.name);
    packGrid(bytes, t.grid);                          // 칸(16분음표) 격자
    const emptyHalf = t.grid.map((row) => row.map(() => false));
    packGrid(bytes, t.half && t.half.length ? t.half : emptyHalf); // v6: 반칸(32분음표) 격자
  }
  return Uint8Array.from(bytes);
}

function decodeShare(code) { return decodeShareBytes(b64urlToBytes(code)); }
function decodeShareBytes(b) {
  let i = 0;
  const readName = () => { const l = b[i++]; const s = new TextDecoder().decode(b.slice(i, i + l)); i += l; return s; };
  const readParams = () => ({
    wave: WAVE_LIST[b[i++]] || "sawtooth",
    attack: dq8(b[i++], PARAM_RANGES.attack),
    decay: dq8(b[i++], PARAM_RANGES.decay),
    sustain: dq8(b[i++], PARAM_RANGES.sustain),
    release: dq8(b[i++], PARAM_RANGES.release),
    cutoff: dq8(b[i++], PARAM_RANGES.cutoff),
    volume: dq8(b[i++], PARAM_RANGES.volume),
  });

  const ver = b[i++];
  if (![1, 2, 3, 4, 5, 6, 7, 8].includes(ver)) throw new Error("알 수 없는 공유 버전");
  const name = readName();
  const bpm = b[i++];
  const bars = b[i++];
  // v8: 조성. 그 전 링크는 조성 끔. 모르는 스케일 인덱스(미래 버전)도 끔으로.
  let scaleRoot = 0, scaleType = "none";
  if (ver >= 8) {
    scaleRoot = b[i++] % 12;
    const sc = SCALE_LIST[b[i++]];
    scaleType = sc ? sc.id : "none";
  }
  const steps = bars * 16; // 공유 코덱은 4/4·16칸 마디를 가정(박자 n×m은 링크에 안 담김)
  // 멜로디 줄 수: v4부터 음역이 넓어졌다(37줄). 그 전 링크는 13줄로 읽고 makeTrackObj가 음이름으로 옮긴다.
  const melodyRows = ver >= 4 ? MELODY_NOTES.length : LEGACY_MELODY_NOTES.length;

  // 소리 라이브러리(v3부터)
  const sounds = [];
  if (ver >= 3) {
    const sc = b[i++];
    for (let k = 0; k < sc; k++) {
      const nm = readName();
      sounds.push({ id: genSoundId(), name: nm, ...readParams() });
    }
  }

  const readGrid = (rows) => {
    const need = Math.ceil((rows * steps) / 8);
    const gb = b.slice(i, i + need); i += need;
    const grid = []; let idx = 0;
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < steps; c++) { row.push(!!((gb[idx >> 3] >> (7 - (idx & 7))) & 1)); idx++; }
      grid.push(row);
    }
    return grid;
  };

  const n = b[i++];
  const tracks = [];
  for (let k = 0; k < n; k++) {
    if (ver >= 3) {
      const ib = b[i++];
      let type, instrument;
      if (ib === 200) { type = "drums"; instrument = null; }
      else if (ib >= 100) { type = "melody"; const snd = sounds[ib - 100]; instrument = snd ? "snd:" + snd.id : "piano"; }
      else { type = "melody"; instrument = BUILTIN[ib] || "piano"; }
      const muted = b[i++] === 1;
      const volume = ver >= 5 ? dq8(b[i++], TRACK_VOL) : 0;
      const reverb = ver >= 7 ? (b[i++] === 1) : false; // v7: 트랙 잔향
      const tname = readName();
      const nrows = type === "drums" ? DRUM_ROWS.length : melodyRows;
      const grid = readGrid(nrows);
      const half = ver >= 6 ? readGrid(nrows) : null; // v6: 반칸(32분음표) 격자
      tracks.push({ type, instrument, name: tname, muted, volume, reverb, grid, half });
    } else {
      // v1/v2 레거시: [type][instr][muted][name] (v2 custom이면 음색 7B) [grid]
      const type = b[i++] === 1 ? "drums" : "melody";
      const instr = b[i++];
      const muted = b[i++] === 1;
      const tname = readName();
      let params = null;
      if (ver >= 2 && type === "melody" && INSTR_LIST[instr] === "custom") params = readParams();
      const grid = readGrid(type === "drums" ? DRUM_ROWS.length : melodyRows);
      // 레거시 custom → makeTrackObj가 소리로 마이그레이션(instrument "custom"+params 유지)
      const instrument = type === "drums" ? null : (INSTR_LIST[instr] || "piano");
      tracks.push({ type, instrument, name: tname, muted, params, grid });
    }
  }
  return { name, bpm, bars, scaleRoot, scaleType, sounds, tracks };
}

// 공유 모달
const modal = document.getElementById("modal");
const modalTitle = document.getElementById("modalTitle");
const modalBody = document.getElementById("modalBody");

// ══════════════════════════════════════════════════════════════
//  JSON 내보내기/불러오기 — AI·사람이 읽고 쓰기 쉬운 곡 포맷(음 이름 목록)
// ══════════════════════════════════════════════════════════════
// 격자 불리언 대신 음을 [{n,t,h?}]로: n=음이름(멜로디, 예 "C5"/"A#4") 또는 드럼줄(킥/스네어/하이햇),
// t=칸(16분음표) 인덱스(0부터), h=true면 반칸(반박자). 트랙: instrument(기본악기 piano/synth/pluck/bass/
// guitar/wind) 또는 type:"drums", 또는 sound(=sounds에 정의한 프리셋 이름). sounds=커스텀 신스 프리셋(선택).
const DRUM_ALIASES = { "킥": "킥", kick: "킥", bd: "킥", "스네어": "스네어", snare: "스네어", sd: "스네어", "하이햇": "하이햇", hat: "하이햇", hihat: "하이햇", hh: "하이햇" };
// 조성 표기를 관대하게 받는다(AI가 흔히 쓰는 "A minor"·"Bb"·"Am"·"minor pentatonic"·한글 이름).
const SCALE_ALIASES = {
  none: "none", off: "none",
  major: "major", maj: "major", ionian: "major",
  minor: "minor", min: "minor", m: "minor", aeolian: "minor", naturalminor: "minor",
  majorpentatonic: "majPenta", majpenta: "majPenta", pentatonic: "majPenta", majpentatonic: "majPenta",
  minorpentatonic: "minPenta", minpenta: "minPenta", minpentatonic: "minPenta",
  blues: "blues", dorian: "dorian",
  harmonicminor: "harmMinor", harmminor: "harmMinor",
};
const FLAT_TO_SHARP = { Db: "C#", Eb: "D#", Gb: "F#", Ab: "G#", Bb: "A#", Cb: "B", Fb: "E" };
function parseScaleName(v) {
  const k = String(v == null ? "" : v).replace(/[\s_\-]/g, "");
  if (!k) return null;
  if (SCALE_ALIASES[k.toLowerCase()]) return SCALE_ALIASES[k.toLowerCase()];
  const byId = SCALE_LIST.find((s) => s.id.toLowerCase() === k.toLowerCase());
  if (byId) return byId.id;
  const byKo = SCALE_LIST.find((s) => s.name.replace(/\s/g, "") === k);
  return byKo ? byKo.id : null;
}
// "A" · "Bb" · "F#" · "A minor" · "Am" → { root(0~11)|null, scaleHint(문자열|"") }
function parseKeyName(v) {
  const m = /^\s*([A-Ga-g])([#b♯♭]?)\s*(.*)$/.exec(String(v == null ? "" : v));
  if (!m) return { root: null, scaleHint: "" };
  let nm = m[1].toUpperCase() + (m[2] === "♯" ? "#" : m[2] === "♭" ? "b" : m[2]);
  if (FLAT_TO_SHARP[nm]) nm = FLAT_TO_SHARP[nm];
  const root = NOTE_NAMES.indexOf(nm);
  return { root: root < 0 ? null : root, scaleHint: m[3].trim() };
}

// ── 코드 진행(chords) → 자동 반주(pattern) ─────────────────────
// AI가 화음 음을 하나하나 계산해 찍다 틀리기 쉬워서(음 수백 개), 곡 최상위 "chords"(코드 진행)와 트랙 "pattern"(반주 모양)만
// 주면 음을 대신 만들어 넣는다. 불러오기 전용 생성기 — 곡에는 결과 음만 남고, 내보내기에도 음으로 나온다.
// 코드 품질(루트 뒤 표기) → 근음 대비 반음 간격. 대소문자 구분(m=단조, M=장7 계열).
const CHORD_QUALITY_MAP = {
  "": [0, 4, 7], maj: [0, 4, 7], M: [0, 4, 7],
  m: [0, 3, 7], min: [0, 3, 7], "-": [0, 3, 7],
  "7": [0, 4, 7, 10], dom7: [0, 4, 7, 10],
  maj7: [0, 4, 7, 11], M7: [0, 4, 7, 11], "Δ": [0, 4, 7, 11], "Δ7": [0, 4, 7, 11],
  m7: [0, 3, 7, 10], min7: [0, 3, 7, 10], "-7": [0, 3, 7, 10],
  mM7: [0, 3, 7, 11], mmaj7: [0, 3, 7, 11],
  dim: [0, 3, 6], "°": [0, 3, 6], dim7: [0, 3, 6, 9], "°7": [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10], "ø": [0, 3, 6, 10], "ø7": [0, 3, 6, 10],
  aug: [0, 4, 8], "+": [0, 4, 8],
  sus2: [0, 2, 7], sus4: [0, 5, 7], sus: [0, 5, 7], "7sus4": [0, 5, 7, 10],
  "5": [0, 7], "6": [0, 4, 7, 9], m6: [0, 3, 7, 9],
  add9: [0, 4, 7, 14], "9": [0, 4, 7, 10, 14], m9: [0, 3, 7, 10, 14], maj9: [0, 4, 7, 11, 14],
};
// "Am7" · "Bbmaj7" · "F#m" · "C/E"(슬래시=베이스음) → { root, iv:[반음], bass } | null
function parseChordSymbol(sym) {
  const [main, slash] = String(sym == null ? "" : sym).trim().split("/");
  const pk = parseKeyName(main);
  const m = /^\s*[A-Ga-g][#b♯♭]?(.*)$/.exec(main || "");
  if (pk.root == null || !m) return null;
  const iv = CHORD_QUALITY_MAP[m[1].trim()];
  if (!iv) return null;
  let bass = pk.root;
  if (slash != null) {
    const pb = parseKeyName(slash);
    if (pb.root == null || pb.scaleHint) return null;
    bass = pb.root;
  }
  return { root: pk.root, iv, bass };
}
// chords → 구간 목록 [{ s, e, sym, ch|null }]. 형태:
//   ["Am","F","C","G"]  마디마다 하나(마디 수보다 짧으면 반복). 한 마디에 "C G"처럼 여러 개면 마디를 똑같이 나눔.
//   "Am F | C G"        문자열: "|"가 있으면 마디 구분, 없으면 공백 하나하나가 마디.
//   [{"c":"Am","t":0}, {"c":"F","t":8}]  칸 위치 지정(다음 코드 전까지 이어짐, 반복 없음).
//   null · "-" · "" = 그 마디(구간) 쉼.
function parseChordTimeline(chords, steps, barLen, warn) {
  let list = chords;
  if (typeof list === "string") list = list.includes("|") ? list.split("|") : list.trim().split(/\s+/);
  if (!Array.isArray(list) || !list.length) return [];
  const starts = []; // { s, sym }
  const bars = Math.ceil(steps / barLen);
  if (list.some((x) => x && typeof x === "object")) {
    for (const x of list) {
      if (!x || typeof x !== "object") continue;
      const s = Math.round(Number(x.t));
      if (!(s >= 0 && s < steps)) { warn(`chords: t=${x.t} 칸 범위 밖 → 무시`); continue; }
      starts.push({ s, sym: x.c != null ? x.c : x.chord });
    }
  } else {
    for (let b = 0; b < bars; b++) {
      const entry = list[b % list.length];
      const parts = entry == null ? [null] : String(entry).trim().split(/\s+/).filter(Boolean);
      if (!parts.length) parts.push(null);
      parts.forEach((sym, i) => starts.push({ s: b * barLen + Math.round((i * barLen) / parts.length), sym }));
    }
  }
  starts.sort((a, b) => a.s - b.s);
  const unknown = new Set();
  const segs = starts.map((x, i) => {
    const e = i + 1 < starts.length ? starts[i + 1].s : steps;
    const rest = x.sym == null || x.sym === "-" || String(x.sym).trim() === "";
    const ch = rest ? null : parseChordSymbol(x.sym);
    if (!rest && !ch) unknown.add(String(x.sym));
    return { s: x.s, e: Math.min(e, steps), sym: x.sym, ch };
  }).filter((g) => g.e > g.s);
  for (const u of unknown) warn(`코드 "${u}" 인식 실패 → 그 구간 비움`);
  return segs;
}
// 반주 모양. step = 몇 칸마다 치는지(트랙 "step"으로 바꿀 수 있음). octave = 근음 옥타브 기본값.
const ACCOMP_PATTERNS = {
  "whole":       { desc: "코드가 바뀔 때(그리고 매 마디 첫 칸) 화음 한 번", octave: 4 },
  "beats":       { desc: "매 박 화음", octave: 4 },
  "offbeat":     { desc: "박 사이(엇박) 화음 — 레게·스카 느낌", octave: 4 },
  "arp":         { desc: "화음 음을 아래→위로 8분음표씩", octave: 4 },
  "arp-updown":  { desc: "화음 음을 위로 갔다 아래로", octave: 4 },
  "bass":        { desc: "매 박 근음(베이스)", octave: 3 },
  "bass-alt":    { desc: "근음–5도 번갈아(1·3박 근음, 2·4박 5도)", octave: 3 },
  "bass-octave": { desc: "근음–옥타브 위 8분음표 번갈아(디스코)", octave: 3 },
};
const MELODY_MIDI_LO = 48, MELODY_MIDI_HI = 84; // C3~C6 (MELODY_NOTES 음역)
const midiToName = (m) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
function fitMelodyMidi(m) { while (m > MELODY_MIDI_HI) m -= 12; while (m < MELODY_MIDI_LO) m += 12; return m; }
// 한 트랙의 반주 음 목록 [{ n, t, h? }] — 구간(segs)마다 pattern 모양으로.
function accompNotes(segs, pattern, opts) {
  const { beatUnit, barLen, octave } = opts;
  const out = [];
  const defStep = pattern.startsWith("arp") || pattern === "bass-octave" ? Math.max(1, Math.floor(beatUnit / 2)) : beatUnit;
  const step = Math.max(1, Math.round(opts.step || defStep));
  for (const g of segs) {
    if (!g.ch) continue;
    const base = 12 * (octave + 1);
    const tones = [...new Set(g.ch.iv.map((iv) => fitMelodyMidi(base + g.ch.root + iv)))].sort((a, b) => a - b);
    const bass = fitMelodyMidi(base + g.ch.bass); // 슬래시 코드면 그 베이스음(C/E → E)
    const fifth = fitMelodyMidi(bass + 7);
    const push = (m, t, h) => out.push(h ? { n: midiToName(m), t, h: true } : { n: midiToName(m), t });
    if (pattern === "whole") {
      for (let t = g.s; t < g.e; t++) if (t === g.s || t % barLen === 0) for (const m of tones) push(m, t);
      continue;
    }
    if (pattern === "offbeat") {
      if (step === 1) { for (let t = g.s; t < g.e; t++) for (const m of tones) push(m, t, true); continue; } // 엇박이 칸 사이 → 반칸
      const off = Math.floor(step / 2);
      for (let t = g.s; t < g.e; t++) if (t % step === off) for (const m of tones) push(m, t);
      continue;
    }
    // 나머지: step 간격(마디 기준 정렬) + 코드가 박 중간에서 바뀌면 그 칸에서도 시작
    const hits = [];
    for (let t = g.s; t < g.e; t++) if ((t % barLen) % step === 0 || t === g.s) hits.push(t);
    const seq = pattern === "arp-updown" && tones.length > 2 ? [...tones, ...tones.slice(1, -1).reverse()] : tones;
    hits.forEach((t, k) => {
      if (pattern === "beats") for (const m of tones) push(m, t);
      else if (pattern === "arp" || pattern === "arp-updown") push(seq[k % seq.length], t);
      else if (pattern === "bass") push(bass, t);
      else if (pattern === "bass-alt") push(Math.floor((t % barLen) / step) % 2 ? fifth : bass, t);
      else if (pattern === "bass-octave") push(k % 2 ? fitMelodyMidi(bass + 12) : bass, t);
    });
  }
  return out;
}

function songToJSON() {
  const s = activeSession();
  const d = serialize();
  // steps = 칸 수(=t의 최댓값+1). 정보용 힌트 — 불러오기는 이 값을 무시하고 bars×beatUnit×barBeats로 다시 계산한다.
  // key/scale은 조성이 켜져 있을 때만 적는다(끔이면 생략 = 기본).
  const keyPart = d.scaleType && d.scaleType !== "none" ? { key: NOTE_NAMES[d.scaleRoot || 0], scale: d.scaleType } : {};
  const out = { name: s ? s.name : "곡", bpm: d.bpm, bars: d.bars, beatUnit: d.beatUnit, barBeats: d.barBeats, steps: d.bars * d.beatUnit * d.barBeats, ...keyPart, sounds: (d.sounds || []).map((x) => ({ ...x })), tracks: [] };
  for (const t of d.tracks) {
    const rows = t.type === "drums" ? DRUM_ROWS : MELODY_NOTES;
    const notes = [];
    for (let r = 0; r < t.grid.length; r++) for (let c = 0; c < t.grid[r].length; c++) {
      if (t.grid[r][c]) notes.push({ n: rows[r], t: c });
      if (t.half && t.half[r] && t.half[r][c]) notes.push({ n: rows[r], t: c, h: true });
    }
    const tr = { name: t.name };
    if (t.type === "drums") tr.type = "drums"; else tr.instrument = t.instrument;
    if (t.volume) tr.volume = t.volume;
    if (t.muted) tr.muted = true;
    if (t.reverb) tr.reverb = true;
    tr.notes = notes;
    out.tracks.push(tr);
  }
  return out;
}
// report(선택): 넘기면 배치/무시된 노트를 집계한다 — 조용히 삼키지 않고 AI·사용자에게 피드백.
//   report = { placed, bad:[{track,n}], oob:[{track,n,t}], warnings?:[문자열] }  (bad=모르는 음이름, oob=칸 범위 밖 t)
function friendlyToData(obj, report) {
  const bpm = Math.max(40, Math.min(220, Math.round(obj.bpm || 120)));
  const bars = Math.max(1, Math.round(obj.bars || 2));
  const beatUnit = Math.max(1, Math.round(obj.beatUnit || 4));
  const barBeats = Math.max(1, Math.round(obj.barBeats || 4));
  const steps = bars * beatUnit * barBeats;
  // 조성: key("A"/"Bb"/"A minor"/"Am") + scale("minor"/"장조"…). key에 스케일이 붙어 오면 scale이 없을 때 그걸 쓴다.
  // 모르는 값은 끔으로 두고 경고에 남긴다(음 배치엔 영향 없음 — 조성은 하이라이트·스냅용).
  const warn = (msg) => { if (report && report.warnings) report.warnings.push(msg); };
  let scaleRoot = 0, scaleType = "none";
  if (obj.key != null || obj.scale != null) {
    const pk = parseKeyName(obj.key);
    if (obj.key != null && pk.root == null) warn(`key "${obj.key}" 인식 실패 → 조성 끔`);
    const scaleSrc = obj.scale != null ? obj.scale : pk.scaleHint;
    const st = scaleSrc ? parseScaleName(scaleSrc) : (pk.root != null ? "major" : null); // 키만 있으면 장조로
    if (scaleSrc && !st) warn(`scale "${scaleSrc}" 인식 실패 → 조성 끔`);
    if (pk.root != null && st) { scaleRoot = pk.root; scaleType = st; }
    else if (obj.key == null && st) { scaleType = st; } // scale만 있으면 근음 C
  }
  const srcSounds = Array.isArray(obj.sounds) ? obj.sounds : [];
  const sounds = srcSounds.map((x) => ({ id: genSoundId(), ...defaultParams(), ...x }));
  const idByName = {};
  srcSounds.forEach((x, i) => { if (x && x.name) idByName[x.name] = sounds[i].id; });
  // 코드 진행(chords) → 구간 목록. 트랙의 "pattern"이 이걸로 반주 음을 만든다(명시한 notes와 합쳐짐).
  const barLen = beatUnit * barBeats;
  const chordSegs = obj.chords != null ? parseChordTimeline(obj.chords, steps, barLen, warn) : [];
  if (obj.chords != null && !chordSegs.some((g) => g.ch)) warn("chords에 쓸 수 있는 코드가 없음 → 자동 반주 없음");
  const tracks = (Array.isArray(obj.tracks) ? obj.tracks : []).map((t) => {
    const isDrums = t.type === "drums" || t.instrument === "drums";
    const rows = isDrums ? DRUM_ROWS : MELODY_NOTES;
    const grid = rows.map(() => new Array(steps).fill(false));
    const half = rows.map(() => new Array(steps).fill(false));
    const tname = t.name || "트랙";
    for (const nt of (Array.isArray(t.notes) ? t.notes : [])) {
      let name = String(nt.n == null ? "" : nt.n).trim();
      if (isDrums) name = DRUM_ALIASES[name.toLowerCase()] || name;
      const r = rows.indexOf(name);
      const c = Math.round(nt.t);
      if (r < 0) { if (report) report.bad.push({ track: tname, n: nt.n }); continue; }
      if (!(c >= 0 && c < steps)) { if (report) report.oob.push({ track: tname, n: nt.n, t: nt.t }); continue; }
      (nt.h ? half : grid)[r][c] = true;
      if (report) report.placed++;
    }
    // 자동 반주: pattern이 있으면 chords로 음을 만들어 더한다(이미 켜진 칸은 그대로 → 중복 집계 안 함).
    if (t.pattern != null) {
      const pat = String(t.pattern).trim().toLowerCase();
      if (isDrums) warn(`트랙 "${tname}": 드럼 트랙엔 pattern을 쓸 수 없음 → 무시`);
      else if (!ACCOMP_PATTERNS[pat]) warn(`트랙 "${tname}": pattern "${t.pattern}" 모름 (가능: ${Object.keys(ACCOMP_PATTERNS).join(", ")})`);
      else if (!chordSegs.some((g) => g.ch)) warn(`트랙 "${tname}": pattern이 있지만 쓸 chords가 없음 → 무시`);
      else {
        const oct = Number(t.octave);
        const octave = Number.isFinite(oct) ? Math.max(3, Math.min(5, Math.round(oct))) : ACCOMP_PATTERNS[pat].octave;
        for (const nt of accompNotes(chordSegs, pat, { beatUnit, barLen, octave, step: t.step })) {
          const r = rows.indexOf(nt.n);
          if (r < 0 || !(nt.t >= 0 && nt.t < steps)) continue;
          const arr = nt.h ? half : grid;
          if (arr[r][nt.t]) continue;
          arr[r][nt.t] = true;
          if (report) { report.placed++; report.generated = (report.generated || 0) + 1; }
        }
      }
    }
    let instrument;
    if (isDrums) instrument = null;
    else if (t.sound && idByName[t.sound]) instrument = "snd:" + idByName[t.sound];
    else instrument = t.instrument || "piano";
    return { type: isDrums ? "drums" : "melody", instrument, name: tname, muted: !!t.muted, volume: Number(t.volume) || 0, reverb: !!t.reverb, grid, half };
  });
  return { bpm, bars, beatUnit, barBeats, scaleRoot, scaleType, sounds, tracks };
}
// 상태를 바꾸지 않고 곡 JSON을 검증(dry-run). AI가 불러오기 전에 유효성·드롭 여부를 확인하는 용도.
//   반환 { ok, placed, generated, dropped, badNames:[..], oob:[{track,n,t}..], steps, key, scale, offScale, warnings:[..], errors:[..] }
//   offScale = 조성이 켜져 있을 때 조성 밖 멜로디 음 수(배치는 되지만 조성과 안 맞을 수 있음 — AI 자기 점검용)
//   generated = chords+pattern으로 자동 생성된 음 수(placed에 포함)
function validateFriendlyJSON(obj) {
  const errors = [];
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { ok: false, placed: 0, generated: 0, dropped: 0, badNames: [], oob: [], steps: 0, key: null, scale: "none", offScale: 0, warnings: [], errors: ["곡 객체(JSON)가 아닙니다"] };
  if (!Array.isArray(obj.tracks)) errors.push("tracks 배열이 필요합니다");
  const report = { placed: 0, generated: 0, bad: [], oob: [], warnings: [] };
  let steps = 0, key = null, scale = "none", offScale = 0;
  try {
    const d = friendlyToData(obj, report);
    steps = d.bars * d.beatUnit * d.barBeats;
    scale = d.scaleType;
    if (scale !== "none") {
      key = NOTE_NAMES[d.scaleRoot];
      const scSteps = SCALE_LIST.find((s) => s.id === scale).steps;
      const inSc = (nm) => scSteps.includes((pitchClassOf(nm) - d.scaleRoot + 12) % 12); // 전역 조성 상태와 무관하게 이 곡 기준으로
      for (const t of d.tracks) if (t.type === "melody")
        for (let r = 0; r < t.grid.length; r++) if (!inSc(MELODY_NOTES[r]))
          for (let c = 0; c < steps; c++) { if (t.grid[r][c]) offScale++; if (t.half[r][c]) offScale++; }
    }
  }
  catch (e) { errors.push(e.message); }
  const badNames = [...new Set(report.bad.map((b) => b.n))];
  return { ok: errors.length === 0, placed: report.placed, generated: report.generated, dropped: report.bad.length + report.oob.length, badNames, oob: report.oob, steps, key, scale, offScale, warnings: report.warnings, errors };
}
// 불러온 곡을 새 세션으로 담고 연다. 배치/무시 집계 리포트를 반환(호출부가 사용자에게 안내).
function loadFriendlyJSON(obj) {
  const report = { placed: 0, generated: 0, bad: [], oob: [], warnings: [] };
  const data = friendlyToData(obj, report);
  const sess = { id: genId(), name: String(obj.name || "불러온 곡").slice(0, 60), updatedAt: Date.now(), data };
  sessions.unshift(sess);
  persistSessions();
  openSession(sess.id);
  renderSessionList();
  return report;
}
function openJsonModal() {
  modalTitle.textContent = "📋 JSON 내보내기 / 불러오기";
  modalBody.innerHTML = "";
  const intro = document.createElement("p");
  intro.textContent = '곡을 AI가 읽고 쓰기 쉬운 JSON으로 주고받습니다. 음은 {"n":"C5","t":0}(음이름·칸번호), 반박자는 "h":true. 드럼은 킥/스네어/하이햇. 불러올 때 모르는 음이름·범위 밖 칸은 무시되고 몇 개가 무시됐는지 알려줍니다.';
  modalBody.appendChild(intro);

  const expTitle = document.createElement("div"); expTitle.className = "synth-section"; expTitle.textContent = "내보내기 (지금 곡 → JSON)";
  modalBody.appendChild(expTitle);
  const exp = document.createElement("textarea"); exp.className = "json-area"; exp.readOnly = true; exp.rows = 8;
  exp.value = JSON.stringify(songToJSON(), null, 1);
  modalBody.appendChild(exp);
  const copyRow = document.createElement("div"); copyRow.className = "share-row";
  const copyBtn = document.createElement("button"); copyBtn.textContent = "복사";
  copyBtn.addEventListener("click", async () => { const ok = await copyText(exp.value, exp); copyBtn.textContent = ok ? "복사됨 ✓" : "직접 복사하세요"; setTimeout(() => (copyBtn.textContent = "복사"), 1500); });
  copyRow.appendChild(copyBtn); modalBody.appendChild(copyRow);

  const impTitle = document.createElement("div"); impTitle.className = "synth-section"; impTitle.textContent = "불러오기 (JSON → 새 곡)";
  modalBody.appendChild(impTitle);
  const imp = document.createElement("textarea"); imp.className = "json-area"; imp.rows = 8; imp.placeholder = "여기에 곡 JSON을 붙여넣으세요";
  modalBody.appendChild(imp);
  const loadRow = document.createElement("div"); loadRow.className = "share-row";
  const loadBtn = document.createElement("button"); loadBtn.className = "primary"; loadBtn.textContent = "불러오기";
  loadBtn.addEventListener("click", () => {
    let obj; try { obj = JSON.parse(imp.value); } catch (e) { showToast("JSON 형식이 올바르지 않습니다"); return; }
    if (!obj || !Array.isArray(obj.tracks)) { showToast("tracks 배열이 필요합니다"); return; }
    try {
      const rep = loadFriendlyJSON(obj);
      modal.hidden = true;
      const dropped = rep.bad.length + rep.oob.length;
      let msg = `불러왔습니다 — 음 ${rep.placed}개 배치`;
      if (rep.generated) msg += `(자동 반주 ${rep.generated}개 포함)`;
      if (dropped) {
        const parts = [];
        if (rep.bad.length) parts.push(`음이름 ${new Set(rep.bad.map((b) => b.n)).size}종 인식 실패`);
        if (rep.oob.length) parts.push(`${rep.oob.length}개 칸 범위 초과`);
        msg += `, ${dropped}개 무시 (${parts.join(", ")})`;
      }
      if (rep.warnings && rep.warnings.length) msg += ` · ${rep.warnings.join(" · ")}`; // 조성 인식 실패 등
      showToast(msg);
    }
    catch (e) { showToast("불러오기 실패: " + e.message); }
  });
  loadRow.appendChild(loadBtn); modalBody.appendChild(loadRow);
  modal.hidden = false;
}

// ══════════════════════════════════════════════════════════════
//  MIDI 내보내기/불러오기 (표준 SMF, 외부 라이브러리 없음)
//  격자 1칸 = 16분음표. PPQ 480 → 1칸=120틱, 반칸(32분음표)=+60틱(재생과 동일: (60/bpm)/4초/칸).
//  드럼은 GM 드럼(채널 10): 킥36·스네어38·하이햇42. 불러오기는 가장 가까운 32분음표에 양자화(약간 손실).
// ══════════════════════════════════════════════════════════════
const MIDI_PPQ = 480;
const TICKS_PER_CELL = MIDI_PPQ / 4;                 // 16분음표 = 1칸
const DRUM_GM = { "킥": 36, "스네어": 38, "하이햇": 42 };
const GM_TO_DRUM = { 35: "킥", 36: "킥", 38: "스네어", 40: "스네어", 42: "하이햇", 44: "하이햇", 46: "하이햇" };

// 음이름("C5"/"F#4") → MIDI 번호(C4=60). 실패 시 null.
function noteNameToMidi(name) {
  const m = /^([A-G]#?)(-?\d+)$/.exec(String(name).trim());
  if (!m) return null;
  const pc = NOTE_NAMES.indexOf(m[1]);
  if (pc < 0) return null;
  return (parseInt(m[2], 10) + 1) * 12 + pc;
}
// MIDI 번호 → 멜로디 음역(C3~C6=48~84) 안의 음이름. 밖이면 옥타브(±12) 이동해 맞춘다.
function midiToMelodyName(midi) {
  let m = midi;
  while (m < 48) m += 12;
  while (m > 84) m -= 12;
  return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

// ── SMF 바이트 조립 헬퍼 ──
function encodeVLQ(n) { const out = [n & 0x7f]; n = Math.floor(n / 128); while (n > 0) { out.unshift((n & 0x7f) | 0x80); n = Math.floor(n / 128); } return out; }
function chunkBytes(id, bytes) { const len = bytes.length; return [id.charCodeAt(0), id.charCodeAt(1), id.charCodeAt(2), id.charCodeAt(3), (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff, ...bytes]; }
function metaText(type, str) { const b = [...new TextEncoder().encode(str)]; return [0xff, type, ...encodeVLQ(b.length), ...b]; } // 앞 델타는 midiTrackChunk가 붙인다
function midiTrackChunk(events) { // events: [{tick(절대), data:[..]}] → 델타 인코딩 + End of Track
  const bytes = []; let last = 0;
  for (const ev of events) { const delta = ev.tick - last; last = ev.tick; bytes.push(...encodeVLQ(delta), ...ev.data); }
  bytes.push(0x00, 0xff, 0x2f, 0x00);
  return chunkBytes("MTrk", bytes);
}
const isNoteOff = (ev) => (ev.data[0] & 0xf0) === 0x80;

// 지금 곡 → 표준 MIDI 파일 저장(포맷 1: 지휘 트랙 + 트랙별 1개).
function exportMidi() {
  const withNotes = tracks.filter((t) => t.grid.some((row) => row.some(Boolean)) || (t.half && t.half.some((row) => row.some(Boolean))));
  if (!withNotes.length) { showToast("먼저 음을 찍어 주세요"); return; }
  const bpmVal = Number(bpm.value) || 120;
  const usPerQ = Math.round(60000000 / bpmVal);
  const s = activeSession();
  const chunks = [];
  // 지휘 트랙: 템포 · 박자표(분모=4분음표 고정) · 곡 이름
  chunks.push(midiTrackChunk([
    { tick: 0, data: [0xff, 0x51, 0x03, (usPerQ >> 16) & 0xff, (usPerQ >> 8) & 0xff, usPerQ & 0xff] },
    { tick: 0, data: [0xff, 0x58, 0x04, barBeats, 2, 24, 8] },
    { tick: 0, data: metaText(0x03, s ? s.name : "song") },
  ]));
  let chCounter = 0;
  const nextMelodyCh = () => { let c = chCounter++; if (c >= 9) c++; return c & 15; }; // 드럼 채널 10(idx 9)은 건너뜀
  for (const t of withNotes) {
    const isDrums = t.type === "drums";
    const ch = isDrums ? 9 : nextMelodyCh();
    const rows = isDrums ? DRUM_ROWS : MELODY_NOTES;
    const ev = [{ tick: 0, data: metaText(0x03, t.name || (isDrums ? "드럼" : "멜로디")) }];
    if (!isDrums) ev.push({ tick: 0, data: [0xc0 | ch, 0] }); // 프로그램=Acoustic Grand(참고용)
    const add = (r, c, offset, dur) => {
      const midi = isDrums ? DRUM_GM[rows[r]] : noteNameToMidi(rows[r]);
      if (midi == null) return;
      const on = c * TICKS_PER_CELL + offset;
      ev.push({ tick: on, data: [0x90 | ch, midi, 100] });
      ev.push({ tick: on + dur, data: [0x80 | ch, midi, 0x40] });
    };
    for (let r = 0; r < t.grid.length; r++) for (let c = 0; c < t.grid[r].length; c++) {
      if (t.grid[r][c]) add(r, c, 0, TICKS_PER_CELL);
      if (t.half && t.half[r] && t.half[r][c]) add(r, c, TICKS_PER_CELL / 2, TICKS_PER_CELL / 2);
    }
    ev.sort((a, b) => (a.tick - b.tick) || ((isNoteOff(a) ? 0 : 1) - (isNoteOff(b) ? 0 : 1))); // 같은 틱이면 노트오프 먼저
    chunks.push(midiTrackChunk(ev));
  }
  const n = chunks.length;
  const header = chunkBytes("MThd", [0, 1, (n >> 8) & 0xff, n & 0xff, (MIDI_PPQ >> 8) & 0xff, MIDI_PPQ & 0xff]);
  const blob = new Blob([new Uint8Array([].concat(header, ...chunks))], { type: "audio/midi" });
  const base = (s ? s.name : "song").replace(/[\\/:*?"<>|]+/g, "_").trim() || "song";
  downloadBlob(blob, base + ".mid");
  showToast("MIDI 내보내기 완료 ✓");
}

// 표준 MIDI 파일 파싱 → { ppq, bpm, tracks:[{name, notes:[{tick,ch,midi}]}] }(노트온만 모음).
function parseMidi(arrayBuffer) {
  const dv = new DataView(arrayBuffer); let p = 0;
  const str = (nn) => { let x = ""; for (let i = 0; i < nn; i++) x += String.fromCharCode(dv.getUint8(p++)); return x; };
  const u32 = () => { const v = dv.getUint32(p); p += 4; return v; };
  const u16 = () => { const v = dv.getUint16(p); p += 2; return v; };
  if (str(4) !== "MThd") throw new Error("유효한 MIDI 파일이 아닙니다");
  const hlen = u32(); u16(); const ntracks = u16(); const division = u16(); p += hlen - 6;
  if (division & 0x8000) throw new Error("SMPTE 타임코드 MIDI는 지원하지 않습니다");
  let usPerQ = 500000; // 기본 120bpm
  const out = [];
  for (let ti = 0; ti < ntracks; ti++) {
    if (str(4) !== "MTrk") { const l = u32(); p += l; continue; }
    const len = u32(); const end = p + len;
    let tick = 0, status = 0, tname = ""; const notes = [];
    while (p < end) {
      let delta = 0, b; do { b = dv.getUint8(p++); delta = delta * 128 + (b & 0x7f); } while (b & 0x80);
      tick += delta;
      let ev = dv.getUint8(p);
      if (ev & 0x80) { status = ev; p++; } else { ev = status; } // 러닝 스테이터스
      const type = ev & 0xf0;
      if (ev === 0xff) { // 메타
        const mt = dv.getUint8(p++); let ml = 0, mb; do { mb = dv.getUint8(p++); ml = ml * 128 + (mb & 0x7f); } while (mb & 0x80);
        if (mt === 0x51 && ml === 3) usPerQ = (dv.getUint8(p) << 16) | (dv.getUint8(p + 1) << 8) | dv.getUint8(p + 2);
        if (mt === 0x03) { try { tname = new TextDecoder("utf-8").decode(new Uint8Array(arrayBuffer, p, ml)); } catch (e) {} } // UTF-8 트랙 이름
        p += ml;
      } else if (ev === 0xf0 || ev === 0xf7) { let sl = 0, sb; do { sb = dv.getUint8(p++); sl = sl * 128 + (sb & 0x7f); } while (sb & 0x80); p += sl; }
      else if (type === 0x90) { const note = dv.getUint8(p++); const vel = dv.getUint8(p++); if (vel > 0) notes.push({ tick, ch: ev & 0x0f, midi: note }); }
      else if (type === 0x80) { p += 2; }
      else if (type === 0xc0 || type === 0xd0) { p += 1; }
      else { p += 2; } // 0xA0/0xB0/0xE0
    }
    p = end;
    out.push({ name: tname, notes });
  }
  return { ppq: division, bpm: Math.round(60000000 / usPerQ), tracks: out };
}

// 파싱 결과 → 곡 data + 리포트. 32분음표에 양자화, 채널10=드럼, 음역 밖은 옥타브 이동.
function midiToSongData(parsed) {
  const tpc = parsed.ppq / 4;             // 1칸(16분음표) 틱
  const report = { placed: 0, dropped: 0, transposed: 0 };
  const CAP_BARS = 64, CAP_CELLS = CAP_BARS * 16;
  const conv = (n) => { const hi = Math.round(n.tick / (tpc / 2)); return { cell: Math.floor(hi / 2), half: (hi % 2) === 1 }; };
  const appTracks = [];
  for (const st of parsed.tracks) {
    if (!st.notes.length) continue;
    const mel = st.notes.filter((n) => n.ch !== 9), dr = st.notes.filter((n) => n.ch === 9);
    if (mel.length) appTracks.push({ type: "melody", name: st.name || "멜로디", src: mel });
    // 한 MIDI 트랙이 멜로디+드럼을 함께 가지면 드럼 쪽에 접미사로 구분, 드럼 전용이면 이름 그대로.
    if (dr.length) appTracks.push({ type: "drums", name: mel.length && st.name ? st.name + " 드럼" : st.name || "드럼", src: dr });
  }
  if (!appTracks.length) throw new Error("노트가 있는 트랙이 없습니다");
  let maxCell = 0;
  for (const at of appTracks) for (const n of at.src) { const { cell } = conv(n); if (cell <= CAP_CELLS) maxCell = Math.max(maxCell, cell); }
  const bars = Math.max(1, Math.min(CAP_BARS, Math.ceil((maxCell + 1) / 16)));
  const beatUnit = 4, barBeats = 4, stepsN = bars * beatUnit * barBeats;
  const outTracks = appTracks.map((at) => {
    const isDrums = at.type === "drums";
    const rows = isDrums ? DRUM_ROWS : MELODY_NOTES;
    const grid = rows.map(() => new Array(stepsN).fill(false));
    const half = rows.map(() => new Array(stepsN).fill(false));
    for (const n of at.src) {
      const { cell, half: isHalf } = conv(n);
      if (cell < 0 || cell >= stepsN) { report.dropped++; continue; }
      let r;
      if (isDrums) { const nm = GM_TO_DRUM[n.midi]; r = nm ? rows.indexOf(nm) : -1; }
      else { if (n.midi < 48 || n.midi > 84) report.transposed++; r = rows.indexOf(midiToMelodyName(n.midi)); }
      if (r < 0) { report.dropped++; continue; }
      (isHalf ? half : grid)[r][cell] = true; report.placed++;
    }
    return { type: isDrums ? "drums" : "melody", instrument: isDrums ? null : "piano", name: at.name, muted: false, volume: 0, reverb: false, grid, half };
  });
  return { data: { bpm: Math.max(40, Math.min(220, parsed.bpm)), bars, beatUnit, barBeats, sounds: [], tracks: outTracks }, report };
}

// .mid 바이트 → 새 세션으로 담고 연다. 리포트 반환(호출부가 안내).
function loadMidiArrayBuffer(ab, fname) {
  const parsed = parseMidi(ab);
  const { data, report } = midiToSongData(parsed);
  const nm = String(fname || "MIDI 곡").replace(/\.midi?$/i, "").slice(0, 60) || "MIDI 곡";
  const sess = { id: genId(), name: nm, updatedAt: Date.now(), data };
  sessions.unshift(sess); persistSessions(); openSession(sess.id); renderSessionList();
  return report;
}

function openMidiModal() {
  modalTitle.textContent = "🎵 MIDI 내보내기 / 불러오기";
  modalBody.innerHTML = "";
  const intro = document.createElement("p");
  intro.textContent = "표준 MIDI(.mid)로 주고받습니다. 다른 DAW(로직·큐베이스·개러지밴드 등)와 호환됩니다. 불러올 때는 격자(16분음표)에 맞춰 양자화되고, 음역(C3~C6) 밖 음은 옥타브를 옮겨 담습니다.";
  modalBody.appendChild(intro);

  const expTitle = document.createElement("div"); expTitle.className = "synth-section"; expTitle.textContent = "내보내기 (지금 곡 → .mid)";
  modalBody.appendChild(expTitle);
  const expRow = document.createElement("div"); expRow.className = "share-row";
  const expBtn = document.createElement("button"); expBtn.className = "primary"; expBtn.textContent = "MIDI 파일 저장";
  expBtn.addEventListener("click", () => exportMidi());
  expRow.appendChild(expBtn); modalBody.appendChild(expRow);

  const impTitle = document.createElement("div"); impTitle.className = "synth-section"; impTitle.textContent = "불러오기 (.mid → 새 곡)";
  modalBody.appendChild(impTitle);
  const impRow = document.createElement("div"); impRow.className = "share-row";
  const fileInput = document.createElement("input"); fileInput.type = "file"; fileInput.accept = ".mid,.midi,audio/midi";
  fileInput.addEventListener("change", async () => {
    const f = fileInput.files && fileInput.files[0]; if (!f) return;
    try {
      const ab = await f.arrayBuffer();
      await Tone.start(); // openSession이 신스를 다시 만들므로 오디오 컨텍스트 먼저(사용자 제스처=파일 선택)
      const rep = loadMidiArrayBuffer(ab, f.name);
      modal.hidden = true;
      let msg = `불러왔습니다 — 음 ${rep.placed}개`;
      const extra = [];
      if (rep.dropped) extra.push(`${rep.dropped}개 무시`);
      if (rep.transposed) extra.push(`${rep.transposed}개 옥타브 이동`);
      if (extra.length) msg += ` (${extra.join(", ")})`;
      showToast(msg);
    } catch (e) { showToast("MIDI 불러오기 실패: " + e.message); }
  });
  impRow.appendChild(fileInput); modalBody.appendChild(impRow);
  modal.hidden = false;
}

async function openShareModal() {
  const s = activeSession();
  if (!s) return;
  // 공유는 '저장 여부와 무관하게' 지금 화면의 편집 상태를 담는다(serialize).
  let url, err = null;
  try {
    const raw = encodeShareBytes(s.name, serialize());
    const base = location.origin + location.pathname;
    const rawB64 = bytesToB64url(raw);
    // 짧은 곡은 기존 무압축(#song=, 어느 브라우저나 열림). 길면 gzip 압축(#songz=)해 링크를 확 줄인다.
    url = base + "#song=" + rawB64;
    if (rawB64.length > 1200 && gzipSupported()) {
      try {
        const gzB64 = bytesToB64url(await gzipBytes(raw));
        if (gzB64.length < rawB64.length) url = base + "#songz=" + gzB64;
      } catch (e) { /* 압축 실패 → 무압축 유지 */ }
    }
  } catch (e) { err = e; }

  modalTitle.textContent = "「" + s.name + "」 공유";
  modalBody.innerHTML = "";
  if (err) {
    const p = document.createElement("p");
    p.textContent = "링크를 만들지 못했습니다: " + err.message;
    modalBody.appendChild(p);
  } else {
    const p = document.createElement("p");
    p.textContent = "이 링크를 열면 지금 이 곡이 그대로 열립니다. 나에게(카톡·메일 등) 보내 다른 기기에서 열어 보세요.";
    modalBody.appendChild(p);

    const row = document.createElement("div");
    row.className = "share-row";
    const input = document.createElement("input");
    input.className = "share-url";
    input.readOnly = true;
    input.value = url;
    const copyBtn = document.createElement("button");
    copyBtn.textContent = "복사";
    copyBtn.addEventListener("click", async () => {
      const ok = await copyText(url, input);
      copyBtn.textContent = ok ? "복사됨 ✓" : "직접 복사하세요";
      setTimeout(() => (copyBtn.textContent = "복사"), 1800);
    });
    row.appendChild(input);
    row.appendChild(copyBtn);
    modalBody.appendChild(row);

    // 오디오 샘플이 있으면 링크에 안 담긴다는 안내
    if (soundLib.some((s) => s.kind === "sample")) {
      const sn = document.createElement("p");
      sn.className = "share-note";
      sn.textContent = "⚠ 오디오 샘플 소리는 용량이 커서 링크에 담기지 않습니다. 링크를 연 기기에서는 그 소리가 신스 소리로 대체됩니다.";
      modalBody.appendChild(sn);
    }

    // localhost면 다른 기기에서 안 열린다는 안내
    if (/^(localhost|127\.|0\.0\.0\.0)/.test(location.hostname) || location.protocol === "file:") {
      const note = document.createElement("p");
      note.className = "share-note";
      note.textContent = "⚠ 지금은 이 컴퓨터에서만 열리는 주소(localhost)입니다. 다른 기기에서 열려면 앱을 공개 주소(예: GitHub Pages)에 올려야 합니다. 링크 전체를 그대로 옮겨서 씁니다.";
      modalBody.appendChild(note);
    }
  }
  modal.hidden = false;
}
function closeModal() { modal.hidden = true; sampleEditorOpenId = null; }

// 단축키·조작법 도움말 — 기능이 늘며 '숨은 조작'(길게 눌러 끌기, 더블클릭 등)이 많아져 한곳에 모아 보여 준다.
function openShortcutsModal() {
  modalTitle.textContent = "⌨️ 단축키 · 조작법";
  modalBody.innerHTML = "";
  const sections = [
    ["키보드", true, [
      ["Space", "재생 / 정지(일시정지)"],
      ["Ctrl/⌘ + Z", "실행 취소"],
      [["Ctrl/⌘ + Shift + Z", "Ctrl + Y"], "다시 실행"],
      ["Ctrl/⌘ + S", "저장"],
      ["E", "편집 모드 켜기/끄기"],
      ["?", "이 도움말"],
      ["Esc", "창 · 메뉴 닫기"],
    ]],
    ["마우스 · 터치 (편집 모드에서)", false, [
      ["빈 칸 누르기", "음 찍기 — 화음 모드면 화음을 통째로"],
      ["음 누르기", "그 음 지우기"],
      ["음을 길게 누른 뒤 끌기", "그 음만 옮기기"],
      ["✥ 선택이동", "범위를 골라 한꺼번에 옮기기"],
    ]],
    ["언제나", false, [
      ["빈 곳을 끌기", "격자 스크롤(가로=시간, 세로=음 높이)"],
      ["마디 번호(눈금) 누르기", "재생 위치를 그 마디로"],
      ["음 이름 누르기", "그 음 미리 듣기"],
      ["트랙 이름 더블클릭", "이름 변경"],
      ["볼륨 슬라이더 더블클릭", "0dB로 되돌리기"],
      ["🔇 / 🎧", "음소거 / 솔로(이 트랙만 듣기)"],
    ]],
  ];
  for (const [title, isKey, rows] of sections) {
    const h = document.createElement("div");
    h.className = "synth-section";
    h.textContent = title;
    modalBody.appendChild(h);
    const tbl = document.createElement("table");
    tbl.className = "keys-table";
    for (const [k, v] of rows) {
      const tr = document.createElement("tr");
      const kd = document.createElement("td");
      // 같은 기능의 키가 여럿이면 kbd를 나눠 둔다 — 좁은 화면에선 조합 사이에서 줄이 바뀌게
      if (isKey) (Array.isArray(k) ? k : [k]).forEach((kk, i) => {
        if (i) kd.append(" ");
        kd.appendChild(Object.assign(document.createElement("kbd"), { textContent: kk }));
      });
      else kd.textContent = k;
      const vd = document.createElement("td");
      vd.textContent = v;
      tr.append(kd, vd);
      tbl.appendChild(tr);
    }
    modalBody.appendChild(tbl);
  }
  modal.hidden = false;
}

// ── 신디사이저: 소리 관리자 + 음색 편집기 ─────────────────────
const WAVE_LABEL = { sine: "사인 ∿", triangle: "삼각 △", square: "사각 ⊓", sawtooth: "톱니 ◺", pulse: "펄스 ⊔" };

// 소리 목록 관리자: 추가/편집/이름변경/삭제
function openSoundManager() {
  sampleEditorOpenId = null; // 샘플 편집기를 벗어남(로드 후 자동 갱신이 되돌리지 않게)
  modalTitle.textContent = "🎹 소리 (신디사이저)";
  modalBody.innerHTML = "";

  const intro = document.createElement("p");
  intro.textContent = "소리를 만들어 트랙에 끼울 수 있어요. 소리를 누르면 음색을 편집합니다. 만든 소리는 저장·공유에 함께 담깁니다.";
  modalBody.appendChild(intro);

  const addBtn = document.createElement("button");
  addBtn.className = "new-song"; // 전체폭 강조 버튼 스타일 재사용
  addBtn.textContent = "＋ 새 소리";
  addBtn.addEventListener("click", () => { const s = newSound(); markDirty(); render(); openSoundEditor(s); });
  modalBody.appendChild(addBtn);

  // 오디오 파일에서 소리 만들기
  const upRow = document.createElement("div");
  upRow.className = "share-row";
  const upBtn = document.createElement("button");
  upBtn.textContent = "🎵 오디오 파일에서";
  upBtn.style.flex = "1";
  const fileInput = document.createElement("input");
  fileInput.type = "file"; fileInput.accept = "audio/*"; fileInput.style.display = "none";
  fileInput.addEventListener("change", (e) => { onSampleFile(e.target.files && e.target.files[0]); e.target.value = ""; });
  upBtn.addEventListener("click", () => fileInput.click());
  upRow.appendChild(upBtn);
  upRow.appendChild(fileInput);
  modalBody.appendChild(upRow);

  // 악기 프리셋 — 뭘 만들지 막막할 때: 누르면 그 악기 근사 소리를 만들어 편집기로 연다.
  const presetTitle = document.createElement("p");
  presetTitle.style.cssText = "margin:16px 0 6px;color:var(--muted);font-size:13px;";
  presetTitle.textContent = "악기로 시작하기 — 누르면 비슷한 소리를 만들어 드려요 (만든 뒤 다듬을 수 있어요)";
  modalBody.appendChild(presetTitle);
  const presetGrid = document.createElement("div");
  presetGrid.className = "preset-grid";
  for (const preset of INSTRUMENT_PRESETS) {
    const b = document.createElement("button");
    b.className = "preset-btn";
    b.innerHTML = `<span class="preset-emoji">${preset.emoji}</span><span>${escapeHtml(preset.name)}</span>`;
    b.addEventListener("click", () => addPresetSound(preset));
    presetGrid.appendChild(b);
  }
  modalBody.appendChild(presetGrid);

  const list = document.createElement("div");
  list.className = "session-list";
  if (soundLib.length === 0) {
    const e = document.createElement("p");
    e.style.cssText = "color:var(--muted);font-size:13px;padding:8px;";
    e.textContent = "아직 만든 소리가 없습니다. ＋ 새 소리를 눌러 만들어 보세요.";
    list.appendChild(e);
  }
  for (const snd of soundLib) {
    const item = document.createElement("div");
    item.className = "session-item";
    const main = document.createElement("button");
    main.className = "s-main";
    const usedBy = tracks.filter((t) => t.instrument === "snd:" + snd.id).length;
    const usedTxt = usedBy ? ` · 트랙 ${usedBy}개 사용` : "";
    const sub = snd.kind === "sample"
      ? `오디오 샘플 · 음정 이식 · 기준음 ${snd.baseNote || "C4"}${usedTxt}`
      : `${WAVE_LABEL[snd.wave] || snd.wave} · 컷오프 ${Math.round(snd.cutoff)}Hz${usedTxt}`;
    main.innerHTML = `<span class="s-name">${snd.kind === "sample" ? "🎵" : "🎹"} ${escapeHtml(snd.name)}</span>
      <span class="s-time">${sub}</span>`;
    main.addEventListener("click", () => openSoundEditor(snd));
    item.appendChild(main);

    const ren = document.createElement("button");
    ren.className = "s-act"; ren.textContent = "✎"; ren.title = "이름 변경";
    ren.addEventListener("click", (e) => { e.stopPropagation(); startSoundRename(item, main, snd); });
    item.appendChild(ren);

    const del = document.createElement("button");
    del.className = "s-act"; del.textContent = "🗑"; del.title = "삭제";
    del.addEventListener("click", (e) => { e.stopPropagation(); deleteSound(snd); });
    item.appendChild(del);

    list.appendChild(item);
  }
  modalBody.appendChild(list);
  modal.hidden = false;
}

function startSoundRename(item, mainBtn, snd) {
  const input = document.createElement("input");
  input.className = "s-rename";
  input.value = snd.name;
  mainBtn.replaceWith(input);
  input.focus(); input.select();
  const commit = () => {
    snd.name = input.value.trim() || snd.name;
    markDirty(); render(); openSoundManager();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") commit();
    else if (e.key === "Escape") openSoundManager();
  });
  input.addEventListener("blur", commit);
}

function deleteSound(snd) {
  soundLib = soundLib.filter((s) => s.id !== snd.id);
  // 이 소리를 쓰던 트랙은 피아노로 되돌린다
  for (const t of tracks) if (t.instrument === "snd:" + snd.id) { t.instrument = "piano"; t.synth = buildSynth(t); }
  markDirty(); render(); openSoundManager();
  showToast(`「${snd.name}」 삭제됨`);
}

// 오디오 파일 → 샘플 소리
function onSampleFile(file) {
  if (!file) return;
  if (file.size > 1.5 * 1024 * 1024) { showToast("오디오 파일이 너무 큽니다 (1.5MB 이하)"); return; }
  const reader = new FileReader();
  reader.onload = () => {
    const name = (file.name || "샘플").replace(/\.[^.]+$/, "").slice(0, 40) || "샘플";
    const s = { id: genSoundId(), name, kind: "sample", audio: reader.result, baseNote: "C4", baseAuto: true, volume: -6 };
    soundLib.push(s);
    loadSampleBuffer(s);
    markDirty(); render();
    openSoundEditor(s);
  };
  reader.onerror = () => showToast("오디오 파일을 읽지 못했습니다");
  reader.readAsDataURL(file);
}

// 소리 편집기 진입 — 샘플이면 전용 편집기로
function openSoundEditor(sound) {
  if (sound.kind === "sample") return openSampleEditor(sound);
  modalTitle.textContent = "🎹 " + sound.name;
  modalBody.innerHTML = "";

  const back = document.createElement("button");
  back.textContent = "‹ 소리 목록";
  back.style.marginBottom = "10px";
  back.addEventListener("click", openSoundManager);
  modalBody.appendChild(back);

  // 맨 위 미리듣기(설정값 위에서도 바로 들어볼 수 있게)
  const topPrev = document.createElement("button");
  topPrev.className = "synth-preview-top";
  topPrev.textContent = "▶ 미리듣기";
  topPrev.addEventListener("click", () => playSoundPreview(sound));
  modalBody.appendChild(topPrev);

  let curBody = modalBody; // 현재 필드가 담길 곳(그룹 body 또는 modalBody)

  section("기본");
  const waveRow = document.createElement("div");
  waveRow.className = "wave-row";
  for (const w of WAVE_LIST) {
    const b = document.createElement("button");
    b.className = "wave-btn" + (sound.wave === w ? " on" : "");
    b.textContent = WAVE_LABEL[w];
    b.addEventListener("click", () => {
      sound.wave = w;
      waveRow.querySelectorAll(".wave-btn").forEach((x) => x.classList.remove("on"));
      b.classList.add("on");
      applySoundToTracks(sound); markDirty(); playSoundPreview(sound);
    });
    waveRow.appendChild(b);
  }
  addField("파형", waveRow, "소리의 기본 재질. 사인=순함, 삼각=살짝 부드럽게, 사각=레트로, 톱니=밝고 꽉 참, 펄스=칩튠 리드(폭 조절).");

  // 펄스 폭: 파형이 pulse일 때만 소리에 영향(0.5=사각과 동일, 좁힐수록 얇고 '뾰족'한 8비트 음색).
  slider("펄스 폭 (Duty)", "pulseWidth", 0.05, 0.5, 0.005, "", (v) => v.toFixed(3), "'펄스' 파형 전용. 0.5=사각과 같음, 0.25/0.125=클래식 칩튠 리드. 다른 파형에선 무시됨.");

  slider("어택 (시작 빠르기)", "attack", 0, 2, 0.005, "s", (v) => v.toFixed(3), "최대 크기까지 걸리는 시간. 짧으면 '탁', 길면 '스르륵'.");
  slider("디케이 (감쇠)", "decay", 0, 2, 0.005, "s", (v) => v.toFixed(3), "최대 뒤 서스테인 크기까지 줄어드는 시간.");
  slider("서스테인 (지속 크기)", "sustain", 0, 1, 0.01, "", (v) => v.toFixed(2), "누르고 있는 동안 유지되는 크기.");
  slider("릴리스 (여운)", "release", 0, 3, 0.01, "s", (v) => v.toFixed(2), "뗀 뒤 사라지는 여운.");

  section("필터 (밝기·질감)");
  { // 필터 on/off — 끄면 필터 없는 생 오실레이터(레트로 원음, AI 아티팩트와 동일 구조)
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "wave-btn";
    const paint = () => { const on = sound.filterOn !== false; btn.textContent = on ? "필터 켜짐" : "필터 꺼짐 (생 오실레이터)"; btn.classList.toggle("on", on); };
    paint();
    btn.addEventListener("click", () => {
      sound.filterOn = sound.filterOn === false;      // 토글
      paint(); rebuildTracksUsing(sound); markDirty(); playSoundPreview(sound);
    });
    addField("필터 사용", btn, "끄면 필터 없는 생 오실레이터(순수 파형·레트로 원음). 아래 필터 값들은 무시됩니다. 켜면 컷오프·공명으로 밝기를 조절합니다.");
  }
  dropdown("필터 종류", "filterType", FILTER_TYPES, "통과 대역. 로우패스=낮은 쪽(둥글게), 하이패스=높은 쪽(얇게), 밴드패스=가운데.");
  slider("컷오프 (밝기)", "cutoff", 200, 8000, 10, "Hz", (v) => Math.round(v), "자르기 시작하는 지점. 낮추면 먹먹, 높이면 선명.");
  slider("공명 (Resonance)", "resonance", 0.5, 12, 0.1, "", (v) => v.toFixed(1), "컷오프를 뾰족하게 강조. 올리면 '삑/뿅'(과하면 삑사리).");
  slider("필터 움직임", "filterEnvAmount", 0, 6, 0.1, "oct", (v) => v.toFixed(1), "소리 나는 동안 밝기가 저절로 열림. 0이면 고정.");
  slider("필터 속도", "filterDecay", 0.02, 1.5, 0.01, "s", (v) => v.toFixed(2), "필터 움직임이 열렸다 닫히는 빠르기.");

  section("두께", false);
  slider("두께 (디튠)", "detune", 0, 60, 1, "", (v) => Math.round(v), "어긋난 소리를 겹쳐 두툼하게(슈퍼소우). 0이면 홑겹.");

  section("이펙트", false);
  slider("디스토션", "distortion", 0, 1, 0.01, "", (v) => v.toFixed(2), "찌그러뜨려 거칠게. 0이면 끔.");
  slider("비트크러셔", "bitcrush", 0, 1, 0.01, "", (v) => v.toFixed(2), "해상도를 낮춰 8비트 레트로. 0이면 끔.");
  slider("코러스", "chorus", 0, 1, 0.01, "", (v) => v.toFixed(2), "복사본을 겹쳐 넓고 몽환적으로. 0이면 끔.");
  slider("딜레이 (에코)", "delay", 0, 1, 0.01, "", (v) => v.toFixed(2), "메아리를 더해 던전·우주 같은 공간감. 0이면 끔.");

  section("흔들림 (모듈레이션)", false);
  slider("비브라토", "vibrato", 0, 1, 0.01, "", (v) => v.toFixed(2), "음정이 규칙적으로 떨림. 0이면 끔.");
  slider("트레모로", "tremolo", 0, 1, 0.01, "", (v) => v.toFixed(2), "볼륨이 규칙적으로 떨림. 0이면 끔.");

  section("");
  slider("볼륨", "volume", -30, 0, 1, "dB", (v) => Math.round(v), "이 소리의 크기.");

  const btnRow = document.createElement("div");
  btnRow.className = "share-row";
  const prev = document.createElement("button");
  prev.textContent = "▶ 미리듣기";
  prev.addEventListener("click", () => playSoundPreview(sound));
  const reset = document.createElement("button");
  reset.textContent = "기본값";
  reset.addEventListener("click", () => {
    Object.assign(sound, defaultParams());
    applySoundToTracks(sound); markDirty();
    openSoundEditor(sound); // 슬라이더 위치 갱신
    playSoundPreview(sound);
  });
  btnRow.appendChild(prev);
  btnRow.appendChild(reset);
  modalBody.appendChild(btnRow);

  modal.hidden = false;

  // 접었다 폈다 하는 설정 그룹. title이 없으면 그룹 없이(볼륨 등) modalBody에 바로 담는다.
  function section(title, open = true) {
    if (!title) {
      const h = document.createElement("div");
      h.className = "synth-section blank";
      modalBody.appendChild(h);
      curBody = modalBody;
      return;
    }
    const group = document.createElement("div");
    group.className = "synth-group" + (open ? "" : " collapsed");
    const head = document.createElement("button");
    head.type = "button";
    head.className = "synth-group-head";
    head.setAttribute("aria-expanded", String(open));
    const t = document.createElement("span");
    t.className = "synth-group-title"; t.textContent = title;
    const arrow = document.createElement("span");
    arrow.className = "synth-group-arrow"; arrow.textContent = "▾";
    head.append(t, arrow);
    const body = document.createElement("div");
    body.className = "synth-group-body";
    head.addEventListener("click", () => {
      const collapsed = group.classList.toggle("collapsed");
      head.setAttribute("aria-expanded", String(!collapsed));
    });
    group.append(head, body);
    modalBody.appendChild(group);
    curBody = body; // 이후 addField는 이 그룹 안으로 들어간다
  }
  // help가 있으면 라벨 옆에 ? 버튼을 달고, 누르면 아래로 설명이 펼쳐진다.
  function addField(label, control, help) {
    const wrap = document.createElement("div");
    wrap.className = "synth-field";
    const head = document.createElement("div");
    head.className = "synth-label";
    const txt = document.createElement("span");
    txt.textContent = label;
    head.appendChild(txt);
    if (help) {
      const q = document.createElement("button");
      q.type = "button"; q.className = "help-btn"; q.textContent = "?";
      q.setAttribute("aria-label", label + " 설명");
      const tip = document.createElement("div");
      tip.className = "synth-help"; tip.textContent = help; tip.hidden = true;
      q.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); tip.hidden = !tip.hidden; });
      head.appendChild(q);
      wrap.appendChild(head);
      wrap.appendChild(tip);
    } else {
      wrap.appendChild(head);
    }
    wrap.appendChild(control);
    curBody.appendChild(wrap); // 현재 열린 그룹(또는 modalBody)에 담는다
  }
  function slider(label, key, min, max, step, unit, fmt, help) {
    const control = document.createElement("div");
    control.className = "synth-slider";
    const input = document.createElement("input");
    input.type = "range";
    input.min = min; input.max = max; input.step = step;
    input.value = sound[key] ?? min;
    const val = document.createElement("span");
    val.className = "synth-val";
    const show = () => { val.textContent = fmt(Number(input.value)) + unit; };
    show();
    input.addEventListener("input", () => {
      sound[key] = Number(input.value);
      show();
      applySoundToTracks(sound); markDirty();
    });
    control.appendChild(input);
    control.appendChild(val);
    addField(label, control, help);
  }
  function dropdown(label, key, opts, help) {
    const sel = document.createElement("select");
    for (const [v, t] of opts) {
      const o = document.createElement("option"); o.value = v; o.textContent = t;
      if ((sound[key] ?? opts[0][0]) === v) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener("change", () => { sound[key] = sel.value; applySoundToTracks(sound); markDirty(); playSoundPreview(sound); });
    addField(label, sel, help);
  }
}

// 소리 미리듣기: 그 소리로 임시 신스(+이펙트)를 만들어 짧은 코드 한 번. 실제 재생과 같은 엔진.
async function playSoundPreview(sound) {
  await Tone.start();
  const poly = new Tone.PolySynth(Tone.MonoSynth, monoSynthOpts(sound));
  poly.volume.value = sound.volume;
  const fx = buildFxChain(poly, sound, realtimeMaster());
  poly.triggerAttackRelease(["C4", "E4", "G4"], "8n");
  setTimeout(() => {
    try { poly.dispose(); for (const k in fx) fx[k].dispose(); } catch (e) {}
  }, 1800);
}

// ── 오디오 샘플 소리 편집기 ────────────────────────────────────
// 기준 음 후보: 넓은 반음 범위(C2~B5). 자동 감지 결과가 어디로 나와도 목록에 들어오게 한다.
const SAMPLE_BASE_NOTES = (() => {
  const arr = []; for (let o = 2; o <= 5; o++) for (const n of NOTE_NAMES) arr.push(n + o); return arr;
})();
let sampleEditorOpenId = null; // 현재 열린 샘플 편집기(로드 후 자동 갱신용)
function rebuildTracksUsing(sound) {
  for (const t of tracks) if (t.instrument === "snd:" + sound.id) t.synth = buildSynth(t);
}
function openSampleEditor(sound) {
  sampleEditorOpenId = sound.id;
  modalTitle.textContent = "🎵 " + sound.name;
  modalBody.innerHTML = "";

  const back = document.createElement("button");
  back.textContent = "‹ 소리 목록"; back.style.marginBottom = "10px";
  back.addEventListener("click", openSoundManager);
  modalBody.appendChild(back);

  const intro = document.createElement("p");
  intro.textContent = "불러온 오디오를 음정에 맞춰 재생합니다(샘플러). '기준 음'은 이 파일이 원래 내는 음 — 그 음 칸에 찍으면 원본 그대로, 다른 음은 그만큼 올리거나 내려서 냅니다. 파일을 올리면 자동으로 감지해 채웁니다.";
  modalBody.appendChild(intro);

  // 기준 음(이 파일의 원래 음) + 자동 감지
  const baseWrap = document.createElement("label");
  baseWrap.className = "synth-field";
  baseWrap.innerHTML = `<div class="synth-label">기준 음 (이 파일의 원래 음)</div>`;
  const baseRow = document.createElement("div"); baseRow.className = "share-row";
  const baseSel = document.createElement("select");
  for (const n of SAMPLE_BASE_NOTES) {
    const o = document.createElement("option"); o.value = n; o.textContent = n;
    if ((sound.baseNote || "C4") === n) o.selected = true;
    baseSel.appendChild(o);
  }
  // 사용자가 직접 고르면 자동 감지가 다시 덮어쓰지 않도록 baseAuto 해제. 기준음은 소리에 영향 → 재생성.
  baseSel.addEventListener("change", () => { sound.baseNote = baseSel.value; sound.baseAuto = false; rebuildTracksUsing(sound); markDirty(); });
  const detectBtn = document.createElement("button");
  detectBtn.type = "button"; detectBtn.textContent = "🎯 자동 감지";
  detectBtn.addEventListener("click", () => {
    const buf = sampleBuffers[sound.id];
    if (!buf || !buf.loaded) { showToast("샘플을 불러오는 중입니다…"); return; }
    const nm = freqToNoteName(detectSampleFreq(buf));
    if (nm) { sound.baseNote = nm; sound.baseAuto = true; rebuildTracksUsing(sound); markDirty(); openSampleEditor(sound); showToast("감지된 음: " + nm); }
    else showToast("음높이를 감지하지 못했습니다");
  });
  baseRow.appendChild(baseSel); baseRow.appendChild(detectBtn);
  baseWrap.appendChild(baseRow);
  modalBody.appendChild(baseWrap);

  // 볼륨
  const volWrap = document.createElement("label");
  volWrap.className = "synth-field";
  volWrap.innerHTML = `<div class="synth-label">볼륨</div>`;
  const volCtl = document.createElement("div"); volCtl.className = "synth-slider";
  const vol = document.createElement("input");
  vol.type = "range"; vol.min = -30; vol.max = 6; vol.step = 1; vol.value = sound.volume ?? -6;
  const volVal = document.createElement("span"); volVal.className = "synth-val"; volVal.textContent = (sound.volume ?? -6) + "dB";
  vol.addEventListener("input", () => { sound.volume = Number(vol.value); volVal.textContent = sound.volume + "dB"; rebuildTracksUsing(sound); markDirty(); });
  volCtl.appendChild(vol); volCtl.appendChild(volVal);
  volWrap.appendChild(volCtl);
  modalBody.appendChild(volWrap);

  // 버튼: 미리듣기 · 다른 파일로 교체
  const btnRow = document.createElement("div");
  btnRow.className = "share-row";
  const prev = document.createElement("button");
  prev.textContent = "▶ 미리듣기";
  prev.addEventListener("click", () => playSamplePreview(sound));
  const replace = document.createElement("button");
  replace.textContent = "다른 파일로 교체";
  const fin = document.createElement("input");
  fin.type = "file"; fin.accept = "audio/*"; fin.style.display = "none";
  fin.addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0]; e.target.value = "";
    if (!f) return;
    if (f.size > 1.5 * 1024 * 1024) { showToast("오디오 파일이 너무 큽니다 (1.5MB 이하)"); return; }
    const rd = new FileReader();
    rd.onload = () => { sound.audio = rd.result; delete sampleBuffers[sound.id]; loadSampleBuffer(sound); rebuildTracksUsing(sound); markDirty(); showToast("오디오 교체됨"); };
    rd.readAsDataURL(f);
  });
  replace.addEventListener("click", () => fin.click());
  btnRow.appendChild(prev); btnRow.appendChild(replace); btnRow.appendChild(fin);
  modalBody.appendChild(btnRow);

  const note = document.createElement("p");
  note.className = "share-note";
  note.textContent = "⚠ 오디오 파일은 용량이 커서 공유 링크에는 담기지 않습니다(공유하면 이 소리는 신스 소리로 대체됩니다). 이 브라우저에는 저장됩니다.";
  modalBody.appendChild(note);

  modal.hidden = false;
}

async function playSamplePreview(sound) {
  await Tone.start();
  const buf = sampleBuffers[sound.id];
  if (!buf || !buf.loaded) { showToast("샘플을 불러오는 중입니다…"); return; }
  // 기준음을 한 번 재생 = 원본 그대로(감기 없음). 악보에서 기준음 칸에 찍었을 때와 같은 소리.
  const base = sound.baseNote || "C4";
  const sampler = new Tone.Sampler({ urls: { [base]: buf } }).connect(realtimeMaster());
  sampler.volume.value = sound.volume ?? -6;
  sampler.triggerAttackRelease(base, buf.duration); // 녹음 전체 길이만큼 울린다(끊기지 않게)
  setTimeout(() => sampler.dispose(), (buf.duration + 0.5) * 1000);
}

async function copyText(text, inputEl) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 폴백: 입력창 선택 후 execCommand
    try {
      inputEl.focus(); inputEl.select();
      return document.execCommand("copy");
    } catch { return false; }
  }
}

document.getElementById("modalClose").addEventListener("click", closeModal);
modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
document.getElementById("share").addEventListener("click", openShareModal);

// ══════════════════════════════════════════════════════════════
//  WAV로 내보내기 — 오프라인 렌더링 후 파일 다운로드 (서버 없음)
// ══════════════════════════════════════════════════════════════
// 한 트랙의 모든 음을 절대 시각(초)으로 오프라인 신스에 예약한다.
function scheduleTrackOffline(track, voices, secondsPerStep) {
  if (track.muted) return;
  const rows = track.type === "drums" ? DRUM_ROWS : MELODY_NOTES;
  const halfOff = secondsPerStep / 2; // 반칸 = 한 칸(16분음표)의 절반 뒤
  const fire = (gridArr, c, time) => {
    if (track.type === "drums") {
      for (let r = 0; r < rows.length; r++) {
        if (!gridArr[r][c]) continue;
        if (rows[r] === "킥") voices.hitKick(time);
        else if (rows[r] === "스네어") voices.hitSnare(time);
        else voices.hitHat(time);
      }
    } else {
      const notes = [];
      for (let r = 0; r < rows.length; r++) if (gridArr[r][c]) notes.push(rows[r]);
      if (notes.length) voices.poly.triggerAttackRelease(notes, voices.noteDur || secondsPerStep, time);
    }
  };
  for (let c = 0; c < steps; c++) {
    const time = c * secondsPerStep + 0.001; // 0에 딱 붙이면 첫 음이 씹혀서 살짝 민다
    fire(track.grid, c, time);
    if (track.half) fire(track.half, c, time + halfOff);
  }
}

// AudioBuffer → 16비트 PCM WAV Blob
function audioBufferToWav(buf) {
  const numCh = buf.numberOfChannels;
  const sampleRate = buf.sampleRate;
  const frames = buf.length;
  const blockAlign = numCh * 2;
  const dataSize = frames * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);
  let p = 0;
  const wStr = (s) => { for (let i = 0; i < s.length; i++) view.setUint8(p++, s.charCodeAt(i)); };
  const wU32 = (v) => { view.setUint32(p, v, true); p += 4; };
  const wU16 = (v) => { view.setUint16(p, v, true); p += 2; };
  wStr("RIFF"); wU32(36 + dataSize); wStr("WAVE");
  wStr("fmt "); wU32(16); wU16(1); wU16(numCh); wU32(sampleRate); wU32(sampleRate * blockAlign); wU16(blockAlign); wU16(16);
  wStr("data"); wU32(dataSize);
  const chans = [];
  for (let c = 0; c < numCh; c++) chans.push(buf.getChannelData(c));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numCh; c++) {
      let s = Math.max(-1, Math.min(1, chans[c][i]));
      view.setInt16(p, s < 0 ? s * 0x8000 : s * 0x7fff, true); p += 2;
    }
  }
  return new Blob([out], { type: "audio/wav" });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}

let exporting = false;
async function exportWav() {
  if (exporting) return;
  const anyNote = tracks.some((t) => t.grid.some((row) => row.some(Boolean)));
  if (!anyNote) { showToast("먼저 음을 찍어 주세요"); return; }
  exporting = true;
  showToast("WAV 만드는 중…");
  try {
    const secondsPerStep = (60 / Number(bpm.value)) / 4; // 16분음표 길이
    // 여운: 기본 2초 + 울리는 샘플(녹음 전체 길이만큼 남)이 있으면 그 최대 길이만큼 더 준다.
    let tail = 2;
    for (const t of tracks) {
      const s = trackSound(t);
      const b = s && s.kind === "sample" ? sampleBuffers[s.id] : null;
      if (b && b.loaded) tail = Math.max(tail, b.duration + 0.3);
    }
    const duration = steps * secondsPerStep + tail;
    const buffer = await Tone.Offline(async () => {
      // 콜백 안에서 만든 Tone 노드는 오프라인 컨텍스트에 붙는다(재생용 신스는 안 건드림)
      const out = makeMaster(); // 재생과 동일한 마스터 소프트 클리퍼
      const vs = tracks.map((t) => ({ t, v: createVoices(t, out) }));
      // 리버브는 IR 생성이 끝나야 오프라인 렌더에 잔향이 담긴다 → 스케줄 전에 대기.
      await Promise.all(vs.map(({ v }) => { const rv = v.vol && v.vol._reverb; return rv && rv.generate ? rv.generate() : null; }).filter(Boolean));
      for (const { t, v } of vs) scheduleTrackOffline(t, v, secondsPerStep);
    }, duration);
    const audioBuf = buffer.get ? buffer.get() : buffer; // ToneAudioBuffer → AudioBuffer
    const blob = audioBufferToWav(audioBuf);
    const s = activeSession();
    const base = (s ? s.name : "song").replace(/[\\/:*?"<>|]+/g, "_").trim() || "song";
    console.log("[wav]", base + ".wav", blob.size, "bytes", duration.toFixed(2) + "s");
    downloadBlob(blob, base + ".wav");
    showToast("WAV 내보내기 완료 ✓");
  } catch (e) {
    console.error("WAV 내보내기 실패:", e);
    showToast("WAV 내보내기 실패: " + e.message);
  } finally {
    exporting = false;
  }
}

// ══════════════════════════════════════════════════════════════
//  AI·에이전트용 프로그램 API — "직접 만들 필요 없이" 이 앱으로 곡을 완성하는 루프
// ══════════════════════════════════════════════════════════════
// 발견 → 검증 → 불러오기 → (귀 없이) 수치 검증 → 내보내기. 전부 전역 함수로 노출된다.
// 자세한 사용법은 AGENTS.md.

// 이 앱에서 곡을 만들 때 필요한 "어휘"를 한 번에 알려준다(악기·드럼·파형·프리셋·API 목록).
function musikMakerInfo() {
  return {
    format: "friendly JSON — schema/song.schema.json, examples/dungeon-adventure.json · examples/chord-progression.json(자동 반주) 참고",
    grid: "1칸 = 16분음표. 칸 수 = bars × beatUnit × barBeats. t는 0 ~ 칸수-1.",
    noteRange: { melody: MELODY_NOTES[MELODY_NOTES.length - 1] + " ~ " + MELODY_NOTES[0], rows: MELODY_NOTES.length },
    drums: DRUM_ROWS.slice(),                    // ["하이햇","스네어","킥"] (kick/snare/hihat/hh 별칭 허용)
    instruments: BUILTIN.slice(),                // 내장 악기(track.instrument)
    waves: WAVE_LIST.slice(),                    // 커스텀 소리 파형(pulse 포함)
    // 조성(선택): 곡 최상위 "key"(근음, "A"/"Bb"/"A minor") + "scale"(아래 id). 조성 밖 줄은 어둡게 보이고 스냅 대상.
    keys: NOTE_NAMES.slice(),
    scales: SCALE_LIST.map((s) => ({ id: s.id, name: s.name, steps: s.steps })),
    // 자동 반주(선택): 곡 최상위 "chords"(["Am","F","C","G"] 마디별, 짧으면 반복) + 트랙 "pattern"(아래) [+ "octave", "step"]
    chords: {
      qualities: Object.keys(CHORD_QUALITY_MAP).map((q) => "C" + q), // 예: C, Cm, C7, Cmaj7, Cm7, Cdim, Csus4 … (+ "/E" 슬래시 베이스)
      forms: ['["Am","F","C","G"]', '"Am F | C G"', '[{"c":"Am","t":0},{"c":"F","t":8}]'],
      patterns: Object.fromEntries(Object.entries(ACCOMP_PATTERNS).map(([k, v]) => [k, `${v.desc} (기본 octave ${v.octave})`])),
    },
    presets: INSTRUMENT_PRESETS.map((p) => ({ name: p.name, params: p.p })),
    api: {
      discover: "musikMakerInfo()",
      validate: "validateFriendlyJSON(obj) → {ok,placed,generated,dropped,badNames,oob,steps,key,scale,offScale,warnings,errors}  (상태 안 바꿈)",
      load: "loadFriendlyJSON(obj) → 새 곡으로 열고 {placed,generated,bad,oob,warnings} 리포트",
      verify: "await renderActiveSongStats() → {durationSec,peak,rms,clippedSamples,silent,tracks}  (귀 없이 소리 확인)",
      exportJSON: "songToJSON() → 지금 곡을 friendly JSON으로",
    },
  };
}

// 지금 곡을 오프라인 렌더해 소리를 "수치로" 확인한다 — AI가 귀 없이 결과를 검증하는 용도.
// 다운로드/재생 없이, WAV와 동일한 오디오 체인으로 렌더해 통계만 반환한다.
// { durationSec, peak, rms, clippedSamples, silent, tracks:[{name,type,notes,muted}] }
//   silent=true  → 소리가 거의 없음(음이 안 찍혔거나 전부 음소거)
//   clippedSamples>0 → 과포화(볼륨을 낮출 것)
async function renderActiveSongStats(extraTail = 1.5) {
  const countNotes = (t) => {
    let n = 0;
    for (const row of t.grid) for (const c of row) if (c) n++;
    if (t.half) for (const row of t.half) for (const c of row) if (c) n++;
    return n;
  };
  const secondsPerStep = (60 / Number(bpm.value)) / 4;
  const duration = steps * secondsPerStep + extraTail;
  const buffer = await Tone.Offline(async () => {
    const out = makeMaster(); // 재생·WAV와 동일한 마스터(소프트 클리퍼)
    const vs = tracks.map((t) => ({ t, v: createVoices(t, out) }));
    await Promise.all(vs.map(({ v }) => { const rv = v.vol && v.vol._reverb; return rv && rv.generate ? rv.generate() : null; }).filter(Boolean));
    for (const { t, v } of vs) scheduleTrackOffline(t, v, secondsPerStep);
  }, duration);
  const audioBuf = buffer.get ? buffer.get() : buffer;
  const ch = audioBuf.getChannelData(0);
  let peak = 0, sq = 0, clipped = 0;
  for (let i = 0; i < ch.length; i++) {
    const a = Math.abs(ch[i]);
    if (a > peak) peak = a;
    sq += ch[i] * ch[i];
    if (a >= 0.9999) clipped++; // 진짜 하드클리핑(≥1.0)만. peak는 '얼마나 뜨거운지'를 따로 알려준다.
  }
  return {
    durationSec: +duration.toFixed(2),
    peak: +peak.toFixed(4),
    rms: +Math.sqrt(sq / ch.length).toFixed(4),
    clippedSamples: clipped,
    silent: peak < 0.001,
    tracks: tracks.map((t) => ({ name: t.name, type: t.type, notes: countNotes(t), muted: !!t.muted })),
  };
}

// ══════════════════════════════════════════════════════════════
//  오선지 악보 보기 — 격자를 5선 악보(SVG)로 그린다 (읽기 전용 + PNG 저장)
// ══════════════════════════════════════════════════════════════
// 높은음자리표 기준. 음이름 → 오선 위치(diatonic step). B4를 가운데 줄(0)로 둔다.
const LETTER_IDX = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
function noteToStaff(note) {
  const sharp = note.includes("#");
  const octave = parseInt(note[note.length - 1], 10);
  const dia = octave * 7 + LETTER_IDX[note[0]];
  return { staffStep: dia - 34, sharp }; // B4 = 0 (가운데 줄)
}
function soundLabel(track) {
  const s = trackSound(track);
  if (s) return "🎹 " + s.name;
  return { piano: "피아노", synth: "신스", pluck: "플럭", bass: "베이스" }[track.instrument] || track.instrument;
}

// 곡 전체를 하나의 SVG로(멜로디 트랙을 위아래로 쌓음). 흰 바탕·검은 음표(인쇄용).
function buildScoreSVG() {
  const gap = 12, clefW = 46, stepW = 18, blockH = 214; // 넓어진 음역(C3~C6)을 담도록 키움
  const width = clefW + steps * stepW + 24;
  const melodyTracks = tracks.filter((t) => t.type !== "drums");
  const height = Math.max(1, melodyTracks.length) * blockH + 12;
  const esc = (s) => escapeHtml(String(s));
  let body = "";

  melodyTracks.forEach((track, ti) => {
    const top = 12 + ti * blockH;
    const midY = top + 110;                     // 가운데 줄(B4) — 위아래 여유
    const staffTop = midY - 2 * gap;            // 맨 위 줄(F5)
    const yFor = (s) => midY - s * (gap / 2);
    const lineYs = [4, 2, 0, -2, -4].map(yFor);
    const yTop = yFor(4), yBot = yFor(-4);

    // 트랙 이름 + 악기
    body += `<text x="8" y="${top + 20}" font-family="sans-serif" font-size="13" fill="#111">${esc(track.name)} · ${esc(soundLabel(track))}</text>`;
    // 5선
    for (const y of lineYs) body += `<line x1="${clefW}" y1="${y}" x2="${width - 10}" y2="${y}" stroke="#111" stroke-width="1"/>`;
    // 높은음자리표
    body += `<text x="${clefW - 40}" y="${yBot + 3}" font-family="serif" font-size="${gap * 4.2}" fill="#111">𝄞</text>`;
    // 시작 세로줄
    body += `<line x1="${clefW}" y1="${yTop}" x2="${clefW}" y2="${yBot}" stroke="#111" stroke-width="1.4"/>`;
    // 박자/마디 세로줄
    for (let step = 1; step <= steps; step++) {
      const x = clefW + step * stepW;
      if (step % 16 === 0) body += `<line x1="${x}" y1="${yTop}" x2="${x}" y2="${yBot}" stroke="#111" stroke-width="1.4"/>`;
      else if (step % 4 === 0) body += `<line x1="${x}" y1="${yTop}" x2="${x}" y2="${yBot}" stroke="#ccc" stroke-width="1"/>`;
    }
    // 마디 번호
    for (let m = 0; m * 16 < steps; m++) {
      const x = clefW + m * 16 * stepW + 3;
      body += `<text x="${x}" y="${yTop - 5}" font-family="sans-serif" font-size="10" fill="#888">${m + 1}</text>`;
    }
    // 음표
    for (let c = 0; c < steps; c++) {
      for (let r = 0; r < MELODY_NOTES.length; r++) {
        if (!track.grid[r][c]) continue;
        const { staffStep, sharp } = noteToStaff(MELODY_NOTES[r]);
        const cx = clefW + c * stepW + stepW / 2;
        const cy = yFor(staffStep);
        // 보조선(오선 밖 음): 아래로 벗어난 짝수 칸마다
        if (staffStep <= -6) for (let k = -6; k >= staffStep; k -= 2) body += `<line x1="${cx - 9}" y1="${yFor(k)}" x2="${cx + 9}" y2="${yFor(k)}" stroke="#111" stroke-width="1"/>`;
        if (staffStep >= 6) for (let k = 6; k <= staffStep; k += 2) body += `<line x1="${cx - 9}" y1="${yFor(k)}" x2="${cx + 9}" y2="${yFor(k)}" stroke="#111" stroke-width="1"/>`;
        // 기둥(가운데 줄 아래는 위로, 위는 아래로)
        if (staffStep < 0) body += `<line x1="${cx + 5.5}" y1="${cy}" x2="${cx + 5.5}" y2="${cy - 30}" stroke="#111" stroke-width="1.3"/>`;
        else body += `<line x1="${cx - 5.5}" y1="${cy}" x2="${cx - 5.5}" y2="${cy + 30}" stroke="#111" stroke-width="1.3"/>`;
        // 머리
        body += `<ellipse cx="${cx}" cy="${cy}" rx="6" ry="4.2" fill="#111"/>`;
        // 올림표
        if (sharp) body += `<text x="${cx - 17}" y="${cy + 5}" font-family="serif" font-size="16" fill="#111">♯</text>`;
      }
    }
  });

  if (melodyTracks.length === 0) body += `<text x="20" y="46" font-family="sans-serif" font-size="14" fill="#111">멜로디 트랙이 없습니다.</text>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<rect x="0" y="0" width="${width}" height="${height}" fill="#fff"/>${body}</svg>`;
  return { svg, drumCount: tracks.filter((t) => t.type === "drums").length };
}

function openScoreModal() {
  const { svg, drumCount } = buildScoreSVG();
  modalTitle.textContent = "🎼 악보";
  modalBody.innerHTML = "";

  const intro = document.createElement("p");
  intro.textContent = "지금 곡을 오선지로 본 모습입니다. 음표 세로 위치 = 음높이, 가로 = 시간(세로줄 = 마디). 읽기 전용.";
  modalBody.appendChild(intro);

  const scroll = document.createElement("div");
  scroll.style.cssText = "overflow-x:auto; background:#fff; border:1px solid var(--line); border-radius:8px; padding:6px;";
  scroll.innerHTML = svg;
  modalBody.appendChild(scroll);

  if (drumCount > 0) {
    const note = document.createElement("p");
    note.style.cssText = "font-size:12px; margin-top:10px;";
    note.textContent = `※ 드럼 트랙 ${drumCount}개는 오선지 악보에 표시하지 않습니다(타악기는 표기 방식이 다름).`;
    modalBody.appendChild(note);
  }

  const btnRow = document.createElement("div");
  btnRow.className = "share-row";
  btnRow.style.marginTop = "12px";
  const png = document.createElement("button");
  png.textContent = "📷 PNG로 저장";
  png.addEventListener("click", () => scoreToPng(scroll.querySelector("svg")));
  btnRow.appendChild(png);
  modalBody.appendChild(btnRow);

  modal.hidden = false;
}

// SVG 악보 → PNG (흰 바탕). 인쇄·공유용.
function scoreToPng(svgEl) {
  if (!svgEl) return;
  const w = svgEl.width.baseVal.value, h = svgEl.height.baseVal.value;
  const xml = new XMLSerializer().serializeToString(svgEl);
  const src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
  const img = new Image();
  img.onload = () => {
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = w * scale; canvas.height = h * scale;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    canvas.toBlob((b) => {
      const s = activeSession();
      const base = (s ? s.name : "score").replace(/[\\/:*?"<>|]+/g, "_").trim() || "score";
      downloadBlob(b, base + "_악보.png");
      showToast("악보 PNG 저장 완료 ✓");
    }, "image/png");
  };
  img.onerror = () => showToast("PNG 변환 실패");
  img.src = src;
}

// 링크(#song=... 무압축 / #songz=... gzip 압축)로 들어왔으면 새 곡으로 가져온다
async function importFromHash() {
  const hash = location.hash || "";
  const mz = hash.match(/^#songz=(.+)$/);
  const m = mz || hash.match(/^#song=(.+)$/);
  if (!m) return null;
  try {
    let bytes = b64urlToBytes(m[1]);
    if (mz) bytes = await gunzipBytes(bytes); // 압축 링크는 먼저 푼다
    const d = decodeShareBytes(bytes);
    const s = { id: genId(), name: d.name || "공유받은 곡", updatedAt: Date.now(),
      data: { bpm: d.bpm, bars: d.bars, scaleRoot: d.scaleRoot, scaleType: d.scaleType, sounds: d.sounds || [], tracks: d.tracks } };
    sessions.unshift(s);
    persistSessions();
    history.replaceState(null, "", location.pathname); // 주소창의 코드 정리
    return s.id;
  } catch (e) {
    console.warn("공유 링크 해석 실패:", e);
    return null;
  }
}

// ══════════════════════════════════════════════════════════════
//  시작
// ══════════════════════════════════════════════════════════════
loadSessionsFromStorage();
// 압축 링크(#songz=) 해제가 비동기라 시작 흐름을 async로 감싼다.
(async () => {
  const importedId = await importFromHash();
  if (importedId) {
    openSession(importedId);          // 공유 링크로 들어옴 → 그 곡을 연다
    setTimeout(() => showToast("공유받은 곡을 내 곡 목록에 담았습니다"), 300);
  } else if (sessions.length === 0) {
    newSong(true);                    // 처음 방문: 빈 곡 하나 만들고 연다
  } else {
    openSession(activeSession() ? activeId : sessions[0].id); // 지난번 곡 이어서
  }
  setEditMode(false); // 시작은 편집 잠금(안전) — ✏️ 버튼으로 켠다
  updateZoomUI(); updateZoomVUI(); // 줌 버튼 활성/비활성·라벨 초기화
})();
