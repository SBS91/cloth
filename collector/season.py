"""상품의 계절 태그와, 날짜에 따른 계절 가중치를 계산한다.

계절 태그는 상품명 키워드로 붙인다(추가 요청 없음).
  winter: 한겨울용 (패딩, 기모, 플리스 등)
  cold:   쌀쌀할 때 (니트, 코트, 경량 패딩 등)
  mild:   간절기 (가디건, 자켓, 맨투맨 등)
  summer: 여름용 (반소매, 쇼츠, 린넨 등)
  all:    키워드가 없어 계절을 알 수 없는 상품 (중립)

가중치는 "오늘"이 아니라 leadDaysMin~leadDaysMax 일 뒤 구간의 평균 적합도다.
그래서 2월 중순이면 3월 날씨에 맞는 옷이 먼저 올라온다.
"""

import re
from datetime import date, timedelta

NEUTRAL = "all"
NEUTRAL_WEIGHT = 0.6

# 1~12월 각 15일의 착용 적합도. 그 사이 날짜는 선형 보간한다.
SUITABILITY = {
    "winter": [1.0, 0.9, 0.3, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.2, 0.7, 1.0],
    "cold": [1.0, 1.0, 0.8, 0.3, 0.05, 0.05, 0.05, 0.05, 0.3, 0.8, 1.0, 1.0],
    "mild": [0.6, 0.7, 1.0, 1.0, 0.8, 0.3, 0.15, 0.3, 0.9, 1.0, 0.8, 0.6],
    "summer": [0.05, 0.05, 0.05, 0.2, 0.7, 1.0, 1.0, 1.0, 0.5, 0.05, 0.05, 0.05],
}

TOPS_AND_OUTER = {"001", "002", "100"}  # 상의, 아우터, 원피스/스커트
OUTER = {"002"}

# 위에서부터 처음 맞는 규칙의 계절을 쓴다. (계절, 패턴, 적용 카테고리 또는 None=전체)
# 순서가 중요하다: "반팔 니트"는 여름, "경량 패딩"은 cold, "기모 맨투맨"은 winter.
RULES = [
    (NEUTRAL, r"사계절|\b(all season|4 ?season)\b", None),
    (
        "summer",
        r"반팔|반소매|숏\s?슬리브|쇼츠|숏츠|숏\s?팬츠|하프\s?팬츠|버뮤다|린넨|리넨|시어서커"
        r"|슬리브리스|민소매|나시|샌들|플립플랍|쪼리|냉감|쿨링|스윔|수영복|래쉬가드"
        r"|\b(short sleeves?|half sleeves?|shorts|linen|sleeveless|sandals?|seersucker|swim)\b",
        None,
    ),
    ("cold", r"경량|(패딩|다운)\s?(베스트|조끼)", None),
    (
        "winter",
        r"패딩|푸퍼|덕다운|구스|(?<![가-힣])다운(?![가-힣])|다운\s?(자켓|재킷|점퍼|파카|코트)"
        r"|무스탕|무톤|시어링|에코\s?퍼|페이크\s?퍼|퍼\s?(자켓|재킷|코트)|기모|플리스|후리스|덤블|보아"
        r"|발열|히트텍|방한|겨울|윈터|머플러|목도리|장갑|귀마개|귀도리|바라클라바|어그"
        r"|\b(puffer|padding|padded|down|fleece|shearling|mustang|mouton|fur|winter|muffler|gloves?|balaclava)\b",
        None,
    ),
    (
        "cold",
        r"니트|스웨터|(?<![서거겨])울(?![가-힣])|캐시미어|앙고라|알파카|모헤어|코듀로이|골덴"
        r"|터틀넥|하이넥|목폴라|폴라\s?티|트위드|비니|부츠(?!\s?컷)|워머"
        r"|\b(knit(ted|wear)?|sweater|wool|cashmere|mohair|alpaca|corduroy|turtle\s?neck"
        r"|high\s?neck|beanie|boots?)\b",
        None,
    ),
    ("cold", r"코트|파카|\b(coat|parka)\b", OUTER),
    (
        "mild",
        r"가디건|카디건|자켓|재킷|트랙\s?탑|트렌치|바람막이|윈드브레이커|블루종|블레이저|아노락|맨투맨"
        r"|스웨트\s?셔츠|후드|후디|집업|긴소매|긴팔|롱\s?슬리브|(?<!티)셔츠|레더"
        r"|\b(cardigan|jacket|track\s?top|trench|blazer|blouson|anorak|windbreaker|hood(ie|ed|y)?"
        r"|sweatshirt|zip[- ]?up|long sleeves?)\b",
        TOPS_AND_OUTER,
    ),
]
_COMPILED = [(season, re.compile(pattern), categories) for season, pattern, categories in RULES]
_NOT_DOWN = re.compile(r"버튼\s?다운|button[- ]?down")  # 버튼다운 셔츠의 '다운'은 충전재가 아니다


def classify(name, category_code):
    """상품명과 카테고리 코드로 계절 태그를 정한다."""
    text = _NOT_DOWN.sub(" ", name.lower())
    group = category_code[:3]
    for season, pattern, categories in _COMPILED:
        if categories is not None and group not in categories:
            continue
        if pattern.search(text):
            return season
    return NEUTRAL


def _mid(year, month):
    return date(year, month, 15)


def suitability(season, day):
    """해당 날짜에 그 계절 옷이 얼마나 맞는지 (0~1)."""
    table = SUITABILITY[season]
    if day.day >= 15:
        start = _mid(day.year, day.month)
        end = _mid(day.year + (day.month == 12), day.month % 12 + 1)
    else:
        end = _mid(day.year, day.month)
        start = _mid(day.year - (day.month == 1), (day.month - 2) % 12 + 1)
    ratio = (day - start).days / (end - start).days
    return table[start.month - 1] * (1 - ratio) + table[end.month - 1] * ratio


def window_weights(today, lead_min, lead_max):
    """오늘 기준 lead_min~lead_max 일 뒤 구간의 계절별 평균 적합도."""
    days = [today + timedelta(days=offset) for offset in range(lead_min, lead_max + 1)]
    weights = {
        season: round(sum(suitability(season, day) for day in days) / len(days), 2)
        for season in SUITABILITY
    }
    weights[NEUTRAL] = NEUTRAL_WEIGHT
    return {"from": days[0].isoformat(), "to": days[-1].isoformat(), "weights": weights}
