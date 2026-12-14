import {
  exportText,
  loadState,
  parseImport,
  pruneState,
  resetState,
  saveState,
  todayStr,
} from "./store.js";
import { ageToBand, pickDaily } from "./recommend.js";
import { sizeHintFor } from "./size.js";

const SEASON_LABEL = { winter: "한겨울", cold: "쌀쌀한 날", mild: "간절기", summer: "여름" };
const SWIPE_NEXT = 70; // 세로로 이만큼 밀면 다음/이전 옷
const SWIPE_OPEN = 90; // 가로로 이만큼 밀면 무신사 페이지 열기
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z"/></svg>';

const $ = (selector, root = document) => root.querySelector(selector);
const feed = $("#feed");
const form = $("#profile-form");

let state = loadState();
let catalog = null; // { products: [], seasonWeights, updatedAt }
let items = []; // 오늘의 추천
let index = 0; // items.length 이면 마지막 안내 화면

// ---------- 공통 ----------

function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
  );
}

function safeUrl(url) {
  return typeof url === "string" && url.startsWith("https://") ? url : "";
}

function formatPrice(price) {
  return `${Number(price).toLocaleString("ko-KR")}원`;
}

let toastTimer = 0;
function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    element.hidden = true;
  }, 1800);
}

function openProduct(product) {
  const url = safeUrl(product.url);
  if (!url) return;
  if (state.daily && !state.daily.opened?.includes(product.id)) {
    state.daily.opened = [...(state.daily.opened ?? []), product.id];
    delete state.passes[product.id];
    saveState(state);
  }
  // 새 창이 막히면(일부 모바일 브라우저의 스와이프 제스처) 같은 창에서 연다.
  const opened = window.open(url, "_blank");
  if (opened) opened.opener = null;
  else window.location.assign(url);
}

function showSheet(name) {
  for (const sheet of document.querySelectorAll(".sheet")) sheet.hidden = sheet.id !== `view-${name}`;
}

// ---------- 데이터 ----------

async function loadCatalog(gender) {
  const files = gender === "A" ? ["M", "F"] : [gender];
  const results = await Promise.all(
    files.map(async (file) => {
      const response = await fetch(`data/${file}.json`, { cache: "no-cache" });
      if (!response.ok) throw new Error(`data/${file}.json ${response.status}`);
      return response.json();
    }),
  );
  const byId = new Map();
  for (const result of results) {
    for (const product of result.products) if (!byId.has(product.id)) byId.set(product.id, product);
  }
  return {
    products: [...byId.values()],
    seasonWeights: results[0].seasonWeights,
    seasonWindow: results[0].seasonWindow,
    updatedAt: results[0].updatedAt,
  };
}

function ensureDaily(force = false) {
  const today = todayStr();
  if (!force && state.daily?.date === today) return;
  if (!catalog) return;
  pruneState(state);
  const picked = pickDaily({
    products: catalog.products,
    seasonWeights: catalog.seasonWeights,
    profile: state.profile,
    likes: state.likes,
    passes: state.passes,
    seen: state.seen,
    seedKey: `${today}:${state.seed}:${state.rerolls}`,
    count: state.profile.dailyCount,
  });
  state.daily = { date: today, items: picked, index: 0 };
  saveState(state);
}

// ---------- 피드 ----------

function slideHtml(product) {
  const liked = Boolean(state.likes[product.id]);
  const chips = [product.categoryName, SEASON_LABEL[product.season]].filter(Boolean);
  const size = sizeHintFor(product.category, state.profile);
  const discount = product.discountRatio > 0 ? `<span class="discount">${product.discountRatio}%</span>` : "";
  return `
    <article class="slide" data-id="${escapeHtml(product.id)}">
      <div class="behind">무신사에서 보기</div>
      <div class="card">
        <div class="photo">
          <img src="${escapeHtml(safeUrl(product.image))}" alt="${escapeHtml(product.name)}" loading="lazy" decoding="async" draggable="false" referrerpolicy="no-referrer" />
          <div class="chips">${chips.map((chip) => `<span class="chip">${escapeHtml(chip)}</span>`).join("")}</div>
        </div>
        <div class="info">
          <p class="brand">${escapeHtml(product.brand)}</p>
          <h2 class="name">${escapeHtml(product.name)}</h2>
          <p class="price">${discount}${formatPrice(product.price)}</p>
          ${size ? `<p class="meta">내 사이즈 ${escapeHtml(size)}</p>` : ""}
        </div>
        <button type="button" class="like" data-action="like" aria-pressed="${liked}" aria-label="좋아요">${HEART}</button>
      </div>
    </article>`;
}

