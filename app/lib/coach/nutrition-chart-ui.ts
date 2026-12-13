export const chartStyles = String.raw`
    #nutrition-trends { --burn: light-dark(#a34c0c, #ffb36d); --band: light-dark(#435caa, #aabfff); }
    #nutrition-trends .socius-card-body { gap: .35rem; }
    #nutrition-trends > summary { padding-bottom: .55rem; }
    #nutrition-trends [aria-label="Trends period"] { margin: 0; gap: .4rem; }
    #nutrition-trends button[aria-pressed="false"] { color: var(--foreground); background: var(--background); }
    #nutrition-trends-status:empty { display: none; }
    #nutrition-trends-results { min-width: 0; font-variant-numeric: tabular-nums; }
    .trend-heading, .trend-axis, .trend-controls { display: flex; align-items: center; justify-content: space-between; gap: .4rem; }
    .trend-heading { flex-wrap: wrap; margin-block: .85rem .35rem; }
    .trend-limit { color: var(--band); font-weight: 650; }
    .trend-limit span { display: inline-block; }
    .trend-scale { position: relative; margin: 1rem .2rem .45rem 3rem; }
    .trend-plot { position: relative; display: flex; height: 11rem; border-bottom: 1px solid var(--muted); }
    .trend-tick { position: absolute; width: 100%; border-top: 1px solid var(--line); }
    .trend-tick span { position: absolute; right: calc(100% + .35rem); transform: translateY(-50%); color: var(--muted); white-space: nowrap; }
    .trend-band { position: absolute; width: 100%; background: color-mix(in srgb, var(--band) 25%, transparent);
      border-block: 1px dashed var(--band); z-index: 1; pointer-events: none; }
    .trend-column { flex: 1; position: relative; display: flex; justify-content: center; align-items: end; gap: 5%; }
    .trend-column.selected { background: color-mix(in srgb, var(--foreground) 7%, transparent); }
    .trend-column.selected::after { content: ''; position: absolute; inset: auto 0 -3px; height: 3px; background: var(--foreground); }
    .trend-mark { background: var(--accent); color: var(--accent); display: inline-block; border-radius: 4px 4px 0 0; }
    .trend-mark.burn { background: var(--burn); color: var(--burn); border-radius: 0; }
    .trend-column .trend-mark { width: 36%; max-width: 1.55rem; min-height: 2px; }
    .trend-mark.partial { border: 1px solid currentColor;
      background: repeating-linear-gradient(135deg, currentColor 0 2px, transparent 2px 5px); }
    .trend-axis { color: var(--muted); margin-top: .4rem; }
    .trend-controls { margin-block: .55rem; }
    .trend-controls button { padding: 0; font-size: 1.5rem; }
    .trend-controls button:disabled { cursor: default; opacity: .4; }
    #trend-week { font-weight: 650; text-align: center; line-height: 1.3; }
    .trend-values, .trend-body { display: grid; gap: .75rem; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .trend-values .trend-mark { width: .75rem; height: .75rem; margin-right: .35rem; }
    .trend-values strong, .trend-body strong { display: block; font-size: 1.4rem; letter-spacing: -.03em; }
    .trend-values strong { color: var(--accent); }
    .trend-values > div + div strong { color: var(--burn); }
    .trend-values { line-height: 1.35; }
    .trend-coverage { display: flex; align-items: center; flex-wrap: wrap; gap: .4rem; margin-top: .55rem; }
    .trend-coverage .trend-mark { width: 1rem; height: 1rem; border-radius: 2px; color: var(--muted); }
    .trend-body { grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); }
    .trend-measure { border-top: 1px solid var(--line); margin-top: .7rem; }
    .trend-measure + .trend-measure { --accent: light-dark(#7040a6, #d9b3ff); }
    .trend-trace { position: relative; margin: .5rem .3rem 0; height: 5rem; color: var(--accent);
      background: linear-gradient(transparent 49%, var(--line) 49% 51%, transparent 51%); border-block: 1px solid var(--line); }
    .trend-trace svg { width: 100%; height: 100%; display: block; }
    .trend-point { position: absolute; width: .5rem; height: .5rem; border-radius: 50%; background: currentColor; transform: translate(-50%, -50%); }
    .trend-measure .trend-point:last-child { outline: 2px solid var(--surface); box-shadow: 0 0 0 4px currentColor; }
    .trend-method summary { cursor: pointer; min-height: 44px; padding-block: .65rem; color: var(--accent); font-weight: 600; }
    .trend-method summary:focus-visible { outline: 3px solid var(--accent); }
    .trend-method ul { list-style: disc; padding-inline-start: 1.3rem; }
`

