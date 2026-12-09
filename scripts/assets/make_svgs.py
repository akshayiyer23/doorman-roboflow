"""Generates the README's SVG assets in docs/assets/, in dark and light versions.

    python3 scripts/assets/make_svgs.py

GitHub shows README images through its image proxy, which doesn't load web
fonts, so text uses condensed/monospace system fonts that look close to the
old demo site (Anton, JetBrains Mono).
"""
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "docs" / "assets"

DISPLAY = "Anton, 'Oswald', Impact, 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif"
MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
SANS = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"

PALETTES = {
    "dark": {
        "bg": "#141414", "panel": "#1b1b1a", "line": "#e8dfcc33", "line2": "#e8dfcc1f",
        "text": "#e8dfcc", "muted": "#a59e8f", "taupe": "#5a554c", "accent": "#6e2a26", "accent_text": "#e8dfcc",
        "field": "#141414", "dot": "#e8dfcc40", "bar_soft": "#5a554c",
    },
    "light": {
        "bg": "#fbf8f1", "panel": "#ffffff", "line": "#14141426", "line2": "#14141414",
        "text": "#141414", "muted": "#5a554c", "taupe": "#8a8478", "accent": "#6e2a26", "accent_text": "#e8dfcc",
        "field": "#fbf8f1", "dot": "#14141433", "bar_soft": "#c9c1b2",
    },
}


def esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def text(x, y, s, size, fill, family=MONO, weight=400, anchor="start", spacing=0.0):
    ls = f' letter-spacing="{spacing}"' if spacing else ""
    return (f'<text x="{x}" y="{y}" font-family="{family}" font-size="{size}" font-weight="{weight}" '
            f'fill="{fill}" text-anchor="{anchor}"{ls}>{esc(s)}</text>')


def browser(x, y, w, h, p, title):
    """A minimal browser window: rounded frame, three dots, a title label."""
    return "\n".join([
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="{p["panel"]}" stroke="{p["line"]}"/>',
        f'<line x1="{x}" y1="{y + 30}" x2="{x + w}" y2="{y + 30}" stroke="{p["line2"]}"/>',
        *[f'<circle cx="{x + 16 + i * 12}" cy="{y + 15}" r="3.5" fill="{p["dot"]}"/>' for i in range(3)],
        text(x + w / 2, y + 19.5, title, 10, p["muted"], anchor="middle", spacing=1.6),
    ])


def arrow(x1, x2, y, p):
    return (f'<line x1="{x1}" y1="{y}" x2="{x2 - 8}" y2="{y}" stroke="{p["muted"]}" stroke-width="1.5"/>'
            f'<path d="M{x2 - 9},{y - 5} L{x2},{y} L{x2 - 9},{y + 5}" fill="none" stroke="{p["muted"]}" stroke-width="1.5"/>')


