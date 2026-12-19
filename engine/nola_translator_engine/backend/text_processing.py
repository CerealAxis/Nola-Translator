"""Desktop text processing, shared by preview, direct and realtime translation."""

import asyncio
import itertools
import json
import os
import re
import subprocess
import sys
import unicodedata
from functools import cache, lru_cache
from pathlib import Path

LOCAL_RULES = "local-rules"
INPUT_STAGES = ("replace-before", "python-optimize", "skip-punctuation")
OUTPUT_STAGES = ("replace-after", "python-optimize", "arabic")
MAX_TEXT = 64_000
MAX_CONFIG = 8 * 1024 * 1024
_realtime_issues = {}


def report_realtime(document, issues):
    for issue in issues:
        key = (document.get("revision", 0), issue["feature"], issue["reason"])
        if len(_realtime_issues) < 64:
            _realtime_issues[key] = issue


def take_realtime_issues():
    issues = list(_realtime_issues.values())
    _realtime_issues.clear()
    return issues


@lru_cache(maxsize=2)
def _read_document(path, _mtime, _size):
    document = json.loads(Path(path).read_bytes())
    if not isinstance(document, dict) or not isinstance(document.get("values"), dict):
        return {}
    return document


def current_document():
    path = os.environ.get("NOLA_TEXT_PROCESSING_PATH")
    try:
        if path:
            info = os.stat(path)
            if info.st_size <= MAX_CONFIG:
                return _read_document(path, info.st_mtime_ns, info.st_size)
    except (OSError, ValueError):
        pass
    return {}


@cache
def _prompt_defaults():
    return json.loads(Path(__file__).with_name("translation-prompts.json").read_text(encoding="utf-8"))


_PLACEHOLDER = re.compile(r"{{(\w+)}}")


def render_prompt(name: str, **data: str) -> str:
    default = _prompt_defaults()[name]
    template = current_document().get("values", {}).get("prompt:" + name)
    if isinstance(template, str) and len(template) <= 3000:
        allowed = set(_PLACEHOLDER.findall(default))
        remaining = _PLACEHOLDER.sub("", template)
        if (not set(_PLACEHOLDER.findall(template)) <= allowed or "{{" in remaining or "}}" in remaining
                or not template.rstrip().endswith("{{text}}") or template.count("{{text}}") != 1
                or template.count("{{glossary}}") != 1 or "{{target}}" not in template):
            template = default
    else:
        template = default
    # Protocols with a separate user message append the source after the system prompt.
    template = re.sub(r"^{{(context|glossary)}}\r?\n", lambda m: m[0] if data.get(m[1]) else "", template, flags=re.M)
    return _PLACEHOLDER.sub(lambda match: data.get(match[1], ""), template)


def supports_optimization(model):
    return not re.match(r"^(?:cloud:|resource:)?(?:google|microsoft|mymemory|recognition|nllb|opus|m2m100|marian|madlad|wmt21|crisp)(?:[-_]|$)", model, re.I)


def _scene_rules(values, scene):
    rules = values.get(f"sceneRules:{scene}")
    return rules if isinstance(rules, dict) and rules.get("enabled") is True else {}


def scene_hotwords(scene):
    values = current_document().get("values", {})
    selected = set(_scene_rules(values, "tool-asr" if scene == "tool" else scene).get("hotwords", []))
    return list(dict.fromkeys(word for library in values.get("hotwordLibraries", [])
                              if library.get("id") in selected for word in library.get("words", [])))


def scene_document(scene, model):
    if not scene:
        return {}
    document = current_document()
    values = document.get("values", {})
    rules = _scene_rules(values, scene)
    optimize = supports_optimization(model)
    enabled = {key: True for key in rules.get("features", []) if key == "python-pre" or optimize}
    ids = set(rules.get("regex", []))
    local = [{**rule, "enabled": True} for rule in values.get("localRules", _presets().values())
             if rule.get("mode") == "regex" and rule.get("id") in ids]
    enabled[LOCAL_RULES] = bool(local)
    return {**document, "values": {**values, "enabled": enabled, "localRules": local},
            "glossary": rules.get("glossary", []) if optimize else [],
            "wordOverrides": rules.get("wordOverrides", {}),
            "protect": rules.get("protect", []) if optimize else []}


