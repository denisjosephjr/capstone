"""
similarity.py - IAS-DAS similarity engine (no third-party deps).

How it works (the "beyond plain text matching" part):
  1. Tokenize the source, dropping comments and whitespace.
  2. Normalize tokens: every identifier -> ID, every number -> NUM, every
     string -> STR. Keywords/operators stay. So renaming variables or
     changing constants does NOT hide a copy.
  3. Build k-grams of tokens, hash them, and keep a winnowed subset
     (the MOSS/JPlag-style fingerprint trick) so comparison is fast.
  4. Score = % of the submission's fingerprints found in other submissions.
     Per-source % and the matching line numbers feed the report page.
"""
import re
import hashlib
from dataclasses import dataclass

K = 5          # k-gram size in tokens
WINDOW = 4     # winnowing window

KEYWORDS = {
    "if", "else", "elif", "for", "while", "do", "return", "class", "def",
    "function", "import", "from", "public", "private", "protected", "static",
    "void", "int", "float", "double", "char", "long", "bool", "boolean",
    "string", "new", "try", "catch", "except", "finally", "throw", "throws",
    "switch", "case", "break", "continue", "in", "not", "and", "or", "is",
    "true", "false", "null", "none", "const", "let", "var", "struct", "enum",
    "include", "using", "namespace", "interface", "extends", "implements",
    "package", "this", "self", "super", "async", "await", "lambda", "with",
    "as", "yield", "print", "println", "main",
}

TOKEN_RE = re.compile(
    r"""
    (?P<str>"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')
  | (?P<num>\b\d[\d_]*\.?\d*\b)
  | (?P<id>[A-Za-z_][A-Za-z_0-9]*)
  | (?P<op>==|!=|<=|>=|&&|\|\||\+\+|--|->|::|\+=|-=|\*=|/=|[^\s\w])
    """,
    re.VERBOSE,
)

COMMENT_RE = re.compile(r"//[^\n]*|#[^\n]*|/\*.*?\*/", re.DOTALL)


def _blank_comments(code: str) -> str:
    """Replace comments with same-length whitespace so line numbers survive."""
    def blank(m):
        return re.sub(r"[^\n]", " ", m.group(0))
    return COMMENT_RE.sub(blank, code)


@dataclass
class Token:
    text: str
    line: int


def tokenize(code: str):
    code = _blank_comments(code.replace("\r\n", "\n"))
    # precompute line starts
    starts = [0]
    for m in re.finditer(r"\n", code):
        starts.append(m.end())
    import bisect

    out = []
    for m in TOKEN_RE.finditer(code):
        kind = m.lastgroup
        text = m.group(0)
        line = bisect.bisect_right(starts, m.start())  # 1-based
        if kind == "str":
            text = "STR"
        elif kind == "num":
            text = "NUM"
        elif kind == "id":
            text = text.lower() if text.lower() in KEYWORDS else "ID"
        out.append(Token(text, line))
    return out


def _hash(gram) -> int:
    h = hashlib.blake2b("\x1f".join(gram).encode(), digest_size=8).digest()
    return int.from_bytes(h, "big")


def fingerprints(code: str):
    """Return {hash: set(lines)} for the winnowed k-grams of `code`."""
    toks = tokenize(code)
    if len(toks) < K:
        return {}, 0
    hashes = []
    for i in range(len(toks) - K + 1):
        gram = [t.text for t in toks[i:i + K]]
        hashes.append((_hash(gram), toks[i].line, toks[i + K - 1].line))

    chosen = {}
    last = None
    for i in range(max(1, len(hashes) - WINDOW + 1)):
        window = hashes[i:i + WINDOW]
        pick = min(window, key=lambda h: (h[0], -h[1]))
        if pick is last:
            continue
        last = pick
        chosen.setdefault(pick[0], set()).update(range(pick[1], pick[2] + 1))
    return chosen, len(toks)


def compare(target_code: str, others, min_percent: float = 5.0):
    """
    target_code: the new submission's text.
    others: list of dicts {id, label, class_name, term, code}.
    Returns (overall_percent, sources) where sources is a list of
    {label, class_name, term, percent, lines, source_id}.
    """
    t_fp, t_tokens = fingerprints(target_code)
    if not t_fp:
        return 0.0, []

    covered = set()           # target fingerprints matched by anyone
    sources = []
    for o in others:
        o_fp, _ = fingerprints(o.get("code") or "")
        shared = set(t_fp) & set(o_fp)
        if not shared:
            continue
        percent = round(100.0 * len(shared) / len(t_fp), 1)
        if percent < min_percent:
            continue
        lines = sorted({ln for h in shared for ln in t_fp[h]})
        covered |= shared
        sources.append({
            "source_id": o["id"],
            "label": o["label"],
            "class_name": o.get("class_name", ""),
            "term": o.get("term", ""),
            "percent": percent,
            "lines": lines,
        })
    sources.sort(key=lambda s: -s["percent"])
    overall = round(100.0 * len(covered) / len(t_fp), 1)
    return overall, sources
