"""A rough token count with no tokenizer. The running server counts with the loaded model; this is for the fill input limits, which the page
shows too (web/logic.js estimateTokens, the same numbers), and for tests that size prompts without a model."""
import math

_WIDE = ((0x1100, 0x11FF), (0x2E80, 0x9FFF), (0xA960, 0xA97F), (0xAC00, 0xD7FF), (0xF900, 0xFAFF), (0xFF00, 0xFFEF), (0x20000, 0x10FFFF))


def estimate(text: str) -> int:
    """A Latin letter costs a quarter of a token, a Chinese, Japanese or Korean character three quarters, anything else a half."""
    total = 0.0
    for ch in text:
        c = ord(ch)
        total += 0.25 if c < 0x250 else 0.75 if any(a <= c <= b for a, b in _WIDE) else 0.5
    return math.ceil(total)
