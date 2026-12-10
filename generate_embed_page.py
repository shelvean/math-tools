#!/usr/bin/env python3
"""Generate embed.html: copy-and-paste iframe codes for Pressbooks.

Reads the subject sections of catalog.html (section headings, tool names,
links and descriptions) and writes embed.html, a page listing every tool
with a ready-made embed snippet:

    <iframe src=".../tool.html?embed=1" ...></iframe>
    <p><a href=".../tool.html">Open <name> in a new tab</a></p>

?embed=1 switches the tool into embed mode (see add_embed_mode.py). Tools
built on toolkit.js also have a lean view, ?embed=lite, which shows only the
examples and the plots and folds the other controls into a closed Settings
line; the page offers it as an option and marks those tools data-lite. The
plain link underneath is the fallback for formats that cannot run
interactive content (PDF and print exports) and for platforms that strip
iframes.

The page is one of the site pages: it uses site.css and site.js, with the
same top bar, header band, side column and footer as catalog.html, plus a
few rules of its own for the embed options, code boxes and buttons.

Re-run after editing catalog.html.
"""
import os
import re
import html

BASE = os.path.dirname(os.path.abspath(__file__))
SITE = 'https://shelvean.github.io/math-tools/'


def parse_catalog():
    src = open(os.path.join(BASE, 'catalog.html'), encoding='utf-8').read()
    # Only the subject sections (id="sec-..."): the classroom utilities and PDF
    # tools (id="grp-...") are not simulations to embed in a textbook.
    sections = []
    for m in re.finditer(r'<section id="sec-([^"]+)">\s*<h2>(.*?)</h2>\s*<ul class="tools">(.*?)</ul>', src, re.S):
        sec_id, title_html, body = m.groups()
        title = re.sub(r'<span class="count">.*?</span>', '', title_html)
        title = html.unescape(re.sub(r'<.*?>', '', title)).strip()
        tools = []
        for t in re.finditer(r'<li><a href="([^"]+)">(.*?)</a>\s*<span class="what">(.*?)</span></li>', body, re.S):
            href, name, desc = t.groups()
            if not os.path.exists(os.path.join(BASE, href)):
                continue
            with open(os.path.join(BASE, href), encoding='utf-8') as fh:
                lite = 'toolkit.js' in fh.read()
            tools.append({'href': href, 'lite': lite,
                          'name': html.unescape(re.sub(r'<.*?>', '', name)).strip(),
                          'desc': desc.strip()})
        if tools:
            sections.append({'id': sec_id, 'title': title, 'tools': tools})
    return sections


HEAD = r"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Copy-and-paste iframe embed codes for every Math Tools simulation, ready for Pressbooks chapters and other open textbooks.">
  <title>Embed Math Tools in Pressbooks | Shelvean Kapita</title>
  <script async src="https://www.googletagmanager.com/gtag/js?id=G-LEQE004C92"></script>
  <script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-LEQE004C92');</script>

  <!-- MathJax: render LaTeX equations and formulas (locally vendored, shared with the rest of the site) -->
  <link rel="preload" href="vendor/mathjax@3.2.2/es5/tex-chtml.js" as="script" crossorigin>
  <script>
    window.MathJax = {
      tex: { inlineMath:[['\\(','\\)']], displayMath:[['\\[','\\]']] },
      options: { enableAssistiveMml: true, skipHtmlTags: ['script','noscript','style','textarea','pre','code'] }
    };
  </script>
  <script src="vendor/mathjax@3.2.2/es5/tex-chtml.js" async></script>

  <meta name="author" content="Shelvean Kapita">
  <link rel="canonical" href="https://shelvean.github.io/math-tools/embed.html">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Math Tools - Shelvean Kapita">
  <meta property="og:title" content="Embed Math Tools in Pressbooks">
  <meta property="og:description" content="Copy-and-paste iframe embed codes for every Math Tools simulation, ready for Pressbooks chapters and other open textbooks.">
  <meta property="og:url" content="https://shelvean.github.io/math-tools/embed.html">
  <meta property="og:image" content="https://shelvean.github.io/math-tools/android-chrome-192x192.png">
  <meta property="og:locale" content="en_US">
  <meta name="twitter:card" content="summary">
  <meta name="color-scheme" content="light dark">
  <meta name="theme-color" content="#faf9f7" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#151519" media="(prefers-color-scheme: dark)">
  <script>/* apply a saved light/dark choice before the page paints */try{var t=localStorage.getItem("theme");if(t)document.documentElement.setAttribute("data-theme",t)}catch(e){}</script>
  <link rel="preload" href="vendor/fonts/site/fraunces-latin-opsz-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="vendor/fonts/site/nunito-sans-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="site.css?v=3">
  <style>