function endHtml() {
  return `
    <article class="slide">
      <div class="message" id="end-message">
        <h2>오늘의 추천은 여기까지예요</h2>
        <p id="end-summary"></p>
        <p>내일 새로운 옷이 준비됩니다.</p>
        <button type="button" class="primary" data-action="open-likes">좋아요 목록 보기</button>
      </div>
    </article>`;
}

function messageHtml(title, body) {
  return `<div class="message"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(body)}</p></div>`;
}

function renderFeed() {
  items = state.daily?.items ?? [];
  if (!items.length) {
    feed.innerHTML = messageHtml("추천할 옷이 없어요", "카탈로그를 불러오지 못했거나 비어 있습니다. 잠시 뒤 다시 열어 주세요.");
    $("#progress").textContent = "";
    $("#hint").hidden = true;
    return;
  }
  feed.innerHTML = `<div class="track">${items.map(slideHtml).join("")}${endHtml()}</div>`;
  $("#hint").hidden = false;
  index = Math.min(state.daily.index ?? 0, items.length);
  applyIndex();
  updateLikeCount();
}

function applyIndex() {
  const track = $(".track", feed);
  if (!track) return;
  track.style.transform = `translateY(${-index * 100}%)`;
  const atEnd = index >= items.length;
  $("#progress").textContent = atEnd ? "끝" : `${index + 1} / ${items.length}`;
  if (atEnd) {
    const liked = items.filter((item) => state.likes[item.id]).length;
    $("#end-summary").textContent = `오늘 ${items.length}벌 중 ${liked}벌에 좋아요를 눌렀어요.`;
  } else {
    state.seen[items[index].id] = state.daily.date;
  }
  state.daily.index = index;
  saveState(state);
}

function go(step) {
  const next = Math.max(0, Math.min(items.length, index + step));
  if (next === index) {
    applyIndex(); // 끝에서 더 밀었을 때 제자리로 돌려놓는다
    return;
  }
  if (step > 0 && index < items.length) {
    const left = items[index];
    if (!state.likes[left.id] && !state.daily.opened?.includes(left.id)) {
      // 좋아요도 안 누르고 열어 보지도 않고 넘긴 옷은 약한 "패스"로 기록해 취향 추정에 쓴다.
      state.passes[left.id] = { b: left.brandId, c: left.category, p: left.price, t: state.daily.date };
    }
  }
  index = next;
  applyIndex();
}

function updateLikeCount() {
  const count = Object.values(state.likes).filter((like) => !like.done).length;
  const badge = $("#like-count");
  badge.textContent = count;
  badge.hidden = count === 0;
}

function toggleLike(id) {
  const product = items.find((item) => item.id === id);
  if (!product) return;
  if (state.likes[id]) {
    delete state.likes[id];
  } else {
    state.likes[id] = { ts: Date.now(), done: false, product };
    delete state.passes[id];
    toast("좋아요 목록에 담았어요");
  }
  saveState(state);
  const button = $(`.slide[data-id="${CSS.escape(id)}"] .like`, feed);
  if (button) button.setAttribute("aria-pressed", String(Boolean(state.likes[id])));
  updateLikeCount();
}

// ---------- 스와이프 ----------

