"""
server/python/tls_handshake.py
Modern Synchronized Browser TLS / JA4 / HTTP2 / HTTP3 / Cookie-Jar Handshake Engine.
Supports curl_cffi (chrome136..chrome152, safari170, edge101) + primp 2.0.1 failover
with country-matched headers, Google SOCS/CONSENT bypass cookies, and H2->H1.1 downgrade.
"""

import os
import random
import threading
import time
import urllib.parse

try:
    from curl_cffi import requests as curl_requests
    from curl_cffi.const import CurlHttpVersion
except ImportError:
    curl_requests = None
    CurlHttpVersion = None

primp = None
if os.environ.get("TLS_PRIMP_FALLBACK", "1") != "0":
    try:
        import primp
    except ImportError:
        primp = None

_TLS_LOCAL = threading.local()
_HOST_COOLDOWN = {}
_HOST_COOLDOWN_LOCK = threading.Lock()

COUNTRY_ACCEPT_LANGUAGE = {
    "IN": "en-IN,en-GB;q=0.9,en-US;q=0.8,en;q=0.7",
    "US": "en-US,en;q=0.9",
    "GB": "en-GB,en;q=0.9,en-US;q=0.8",
    "AU": "en-AU,en-GB;q=0.9,en;q=0.8",
    "AE": "en-AE,en;q=0.9,ar;q=0.7",
    "CA": "en-CA,en-US;q=0.9,fr-CA;q=0.6",
    "DE": "de-DE,de;q=0.9,en;q=0.8",
    "FR": "fr-FR,fr;q=0.9,en;q=0.8",
}

HANDSHAKE_PROFILES = (
    {
        "imp": "chrome136",
        "primp_imp": "chrome_131",
        "primp_os": "windows",
        "ua": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
        "sec_ch_ua": '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',
        "platform": '"Windows"',
    },
    {
        "imp": "chrome146",
        "primp_imp": "chrome_133",
        "primp_os": "windows",
        "ua": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36",
        "sec_ch_ua": '"Chromium";v="146", "Google Chrome";v="146", "Not.A/Brand";v="99"',
        "platform": '"Windows"',
    },
    {
        "imp": "chrome150",
        "primp_imp": "chrome_131",
        "primp_os": "macos",
        "ua": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
        "sec_ch_ua": '"Chromium";v="150", "Google Chrome";v="150", "Not.A/Brand";v="99"',
        "platform": '"macOS"',
    },
    {
        "imp": "chrome",
        "primp_imp": "chrome",
        "primp_os": "windows",
        "ua": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
        "sec_ch_ua": '"Chromium";v="142", "Google Chrome";v="142", "Not.A/Brand";v="99"',
        "platform": '"Windows"',
    },
    {
        "imp": "safari170",
        "primp_imp": "safari_17.0",
        "primp_os": "macos",
        "ua": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
        "sec_ch_ua": "",
        "platform": '"macOS"',
    },
)


def build_synchronized_headers(url, profile, country="IN", referer=""):
    cc = str(country or "IN").upper()
    accept_lang = COUNTRY_ACCEPT_LANGUAGE.get(cc, "en-US,en;q=0.9")
    parsed = urllib.parse.urlparse(str(url or ""))
    host = (parsed.netloc or "").lower()
    headers = {
        "User-Agent": profile["ua"],
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": accept_lang,
        "Accept-Encoding": "gzip, deflate, br",
        "Cache-Control": "no-cache",
        "Upgrade-Insecure-Requests": "1",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "same-origin" if referer else "none",
    }
    if profile.get("sec_ch_ua"):
        headers["Sec-Ch-Ua"] = profile["sec_ch_ua"]
        headers["Sec-Ch-Ua-Mobile"] = "?0"
        headers["Sec-Ch-Ua-Platform"] = profile.get("platform", '"Windows"')
    if referer:
        headers["Referer"] = referer
    elif "google.com" in host:
        headers["Referer"] = "https://www.google.com/"
    elif "justdial.com" in host:
        headers["Referer"] = "https://www.justdial.com/"
    return headers


def get_curl_session(impersonate="chrome136"):
    if curl_requests is None:
        return None
    cache = getattr(_TLS_LOCAL, "sessions", None)
    if cache is None:
        cache = {}
        _TLS_LOCAL.sessions = cache
    sess = cache.get(impersonate)
    if sess is None:
        try:
            sess = curl_requests.Session(impersonate=impersonate)
        except Exception:
            sess = curl_requests.Session(impersonate="chrome")
        try:
            # Pre-seed Google consent cookies to avoid EEA/consent interstitial walls
            sess.cookies.set("CONSENT", "YES+cb.20240101-00-p0.en+FX+999", domain=".google.com")
            sess.cookies.set("SOCS", "CAISHAgBEhJnd3NfMjAyNDAxMDEtMF9SQzIaAmVuIAEaBgiA_-auBg", domain=".google.com")
        except Exception:
            pass
        cache[impersonate] = sess
    return sess


