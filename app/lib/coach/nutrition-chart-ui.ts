export const chartStyles = String.raw`
    #nutrition-trends { --burn: light-dark(#a34c0c, #ffb36d); --axis-width: 3.3rem; }
    #nutrition-trends .socius-card-body { gap: .35rem; }
    #nutrition-trends > summary { padding-bottom: .55rem; }
    #nutrition-trends [aria-label="Trends period"] { margin: 0; gap: .4rem; }
    #nutrition-trends button[aria-pressed="false"] { color: var(--foreground); background: var(--background); }
    #nutrition-trends-status:empty { display: none; }
    #nutrition-trends-results { min-width: 0; font-variant-numeric: tabular-nums; }
    .trend-heading, .trend-axis, .trend-controls { display: flex; align-items: center; justify-content: space-between; gap: .4rem; }
    .trend-heading { flex-wrap: wrap; margin-block: .85rem .35rem; }
    #trend-net { font-weight: 650; padding-block: .35rem; }
    #trend-limit { margin-block: .3rem; line-height: 1.35; }
    .trend-tick span { font-size: .83rem; }
    .trend-scale { position: relative; margin: 1rem .2rem .45rem var(--axis-width); }
    .trend-scale.daily { margin-top: 2.6rem; }
    #trend-label { position: absolute; bottom: 100%; margin-bottom: .25rem; padding: .22rem .45rem;
      background: var(--foreground); color: var(--background); border-radius: .4rem; font-size: .82rem;
      font-weight: 650; width: min(100%, 10rem); text-align: center; pointer-events: none;
      left: clamp(0px, calc(var(--center) - 5rem), 100% - 10rem); }
    .trend-plot { position: relative; display: flex; height: 11rem; }
    .trend-plot:focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
    .trend-plot.daily { overflow-x: auto; overscroll-behavior-x: contain; height: auto; padding-bottom: 2rem; }
    .trend-plot.daily .trend-column { flex: 0 0 3.25rem; height: 11rem; }
    .trend-column { cursor: pointer; }
    .trend-column time { position: absolute; top: 100%; padding-top: .3rem; color: var(--muted); white-space: nowrap; }
    .trend-column.selected time { color: var(--foreground); font-weight: 700; }
    .trend-grid { position: absolute; inset: 0 0 auto; height: 11rem; pointer-events: none; }
    .trend-readout { display: grid; gap: .25rem; margin-block: .4rem; }
    #trend-intervals .cycle-start { border-top: 1px solid var(--line); margin-top: .6rem; padding-top: .5rem; font-weight: 600; }
    .trend-readout .warning { color: var(--warning); }
    .trend-readout details { border-top: 1px solid var(--line); }
    .trend-readout p + p { margin-top: .35rem; }
    #trend-modes { margin-block: .5rem; gap: .4rem; }
    #trend-modes button { padding-inline: .35rem; }
    .trend-tick { position: absolute; width: 100%; border-top: 1px solid var(--line); }
    .trend-tick span { position: absolute; right: calc(100% + .35rem); transform: translateY(-50%); color: var(--muted); white-space: nowrap; }
    .trend-column { flex: 1; position: relative; display: flex; justify-content: center; align-items: end; gap: 5%; }
    .trend-column.burn-only .intake { display: none; }
    .trend-column.selected { background: color-mix(in srgb, var(--foreground) 7%, transparent); }
    .trend-column.selected::after { content: ''; position: absolute; inset: auto 0 -3px; height: 3px; background: var(--foreground); }
    .trend-mark { background: var(--accent); color: var(--accent); display: inline-block; border-radius: 4px 4px 0 0; }
    .trend-mark.burn { background: var(--burn); color: var(--burn); border-radius: 0; }
    .trend-column .trend-mark { width: 36%; max-width: 1.55rem; }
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
    .trend-values .muted { display: block; }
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
            <div id="trend-modes" class="nutrition-pair-values" role="group" aria-label="Chart interval">
              <button type="button" id="trend-weekly" aria-pressed="true">Weekly</button>
              <button type="button" id="trend-daily" aria-pressed="false">Daily</button>
            </div>
            <div class="trend-heading"><h3 id="trend-title">Weekly calories</h3><span class="muted">kcal</span></div>
            <div class="trend-controls">
              <button type="button" class="secondary-action" id="trend-prev" aria-label="Previous week">‹</button>
              <div id="trend-week" aria-live="polite"></div>
              <button type="button" class="secondary-action" id="trend-next" aria-label="Next week">›</button>
            </div>
            <div class="trend-values" aria-live="polite">
              <div><span class="trend-mark"></span>Logged intake<strong id="trend-intake"></strong><span class="muted" id="trend-logs"></span></div>
              <div><span class="trend-mark burn"></span>Est. burn<strong id="trend-burn"></strong><span class="muted" id="trend-cycles"></span></div>
            </div>
            <p id="trend-net" role="status"></p>
            <div class="trend-scale">
              <div id="trend-label" aria-hidden="true" hidden></div>
              <div id="trend-grid" class="trend-grid" aria-hidden="true"></div>
              <div id="trend-plot" class="trend-plot" role="slider" tabindex="0" aria-valuemin="1"></div>
              <div class="trend-axis" id="trend-axis" aria-hidden="true"></div>
            </div>
            <div class="trend-coverage muted"><span class="trend-mark partial"></span>Partial coverage</div>
            <div class="trend-readout">
              <div id="trend-review"></div>
              <div id="trend-freshness" class="muted"></div>
              <details class="trend-method" id="trend-cycle-info">
                <summary>WHOOP cycle details</summary>
                <div id="trend-intervals"></div>
              </details>
            </div>
            <div class="trend-body">
              <section class="trend-measure" id="trend-weight" aria-label="Weight trend"></section>
              <section class="trend-measure" id="trend-fat" aria-label="Body fat trend"></section>
            </div>
           </div>
            <details class="trend-method" id="trend-details">
              <summary>Data and coverage</summary>
              <p id="nutrition-trends-range" class="muted"></p>
              <p>Daily groups WHOOP cycles by local start date. Monday–Sunday totals count each whole cycle once, even across midnight. Open, unscored and overlapping periods are excluded.</p>
              <p>The difference is logged intake minus estimated burn for the same cycles. Positive means logged above burn, negative means below. Meals may be missing or estimated, so this cannot confirm a deficit or surplus. Nutrition keeps its calendar dates.</p>
              <ul id="nutrition-trends-facts"></ul>
            </details>
          </div>
`