def hero(p):
    W, H = 1200, 440
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img" '
           f'aria-label="A visitor submits a form, Doorman enriches and scores the lead, and the result appears in place of the form">',
           f'<rect width="{W}" height="{H}" rx="14" fill="{p["bg"]}"/>']
    pw, ph, top = 330, 340, 70
    xs = [40, 435, 830]
    steps = ["1. VISITOR SUBMITS FORM", "2. DOORMAN ENRICHES + SCORES", "3. RESULT IN PLACE"]
    for x, s in zip(xs, steps):
        out.append(text(x + pw / 2, 46, s, 15, p["text"], family=DISPLAY, anchor="middle", spacing=0.8))
    # Panel 1: a demo form
    x, y = xs[0], top
    out.append(browser(x, y, pw, ph, p, "demo.example"))
    out.append(text(x + 24, y + 62, "TALK TO SALES", 19, p["text"], family=DISPLAY, spacing=0.3))
    fields = [("FULL NAME", "Dana Sample"), ("EMAIL", "dana@northline.example"), ("PHONE", "+1 555 0100"), ("MESSAGE", "Defects on railcar wheels")]
    fy = y + 88
    for label, value in fields:
        out.append(text(x + 24, fy, label, 8.5, p["muted"], spacing=1.4))
        out.append(f'<rect x="{x + 24}" y="{fy + 6}" width="{pw - 48}" height="26" fill="{p["field"]}" stroke="{p["line"]}"/>')
        out.append(text(x + 33, fy + 23.5, value, 11, p["text"], family=SANS))
        fy += 46
    out.append(f'<rect x="{x + 24}" y="{y + ph - 58}" width="{pw - 48}" height="34" fill="{p["accent"]}"/>')
    out.append(text(x + pw / 2, y + ph - 36.5, "BOOK A DEMO", 10, p["accent_text"], anchor="middle", spacing=2.2))
    # Panel 2: enrich, score, decide
    x = xs[1]
    out.append(browser(x, y, pw, ph, p, "doorman / api / submit"))
    rows = [("ENRICH", "Apollo · cached 90 days"), ("PERSON", "VP of Data"), ("COMPANY", "180 people · software · Series A")]
    ry = y + 64
    for label, value in rows:
        out.append(text(x + 24, ry, label, 8.5, p["muted"], spacing=1.4))
        out.append(text(x + 24, ry + 18, value, 12, p["text"], family=SANS))
        ry += 46
    out.append(text(x + 24, ry + 4, "SCORE vs icp.yaml", 8.5, p["muted"], spacing=1.4))
    bar_y = ry + 14
    out.append(f'<rect x="{x + 24}" y="{bar_y}" width="{pw - 48}" height="10" fill="{p["field"]}" stroke="{p["line"]}"/>')
    out.append(f'<rect x="{x + 24}" y="{bar_y}" width="{(pw - 48) * 0.92:.0f}" height="10" fill="{p["accent"]}"/>')
    out.append(text(x + pw - 24, bar_y - 6, "92 / 100", 11, p["text"], anchor="end"))
    py = bar_y + 44
    for i, (lbl, rng) in enumerate([("GREAT", "70+"), ("OKAY", "40-69"), ("BAD", "<40")]):
        cx = x + 24 + i * 96
        on = i == 0
        out.append(f'<rect x="{cx}" y="{py}" width="88" height="28" fill="{p["accent"] if on else "none"}" stroke="{p["accent"] if on else p["line"]}"/>')
        out.append(text(cx + 44, py + 18, f"{lbl} {rng}", 9.5, p["accent_text"] if on else p["muted"], anchor="middle", spacing=1.0))
    out.append(text(x + 24, y + ph - 22, "~1.2s median, submit to decision", 9, p["muted"], spacing=0.6))
    # Panel 3: the three possible results, great one highlighted
    x = xs[2]
    out.append(browser(x, y, pw, ph, p, "demo.example"))
    out.append(text(x + 24, y + 60, "GREAT → BOOKING CALENDAR", 9, p["text"], spacing=1.4))
    gx, gy = x + 24, y + 72
    out.append(f'<rect x="{gx}" y="{gy}" width="{pw - 48}" height="128" fill="{p["field"]}" stroke="{p["accent"]}"/>')
    out.append(text(gx + 12, gy + 22, "Pick a time · 30 min", 10.5, p["text"], family=SANS, weight=600))
    for r in range(3):
        for c in range(7):
            cx, cy = gx + 12 + c * 38, gy + 38 + r * 28
            filled = (r, c) in {(0, 2), (0, 3), (1, 1), (1, 4), (2, 2), (2, 3)}
            today = (r, c) == (0, 1)
            fill = p["text"] if today else (p["taupe"] if filled else "none")
            out.append(f'<rect x="{cx}" y="{cy}" width="30" height="20" rx="3" fill="{fill}" stroke="{p["line2"]}"/>')
    out.append(text(x + 24, y + 228, "OKAY → THANK-YOU + FOLLOW-UP DRAFTS", 9, p["muted"], spacing=1.2))
    out.append(f'<rect x="{x + 24}" y="{y + 238}" width="{pw - 48}" height="30" fill="none" stroke="{p["line"]}"/>')
    out.append(text(x + 36, y + 258, "Thanks, we've got it.", 11, p["muted"], family=SANS))
    out.append(text(x + 24, y + 292, "BAD → POLITE REDIRECT", 9, p["muted"], spacing=1.2))
    out.append(f'<rect x="{x + 24}" y="{y + 302}" width="{pw - 48}" height="26" fill="none" stroke="{p["line"]}"/>')
    out.append(text(x + 36, y + 319, "Start a free trial →", 11, p["muted"], family=SANS))
    # Arrows between panels
    out.append(arrow(xs[0] + pw + 14, xs[1] - 14, top + ph / 2, p))
    out.append(arrow(xs[1] + pw + 14, xs[2] - 14, top + ph / 2, p))
    out.append(text(W / 2, H - 14, "same page · no reload · the visitor never leaves", 10, p["muted"], anchor="middle", spacing=1.4))
    out.append("</svg>")
    return "\n".join(out)


