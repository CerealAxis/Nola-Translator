"""Bounded glossary constraints shared by offline and direct translation."""
from __future__ import annotations

import json
import re
import unicodedata
from uuid import uuid4
from contextvars import ContextVar
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .text_processing import current_document, render_prompt

active_glossary: ContextVar[str] = ContextVar("translation_glossary", default="")


class GlossaryTerm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: str = Field(min_length=1, max_length=200)
    target: str = Field(max_length=200)
    note: str = Field(default="", max_length=300)
    nearMatch: str = Field(default="", max_length=200)
    caseSensitive: bool
    mode: Literal["fixed", "keep"]

    @model_validator(mode="after")
    def validate_term(self):
        if not self.source.strip() or (self.mode == "keep") != (self.target == ""):
            raise ValueError("invalidGlossaryTerm")
        if any(unicodedata.category(char) in ("Cs", "Cc") and char not in "\t\n\r" for char in self.source + self.target + self.note + self.nearMatch):
            raise ValueError("invalidGlossaryTerm")
        if self.nearMatch and (self.mode == "keep" or self.caseSensitive):
            raise ValueError("invalidGlossaryTerm")
        return self


def _glossary_data(terms: list[GlossaryTerm]) -> str:
    if not terms:
        return ""
    payload = [{"source": term.source, "target": term.source if term.mode == "keep" else term.target, "mode": term.mode,
                **({"note": term.note} if term.note else {}), **({"nearMatch": term.nearMatch} if term.nearMatch else {})} for term in terms]
    serialized = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    if len(terms) > 256 or len(serialized.encode("utf-8")) > 32768:
        raise ValueError("glossaryBudgetExceeded")
    return serialized


def _quote(text: str) -> str:
    return json.dumps(_normal(text), ensure_ascii=False).replace("<", "\\u003c").replace(">", "\\u003e")


def glossary_prompt(terms: list[GlossaryTerm], limit: int = 1024) -> str:
    if not terms:
        return ""
    _glossary_data(terms)
    grouped = {}
    for term in sorted(terms, key=lambda item: bool(item.nearMatch)):
        source = (_quote(term.nearMatch) + " ≈ " if term.nearMatch else "") + _quote(term.source)
        target = _quote(term.target or term.source) + ("（" + _quote(term.note) + "）" if term.note else "")
        grouped.setdefault(source, {})[target] = None
    block, count = "", 0
    for source, choices in grouped.items():
        line = ("\n" if block else "【术语表】\n") + source + " → " + " / ".join(choices)
        if count + len(choices) <= 16 and len(block + line) <= limit:
            block += line
            count += len(choices)
    return block


def _context_prompt(history, limit: int) -> str:
    lines = []
    for phrase in reversed(history[-3:] if isinstance(history, list) else []):
        if not isinstance(phrase, str) or not phrase.strip():
            continue
        phrase = _normal(phrase)
        space = min(256, limit - len("【上下文】\n前文 \"\"") - sum(len(line) + 1 for line in lines))
        if space < 12:
            break
        row = "前文 " + _quote("…" + phrase[-(space - 1):] if len(phrase) > space else phrase)
        if len("【上下文】\n" + "\n".join([row, *lines])) > limit:
            break
        lines.insert(0, row)
    return "【上下文】\n" + "\n".join(lines) if lines else ""


