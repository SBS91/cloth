// 개인 데이터(프로필, 좋아요, 본 상품)는 전부 이 기기의 localStorage 에만 저장한다.

const KEY = "cloth.state.v1";
const SEEN_DAYS = 30;
const PASS_DAYS = 90;

export function todayStr(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function daysAgoStr(days) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return todayStr(date);
}

function freshState() {
  return {
    version: 1,
    profile: null, // { gender, age, ageBand, height, weight, dailyCount, topSize, bottomSize }
    likes: {}, // id -> { ts, done, product }
    passes: {}, // id -> { b: brandId, c: category, p: price, t: 날짜 }
    seen: {}, // id -> 날짜
    daily: null, // { date, items: [product], index }
    seed: crypto.getRandomValues(new Uint32Array(1))[0],
    rerolls: 0,
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...freshState(), ...JSON.parse(raw) };
  } catch (error) {
    console.warn("저장된 데이터를 읽지 못했습니다.", error);
  }
  return freshState();
}

export function saveState(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (error) {
    console.warn("저장에 실패했습니다.", error);
  }
}

export function resetState() {
  localStorage.removeItem(KEY);
  return freshState();
}

// 오래된 기록을 지워 저장 공간이 계속 늘지 않게 한다.
export function pruneState(state) {
  const seenCutoff = daysAgoStr(SEEN_DAYS);
  for (const [id, day] of Object.entries(state.seen)) {
    if (day < seenCutoff) delete state.seen[id];
  }
  const passCutoff = daysAgoStr(PASS_DAYS);
  for (const [id, pass] of Object.entries(state.passes)) {
    if (pass.t < passCutoff) delete state.passes[id];
  }
}

export function exportText(state) {
  return JSON.stringify(state, null, 1);
}

export function parseImport(text) {
  const data = JSON.parse(text);
  if (!data || typeof data !== "object" || data.version !== 1 || typeof data.likes !== "object") {
    throw new Error("이 앱에서 내보낸 파일이 아닙니다.");
  }
  return { ...freshState(), ...data };
}
