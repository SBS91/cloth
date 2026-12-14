// 키/몸무게로 사이즈를 어림잡는다. 브랜드마다 치수가 달라 참고용일 뿐이다.
// 설정에서 직접 입력한 사이즈가 있으면 그 값을 우선한다.

const TOP_TABLE = {
  M: { limits: [58, 68, 78, 88], sizes: ["S", "M", "L", "XL", "2XL"], tall: 185 },
  F: { limits: [50, 58, 66], sizes: ["S", "M", "L", "XL"], tall: 172 },
};
// 허리둘레(cm) 추정식: 몸무게에 비례한다고 본 단순 근사
const WAIST = { M: (weight) => 0.55 * weight + 42, F: (weight) => 0.6 * weight + 34 };

export function estimateSizes(profile) {
  const result = { top: null, bottom: null };
  if (!profile) return result;
  if (profile.topSize) result.top = profile.topSize;
  if (profile.bottomSize) result.bottom = profile.bottomSize;

  const table = TOP_TABLE[profile.gender];
  if (!table || !profile.weight) return result;

  if (!result.top) {
    let index = table.limits.findIndex((limit) => profile.weight < limit);
    if (index === -1) index = table.sizes.length - 1;
    if (profile.height >= table.tall && index < table.sizes.length - 1) index += 1;
    result.top = `${table.sizes[index]}(추정)`;
  }
  if (!result.bottom) {
    const inches = Math.round(WAIST[profile.gender](profile.weight) / 2.54);
    result.bottom = `${inches}인치(추정)`;
  }
  return result;
}

export function sizeHintFor(categoryCode, profile) {
  const sizes = estimateSizes(profile);
  const group = categoryCode.slice(0, 3);
  if (group === "003") return sizes.bottom;
  if (group === "001" || group === "002" || group === "100") return sizes.top;
  return null;
}