function attachGestures() {
  let start = null;
  let axis = null;
  let dx = 0;
  let dy = 0;
  let suppressClick = false;

  const currentCard = () => feed.querySelectorAll(".slide")[index]?.querySelector(".card");

  feed.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !$(".track", feed)) return;
    start = { x: event.clientX, y: event.clientY, id: event.pointerId };
    axis = null;
    dx = 0;
    dy = 0;
  });

  feed.addEventListener("pointermove", (event) => {
    if (!start || event.pointerId !== start.id) return;
    dx = event.clientX - start.x;
    dy = event.clientY - start.y;
    if (!axis) {
      if (Math.hypot(dx, dy) < 10) return;
      axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      if (axis === "x" && index >= items.length) axis = "y"; // 마지막 안내 화면은 가로 동작이 없다
      feed.setPointerCapture(start.id);
      feed.classList.add("dragging");
    }
    if (axis === "y") {
      const atEdge = (index === 0 && dy > 0) || (index >= items.length && dy < 0);
      const offset = atEdge ? dy / 3 : dy;
      $(".track", feed).style.transform = `translateY(calc(${-index * 100}% + ${offset}px))`;
    } else {
      const card = currentCard();
      if (card) card.style.transform = `translateX(${dx}px) rotate(${dx / 40}deg)`;
    }
  });

  const finish = (event) => {
    if (!start || event.pointerId !== start.id) return;
    const wasAxis = axis;
    start = null;
    axis = null;
    feed.classList.remove("dragging");
    if (!wasAxis) return; // 움직이지 않았으면 일반 탭으로 둔다
    suppressClick = true;
    setTimeout(() => {
      suppressClick = false;
    }, 0);
    if (wasAxis === "y") {
      if (event.type === "pointerup" && dy <= -SWIPE_NEXT) go(1);
      else if (event.type === "pointerup" && dy >= SWIPE_NEXT) go(-1);
      else applyIndex();
    } else {
      const card = currentCard();
      if (card) card.style.transform = "";
      if (event.type === "pointerup" && Math.abs(dx) >= SWIPE_OPEN && items[index]) openProduct(items[index]);
    }
  };
  feed.addEventListener("pointerup", finish);
  feed.addEventListener("pointercancel", finish);

  // 드래그가 끝난 자리에 버튼이 있어도 눌린 것으로 치지 않는다.
  feed.addEventListener(
    "click",
    (event) => {
      if (suppressClick) {
        event.stopPropagation();
        event.preventDefault();
      }
    },
    true,
  );

  feed.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target) return;
    if (target.dataset.action === "like") toggleLike(target.closest(".slide").dataset.id);
    if (target.dataset.action === "open-likes") openLikes();
  });

  let wheelLocked = false;
  feed.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      if (wheelLocked || Math.abs(event.deltaY) < 20) return;
      wheelLocked = true;
      setTimeout(() => {
        wheelLocked = false;
      }, 450);
      go(event.deltaY > 0 ? 1 : -1);
    },
    { passive: false },
  );

  document.addEventListener("keydown", (event) => {
    if (document.querySelector(".sheet:not([hidden])") || !items.length) return;
    if (event.key === "ArrowDown") go(1);
    else if (event.key === "ArrowUp") go(-1);
    else if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && items[index]) openProduct(items[index]);
    else if (event.key.toLowerCase() === "l" && items[index]) toggleLike(items[index].id);
  });
}

// ---------- 좋아요 목록 ----------

function openLikes() {
  const likes = Object.entries(state.likes).sort((a, b) => a[1].done - b[1].done || b[1].ts - a[1].ts);
  const list = $("#likes-list");
  if (!likes.length) {
    list.innerHTML = '<li class="empty">아직 좋아요한 옷이 없어요.</li>';
  } else {
    list.innerHTML = likes
      .map(([id, like]) => {
        const product = like.product;
        const size = sizeHintFor(product.category, state.profile);
        return `
          <li class="like-item${like.done ? " done" : ""}" data-id="${escapeHtml(id)}">
            <img src="${escapeHtml(safeUrl(product.image))}" alt="" loading="lazy" referrerpolicy="no-referrer" />
            <div>
              <p class="brand">${escapeHtml(product.brand)}</p>
              <h2 class="name">${escapeHtml(product.name)}</h2>
              <p class="price">${formatPrice(product.price)}${size ? ` <span class="meta">· 내 사이즈 ${escapeHtml(size)}</span>` : ""}</p>
              <div class="like-actions">
                <button type="button" class="open" data-action="open">무신사에서 담기</button>
                <button type="button" data-action="done">${like.done ? "담기 취소" : "담았어요"}</button>
                <button type="button" data-action="remove">삭제</button>
              </div>
            </div>
          </li>`;
      })
      .join("");
  }
  showSheet("likes");
}

$("#likes-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const id = button.closest(".like-item").dataset.id;
  const like = state.likes[id];
  if (!like) return;
  if (button.dataset.action === "open") {
    openProduct(like.product);
    return;
  }
  if (button.dataset.action === "done") like.done = !like.done;
  if (button.dataset.action === "remove") delete state.likes[id];
  saveState(state);
  updateLikeCount();
  const slideButton = $(`.slide[data-id="${CSS.escape(id)}"] .like`, feed);
  if (slideButton) slideButton.setAttribute("aria-pressed", String(Boolean(state.likes[id])));
  openLikes();
});

// ---------- 설정 / 첫 실행 ----------

