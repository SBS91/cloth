// 오늘의 추천을 뽑는다. 점수 = 계절 가중치 x 연령대 가점 x 취향 점수.

const EXPLORE_RATIO = 0.3; // 추천 중 취향을 무시하고 뽑는 비율
const AGE_BOOST = 1.4; // 내 연령대 랭킹에 있는 상품 가점
const NEUTRAL_SEASON = 0.6;
const PRIOR = 3; // 취향 추정이 기록 몇 건에 휘둘리지 않게 하는 완충값

export function hashString(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

// 같은 시드면 같은 순서가 나오는 난수. 하루 동안 추천이 바뀌지 않게 한다.
export function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function ageToBand(age) {
  if (!age) return null;
  if (age <= 19) return "MINOR";
  if (age <= 24) return "20";
  if (age <= 29) return "25";
  if (age <= 34) return "30";
  if (age <= 39) return "35";
  return "40";
}

export function priceBucket(price) {
  if (price < 30000) return 0;
  if (price < 60000) return 1;
  if (price < 120000) return 2;
  if (price < 250000) return 3;
  return 4;
}

function tally(items, keyOf) {
  const counts = new Map();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) || 0) + 1);
  return counts;
}

// 좋아요/패스 기록에서 브랜드, 카테고리, 가격대 선호를 추정한다.
// 기록이 없으면 항상 1을 돌려준다.
export function buildTaste(likes, passes) {
  const liked = Object.values(likes)
    .map((like) => like.product)
    .filter(Boolean)
    .map((p) => ({ b: p.brandId, c: p.category, p: p.price }));
  const passed = Object.values(passes);
  if (liked.length + passed.length === 0) return () => 1;

  const likeRate = (liked.length + 1) / (liked.length + passed.length + 2);
  const dimensions = [
    { keyOf: (f) => f.b, power: 1 },
    { keyOf: (f) => f.c, power: 0.7 },
    { keyOf: (f) => priceBucket(f.p), power: 0.5 },
  ].map((d) => ({ ...d, likes: tally(liked, d.keyOf), passes: tally(passed, d.keyOf) }));

  return (product) => {
    const features = { b: product.brandId, c: product.category, p: product.price };
    let score = 1;
    for (const d of dimensions) {
      const key = d.keyOf(features);
      const l = d.likes.get(key) || 0;
      const p = d.passes.get(key) || 0;
      const ratio = (l + PRIOR * likeRate) / (l + p + PRIOR) / likeRate;
      score *= ratio ** d.power;
    }
    return Math.min(4, Math.max(0.25, score));
  };
}

export function pickDaily({ products, seasonWeights, profile, likes, passes, seen, seedKey, count }) {
  const random = mulberry32(hashString(seedKey));
  const taste = buildTaste(likes, passes);

  let pool = products.filter((p) => !likes[p.id] && !seen[p.id]);
  if (pool.length < count) pool = products.filter((p) => !likes[p.id]); // 거의 다 봤으면 다시 보여준다

  const base = (p) =>
    (seasonWeights?.[p.season] ?? NEUTRAL_SEASON) *
    (profile.ageBand && p.ageBands?.includes(profile.ageBand) ? AGE_BOOST : 1);
  const full = (p) => base(p) * taste(p);

  const exploreCount = Math.round(count * EXPLORE_RATIO);
  const categoryCap = Math.max(2, Math.ceil(count * 0.4)); // 한 카테고리로 쏠리지 않게
  const perCategory = new Map();
  const picked = [];
  const pickedIds = new Set();

  const draw = (weightOf) => {
    const candidates = pool.filter(
      (p) => !pickedIds.has(p.id) && (perCategory.get(p.category) || 0) < categoryCap,
    );
    const weights = candidates.map(weightOf);
    const total = weights.reduce((sum, w) => sum + w, 0);
    if (!candidates.length || total <= 0) return false;
    let cursor = random() * total;
    let chosen = candidates.length - 1;
    for (let i = 0; i < candidates.length; i += 1) {
      cursor -= weights[i];
      if (cursor <= 0) {
        chosen = i;
        break;
      }
    }
    const product = candidates[chosen];
    picked.push(product);
    pickedIds.add(product.id);
    perCategory.set(product.category, (perCategory.get(product.category) || 0) + 1);
    return true;
  };

  for (let i = 0; i < count; i += 1) {
    if (!draw(i < count - exploreCount ? full : base)) break;
  }
  for (let i = picked.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [picked[i], picked[j]] = [picked[j], picked[i]];
  }
  return picked;
}