def has_input_filters(document, source, target):
    return bool(_features(document, "input", "text", source, target))


def _unescape(text):
    return re.sub(r"\\([nrt\\])", lambda m: {"n": "\n", "r": "\r", "t": "\t", "\\": "\\"}[m[1]], text)


def _expand(match, template, *, local=False):
    def replace(token):
        key = token["dollar"]
        if key is None:
            group = token["name"] or token["python"]
            if group == "\\":
                return "\\"
            return match[group if not group.isdigit() else int(group)] or ""
        if key == "$":
            return "$"
        if key == "&":
            return match[0]
        if key == chr(96):
            return match.string[:match.start()]
        if key == "'":
            return match.string[match.end():]
        try:
            return match[int(key) if key.isdigit() else key[1:-1]] or ""
        except IndexError:
            if len(key) == 2 and key.isdigit() and 0 < int(key[0]) <= match.re.groups:
                return (match[int(key[0])] or "") + key[1]
            return token[0]
    tokens = r"\$(?P<dollar>[$&'\x60]|[1-9][0-9]?|<\w+>)"
    if not local:
        tokens += r"|\\(?:g<(?P<name>\w+)>|(?P<python>[1-9][0-9]?|\\))"
    # A single replacement can reference the whole input many times.
    parts, end, length = [], 0, 0
    for token in re.finditer(tokens, template):
        value = replace(token)
        length += token.start() - end + len(value)
        if length > MAX_TEXT:
            raise RuntimeError("text too long")
        parts.extend((template[end:token.start()], value))
        end = token.end()
    return "".join(parts) + template[end:]


def _replace(text, rule):
    pattern, replacement = rule["pattern"], rule["replacement"]
    if not pattern:
        return text
    flags = "" if rule["caseSensitive"] else "i"
    inline = None if rule["regex"] else re.fullmatch(r"/(.*)/([gimsuvy]*)", pattern)
    regex = rule["regex"] or inline is not None
    if inline:
        pattern, flags = inline.groups()
    if rule["escape"]:
        pattern, replacement = _unescape(pattern), _unescape(replacement)
    if not regex:
        pattern = re.escape(pattern)
    if rule["wholeWord"] and not inline:
        pattern = rf"\b(?:{pattern})\b"
    if len(set(flags)) != len(flags) or "v" in flags:
        raise ValueError("regex flags")
    return _substitute(text, pattern, replacement, flags, regex=regex)


def _substitute(text, pattern, replacement, flags, *, regex=True, local=False, merge=False):
    pattern = re.sub(r"\(\?<([a-zA-Z_]\w*)>", r"(?P<\1>", pattern)
    pattern = re.sub(r"\\k<([a-zA-Z_]\w*)>", r"(?P=\1)", pattern)
    expression = re.compile(pattern, (re.I if "i" in flags else 0) | (re.M if "m" in flags else 0)
                            | (re.S if "s" in flags else 0) | (re.ASCII if local else 0))
    expand = regex and ("$" in replacement or (not local and "\\" in replacement))
    parts, end, output_length = [], 0, 0
    for match in expression.finditer(text):
        if "y" in flags and match.start() != end:
            break
        gap = text[end:match.start()]
        try:
            if merge:
                value = _punctuation(match[0])
            else:
                value = _expand(match, replacement, local=local) if expand else replacement
        except IndexError as error:
            raise ValueError("missing regex group") from error
        output_length += len(gap) + len(value)
        if output_length > MAX_TEXT:
            raise RuntimeError("text too long")
        parts.extend((gap, value))
        end = match.end()
        if local and "g" not in flags:
            break
    return "".join(parts) + text[end:]


@cache
def _presets():
    path = Path(__file__).with_name("local-rules.json")
    return {rule["id"]: rule for rule in json.loads(path.read_bytes())}


def _active_rules(values):
    rules = values.get("localRules")
    if rules is None:
        rules = _presets().values()
    return (rule for rule in rules
            if isinstance(rule, dict) and rule.get("mode") == "regex" and rule.get("enabled") is True)