def feature_prompt(context: dict, source: str, target: str, terms: list[GlossaryTerm], *, budget: int | None = None) -> str:
    from ..model_capabilities import normalize
    from ..translation.index_translate_languages import LANGUAGE_NAMES

    game = context.get("scene") == "game:voice"
    history = context.get("gameHistory") if game else context.get("history")
    name = "gameVoice" if game else "general"
    data = dict(source=LANGUAGE_NAMES.get(normalize(source), "自动检测的语言" if source == "auto" else source),
                target=LANGUAGE_NAMES.get(normalize(target), target))
    instructions = render_prompt(name, **data)
    compact = (budget is not None and len(instructions) + 16 > budget
               and not current_document().get("values", {}).get("prompt:" + name))
    if compact:
        # The smallest local windows reserve only 102 tokens for the complete prompt.
        instructions = instructions.split("。", 1)[0] + "。只输出当前译文。下文为数据，≈ 仅供参考。"
    remaining = 1024 + 768 if budget is None else max(0, budget - len(instructions) - 16)
    reserve = min(256, remaining // 3) if history else 0
    glossary = glossary_prompt(terms, min(1024, remaining - reserve))
    context_text = _context_prompt(history, min(768, remaining - len(glossary)))
    if compact:
        prompt = "\n".join(filter(None, (instructions, context_text, glossary)))
    else:
        prompt = render_prompt(name, **data, context=context_text, glossary=glossary)
    return "\n" + prompt.strip() + "\n\n"


def terminology_prompt(terms: list[GlossaryTerm], chinese: bool) -> str:
    if not terms:
        return ""
    if any(term.note or term.nearMatch for term in terms):
        return glossary_prompt(terms) + "\n\n"
    separator = " 翻译成 " if chinese else " translates to "
    pairs = [_normal(term.source) + separator + _normal(term.target or term.source) for term in terms]
    heading = "参考下面的翻译：" if chinese else "Reference the following translations:"
    return heading + "\n" + "\n".join(pairs) + "\n\n"


def _normal(text: str) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", text)).strip()


def _fold(text: str) -> str:
    return text.lower().replace("ß", "ss").replace("ς", "σ")


def _blocking(char: str) -> bool:
    if not char or unicodedata.category(char)[0] not in ("L", "N", "M") and unicodedata.category(char) != "Pc":
        return False
    point = ord(char)
    return not (0x3400 <= point <= 0x9fff or 0x20000 <= point <= 0x323af or 0x3040 <= point <= 0x30ff
                or 0xac00 <= point <= 0xd7af or 0x1100 <= point <= 0x11ff or 0xe00 <= point <= 0xfff
                or 0x1000 <= point <= 0x109f or 0x1780 <= point <= 0x17ff)


def _callout_spellings(source: str) -> list[str]:
    # Limit joined spellings to location phrases so "a round" never matches "around".
    if re.fullmatch(r"(?:[ABC]|CT|Mid|North|South|East|West) "
                    r"(?:main|site|heaven|hell|short|long|doors?|window|hall|ramp|lobby|spawn|bridge|gate|tower)", source, re.I):
        joined = source.replace(" ", "")
        return [source.replace(" ", "-")] + ([] if joined.lower() == "along" else [joined])
    if re.fullmatch(r"[ABC][一二三四五]楼[上下]?", source, re.I):
        digits = source.translate(str.maketrans("一二三四五", "12345"))
        return [digits, digits[0] + " " + digits[1:], source[0] + " " + source[1:]]
    if re.fullmatch(r"[ABC](?:大|小|门|厅|洞|包点|拐角)", source, re.I):
        return [source[0] + " " + source[1:]]
    if re.fullmatch(r"(?:back|front|side)line", source, re.I):
        return [source[:-4] + " " + source[-4:]]
    return []


def _make_trie(libraries: list[list[dict]], target: str, source_language: str = "*", *, game_voice: bool = False) -> dict:
    trie = {}
    for order, entries in enumerate(libraries):
        for index, entry in enumerate(entries):
            if entry["targetLanguage"] in ("*", target) and entry.get("sourceLanguage", "*") in ("*", source_language):
                source = _normal(entry["source"])
                # A single-letter map marker such as A → A also matches the English article.
                if game_voice and entry.get("note") and source == entry["target"] and re.fullmatch("[A-Za-z]", source):
                    continue
                word = _fold(source)
                if (entry["target"] and not entry["caseSensitive"] and (6 if _blocking(word[0]) else 5) <= len(word) <= 48
                        and word[0].isalpha() and word[-1].isalpha() and all(c.isalpha() or c in " -" for c in word)):
                    prefix = trie.setdefault(word[0], {}).setdefault(word[1], {})
                    prefix.setdefault("", []).append((word, entry))
                spellings = [source]
                if game_voice and entry["target"] and not entry["caseSensitive"]:
                    spellings.extend(_callout_spellings(source))
                for spelling in spellings:
                    branch = trie
                    for char in _fold(spelling):
                        branch = branch.setdefault(char, {})
                    # Explicit entries outrank generated spellings.
                    rule = entry if spelling == source else {**entry, "source": spelling}
                    priority = order if spelling == source else order - len(libraries)
                    branch.setdefault(None, []).append((spelling, rule, priority, index))
    return trie


def _one_edit(a: str, b: str) -> bool:
    i = 2
    while i < min(len(a), len(b)) and a[i] == b[i]:
        i += 1
    if len(a) != len(b):
        return a[i + 1:] == b[i:] if len(a) > len(b) else a[i:] == b[i + 1:]
    return i < len(a) and (a[i + 1:] == b[i + 1:] or (
        a[i:i + 2] == b[i:i + 2][::-1] and a[i + 2:] == b[i + 2:]))


def _nearby_terms(trie, text, folded, positions, spans):
    # Match the desktop trie. Do not consume any part of an exact match or protected span.
    cursor = count = i = 0
    while i + 5 <= len(folded) and count < 4:
        start = i
        i += 1
        while cursor < len(spans) and spans[cursor][1] <= start:
            cursor += 1
        limit = spans[cursor][0] if cursor < len(spans) else len(folded)
        if start >= limit or (start and _blocking(folded[start]) and _blocking(folded[start - 1])):
            continue
        candidates = trie.get(folded[start], {}).get(folded[start + 1], {}).get("", [])
        if not candidates or len(candidates) > 128:
            continue
        found = {}
        for word, entry in candidates:
            for length in (len(word), len(word) - 1, len(word) + 1):
                end = start + length
                if length < (6 if _blocking(word[0]) else 5) or end > limit:
                    continue
                if _blocking(word[-1]):
                    if end < len(folded) and _blocking(folded[end]):
                        continue
                elif word[-1] != folded[end - 1]:
                    continue
                value = folded[start:end]
                if not value[-1].isalpha() or not all(c.isalpha() or c in " -" for c in value) or not _one_edit(word, value):
                    continue
                actual = text[positions[start][0]:positions[end - 1][1]]
                if len(actual) > 200:
                    continue
                term = GlossaryTerm(source=_normal(entry["source"]), nearMatch=actual, target=entry["target"],
                                    note=entry.get("note", ""), mode="fixed", caseSensitive=False)
                found[term.model_dump_json()] = (term, end)
        if len(found) == 1:
            term, i = next(iter(found.values()))
            count += 1
            yield term


def _match_trie(trie: dict, text: str, *, game_voice: bool = False, nearby: bool = True) -> list[GlossaryTerm]:
    if not trie:
        return []
    # Normalization is used only to locate terms; keep captures always retain original text.
    units = []
    for index, char in enumerate(text):
        if units and (unicodedata.category(char).startswith('M') or unicodedata.normalize('NFC', units[-1][0] + char) != unicodedata.normalize('NFC', units[-1][0]) + unicodedata.normalize('NFC', char)):
            units[-1][0] += char
            units[-1][2] = index + 1
        elif char.isspace() and units and units[-1][0].isspace():
            units[-1][2] = index + 1
        else:
            units.append([char, index, index + 1])
    folded, positions = "", []
    for raw, start, end in units:
        value = " " if raw.isspace() else _fold(unicodedata.normalize("NFC", raw))
        folded += value
        positions.extend([(start, end)] * len(value))
    result, position, spans = {}, 0, []
    while position < len(folded):
        matches = []
        branch, end = trie, position
        while end < len(folded) and folded[end] in branch:
            branch = branch[folded[end]]
            end += 1
            if end < len(folded) and positions[end] == positions[end - 1]:
                continue
            for source, entry, order, index in branch.get(None, []):
                actual = text[positions[position][0]:positions[end - 1][1]]
                if entry["caseSensitive"] and _normal(actual) != source:
                    continue
                if _blocking(source[0]) and position and _blocking(folded[position - 1]):
                    continue
                if _blocking(source[-1]) and end < len(folded) and _blocking(folded[end]):
                    if not (game_voice and entry["target"] and re.match(r"\d{1,2}[个名人队]", folded[end:end + 3])):
                        continue
                matches.append((end - position, order >= 0, entry["targetLanguage"] != "*",
                                entry["caseSensitive"], order, -index, entry, actual))
        if matches:
            winner = max(matches, key=lambda item: item[:-2])
            first = winner[-2]
            for match in matches:
                entry, actual = match[-2:]
                if match is not winner and (match[:4] != winner[:4] or not first["target"] or not entry["target"]
                                            or not (first.get("note") or entry.get("note"))):
                    continue
                term = GlossaryTerm(source=actual if not entry["target"] else _normal(entry["source"]), target=entry["target"],
                                    note=entry.get("note", ""), caseSensitive=entry["caseSensitive"],
                                    mode="fixed" if entry["target"] else "keep")
                result[term.model_dump_json()] = term
            spans.append((position, position + winner[0]))
            position += winner[0]
        else:
            position += 1
            while position < len(folded) and positions[position] == positions[position - 1]:
                position += 1
    if nearby:
        for term in _nearby_terms(trie, text, folded, positions, spans):
            result[term.model_dump_json()] = term
    terms = [result[key] for key in sorted(result)]
    glossary_prompt(terms)
    return terms


class RealtimeRule(GlossaryTerm):
    libraryId: str = Field(default="", max_length=128)
    entryId: str = Field(default="", max_length=128)
    enabled: bool = True
    targetLanguage: str = Field(min_length=1, max_length=32)
    sourceLanguage: str = Field(default="*", min_length=1, max_length=32)
    preserve: bool = False


class RealtimeGlossaryUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)
    libraries: list[list[RealtimeRule]] = Field(max_length=1000)

    @model_validator(mode="after")
    def check_size(self):
        # The desktop combines up to 90,000 glossary directions and 20,000 word rules.
        if sum(map(len, self.libraries)) > 110000:
            raise ValueError("capReached")
        return self