def results(p):
    W, H = 720, 300
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img" '
           f'aria-label="Accuracy: baseline 73 percent, tuned 90 percent on the same leads, holdout 80 percent on new leads with rules frozen">',
           f'<rect width="{W}" height="{H}" rx="14" fill="{p["bg"]}"/>',
           text(32, 42, "ACCURACY VS. HAND LABELS", 15, p["text"], family=DISPLAY, spacing=0.8)]
    bars = [
        ("BASELINE", 73, "30 leads, first run, untouched", "soft"),
        ("TUNED", 90, "optimistic: same leads", "outline"),
        ("HOLDOUT", 80, "new leads, rules frozen", "accent"),
    ]
    left, right, y0 = 150, W - 80, 78
    span = right - left
    for i, (label, val, note, style) in enumerate(bars):
        y = y0 + i * 66
        out.append(text(32, y + 22, label, 11, p["text"] if style == "accent" else p["muted"], spacing=1.6, weight=700 if style == "accent" else 400))
        out.append(f'<rect x="{left}" y="{y + 4}" width="{span}" height="26" fill="{p["field"]}" stroke="{p["line2"]}"/>')
        w = span * val / 100
        if style == "accent":
            out.append(f'<rect x="{left}" y="{y + 4}" width="{w:.0f}" height="26" fill="{p["accent"]}"/>')
        elif style == "outline":
            out.append(f'<rect x="{left + 0.75}" y="{y + 4.75}" width="{w - 1.5:.0f}" height="24.5" fill="none" stroke="{p["muted"]}" stroke-width="1.5" stroke-dasharray="5 4"/>')
        else:
            out.append(f'<rect x="{left}" y="{y + 4}" width="{w:.0f}" height="26" fill="{p["bar_soft"]}"/>')
        out.append(text(left + w + 10, y + 23, f"{val}%", 16, p["text"], family=DISPLAY, spacing=0.4))
        out.append(text(left, y + 46, note, 10, p["text"] if style == "accent" else p["muted"], spacing=0.4))
    out.append(text(32, H - 18, "Holdout: 15 new leads, labeled from the ICP alone and run once with the rules frozen.", 10, p["muted"], spacing=0.2))
    out.append("</svg>")
    return "\n".join(out)


# Buttons and the badge look the same in both modes: a dark or oxblood fill
# with cream text reads on GitHub's light and dark backgrounds alike.
def button(label, primary, width):
    fill = "#6e2a26" if primary else "#141414"
    stroke = "#6e2a26" if primary else "#e8dfcc66"
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="40" viewBox="0 0 {width} 40" role="img" aria-label="{esc(label)}">'
            f'<rect x="0.5" y="0.5" width="{width - 1}" height="39" rx="3" fill="{fill}" stroke="{stroke}"/>'
            + text(width / 2, 25, label, 12, "#e8dfcc", anchor="middle", spacing=1.8, weight=600) + "</svg>")


def badge():
    label = "DOORMAN · INBOUND LEAD ROUTING FOR B2B DEMO FORMS"
    w = 470
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="28" viewBox="0 0 {w} 28" role="img" aria-label="Doorman: inbound lead routing for B2B demo forms">'
            f'<rect x="0.5" y="0.5" width="{w - 1}" height="27" rx="14" fill="#141414" stroke="#e8dfcc59"/>'
            f'<circle cx="18" cy="14" r="4" fill="#6e2a26" stroke="#e8dfcc" stroke-width="0.8"/>'
            + text(w / 2 + 8, 18, label, 10, "#e8dfcc", anchor="middle", spacing=1.6) + "</svg>")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for mode, p in PALETTES.items():
        (OUT / f"hero-{mode}.svg").write_text(hero(p))
        (OUT / f"results-{mode}.svg").write_text(results(p))
    (OUT / "btn-watch-demo.svg").write_text(button("▶  WATCH THE 2-MIN DEMO", False, 250))
    (OUT / "btn-live-demo.svg").write_text(button("TRY THE LIVE DEMO", True, 200))
    (OUT / "btn-book-call.svg").write_text(button("BOOK A CALL", True, 160))
    (OUT / "badge.svg").write_text(badge())
    for f in sorted(OUT.glob("*.svg")):
        print(f"{f.name}: {f.stat().st_size} bytes")


if __name__ == "__main__":
    main()
