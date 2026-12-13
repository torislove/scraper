"""
local-engine/phone_utils.py
Phone clean-up, classification and virtual-number detection for Indian leads.

Zero dependencies. No network. Pure functions, so tests run in milliseconds.

One rule: never invent a number. A masked number ("+919*****9") stays masked.
A virtual call-tracking line stays virtual. We only keep digits that a real
source published.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Iterable, List, Optional

MOBILE_RE = re.compile(r"^[6-9]\d{9}$")
WA_LINK = "https://wa.me/91{}"

# Numbers that appear in scraped pages but are never a reachable doctor.
BLACKLIST = {
    "7326059369", "6393138454", "9938012595", "9967462575",
    "8124222266", "8888888888", "9999999999", "1141444444",
    "9925252525", "1800200000", "1800102030",
}

# Known call-tracking / IVR exchange heads (Practo, JustDial style). A number
# that starts with one of these is a switchboard that forwards the call; it is
# not the clinic's own line.
VIRTUAL_PREFIXES = (
    "114084",   # Practo Agra call pool
    "114116",
    "731716",   # Practo 0731 pool
    "731160",
    "731161",
    "7947", "7942", "7949",  # JustDial Ahmedabad VN range
    "8460", "8128", "8047",
)

TOLL_FREE_PREFIXES = ("1800", "1860", "1600", "180")

EXT_RE = re.compile(r"(?:\bext\.?|\bextension|\bx|#|,)\s*(\d{1,6})\s*$", re.I)
MASKED_RE = re.compile(r"\*{2,}|[xX]{4,}")
IN_TEXT_RE = re.compile(
    r"(?:\+?91[\s\-]?)?(?:0)?[6-9]\d{4}[\s\-]?\d{5}"      # mobile, any spacing
    r"|(?:\+?91[\s\-]?)?0(?:1[1-9]|2\d|3\d|4\d|5\d|7[1-9]|8\d)[\s\-]?\d{6,8}"  # STD
    r"|(?:1800|1860)[\s\-]?\d{3,4}[\s\-]?\d{3,4}"          # toll free
)
TEL_RE = re.compile(r"tel:\s*([+0-9][0-9\s\-()]{7,20})", re.I)
WA_RE = re.compile(
    r"(?:wa\.me/|api\.whatsapp\.com/send\?[^\"'\s]*?phone=|whatsapp://send\?phone=)(\+?\d{10,15})",
    re.I,
)
MAIL_RE = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,12}")


@dataclass
class Phone:
    """One parsed phone string."""

    raw: str
    national: str = ""          # 10-digit Indian national number, digits only
    e164: str = ""              # +91XXXXXXXXXX for mobiles
    kind: str = "invalid"       # mobile | landline | tollfree | masked | invalid
    extension: str = ""
    virtual: bool = False
    sources: set = field(default_factory=set)

    @property
    def is_mobile(self) -> bool:
        return self.kind == "mobile" and bool(MOBILE_RE.match(self.national))

    @property
    def whatsapp(self) -> str:
        return WA_LINK.format(self.national) if self.is_mobile else ""

    def as_dict(self) -> dict:
        return {
            "raw": self.raw,
            "national": self.national,
            "e164": self.e164,
            "kind": self.kind,
            "extension": self.extension,
            "virtual": self.virtual,
            "whatsapp": self.whatsapp,
        }


def digits(value) -> str:
    """All digits in a value, no spaces or symbols."""
    return re.sub(r"\D", "", str(value or ""))


def national10(value) -> str:
    """Last 10 digits, or '' when the value has fewer."""
    d = digits(value)
    return d[-10:] if len(d) >= 10 else ""


def _strip_country(d: str) -> str:
    if d.startswith("0091"):
        return d[4:]
    if d.startswith("91") and len(d) >= 12:
        return d[2:]
    if d.startswith("0") and len(d) >= 11:
        return d[1:]
    return d


def is_virtual(national: str, extension: str = "") -> bool:
    """Call-tracking or IVR line?"""
    n = national10(national)
    if not n:
        return False
    if extension:
        return True
    return any(n.startswith(p) for p in VIRTUAL_PREFIXES)


def normalize(raw) -> Phone:
    """
    Parse one phone string into a Phone.

    Handles "+91 98765-43210", "09876543210", "tel:09876543210", an extension
    suffix, toll-free lines and masked numbers.
    """
    text = str(raw or "").strip()
    if not text:
        return Phone(raw=text)

    phone = Phone(raw=text)
    if MASKED_RE.search(text):
        phone.kind = "masked"
        phone.virtual = True
        return phone

    ext = ""
    m = EXT_RE.search(text)
    if m:
        ext = m.group(1)
        text = text[: m.start()].strip()
    text = re.sub(r"^(?:tel|call|phone|mob|mobile)\s*:\s*", "", text, flags=re.I)
    phone.extension = ext

    d = _strip_country(digits(text))
    if not d:
        return phone

    if d.startswith(TOLL_FREE_PREFIXES) and len(d) >= 10:
        phone.kind = "tollfree"
        phone.national = national10(d)
        phone.virtual = True
        return phone

    if MOBILE_RE.match(d) and d not in BLACKLIST:
        phone.kind = "mobile"
        phone.national = d
        phone.e164 = f"+91{d}"
        phone.virtual = is_virtual(d, ext)
        return phone

    if 7 <= len(d) <= 12:
        phone.kind = "landline"
        phone.national = national10(d)
        phone.virtual = True
        return phone

    return phone


def normalize_to_key(raw) -> str:
    """
    Stable key for a phone string, so every format of one number maps to the
    same string: '+91 98765-43210', '09876543210' and 'wa.me/919876543210'
    all give '9876543210'. Empty when there is no usable number.
    """
    text = str(raw or "")
    m = WA_RE.search(text)
    if m:
        text = m.group(1)
    info = normalize(text)
    return info.national if info.national else ""


def normalize_all(items: Iterable) -> List[Phone]:
    """Normalize many strings, drop duplicates and invalid entries."""
    out, seen = [], set()
    for item in items or []:
        phone = normalize(item)
        key = f"{phone.national}|{phone.kind}"
        if phone.kind == "invalid" or key in seen:
            continue
        seen.add(key)
        out.append(phone)
    return out


def mobile_numbers(items: Iterable) -> List[str]:
    """Only the real 10-digit mobiles, unique, in input order."""
    out, seen = [], set()
    for phone in normalize_all(items):
        if phone.is_mobile and not phone.virtual and phone.national not in seen:
            seen.add(phone.national)
            out.append(phone.national)
    return out


def whatsapp_link(raw) -> str:
    """wa.me link for a mobile, else ''."""
    info = normalize(raw)
    return info.whatsapp


def extract_from_text(text, with_emails: bool = False):
    """
    Pull every phone, WhatsApp link and email out of a page or snippet.

    Returns a dict: phones (Phone list), tel (raw tel: values),
    whatsapp (national numbers), emails (lowercase list).
    """
    blob = str(text or "")
    if not blob:
        return {"phones": [], "tel": [], "whatsapp": [], "emails": []}

    tel_values = [t.strip() for t in TEL_RE.findall(blob)]
    wa_numbers = []
    for raw in WA_RE.findall(blob):
        key = normalize(raw).national
        if key:
            wa_numbers.append(key)

    candidates = list(tel_values)
    candidates.extend(IN_TEXT_RE.findall(blob))
    phones = [p for p in normalize_all(candidates) if p.kind != "invalid"]

    emails = []
    if with_emails:
        for mail in MAIL_RE.findall(blob):
            low = mail.lower()
            if not re.search(r"\.(png|jpg|jpeg|gif|webp|svg|css|js)$", low):
                emails.append(low)

    return {
        "phones": phones,
        "tel": tel_values,
        "whatsapp": list(dict.fromkeys(wa_numbers)),
        "emails": list(dict.fromkeys(emails)),
    }
