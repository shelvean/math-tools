#!/usr/bin/env python3
"""Give every page that still carries the old eleven-link nav the site's short
top bar (Home, Tools, Teaching, About, CV), styled by nav.css.

Run from the repository root:  python3 swap_nav.py
Safe to run again: a page that already has the bar is rewritten in place.
The site pages built on site.css have their own bar and are left alone, as are
pages that never had the site nav (the Week in Review pages, the timers)."""
import glob, os, re

ROOT = os.path.dirname(os.path.abspath(__file__))
LINKS = [("index.html", "Home"), ("catalog.html", "Tools"), ("teaching.html", "Teaching"),
         ("seatallocator.html", "Seat Stickers"), ("about.html", "About"), ("cv.html", "CV")]
BADGE = "seatallocator.html"   # shown as a filled pill: many faculty come straight for it
# Pages that are not tools, so "Tools" is not marked as the current section.
NOT_TOOLS = re.compile(r"^(preprint-.*|statesdata)\.html$")

START, END = "<!-- site-nav:start -->", "<!-- site-nav:end -->"
OLD_NAV = re.compile(r"<nav\b[^>]*>(?:(?!</nav>).)*?class=\"nav-list\".*?</nav>", re.S)
OLD_MENU = re.compile(r"<!-- nav-menu:start -->.*?<!-- nav-menu:end -->\n?", re.S)
MARKED = re.compile(re.escape(START) + r".*?" + re.escape(END), re.S)
CSS_LINK = re.compile(r'[ \t]*<link rel="stylesheet" href="(?:\.\./)?nav\.css">\n?')


def bar(prefix, here):
    def cls(href):
        names = (["badge"] if href == BADGE else []) + (["here"] if href == here else [])
        return ' class="%s"' % " ".join(names) if names else ""
    links = "".join('<a href="%s%s"%s>%s</a>' % (prefix, href, cls(href), text) for href, text in LINKS)
    return ('%s\n<div class="sitebar"><div class="sitebar-in">'
            '<a class="sitebar-mark" href="%sindex.html">Shelvean Kapita</a>'
            '<nav class="sitebar-nav" aria-label="Site">%s</nav></div></div>\n%s'
            % (START, prefix, links, END))


def swap(path):
    rel = os.path.relpath(path, ROOT)
    prefix = "../" * rel.count(os.sep)
    src = open(path, encoding="utf-8").read()
    if 'href="%ssite.css"' % prefix in src:
        return False
    name = os.path.basename(rel)
    here = None if NOT_TOOLS.match(name) else BADGE if name == BADGE else "catalog.html"
    new_bar = bar(prefix, here)
    if MARKED.search(src):
        out = MARKED.sub(lambda m: new_bar, src, count=1)
    elif OLD_NAV.search(src):
        out = OLD_NAV.sub(lambda m: new_bar, src, count=1)
    else:
        return False
    out = OLD_MENU.sub("", out)          # the old nav's phone menu button
    out = CSS_LINK.sub("", out)
    out = out.replace("</head>", '<link rel="stylesheet" href="%snav.css">\n</head>' % prefix, 1)
    if out != src:
        open(path, "w", encoding="utf-8").write(out)
    return True


if __name__ == "__main__":
    pages = sorted(glob.glob(os.path.join(ROOT, "*.html")) + glob.glob(os.path.join(ROOT, "labels", "*.html")))
    done = [p for p in pages if swap(p)]
    print("site bar on %d of %d pages" % (len(done), len(pages)))