def _unchanged_preset(rule):
    preset = _presets().get(rule.get("id"))
    return preset is not None and all(rule.get(key) == preset[key] for key in ("mode", "pattern", "flags", "replacement"))


def _punctuation(cluster):
    # Preserve ellipses and the first of each expressive mark in speaking order.
    marks, seen = [], set()
    winner, rank = "", 0
    for token in re.findall(r"\.{3}|…{1,2}|[^ \t]", cluster):
        if token in ("...", "…", "……"):
            marks.append(token)
        elif token in "?!？！":
            kind = token in "?？"
            if kind not in seen:
                seen.add(kind)
                marks.append(token)
        else:
            priority = 3 if token in ".．。" else 2 if token in ":：;；" else 1
            if priority >= rank:
                winner, rank = token, priority
    return "".join(marks) or winner


def _word(char):
    return char.isascii() and (char.isalnum() or char == "_")


def _blocked(text, rule):
    for raw in rule.get("blacklist", ()):
        term = raw.strip()
        if not term:
            continue
        left = r"(?<![A-Za-z0-9_])" if _word(term[0]) else ""
        right = r"(?![A-Za-z0-9_])" if _word(term[-1]) else ""
        if re.search(left + re.escape(term) + right, text, re.I):
            return True
    return False


def _local_rules(text, values, issues):
    active = list(_active_rules(values))
    if not active:
        return text
    for rule in active:
        if not rule.get("pattern") or _blocked(text, rule):
            continue
        flags = rule["flags"]
        try:
            if len(set(flags)) != len(flags) or set(flags) - set("gims"):
                raise ValueError("regex flags")
            merge = rule.get("id") == "dedupe-punct" and _unchanged_preset(rule)
            text = _substitute(text, rule["pattern"], rule["replacement"], flags, local=True, merge=merge)
        except (re.error, ValueError, OverflowError, RecursionError):
            issue = {"feature": LOCAL_RULES, "reason": "regex"}
            if issue not in issues:
                issues.append(issue)
        if len(text) > MAX_TEXT:
            raise ValueError("text too long")
    return text.strip()


@cache
def _arabic_forms():
    forms = {}
    for point in itertools.chain(range(0xFB50, 0xFE00), range(0xFE70, 0xFEFF)):
        tag, *parts = unicodedata.decomposition(chr(point)).split() or [""]
        if tag in ("<isolated>", "<initial>", "<medial>", "<final>") and len(parts) == 1:
            forms.setdefault(chr(int(parts[0], 16)), {})[tag[1:-1]] = chr(point)
    return forms


def _arabic(text):
    forms = _arabic_forms()
    letters = [index for index, char in enumerate(text) if not unicodedata.category(char).startswith("M")]
    result = list(text)
    for before, current, after in zip([None, *letters], letters, [*letters[1:], None]):
        choices = forms.get(text[current])
        if not choices:
            continue
        joins_before = before is not None and "final" in choices and "initial" in forms.get(text[before], {})
        joins_after = after is not None and "initial" in choices and "final" in forms.get(text[after], {})
        form = ("medial" if joins_after else "final") if joins_before else ("initial" if joins_after else "isolated")
        result[current] = choices.get(form, text[current])
    return "".join(result)


def _script(code, feature, phase, text, context):
    from contextlib import redirect_stdout

    scope = {"__name__": "__nola_text_processing__"}
    with open(os.devnull, "w") as output, redirect_stdout(output):
        exec(compile(code, f"<{feature}>", "exec"), scope)
        if feature == "python-pre":
            return scope["POSTSOLVE"](text), context
        processor = scope["Process"]()
        if phase == "input":
            text, context = processor.process_before(text)
            return text, {"value": context, "state": vars(processor) if hasattr(processor, "__dict__") else {}}
        if context is None:
            return text, context
        if hasattr(processor, "__dict__"):
            vars(processor).update(context["state"])
        return processor.process_after(text, context["value"]), None