export const chartScript = String.raw`
      function renderNutritionCharts(data, facts) {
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
        const kcal = n => Number.isFinite(n) ? number.format(n) : '—';
        const time = instant => new Date(instant).toLocaleString('en-US', {
          timeZone: facts.window.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
        });
        const range = row => row.start === row.end ? date(row.start) : date(row.start) + ' – ' + date(row.end);
        const plot = byId('trend-plot'), grid = byId('trend-grid');
        const dailyButton = byId('trend-daily'), weeklyButton = byId('trend-weekly');
        const previous = byId('trend-prev'), next = byId('trend-next');
        const latest = data.latestUpdate || facts.coverage.whoop.latestProviderUpdateAt;
        const freshness = byId('trend-freshness');
        freshness.className = data.stale ? 'warning' : 'muted';
        freshness.textContent = (latest ? 'WHOOP updated ' + time(latest) : 'WHOOP update unavailable')
          + (data.stale ? ' · Stale (over 24h)' : '') + (data.coverage === 'partial' ? ' · Partial coverage' : '');
        const hasDaily = !!data.daily?.length;
        byId('trend-modes').hidden = !hasDaily;
        let daily = hasDaily && dailyButton.getAttribute('aria-pressed') === 'true';
        let selectedDate = plot.dataset.date || weeks.at(-1).end;

        function renderDetails(row) {
          const review = byId('trend-review');
          review.replaceChildren();
          const intervals = byId('trend-intervals');
          intervals.replaceChildren();
          byId('trend-cycle-info').hidden = !row.intervals.length && row.calendarIntake === null;
          if (Number.isFinite(row.calendarIntake)) {
            node(intervals, 'p', '', 'Separate calendar log · ' + kcal(row.calendarIntake) + ' kcal');
            if (row.pendingCount) node(intervals, 'p', 'muted', kcal(row.pending) + ' kcal pending review');
            if (row.estimatedCount) node(intervals, 'p', 'muted', 'Includes ' + kcal(row.estimated) + ' kcal estimated');
          }
          if (row.comparison) {
            node(review, 'p', 'muted', 'Provisional · Logged meals may be incomplete.');
          } else if (row.cycles) {
            const uncertain = row.intervals.some(c => c.timedIntake?.uncertainRows);
            node(review, 'p', 'muted', !facts.coverage.meals.retrievalComplete ? 'Meal history incomplete.'
              : data.coverage !== 'available' ? 'WHOOP coverage incomplete.'
              : uncertain ? 'Include an eating time when logging meals, and review pending entries.'
              : 'No verified meal times in these cycles.');
          }
          for (const c of row.intervals) {
            const reason = { overlap: 'Overlap excluded', open_at_update: 'Open at update',
              missing_energy: 'Energy unavailable', outside_period: 'Outside period' }[c.status];
            node(intervals, 'p', 'cycle-start', time(c.startAt) + (c.endAt ? ' – ' + time(c.endAt) : ' · No end recorded'));
            node(intervals, 'p', 'muted', 'Updated ' + time(c.updatedAt));
            if (reason) {
              node(intervals, 'p', 'warning', reason);
              continue;
            }
            const match = c.timedIntake;
            const timed = Number.isFinite(match?.kcal) ? kcal(match.kcal) + ' kcal timed, reviewed intake'
              + (match.status === 'partial' ? ' (partial)' : '') : 'No verified intake match';
            node(intervals, 'p', '', timed + ' · ' + kcal(c.burn) + ' kcal est. burn');
          }
        }

        function draw() {
          // Unmatched periods can show burn alone. Never substitute calendar intake.
          const rows = (daily ? data.daily : weeks).map(row => {
            const pair = row.comparison;
            const partial = row.burnPartial || (pair ? pair.matched !== row.cycles : !row.cycles);
            return { ...row, calendarIntake: row.intake, intake: pair?.intake ?? null,
              burn: pair?.burn ?? row.burn, intakePartial: partial, burnPartial: partial,
              intervals: row.intervals || (data.daily || []).filter(d => d.start >= row.start && d.start <= row.end)
                .flatMap(d => d.intervals) };
          });
          const unit = daily ? 'day' : 'week';
          const title = daily ? 'Daily calories' : 'Weekly calories';
          byId('trend-title').textContent = title;
          dailyButton.setAttribute('aria-pressed', String(daily));
          weeklyButton.setAttribute('aria-pressed', String(!daily));
          previous.setAttribute('aria-label', 'Previous ' + unit);
          next.setAttribute('aria-label', 'Next ' + unit);
          // Four evenly spaced ticks above a true zero, shared by both series.
          const peak = Math.max(0, ...rows.flatMap(w => [w.intake ?? 0, w.burn ?? 0]));
          const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(1, peak / 4))));
          const step = Math.ceil([1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
            .find(n => n * magnitude * 4 >= peak) * magnitude);
          const max = step * 4;
          const height = n => 100 * n / max + '%';
          plot.onscroll = null;
          plot.classList.toggle('daily', daily);
          const callout = byId('trend-label');
          callout.hidden = !daily;
          callout.parentElement.classList.toggle('daily', daily);
          plot.replaceChildren();
          grid.replaceChildren();
          for (const tick of peak ? [0, step, 2 * step, 3 * step, max] : [0]) {
            const line = node(grid, 'div', 'trend-tick');
            line.style.bottom = height(tick);
            node(line, 'span', '', tick >= 1000 ? tick / 1000 + 'k' : String(tick));
          }
          const columns = rows.map((row, i) => {
            const col = node(plot, 'div', 'trend-column' + (row.intake === null && row.burn !== null ? ' burn-only' : ''));
            col.setAttribute('aria-hidden', 'true');
            col.onpointermove = event => {
              if (event.pointerType === 'mouse' && !event.buttons && index !== i) select(i, false);
            };
            col.onclick = () => select(i, false);
            for (const key of ['intake', 'burn']) {
              const mark = node(col, 'span', 'trend-mark ' + key + (row[key + 'Partial'] ? ' partial' : ''));
              if (Number.isFinite(row[key])) mark.style.height = height(row[key]);
              else mark.style.visibility = 'hidden';
            }
            if (daily) node(col, 'time', '', row.start.slice(-2)).dateTime = row.start;
            return col;
          });
          plot.setAttribute('aria-label', title + '. Use arrow keys to select a ' + unit + '.');
          plot.setAttribute('aria-valuemax', String(rows.length));
          const labels = byId('trend-axis');
          labels.hidden = daily;
          axis(labels, rows[0].start, rows.at(-1).end);
          let index = -1, programmedScroll = null;
          function positionLabel() {
            const col = columns[index];
            callout.style.setProperty('--center', (col.offsetLeft + col.offsetWidth / 2 - plot.scrollLeft) + 'px');
          }
          function select(i, reveal) {
            i = Math.max(0, Math.min(i, rows.length - 1));
            columns[index]?.classList.remove('selected');
            index = i;
            const row = rows[i], col = columns[i];
            col.classList.add('selected');
            if (daily && reveal) {
              plot.scrollLeft = col.offsetLeft + (col.offsetWidth - plot.clientWidth) / 2;
              programmedScroll = plot.scrollLeft;
            }
            if (selectedDate < row.start || selectedDate > row.end) selectedDate = row.end;
            plot.dataset.date = selectedDate;
            previous.disabled = i === 0;
            next.disabled = i === rows.length - 1;
            const dateLabel = (daily ? day(row.start).toLocaleDateString('en-US',
              { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : range(row))
              + (row.partialWeek ? ' · Partial' : '');
            byId('trend-week').textContent = dateLabel;
            byId('trend-intake').textContent = kcal(row.intake);
            byId('trend-burn').textContent = kcal(row.burn);
            if (daily) {
              callout.textContent = 'In ' + kcal(row.intake) + ' · Out ' + kcal(row.burn);
              positionLabel();
            }
            const matched = row.comparison?.matched ?? 0;
            const net = row.comparison?.net;
            const balance = Number.isFinite(net) ? 'Logged net ' + (net > 0 ? '+' : '') + kcal(net)
              + ' kcal · ' + (net > 0 ? 'above' : net < 0 ? 'below' : 'at') + ' est. burn'
              : 'Difference unavailable';
            byId('trend-net').textContent = balance;
            byId('trend-logs').textContent = row.cycles ? matched + ' of ' + row.cycles + ' matched' : 'No matches';
            const missing = row.intervals.length === 1 ? {
              open_at_update: 'Open cycle', overlap: 'Overlap excluded', missing_energy: 'Unscored cycle',
              outside_period: 'Outside period'
            }[row.intervals[0].status] : null;
            byId('trend-cycles').textContent = row.burn === null
              ? (data.coverage === 'unavailable' ? 'WHOOP unavailable' : missing || 'No closed cycles')
              : (matched ? matched + (matched === 1 ? ' cycle' : ' cycles') : 'Burn only') + (row.burnPartial ? ' · Partial' : '');
            plot.setAttribute('aria-valuenow', String(i + 1));
            plot.setAttribute('aria-valuetext', dateLabel + ', logged intake ' + (row.intake === null ? 'unavailable' : kcal(row.intake) + ' kcal')
              + (row.intakePartial ? ' partial' : '') + ', estimated WHOOP burn '
              + (row.burn === null ? 'unavailable' : kcal(row.burn) + ' kcal')
              + (row.burnPartial ? ' partial' : '') + ', ' + balance + ', ' + matched + ' of ' + row.cycles
              + ' cycles matched' + (data.stale ? ', stale WHOOP update' : ''));
            renderDetails(row);
          }
          previous.onclick = () => select(index - 1, true);
          next.onclick = () => select(index + 1, true);
          plot.onkeydown = event => {
            const keys = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1,
              ArrowUp: index + 1, Home: 0, End: rows.length - 1 };
            if (!Object.hasOwn(keys, event.key)) return;
            event.preventDefault();
            select(keys[event.key], true);
          };
          if (daily) plot.onscroll = () => {
            if (programmedScroll === plot.scrollLeft) return;
            programmedScroll = null;
            const left = plot.scrollLeft, width = plot.clientWidth;
            const nearest = left <= 1 ? 0 : left + width >= plot.scrollWidth - 1 ? rows.length - 1
              : Math.floor((left + width / 2) / columns[0].getBoundingClientRect().width);
            if (nearest !== index) select(nearest, false);
            else positionLabel();
          };
          const selected = rows.findIndex(w => selectedDate >= w.start && selectedDate <= w.end);
          select(selected < 0 ? rows.length - 1 : selected, true);
        }
        weeklyButton.onclick = () => { daily = false; draw(); };
        dailyButton.onclick = () => { daily = true; draw(); };
        draw();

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