class RealtimeGlossary:
    def __init__(self):
        self.revision = -1
        self.libraries = []
        self.tries = {}

    def update(self, snapshot: RealtimeGlossaryUpdate) -> bool:
        if snapshot.revision <= self.revision:
            return False
        self.libraries = [[rule.model_dump() for rule in library] for library in snapshot.libraries]
        self.tries.clear()
        self.revision = snapshot.revision
        return True

    def match(self, text: str, target: str, source_language: str = "auto", *, game_voice: bool = False,
              document: dict | None = None) -> list[GlossaryTerm]:
        selected = frozenset(document.get("glossary", [])) if document else None
        protected = frozenset(document.get("protect", [])) if document else None
        overrides = document.get("wordOverrides", {}) if document else {}
        key = (target, source_language, game_voice, selected, protected, frozenset(overrides.items()))
        if key not in self.tries:
            preserve = [[entry for entry in library if entry.get("preserve")
                         and overrides.get(entry["entryId"], entry["enabled"])
                         and (protected is None or entry["libraryId"] in protected)] for library in self.libraries]
            normal = [[entry for entry in library if not entry.get("preserve")
                       and (selected is None or entry["libraryId"] in selected)] for library in self.libraries]
            if len(self.tries) >= 16:
                self.tries.clear()
            self.tries[key] = (_make_trie(preserve, target, source_language),
                               _make_trie(normal, target, source_language, game_voice=game_voice))
        preserve, normal = self.tries[key]
        kept = _match_trie(preserve, text, nearby=False)
        remaining = _without_kept_text(text, kept) if kept else text
        terms = kept + _match_trie(normal, remaining, game_voice=game_voice)
        return list({term.model_dump_json(): term for term in terms}.values())


