"""무신사 랭킹에서 상품을 모아 성별별 공용 카탈로그(data/M.json, data/F.json)에 누적 저장한다.

카탈로그에는 개인 정보가 없다. 웹앱이 각자의 프로필(성별, 연령대)과 취향으로
이 파일을 걸러 쓰므로, 사용자가 몇 명이든 수집은 하루 한 번이면 된다.

- 설정: collector/config.json
- 성별 x 카테고리 랭킹으로 상품을 모으고, 성별 x 연령대 전체 랭킹에 등장한 상품에
  ageBands 태그를 붙인다. 요청 사이에는 delaySeconds 만큼 쉰다.
- 상품마다 계절 태그(season)를 붙이고, 파일 머리에 15~30일 뒤 기준 계절 가중치를 적는다.
- 어떤 요청이 실패하면 그 부분의 기존 데이터를 그대로 둔다.
  한 성별의 카테고리가 전부 실패하면 그 성별 파일은 건드리지 않는다.
- 성공한 카테고리가 하나도 없으면 종료 코드 1로 끝낸다.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import season

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "collector" / "config.json"
DATA_DIR = ROOT / "data"

API = "https://api.musinsa.com/api2/hm/v5/pans/ranking/sections/{section}"
USER_AGENT = "Mozilla/5.0"
KST = timezone(timedelta(hours=9))
ALL_CATEGORIES = "000"
ALL_AGES = "AGE_BAND_ALL"
FETCH_ERRORS = (urllib.error.URLError, ValueError, KeyError, TimeoutError)

_request_count = 0


def warn(message):
    prefix = "::warning::" if os.environ.get("GITHUB_ACTIONS") else "[경고] "
    print(prefix + message)


def fetch_json(url, delay):
    global _request_count
    if _request_count:
        time.sleep(delay)
    _request_count += 1
    request = urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"}
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def find_products(node, found):
    if isinstance(node, dict):
        if node.get("type") == "PRODUCT_COLUMN":
            found.append(node)
        for value in node.values():
            find_products(value, found)
    elif isinstance(node, list):
        for value in node:
            find_products(value, found)


def fetch_ranking(config, gender, category_code, age_band=ALL_AGES):
    query = urllib.parse.urlencode(
        {
            "storeCode": "musinsa",
            "categoryCode": category_code,
            "contentsId": "",
            "gf": gender,
            "ageBand": age_band,
            "period": config["period"],
        }
    )
    url = API.format(section=config["section"]) + "?" + query
    body = fetch_json(url, config["delaySeconds"])
    if body.get("meta", {}).get("result") != "SUCCESS":
        raise ValueError(f"API 결과가 SUCCESS가 아님: {body.get('meta')}")
    raw = []
    find_products(body.get("data"), raw)
    if not raw:
        raise ValueError("상품이 0개")
    return raw


def to_record(raw, category):
    info, image = raw["info"], raw["image"]
    brand_url = (info.get("onClickBrandName") or {}).get("url", "")
    return {
        "id": str(raw["id"]),
        "brand": info["brandName"],
        "brandId": brand_url.rstrip("/").rsplit("/", 1)[-1],
        "name": info["productName"],
        "price": info["finalPrice"],
        "discountRatio": info.get("discountRatio", 0),
        "image": image["url"],
        "url": raw["onClick"]["url"],
        "category": category["code"],
        "categoryName": category["name"],
        "rank": image.get("rank"),
    }


def load_existing(path):
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    return {product["id"]: product for product in data.get("products", [])}


def collect_categories(config, gender, products, today):
    """카테고리별 랭킹을 받아 products 를 갱신한다. 성공한 카테고리 수를 돌려준다."""
    succeeded = 0
    for category in config["categories"]:
        if gender not in category.get("genders", config["genders"]):
            continue
        try:
            raw_items = fetch_ranking(config, gender, category["code"])
        except FETCH_ERRORS as error:
            warn(f"{gender} {category['name']} 실패: {error}")
            continue
        succeeded += 1
        added = sold_out = 0
        for raw in raw_items:
            record = to_record(raw, category)
            if raw["info"].get("isSoldOut"):
                products.pop(record["id"], None)
                sold_out += 1
                continue
            previous = products.get(record["id"]) or {}
            record["ageBands"] = previous.get("ageBands", [])
            record["firstSeen"] = previous.get("firstSeen", today.isoformat())
            record["lastSeen"] = today.isoformat()
            added += not previous
            products[record["id"]] = record
        print(f"[성공] {gender} {category['name']}: {len(raw_items)}개 (신규 {added}, 품절 제외 {sold_out})")
    return succeeded


def tag_age_bands(config, gender, products):
    """연령대별 전체 랭킹에 등장한 상품에 ageBands 태그를 누적한다."""
    for band in config["ageBands"]:
        label = band.removeprefix("AGE_BAND_")
        try:
            raw_items = fetch_ranking(config, gender, ALL_CATEGORIES, band)
        except FETCH_ERRORS as error:
            warn(f"{gender} 연령대 {label} 실패: {error}")
            continue
        tagged = 0
        for raw in raw_items:
            product = products.get(str(raw["id"]))
            if product is None:
                continue  # 수집 대상 카테고리가 아닌 상품(뷰티 등)
            tagged += 1
            if label not in product["ageBands"]:
                product["ageBands"] = sorted(product["ageBands"] + [label])
        print(f"[성공] {gender} 연령대 {label}: {len(raw_items)}개 중 {tagged}개에 태그")


def write_output(path, gender, products, season_window):
    ordered = sorted(
        products.values(),
        key=lambda p: (p["category"], p["rank"] if p["rank"] is not None else 9999, p["id"]),
    )
    header = {
        "updatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "gender": gender,
        "count": len(ordered),
        "seasonWindow": {"from": season_window["from"], "to": season_window["to"]},
        "seasonWeights": season_window["weights"],
    }
    # 상품 하나를 한 줄에 써서 git diff가 읽기 쉽도록 한다.
    lines = [json.dumps(p, ensure_ascii=False, separators=(",", ":")) for p in ordered]
    text = json.dumps(header, ensure_ascii=False, indent=1)[:-2]
    text += ',\n "products": [\n  ' + ",\n  ".join(lines) + "\n ]\n}\n"
    json.loads(text)  # 손으로 조립한 JSON이 유효한지 확인
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def main():
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    today = datetime.now(KST).date()
    season_window = season.window_weights(
        today, config["season"]["leadDaysMin"], config["season"]["leadDaysMax"]
    )
    cutoff = today - timedelta(days=config["keepDays"])
    total_succeeded = 0

    for gender in config["genders"]:
        path = DATA_DIR / f"{gender}.json"
        products = load_existing(path)
        succeeded = collect_categories(config, gender, products, today)
        if succeeded == 0:
            warn(f"{gender}: 모든 카테고리 실패. {path.name} 을 그대로 둡니다.")
            continue
        total_succeeded += succeeded
        tag_age_bands(config, gender, products)

        stale = [pid for pid, p in products.items() if date.fromisoformat(p["lastSeen"]) < cutoff]
        for pid in stale:
            del products[pid]
        for product in products.values():
            product["season"] = season.classify(product["name"], product["category"])

        write_output(path, gender, products, season_window)
        print(f"저장: {path.name} {len(products)}개 (오래된 상품 {len(stale)}개 정리)")

    print(f"요청 {_request_count}회, 계절 기준 {season_window['from']}~{season_window['to']}: {season_window['weights']}")
    return 0 if total_succeeded else 1


if __name__ == "__main__":
    sys.exit(main())