export const chartMarkup = String.raw`
          <div id="nutrition-trends-results" hidden>
           <div id="trend-graphics">
            <div class="trend-heading"><h3>Weekly calories</h3><span class="muted">kcal</span></div>
            <div class="trend-values" aria-live="polite">
              <div><span class="trend-mark"></span>Intake<strong id="trend-intake"></strong><span class="muted" id="trend-logs"></span></div>
              <div><span class="trend-mark burn"></span>Est. burn<strong id="trend-burn"></strong><span class="muted" id="trend-cycles"></span></div>
            </div>
            <div class="trend-scale">
              <div id="trend-plot" class="trend-plot" role="img"></div>
              <div class="trend-axis" id="trend-axis" aria-hidden="true"></div>
            </div>
            <div class="trend-controls">
              <button type="button" class="secondary-action" id="trend-prev" aria-label="Previous week">‹</button>
              <div id="trend-week" aria-live="polite"></div>
              <button type="button" class="secondary-action" id="trend-next" aria-label="Next week">›</button>
            </div>
            <p class="trend-limit" id="trend-limit"></p>
            <div class="trend-coverage muted"><span class="trend-mark partial"></span>Partial week or data</div>
            <div class="trend-body">
              <section class="trend-measure" id="trend-weight" aria-label="Weight trend"></section>
              <section class="trend-measure" id="trend-fat" aria-label="Body fat trend"></section>
            </div>
           </div>
            <details class="trend-method" id="trend-details">
              <summary>Data and coverage</summary>
              <p id="nutrition-trends-range" class="muted"></p>
              <p>Weeks run Monday–Sunday. The band uses your current daily target × 7. Historical targets could not be verified. Saved meals may cover only part of your intake.</p>
              <p>WHOOP burn sums estimates for whole scored, closed cycles by local start date. Meal logs and cycles may cover different hours. Gaps are not zero.</p>
              <ul id="nutrition-trends-facts"></ul>
            </details>
          </div>
`