/* This page only: the numbered steps, the embed options, and each tool's code box and buttons.
   Everything takes its colours from site.css, so it follows the light and dark themes. */
.prose code{font:.88em/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--wash);padding:.08em .35em;border-radius:5px;overflow-wrap:anywhere}
.prose ol.steps{counter-reset:step}
.prose ol.steps li{counter-increment:step;padding-left:2.1rem}
.prose ol.steps li::before{content:counter(step);top:.2em;left:0;width:1.45rem;height:1.45rem;display:grid;place-items:center;
  background:var(--ink);color:var(--bg);font-size:.8rem;font-weight:600;line-height:1}
.opts{display:flex;flex-wrap:wrap;align-items:flex-end;gap:.9rem 1.25rem;background:var(--wash);border-radius:10px;padding:1rem 1.35rem;font-size:.95rem}
.opts .field{display:flex;flex-direction:column;gap:.25rem}
.opts .field.grow{flex:1;min-width:13rem}
.opts label{font-size:.88rem;font-weight:600;color:var(--muted)}
.opts input[type=search],.opts select{font:inherit;font-size:.95rem;min-height:2.6rem;width:100%;padding:.3rem .75rem;border-radius:8px;
  border:1px solid var(--faint);background:var(--bg);color:var(--ink)}
.opts .check{display:flex;align-items:center;gap:.5rem;min-height:2.6rem}
.opts .check input{width:1.1rem;height:1.1rem;accent-color:var(--link)}
.prose .tools .tool{padding:1rem 0 1.15rem}
.prose .tools h3{font-size:inherit;font-weight:600;color:inherit;margin:0}
.tool pre{margin:.7rem 0;padding:.8rem 1rem;background:var(--wash);border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere}
.tool pre code{font-size:.8rem;line-height:1.55;background:none;padding:0;color:var(--ink)}
.acts{display:flex;flex-wrap:wrap;gap:.5rem}
.prose .tools .ebtn{display:inline-flex;align-items:center;font:inherit;font-size:.88rem;font-weight:600;min-height:2.5rem;padding:.3rem 1rem;
  border-radius:999px;border:0;cursor:pointer;text-decoration:none;background:var(--bg);color:var(--muted);box-shadow:0 0 0 1px var(--faint)}