def _features(document, phase, kind, source, target):
    values = document.get("values", {})
    enabled = values.get("enabled", {})
    local = []
    if phase in {"preview", "input"}:
        if enabled.get(LOCAL_RULES, phase == "preview"):
            local.append(LOCAL_RULES)
        if enabled.get("python-pre") and values.get("script:python-pre"):
            local.append("python-pre")
    if phase == "preview":
        return local
    if phase == "input":
        stages = ("skip-punctuation",) if kind == "embedded" else INPUT_STAGES
    else:
        stages = OUTPUT_STAGES
    return local + [name for name in stages if enabled.get(name)
                    and (name != "arabic" or (target or "").split("-")[0] == "ar")
                    and (name != "python-optimize" or values.get("script:python-optimize"))]


def _rules(values, feature):
    tables = values.get(f"tables:{feature}", [])
    return itertools.chain.from_iterable(table["rules"] for table in tables)


def _apply(document, phase, text, source=None, target=None, kind="text", context=None, *, isolate=False):
    issues = []
    result = {"text": text, "skip": False, "context": context, "issues": issues}
    values = document.get("values", {})
    for feature in _features(document, phase, kind, source, target):
        if not text:
            break
        before, prior_context = text, context
        try:
            if feature == LOCAL_RULES:
                text = _local_rules(text, values, issues)
            elif feature in {"replace-before", "replace-after"}:
                for rule in _rules(values, feature):
                    try:
                        text = _replace(text, rule)
                    except (ValueError, re.error):
                        issue = {"feature": feature, "reason": "regex"}
                        if issue not in issues:
                            issues.append(issue)
                    if len(text) > MAX_TEXT:
                        raise ValueError("text too long")
            elif feature in {"python-pre", "python-optimize"}:
                code = values.get(f"script:{feature}")
                if code and isolate:
                    text, context = _script(code, feature, phase, text, context)
                    # shortcut: Hooks exchange JSON state, use a per-request worker if scripts need live Python objects.
                    if len(json.dumps(context)) > MAX_TEXT:
                        raise ValueError("context too long")
            elif feature == "skip-punctuation":
                if all(char.isspace() or unicodedata.category(char).startswith("P") for char in text):
                    result["skip"] = True
                    break
            elif feature == "arabic":
                text = _arabic(text)
            if not isinstance(text, str) or len(text) > MAX_TEXT:
                raise ValueError("invalid result")
        except (Exception, SystemExit):
            text, context = before, prior_context
            issues.append({"feature": feature, "reason": "script" if feature.startswith("python") else "processing"})
    result.update(text=text, context=context, skip=result["skip"] or (phase != "output" and not text.strip()))
    return result


async def apply(document, phase, text, source=None, target=None, kind="text", context=None):
    if phase == "preview":
        kind = "preview"
    args = (document, phase, text, source, target, kind, context)
    features = _features(document, phase, kind, source, target)
    values = document.get("values", {})
    isolated = [name for name in features if name in {"python-pre", "python-optimize"}
                or (name == LOCAL_RULES and any(rule.get("pattern") and not _unchanged_preset(rule)
                                                for rule in _active_rules(values)))
                or (name.startswith("replace") and any(rule["pattern"] for rule in _rules(values, name)))]
    if not isolated:
        return _apply(*args)
    env = {key: os.environ[key] for key in ("SystemRoot", "WINDIR", "TEMP", "TMP", "PATH") if key in os.environ}
    process = None
    try:
        process = await asyncio.create_subprocess_exec(
            sys.executable, "-I", "-X", "utf8", str(Path(__file__).resolve()),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL, env=env,
            **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
        )
        output, _ = await asyncio.wait_for(process.communicate(json.dumps(args).encode()), 4)
        result = json.loads(output)
        if process.returncode == 0 and isinstance(result.get("text"), str):
            return result
    except (OSError, TimeoutError, ValueError, AttributeError):
        pass
    finally:
        if process is not None and process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
            await process.wait()
    safe = {**document, "values": {**document.get("values", {}), "enabled": {
        **document.get("values", {}).get("enabled", {}), **dict.fromkeys(isolated, False),
    }}}
    result = _apply(safe, phase, text, source, target, kind, context)
    result["issues"].append({"feature": ", ".join(isolated), "reason": "worker"})
    return result


if __name__ == "__main__":
    print(json.dumps(_apply(*json.load(sys.stdin), isolate=True)))