function openSettings(onboarding = false) {
  const profile = state.profile ?? {};
  $("#settings-title").textContent = onboarding ? "처음 한 번만 알려 주세요" : "설정";
  $("#settings-note").textContent = onboarding
    ? "추천을 맞추는 데만 쓰고, 입력한 정보는 이 기기에만 저장됩니다. 키와 몸무게는 비워도 됩니다."
    : "입력한 정보는 이 기기에만 저장됩니다.";
  $("#settings-close").hidden = onboarding;
  $("#settings-extra").hidden = onboarding;
  $("#size-fields").hidden = onboarding;
  $("#profile-submit").textContent = onboarding ? "시작하기" : "저장";
  $("#form-error").hidden = true;
  for (const radio of form.elements.gender) radio.checked = radio.value === profile.gender;
  form.elements.age.value = profile.age ?? "";
  form.elements.dailyCount.value = profile.dailyCount ?? 5;
  form.elements.height.value = profile.height ?? "";
  form.elements.weight.value = profile.weight ?? "";
  form.elements.topSize.value = profile.topSize ?? "";
  form.elements.bottomSize.value = profile.bottomSize ?? "";
  if (catalog) {
    const updated = catalog.updatedAt?.slice(0, 16).replace("T", " ") ?? "알 수 없음";
    $("#catalog-info").textContent = `상품 ${catalog.products.length}개 · 마지막 수집 ${updated} · 계절 기준 ${catalog.seasonWindow?.from ?? "?"}~${catalog.seasonWindow?.to ?? "?"}`;
  }
  showSheet("settings");
}

function readNumber(name, min, max) {
  const raw = form.elements[name].value.trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= min && value <= max ? Math.round(value) : NaN;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const error = $("#form-error");
  const fail = (message) => {
    error.textContent = message;
    error.hidden = false;
  };
  const gender = form.elements.gender.value;
  const age = readNumber("age", 10, 99);
  const dailyCount = readNumber("dailyCount", 1, 20);
  const height = readNumber("height", 120, 220);
  const weight = readNumber("weight", 30, 200);
  if (!gender) return fail("성별을 골라 주세요.");
  if (!dailyCount) return fail("하루 추천 수는 1~20 사이로 입력해 주세요.");
  if ([age, height, weight].some(Number.isNaN)) return fail("나이, 키, 몸무게 값을 다시 확인해 주세요.");
  error.hidden = true;

  const previous = state.profile;
  state.profile = {
    gender,
    age,
    ageBand: ageToBand(age),
    dailyCount,
    height,
    weight,
    topSize: form.elements.topSize.value.trim(),
    bottomSize: form.elements.bottomSize.value.trim(),
  };
  saveState(state);
  const needsNewPicks =
    !previous ||
    previous.gender !== gender ||
    previous.ageBand !== state.profile.ageBand ||
    previous.dailyCount !== dailyCount;
  showSheet(null);
  if (!previous || previous.gender !== gender) catalog = null;
  await start(needsNewPicks);
});

$("#view-settings").addEventListener("click", (event) => {
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (action === "reroll") {
    state.rerolls += 1;
    ensureDaily(true);
    renderFeed();
    showSheet(null);
    toast("오늘 추천을 새로 뽑았어요");
  }
  if (action === "export") {
    const blob = new Blob([exportText(state)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `cloth-backup-${todayStr()}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  }
  if (action === "reset" && window.confirm("프로필과 좋아요 기록을 모두 지울까요? 되돌릴 수 없습니다.")) {
    state = resetState();
    catalog = null;
    feed.innerHTML = "";
    openSettings(true);
  }
});

$("#import-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    state = parseImport(await file.text());
    saveState(state);
    catalog = null;
    showSheet(null);
    await start();
    toast("기록을 가져왔어요");
  } catch (error) {
    toast(error.message || "파일을 읽지 못했어요");
  }
});

document.addEventListener("click", (event) => {
  if (event.target.closest('[data-action="close-sheet"]')) showSheet(null);
});
$("#btn-likes").addEventListener("click", openLikes);
$("#btn-settings").addEventListener("click", () => openSettings(false));

// ---------- 시작 ----------

async function start(forceNewPicks = false) {
  if (!state.profile) {
    openSettings(true);
    return;
  }
  if (!catalog) {
    try {
      catalog = await loadCatalog(state.profile.gender);
    } catch (error) {
      console.warn("카탈로그를 불러오지 못했습니다.", error);
    }
  }
  ensureDaily(forceNewPicks);
  renderFeed();
}

attachGestures();
start();

// 자정을 넘겨 다시 열었을 때 새 추천으로 바꾼다.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.profile && state.daily?.date !== todayStr()) {
    catalog = null; // 날이 바뀌었으면 카탈로그도 새로 받는다
    start();
  }
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