.prose .tools .ebtn:hover{color:var(--ink);box-shadow:0 0 0 1px var(--ink)}
.prose .tools .ebtn.go{background:var(--ink);color:var(--bg);box-shadow:none}
.prose .tools .ebtn.go:hover{filter:brightness(1.25)}
.prose .tools .ebtn.ok{background:var(--accent-ink);color:var(--bg);box-shadow:none}
.preview{margin-top:.9rem;border:1px solid var(--rule);border-radius:10px;overflow:hidden}
.preview iframe{display:block;width:100%;border:0;background:#fff}
.empty{display:none;color:var(--muted)}
@media print{.opts,.acts,.preview{display:none!important}}
  </style>
</head>
"""

BODY_TOP = r"""<body>
<a class="skip" href="#main">Skip to main content</a>
<div id="live" class="sr-only" aria-live="polite" aria-atomic="true"></div>
<header class="bar"><div class="wrap">
  <a class="mark" href="index.html">Shelvean Kapita</a>
  <nav class="site-nav" aria-label="Site"><a href="index.html">Home</a><a href="catalog.html" aria-current="page">Tools</a><a href="teaching.html">Teaching</a><a href="about.html">About</a><a href="cv.html">CV</a></nav>
  <button type="button" class="theme" aria-label="Switch to dark mode"><svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg><svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></button>
</div>
<div class="subbar"><div class="wrap"><span class="sub-label">Tools</span><nav class="sub-nav" aria-label="Tools by subject"><a href="catalog.html">All tools</a><a href="projects.html">Differential Equations</a><a href="pde.html">PDEs</a><a href="dynamical.html">Dynamical Systems</a><a href="linear.html">Linear Algebra</a><a href="numerical.html">Numerical Methods</a><a href="optim.html">Optimization</a><a href="calculus.html">Calculus</a><a href="businessmath.html">Business Math</a></nav></div></div></header>
<main class="wrap" id="main">
  <header class="hero small">
    <div class="motif"></div>
    <div>
      <p class="eyebrow"><a href="catalog.html">&larr; Back to the catalog</a></p>
      <h1>Embed Math Tools in Pressbooks</h1>
      <p class="lede">Ready-made code to place any simulation inside a Pressbooks chapter, or any web page that accepts an iframe.</p>
    </div>
  </header>
  <div class="page">
    <aside class="side">
      <nav aria-label="On this page"><b>On this page</b><a href="#how">How to embed a tool</a><a href="#options">Search and options</a>%(side)s</nav>
    </aside>
    <div class="prose">
      <section id="how" aria-labelledby="how-hd">
        <h2 id="how-hd">How to embed a tool</h2>
        <p>Every simulation below can be placed inside a Pressbooks chapter, or any web page that accepts an
          <code>&lt;iframe&gt;</code>. Readers then use the live tool without leaving the book.</p>
        <ol class="steps">
          <li>Find the tool below and press <strong>Copy embed code</strong>.</li>
          <li>In the Pressbooks chapter editor, switch from the <strong>Visual</strong> tab to the <strong>Text</strong> (HTML) tab.</li>
          <li>Paste the code where the tool should appear, then save and view the chapter.</li>
        </ol>
        <p>The embedded version shows only the tool. This site's menus, the tool's title and introduction, the footer and
          the feedback button are hidden. The contrast button, or the light and dark switch, sits directly under the tool. A tool taller than the frame
          scrolls inside it, so choose a height that shows the tool at its starting size. The code also adds an ordinary
          link under the frame. PDF and print exports cannot run interactive content, so readers of those versions still
          get a working link.</p>
        <p>The tools under Partial Differential Equations also have a <strong>lean view</strong> that
          shows only the examples and the plots. The checks and hints are hidden and the remaining controls fold into a
          closed <em>Settings</em> line under the plots, so the tool fits a much shorter frame: 1000 px shows most of them
          whole. Tick <strong>Lean view</strong> below to get those codes; tools without a lean view keep the full one.</p>
        <div class="box">
          <p>If Pressbooks removes the <code>&lt;iframe&gt;</code> when you save, your Pressbooks network may only accept embeds
            from approved sites. Ask your network administrator to allow <code>shelvean.github.io</code>.</p>
          <p>Any tool can also be embedded by hand: add <code>?embed=1</code> to its address, e.g.
            <code>https://shelvean.github.io/math-tools/pendulum_simulator.html?embed=1</code>. For the lean view use
            <code>?embed=lite</code>, e.g. <code>https://shelvean.github.io/math-tools/heat.html?embed=lite</code>.</p>
        </div>
      </section>
      <section id="options" class="wide" aria-labelledby="options-hd">
        <h2 id="options-hd">Search and options</h2>
        <div class="opts" role="group" aria-label="Embed options">
          <div class="field grow">
            <label for="q">Search tools</label>
            <input type="search" id="q" placeholder="e.g. pendulum, eigenvalues, Newton" autocomplete="off">
          </div>
          <div class="field">
            <label for="height">Frame height</label>
            <select id="height">
              <option value="600">600 px - short</option>
              <option value="800">800 px</option>
              <option value="1000" selected>1000 px - default</option>
              <option value="1200">1200 px</option>
              <option value="1500">1500 px - tall</option>
            </select>
          </div>
          <label class="check"><input type="checkbox" id="fallback" checked> Include link below the frame</label>
          <label class="check"><input type="checkbox" id="lean"> Lean view: plots and examples only, where available</label>
        </div>
        <p id="count" class="sr-only" aria-live="polite"></p>
        <p class="empty" id="empty">No tools match your search.</p>
      </section>
"""

BODY_BOTTOM = r"""    </div>
  </div>
</main>
<footer class="site"><div class="wrap">
  <p>&copy; 2026 <a href="index.html">Shelvean Kapita</a>, Department of Mathematics, Texas A&amp;M University. <a href="mailto:kapita@tamu.edu">kapita@tamu.edu</a></p>
  <p>Educational content under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>; source code under the <a href="https://opensource.org/licenses/MIT">MIT License</a>.</p>
</div></footer>
<script src="site.js?v=3"></script>

<script>
(function () {
  var SITE = 'https://shelvean.github.io/math-tools/';
  var heightSel = document.getElementById('height');
  var fallback = document.getElementById('fallback');
  var lean = document.getElementById('lean');
  /* the embed address of a tool: the lean view when it is asked for and the tool has one */
  function embedHref(tool) {
    return tool.getAttribute('data-href') + '?embed=' + (lean.checked && tool.hasAttribute('data-lite') ? 'lite' : '1');
  }
  var q = document.getElementById('q');

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  /* the tool's name as plain text: a title attribute or a screen reader would read TeX as typed */
  function plainName(tool) { return tool.getAttribute('data-name').replace(/\\[()]/g, ''); }
  function snippet(tool) {
    var href = tool.getAttribute('data-href'), name = plainName(tool);
    var code = '<iframe src="' + SITE + embedHref(tool) + '" title="' + esc(name) + ' (interactive tool)" ' +
      'width="100%" height="' + heightSel.value + '" frameborder="0" loading="lazy" allowfullscreen></iframe>';
    if (fallback.checked) {
      code += '\n<p><a href="' + SITE + href + '" target="_blank" rel="noopener">Open the ' + esc(name.replace(/^The /, '')) +
        ' in a new tab</a></p>';
    }
    return code;
  }
  var tools = Array.prototype.slice.call(document.querySelectorAll('.tool'));
  function refresh() {
    tools.forEach(function (tool) {
      tool.querySelector('pre code').textContent = snippet(tool);
      var frame = tool.querySelector('.preview iframe');
      if (frame) {
        frame.height = heightSel.value;
        if (frame.getAttribute('src') !== embedHref(tool)) frame.src = embedHref(tool);
      }
      tool.querySelector('a.ebtn').href = embedHref(tool);
    });
  }
  heightSel.addEventListener('change', refresh);
  fallback.addEventListener('change', refresh);
  lean.addEventListener('change', refresh);
  refresh();

  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { legacy(text, done); });
    } else legacy(text, done);
  }
  function legacy(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) {}
    document.body.removeChild(ta);
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('button[data-act]') : null;
    if (!btn) return;
    var tool = btn.closest('.tool');
    if (btn.getAttribute('data-act') === 'copy') {
      copyText(snippet(tool), function () {
        btn.textContent = 'Copied!'; btn.classList.add('ok');
        document.getElementById('live').textContent = 'Embed code for ' + plainName(tool) + ' copied.';
        setTimeout(function () { btn.textContent = 'Copy embed code'; btn.classList.remove('ok'); }, 1600);
      });
    } else {
      var box = tool.querySelector('.preview');
      var open = btn.getAttribute('aria-expanded') === 'true';
      if (open) { box.innerHTML = ''; box.hidden = true; }
      else {
        var f = document.createElement('iframe');
        f.src = embedHref(tool);
        f.title = 'Preview of the embedded ' + plainName(tool);
        f.height = heightSel.value; f.loading = 'lazy';
        box.appendChild(f); box.hidden = false;
      }
      btn.setAttribute('aria-expanded', String(!open));
      btn.textContent = open ? 'Preview' : 'Hide preview';
    }
  });

  q.addEventListener('input', function () {
    var terms = q.value.toLowerCase().split(/\s+/).filter(Boolean), shown = 0;
    tools.forEach(function (tool) {
      var hay = (tool.getAttribute('data-name') + ' ' + tool.getAttribute('data-href') + ' ' +
                 tool.querySelector('.desc').textContent).toLowerCase();
      var ok = terms.every(function (t) { return hay.indexOf(t) >= 0; });
      tool.hidden = !ok; if (ok) shown++;
    });
    document.querySelectorAll('.sect').forEach(function (s) {
      s.hidden = !s.querySelector('.tool:not([hidden])');
    });
    document.getElementById('empty').style.display = shown ? 'none' : 'block';
    document.getElementById('count').textContent = shown + ' tools shown.';
  });
})();
</script>
</body>
</html>
"""


def render(sections):
    side = ''.join('<a href="#s-%s">%s</a>' % (s['id'], html.escape(s['title'])) for s in sections)
    out = [HEAD, BODY_TOP % {'side': side}]
    for s in sections:
        out.append('      <section class="sect wide" id="s-%s">\n        <h2>%s<span class="count">%d</span></h2>\n'
                   '        <ul class="tools">\n' % (s['id'], html.escape(s['title']), len(s['tools'])))
        for t in s['tools']:
            name = html.escape(t['name'], quote=True)
            out.append(
                '          <li class="tool" data-href="%(href)s" data-name="%(name)s"%(lite)s>\n'
                '            <h3><a href="%(href)s">%(name)s</a></h3>\n'
                '            <span class="what desc">%(desc)s</span>\n'
                '            <pre aria-label="Embed code for %(name)s"><code></code></pre>\n'
                '            <div class="acts">\n'
                '              <button type="button" class="ebtn go" data-act="copy">Copy embed code</button>\n'
                '              <button type="button" class="ebtn" data-act="preview" aria-expanded="false">Preview</button>\n'
                '              <a class="ebtn" href="%(href)s?embed=1" target="_blank" rel="noopener">Open embedded view &#8599;</a>\n'
                '            </div>\n'
                '            <div class="preview" hidden></div>\n'
                '          </li>\n' % {'href': html.escape(t['href'], quote=True), 'name': name, 'desc': t['desc'],
                                                'lite': ' data-lite' if t['lite'] else ''})
        out.append('        </ul>\n      </section>\n')
    out.append(BODY_BOTTOM)
    return ''.join(out)


def main():
    sections = parse_catalog()
    with open(os.path.join(BASE, 'embed.html'), 'w', encoding='utf-8') as fh:
        fh.write(render(sections))
    print('embed.html: %d sections, %d tools' % (len(sections), sum(len(s['tools']) for s in sections)))


if __name__ == '__main__':
    main()
