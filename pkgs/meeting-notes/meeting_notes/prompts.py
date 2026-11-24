import math
import re
from collections import Counter
from datetime import timedelta
from functools import lru_cache
from pathlib import Path

from . import asr, contracts, screen

WINDOW_BEFORE = 15
WINDOW_AFTER = 45
MAX_TERMS = 12
GLOSSARY_MAX_CHARS = 380
MAX_TOKENS = 224
CHARS_PER_TOKEN = 2.5
MIN_LENGTH = 4
MIN_LETTER_SHARE = 0.5
COMMON_WORDS = Path(__file__).parent / "data" / "common-words.txt"
LABEL = {"fr": "Écran : ", "en": "Screen: "}
_REPEAT_RE = re.compile(r"(.)\1\1")


@lru_cache(maxsize=1)
def common_words(path=COMMON_WORDS):
    return frozenset(line.strip().casefold() for line in Path(path).read_text(encoding="utf-8").splitlines() if line.strip())


def _strip(token):
    start, end = 0, len(token)
    while start < end and not token[start].isalnum():
        start += 1
    while end > start and not token[end - 1].isalnum():
        end -= 1
    return token[start:end]


def is_rare(term, known=frozenset()):
    if len(term) < MIN_LENGTH:
        return False
    if not any(ch.isupper() or ch.isdigit() for ch in term):
        return False
    if sum(ch.isalpha() for ch in term) / len(term) < MIN_LETTER_SHARE:
        return False
    if _REPEAT_RE.search(term.casefold()):
        return False
    folded = term.casefold()
    return folded not in common_words() and folded not in known


def known_terms(cfg):
    known = set()
    for term in asr.glossary_terms(cfg.glossary):
        known.add(term.casefold())
        known.update(_strip(word).casefold() for word in term.split())
    for name in (cfg.owner, cfg.company):
        known.update(_strip(word).casefold() for word in (name or "").split())
    known.discard("")
    return frozenset(known)


def rare_terms(texts, known=frozenset(), limit=MAX_TERMS):
    counts = Counter()
    forms = {}
    order = {}
    for text in texts:
        for raw in (text or "").split():
            term = _strip(raw)
            if not is_rare(term, known):
                continue
            folded = term.casefold()
            counts[folded] += 1
            forms.setdefault(folded, Counter())[term] += 1
            order.setdefault(folded, len(order))
    ranked = sorted(counts, key=lambda folded: (-counts[folded], order[folded]))
    return [forms[folded].most_common(1)[0][0] for folded in ranked[:limit]]


def window_texts(cfg, mid, t0):
    directory = cfg.screens_dir(mid)
    if not directory.is_dir():
        return []
    low, high = t0 - timedelta(seconds=WINDOW_BEFORE), t0 + timedelta(seconds=WINDOW_AFTER)
    texts = []
    for moment, capture in screen.captures(directory):
        if not low <= moment <= high:
            continue
        try:
            texts.append(contracts.ocr_witness(capture).read_text(encoding="utf-8"))
        except OSError:
            continue
    return texts


def tokens(text):
    return math.ceil(len(text) / CHARS_PER_TOKEN)


def _join(base, label, terms):
    tail = f"{label}{', '.join(terms)}."
    return f"{base} {tail}" if base else tail


def _fits(text):
    return len(text) <= asr.PROMPT_MAX_CHARS and tokens(text) < MAX_TOKENS


def prompt_for(cfg, mid, t0):
    full = asr.asr_prompt(cfg)
    terms = rare_terms(window_texts(cfg, mid, t0), known_terms(cfg))
    if not terms:
        return full
    base = asr.asr_prompt(cfg, GLOSSARY_MAX_CHARS)
    label = LABEL.get(cfg.language, LABEL["en"])
    kept = []
    for term in terms:
        if not _fits(_join(base, label, [*kept, term])):
            break
        kept.append(term)
    return _join(base, label, kept) if kept else full


def chunk_prompt(cfg, base, mid=None):
    if not cfg.screen_terms or mid is None:
        return base

    def prompt(path, t0, side):
        return prompt_for(cfg, mid, t0) if t0 is not None else base

    return prompt