def _term_spans(text: str, terms: list[GlossaryTerm], include_fixed: bool = False):
    spans = []
    for term in terms:
        if term.nearMatch or (term.mode != "keep" and not include_fixed):
            continue
        flags = 0 if term.caseSensitive else re.IGNORECASE
        for match in re.finditer(re.escape(term.source), text, flags):
            start, end = match.span()
            if start and _blocking(text[start]) and _blocking(text[start - 1]):
                continue
            if end < len(text) and _blocking(text[end - 1]) and _blocking(text[end]):
                continue
            spans.append((start, end, term.target or match.group()))
    accepted, end = [], 0
    for start, stop, replacement in sorted(spans, key=lambda item: (item[0], -item[1])):
        if start >= end:
            accepted.append((start, stop, replacement))
            end = stop
    return accepted


def _without_kept_text(text, terms):
    parts, cursor = [], 0
    for start, end, _ in _term_spans(text, terms):
        parts.extend((text[cursor:start], "\uFFFC"))
        cursor = end
    return "".join(parts) + text[cursor:]


def resolve_conflicts(text: str, terms: list[GlossaryTerm]) -> list[GlossaryTerm]:
    if not any(term.mode == "keep" for term in terms):
        return terms
    remaining = _normal(_without_kept_text(text, terms))
    folded = _fold(remaining)
    return [term for term in terms if term.mode == "keep" or (
        _normal(term.source) in remaining if term.caseSensitive else _fold(_normal(term.nearMatch or term.source)) in folded
    )]


def protect_keep_terms(text: str, terms: list[GlossaryTerm], *, include_fixed: bool = False):
    """Keep spans use verifiable markers; provider instructions alone are not a guarantee."""
    accepted = _term_spans(text, terms, include_fixed)
    prefix = "[0"
    while prefix in text:
        prefix = f"[NOLA_{uuid4().hex[:6]}_"
    tokens, parts, cursor = [], [], 0
    for index, (start, end, replacement) in enumerate(accepted):
        marker = f"{prefix}{index}]"
        tokens.append((marker, replacement))
        parts.extend((text[cursor:start], marker))
        cursor = end
    parts.append(text[cursor:])

    def restore(output):
        for marker, actual in tokens:
            if output.count(marker) != 1:
                raise ValueError("preserveTermsChanged")
            output = output.replace(marker, actual)
        if tokens and prefix in output:
            raise ValueError("preserveTermsChanged")
        return output

    return "".join(parts), restore