def get_primp_client(impersonate="chrome", impersonate_os="windows"):
    if primp is None:
        return None
    key = f"{impersonate}:{impersonate_os}"
    cache = getattr(_TLS_LOCAL, "primp_clients", None)
    if cache is None:
        cache = {}
        _TLS_LOCAL.primp_clients = cache
    client = cache.get(key)
    if client is None:
        try:
            client = primp.Client(impersonate=impersonate, impersonate_os=impersonate_os)
        except Exception:
            try:
                client = primp.Client(impersonate="chrome", impersonate_os="windows")
            except Exception:
                return None
        cache[key] = client
    return client


def close_thread_clients():
    for attr in ("sessions", "primp_clients"):
        cache = getattr(_TLS_LOCAL, attr, None)
        if not cache:
            continue
        for c in list(cache.values()):
            try:
                if hasattr(c, "close"):
                    c.close()
            except Exception:
                pass
        cache.clear()


def is_host_in_cooldown(host):
    if not host:
        return False
    now_ts = time.time()
    with _HOST_COOLDOWN_LOCK:
        until = _HOST_COOLDOWN.get(host, 0)
        if until > now_ts:
            return True
        if until:
            _HOST_COOLDOWN.pop(host, None)
    return False


def trip_host_cooldown(host, seconds=300):
    if not host:
        return
    with _HOST_COOLDOWN_LOCK:
        if len(_HOST_COOLDOWN) > 800:
            _HOST_COOLDOWN.clear()
        _HOST_COOLDOWN[host] = time.time() + max(15, seconds)


def tls_fetch_response(url, timeout=6, country="IN", impersonate_hint="", referer="", proxy=""):
    """
    Executes multi-profile JA4 + synchronized-header fetch via curl_cffi 0.17.0,
    with H2->H1.1 downgrade on stream/WAF errors and primp 2.0.1 failover.
    Returns dict {status_code, text, headers, profile} or None.
    """
    parsed = urllib.parse.urlparse(str(url or ""))
    host = (parsed.netloc or "").lower()
    is_jd = "justdial.com" in host
    is_google = "google.com" in host
    if is_host_in_cooldown(host):
        return None

    start_idx = 0
    if impersonate_hint:
        for i, p in enumerate(HANDSHAKE_PROFILES):
            if p["imp"] == impersonate_hint:
                start_idx = i
                break

    attempts = 3 if not is_jd else 2
    proxies = {"http": proxy, "https": proxy} if proxy else None
    best_resp = None

    for attempt in range(attempts):
        prof = HANDSHAKE_PROFILES[(start_idx + attempt) % len(HANDSHAKE_PROFILES)]
        headers = build_synchronized_headers(url, prof, country=country, referer=referer)
        curl_status = 0
        if curl_requests is not None:
            try:
                sess = get_curl_session(prof["imp"])
                # Attempt 0: HTTP/2 Chrome TLS; final attempt on non-Google: try HTTP/1.1 ALPN downgrade
                kwargs = {"timeout": timeout, "headers": headers}
                if proxies:
                    kwargs["proxies"] = proxies
                if attempt == attempts - 1 and not is_google and CurlHttpVersion is not None:
                    kwargs["http_version"] = CurlHttpVersion.V1_1
                r = sess.get(url, **kwargs)
                curl_status = int(r.status_code)
                body = r.text or ""
                if curl_status == 200 and not (is_jd and len(body) < 500):
                    return {"status_code": curl_status, "text": body, "headers": dict(r.headers), "profile": prof["imp"]}
                if curl_status == 202 and len(body) > 20000:
                    return {"status_code": curl_status, "text": body, "headers": dict(r.headers), "profile": prof["imp"]}
                if curl_status == 403 and host and not is_jd and not is_google:
                    txt_l = body.lower()
                    if "just a moment" in txt_l or "challenge-platform" in txt_l or "cloudflare" in txt_l:
                        # Try primp before tripping cooldown
                        pass
                    else:
                        best_resp = {"status_code": curl_status, "text": body, "headers": dict(r.headers), "profile": prof["imp"]}
                else:
                    best_resp = {"status_code": curl_status, "text": body, "headers": dict(r.headers), "profile": prof["imp"]}
            except Exception:
                pass

        if primp is not None and not (is_jd and curl_status == 403) and not proxy:
            pc = get_primp_client(prof["primp_imp"], prof["primp_os"])
            if pc is not None:
                try:
                    r2 = pc.get(url, timeout=timeout, headers=headers)
                    body2 = r2.text or ""
                    st2 = int(r2.status_code)
                    if st2 == 200 and not (is_jd and len(body2) < 500):
                        return {"status_code": st2, "text": body2, "headers": dict(r2.headers), "profile": f"primp:{prof['primp_imp']}"}
                    if best_resp is None or (st2 < 400 and len(body2) > len(best_resp.get("text") or "")):
                        best_resp = {"status_code": st2, "text": body2, "headers": dict(r2.headers), "profile": f"primp:{prof['primp_imp']}"}
                except Exception:
                    pass

        if attempt < attempts - 1:
            time.sleep(0.06 * (attempt + 1) + random.uniform(0.01, 0.06))

    if best_resp and best_resp.get("status_code") == 403 and host and not is_jd and not is_google:
        txt_l = (best_resp.get("text") or "").lower()
        if "just a moment" in txt_l or "challenge-platform" in txt_l or "cloudflare" in txt_l or "access denied" in txt_l:
            trip_host_cooldown(host, seconds=360)
    return best_resp