export const chartScript = String.raw`
      function renderNutritionCharts(data, facts, dailyTarget) {
        const { weeks, measurements } = data;
        const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
        const day = label => new Date(label + 'T00:00:00Z');
        const date = label => day(label).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
        const node = (parent, tag, css, text) => {
          const el = document.createElement(tag);
          if (css) el.className = css;
          if (text !== undefined) el.textContent = text;
          parent.append(el);
          return el;
        };
        const axis = (el, first, last) => {
          el.replaceChildren();
          node(el, 'span', '', date(first));
          node(el, 'span', '', date(last));
        };
        const target = Number.isFinite(dailyTarget) && dailyTarget > 0 ? dailyTarget * 7 : null;
        const ceiling = Math.max(1000, (target || 0) * 1.05, ...weeks.flatMap(w => [w.intake || 0, w.burn || 0]));
        const max = Math.ceil(ceiling * 1.08 / 2000) * 2000;
        const height = n => 100 * n / max + '%';
        const plot = byId('trend-plot');
        plot.replaceChildren();
        for (const tick of [0, max / 2, max]) {
          const line = node(plot, 'div', 'trend-tick');
          line.style.bottom = height(tick);
          node(line, 'span', '', tick ? tick / 1000 + 'k' : '0');
        }
        const limit = byId('trend-limit');
        if (target) {
          const band = node(plot, 'div', 'trend-band');
          band.style.bottom = height(target * .95);
          band.style.height = height(target * .1);
          limit.textContent = 'Current goal ±5% · ';
          node(limit, 'span', '', number.format(target * .95) + '–' + number.format(target * 1.05) + ' kcal');
        } else {
          limit.textContent = 'No current target to display';
        }
        const kcal = n => Number.isFinite(n) ? number.format(n) : '—';
        const range = w => w.start === w.end ? date(w.start) : date(w.start) + ' – ' + date(w.end);
        const columns = weeks.map(w => {
          const col = node(plot, 'div', 'trend-column');
          for (const key of ['intake', 'burn']) {
            if (!Number.isFinite(w[key])) {
              node(col, 'span', 'trend-mark').style.visibility = 'hidden';
              continue;
            }
            const mark = node(col, 'span', 'trend-mark ' + key + (w[key + 'Partial'] ? ' partial' : ''));
            mark.style.height = height(w[key]);
          }
          return col;
        });
        plot.setAttribute('aria-label', 'Weekly intake and estimated WHOOP burn in kcal. ' + limit.textContent
          + '. Use Previous week and Next week to read each pair.');
        axis(byId('trend-axis'), weeks[0].start, weeks.at(-1).end);
        let index = weeks.length - 1;
        const previous = byId('trend-prev'), next = byId('trend-next');
        function selectWeek(i) {
          index = i;
          const w = weeks[i];
          columns.forEach((col, j) => col.classList.toggle('selected', j === i));
          previous.disabled = i === 0;
          next.disabled = i === weeks.length - 1;
          byId('trend-week').textContent = range(w) + (w.partialWeek ? ' · Partial' : '');
          byId('trend-intake').textContent = kcal(w.intake);
          byId('trend-burn').textContent = kcal(w.burn);
          byId('trend-logs').textContent = w.intake === null
            ? (facts.coverage.meals.retrievalComplete ? 'No usable logs' : 'Unavailable')
            : w.loggedDays + (w.loggedDays === 1 ? ' day' : ' days') + (w.intakePartial ? ' · Partial' : ' logged');
          byId('trend-cycles').textContent = w.burn === null
            ? (facts.whoopEnergy.status === 'unavailable' ? 'WHOOP unavailable' : 'No usable WHOOP burn')
            : w.cycles + (w.cycles === 1 ? ' WHOOP cycle' : ' WHOOP cycles') + (w.burnPartial ? ' · Partial' : '');
        }
        previous.onclick = () => selectWeek(index - 1);
        next.onclick = () => selectWeek(index + 1);
        selectWeek(index);

        function measure(id, title, key, unit, factor) {
          const section = byId(id);
          section.replaceChildren();
          const heading = node(section, 'div', 'trend-heading');
          node(heading, 'h3', '', title);
          const points = measurements.filter(m => Number.isFinite(m[key])).map(m => ({
            date: m.date, value: m[key] * factor,
          }));
          if (!points.length) {
            node(section, 'p', 'muted', facts.coverage.composition.status === 'unavailable'
              ? 'Measurements unavailable' : 'No readings in this period');
            return;
          }
          const last = points.at(-1);
          const values = points.map(p => p.value);
          const low = Math.min(...values), high = Math.max(...values);
          const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
          const label = p => format.format(p.value) + unit;
          node(heading, 'strong', '', label(last));
          const change = last.value - points[0].value;
          const delta = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
          node(section, 'p', 'muted', date(last.date) + ' · ' + (points.length === 1 ? 'One reading'
            : delta.format(change) + (key === 'weightKg' ? ' lb' : ' pts') + ' since ' + date(points[0].date)));
          const trace = node(section, 'div', 'trend-trace');
          trace.setAttribute('role', 'img');
          trace.setAttribute('aria-label', title + '. ' + points.map(p => date(p.date) + ' ' + label(p)).join(', '));
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('viewBox', '0 0 100 100');
          svg.setAttribute('preserveAspectRatio', 'none');
          trace.append(svg);
          const path = document.createElementNS(svg.namespaceURI, 'path');
          const span = Math.max(high - low, 1);
          const commands = points.map((p, i) => {
            const x = 100 * (day(p.date) - day(facts.window.startDate)) / (day(facts.window.endDate) - day(facts.window.startDate));
            const y = 50 - 76 * (p.value - (high + low) / 2) / span;
            const dot = node(trace, 'span', 'trend-point');
            dot.style.left = x + '%';
            dot.style.top = y + '%';
            dot.title = date(p.date) + ' · ' + label(p);
            const connected = i && day(p.date) - day(points[i - 1].date) <= 7 * 86400000;
            return (connected ? 'L' : 'M') + x + ',' + y;
          });
          path.setAttribute('d', commands.join(' '));
          path.setAttribute('fill', 'none');
          path.setAttribute('stroke', 'currentColor');
          path.setAttribute('stroke-width', '2');
          path.setAttribute('vector-effect', 'non-scaling-stroke');
          svg.append(path);
          axis(node(section, 'div', 'trend-axis'), facts.window.startDate, facts.window.endDate);
        }
        measure('trend-weight', 'Weight', 'weightKg', ' lb', 1 / 0.45359237);
        measure('trend-fat', 'Body fat', 'bodyFatPercent', '%', 1);
      }
`
