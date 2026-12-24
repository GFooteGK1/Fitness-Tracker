import { chartMarkup, chartStyles } from './nutrition-chart-ui'

export const nutritionStyles = String.raw`
${chartStyles}
    #nutrition-card { margin-top: .9rem; }
    #nutrition-card .socius-card-body { display: grid; gap: .65rem; }
    #nutrition-nav { display: flex; gap: .35rem; margin-bottom: .65rem; }
    #nutrition-nav button { flex: 1; min-width: 0; padding-inline: .35rem; }
    #nutrition-nav button[aria-pressed="true"] { color: var(--accent); background: var(--accent-soft); border-color: currentColor; }
    #nutrition-nav button[aria-pressed="false"] { color: var(--foreground); border-color: var(--line); background: var(--surface); }
    #nutrition-daily { padding: var(--card-padding); }
    #nutrition-date { color: var(--foreground); }
    #nutrition-card details.socius-card { border-top: 1px solid var(--line); }
    #nutrition-card summary { cursor: pointer; min-height: 44px; }
    #nutrition-progress, #nutrition-week-progress { display: grid; gap: .7rem; margin-block: .35rem; }
    #nutrition-progress, #nutrition-meal-list { list-style: none; padding: 0; margin-inline: 0; }
    #nutrition-progress .nutrition-macro-heading p { text-align: end; }
    #nutrition-daily-header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .25rem .5rem; }
    #nutrition-log-meal { min-height: 44px; width: 100%; }
    #nutrition-progress .nutrition-macro:first-child strong { font-size: 1.65rem; }
    #nutrition-meals { margin-top: .85rem; }
    #nutrition-meals-heading { display: flex; align-items: baseline; justify-content: space-between; gap: .5rem; }
    #nutrition-meal-list { display: grid; gap: .35rem; }
    #nutrition-meal-list details { margin: 0; }
    #nutrition-meal-list summary { padding-block: .55rem; }
    .nutrition-meal-summary {
      display: flex; flex: 1; flex-wrap: wrap; justify-content: space-between; align-items: baseline;
      gap: .1rem .5rem; min-width: 0; overflow-wrap: anywhere;
    }
    .nutrition-meal-summary .muted { font-weight: 400; }
    .nutrition-meal-items { padding-inline-start: 1.25rem; overflow-wrap: anywhere; }
    #nutrition-log-feedback:empty { margin: 0; }
    #nutrition-saved-signals { margin-top: .65rem; }
    #nutrition-saved-signals .socius-card-body { gap: .9rem; }
    #nutrition-saved-signals section { min-width: 0; overflow-wrap: anywhere; }
    #nutrition-saved-signals p { margin-block: .25rem 0; }
    #nutrition-trends button { min-height: 44px; }
    #nutrition-trends-facts { padding-inline-start: 1.25rem; }
    #nutrition-review p { margin-block: 0; }
    .nutrition-pair-values { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .65rem; margin-block: .65rem; }
    .nutrition-pair-values dd { margin: .2rem 0 0; font-weight: 650; }
    #nutrition-week-review { margin: 0; }
    #nutrition-week-cycle-pairs { padding-inline-start: 1.35rem; margin-block: .25rem 0; }
    #nutrition-week-cycle-pairs li + li { margin-top: .4rem; }
    .nutrition-macro { display: grid; min-width: 0; gap: .25rem; }
    .nutrition-macro progress {
      width: 100%;
      height: .75rem;
      accent-color: var(--accent);
    }
    .nutrition-macro-heading {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: baseline;
      gap: .25rem .65rem;
    }
`

export const nutritionCardMarkup = String.raw`
    <div id="nutrition-card" hidden>
      <nav id="nutrition-nav" aria-label="Nutrition views">
        <button type="button" aria-controls="nutrition-today-panel" aria-pressed="true" data-nutrition-view="today">Today</button>
        <button type="button" aria-controls="nutrition-week-panel" aria-pressed="false" data-nutrition-view="week">Week</button>
        <button type="button" aria-controls="nutrition-trends-panel" aria-pressed="false" data-nutrition-view="trends">Trends</button>
      </nav>
      <div id="nutrition-today-panel">
        <section id="nutrition-daily" class="socius-card" aria-labelledby="nutrition-date">
          <div id="nutrition-daily-header">
            <h2><time id="nutrition-date"></time></h2>
            <p id="nutrition-macro-key" class="muted" hidden>Logged / target</p>
          </div>
          <ul id="nutrition-progress" aria-label="Nutrition progress"></ul>
          <p id="nutrition-meal-note" class="muted" hidden></p>
          <p id="nutrition-target-note" class="muted" hidden></p>
        </section>
        <section id="nutrition-meals" aria-labelledby="nutrition-meals-title">
          <div id="nutrition-meals-heading">
            <h2 id="nutrition-meals-title">Meals</h2>
            <p id="nutrition-meal-count" class="muted" hidden></p>
          </div>
          <ul id="nutrition-meal-list"></ul>
          <p id="nutrition-meal-list-note" class="muted" hidden></p>
        </section>
      </div>
      <div id="nutrition-week-panel" hidden>
      <p id="nutrition-week-unavailable" class="muted" hidden>Week-to-date nutrition is unavailable.</p>
      <details id="nutrition-week" class="socius-card" open hidden>
        <summary><h2>Week to date</h2></summary>
        <div id="nutrition-week-content" class="socius-card-body">
          <p id="nutrition-week-range" class="muted" hidden></p>
          <p id="nutrition-week-coverage" class="muted" hidden></p>
          <p id="nutrition-week-basis" class="muted" hidden></p>
          <ul id="nutrition-week-progress" aria-label="Week-to-date nutrition progress"></ul>
          <p id="nutrition-week-meal-note" class="muted" hidden></p>
          <p id="nutrition-week-target-note" class="muted" hidden></p>
        </div>
      </details>
      </div>
      <div id="nutrition-trends-panel" hidden>
      <details id="nutrition-trends" class="socius-card" open>
        <summary><h2>Trends</h2></summary>
        <div class="socius-card-body">
          <p id="nutrition-trends-status" role="status"></p>
${chartMarkup}
          <details class="trend-method">
            <summary id="trend-history">History · 30 days</summary>
            <div class="nutrition-pair-values" role="group" aria-label="Trends period">
              <button type="button" id="nutrition-trends-30" aria-pressed="true">30 days</button>
              <button type="button" id="nutrition-trends-90" aria-pressed="false">90 days</button>
            </div>
          </details>
        </div>
      </details>
      <details id="nutrition-review" class="socius-card">
        <summary><h2 id="nutrition-review-heading">End-of-day review</h2></summary>
        <section class="socius-card-body" aria-labelledby="nutrition-review-heading">
        <p id="nutrition-review-today"></p>
        <p id="nutrition-review-pending" class="muted" hidden></p>
        <p id="nutrition-review-missing" class="muted" hidden></p>
        <div id="nutrition-cycle-pair" hidden>
          <h3>Latest completed WHOOP cycle</h3>
          <p id="nutrition-pair-window" class="muted"></p>
          <dl class="nutrition-pair-values">
            <div><dt>You logged</dt><dd id="nutrition-pair-intake"></dd></div>
            <div><dt>WHOOP estimated burn</dt><dd id="nutrition-pair-burn"></dd></div>
          </dl>
          <p id="nutrition-pair-coverage" class="muted"></p>
          <p id="nutrition-pair-update" class="muted" hidden></p>
        </div>
        </section>
      </details>
      <details id="nutrition-saved-signals" class="socius-card">
        <summary><h2>Body composition and WHOOP</h2></summary>
        <div class="socius-card-body">
          <section aria-labelledby="nutrition-measurement-heading">
            <h2 id="nutrition-measurement-heading">Latest saved body composition</h2>
            <p id="nutrition-measurement-values"></p>
            <p id="nutrition-measurement-source" class="muted" hidden></p>
          </section>
          <section aria-labelledby="nutrition-cycle-heading">
            <h2 id="nutrition-cycle-heading">WHOOP estimated calories burned</h2>
            <p id="nutrition-cycle-estimate"></p>
            <p id="nutrition-cycle-interval" class="muted" hidden></p>
            <p id="nutrition-cycle-update" class="muted" hidden></p>
          </section>
          <details id="nutrition-week-review" class="socius-card">
            <summary><h2>Recent weekly review</h2></summary>
            <div class="socius-card-body">
              <p id="nutrition-weight-trend"></p>
              <p id="nutrition-week-match-coverage" class="muted"></p>
              <p id="nutrition-week-match-window" class="muted" hidden></p>
              <ol id="nutrition-week-cycle-pairs" aria-label="Completed cycles by end time" hidden></ol>
            </div>
          </details>
        </div>
      </details>
      </div>
      <footer><time id="nutrition-read-at" class="muted"></time></footer>
    </div>
`

export const nutritionRendererScript = String.raw`
      function renderNutritionMeals(nutrition, format, setText) {
        const list = document.getElementById('nutrition-meal-list');
        const meals = nutrition.mealList;
        if (!Array.isArray(meals?.entries)) {
          list.replaceChildren();
          setText('nutrition-meal-list-note', nutrition.mealStatus === 'no_records' ? '' : 'Meal details are unavailable.');
          return;
        }
        const openMeals = new Set(Array.from(list.querySelectorAll('details[open]'), el => el.dataset.meal));
        const timingLabels = {
          breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack',
          pre_workout: 'Pre-workout', post_workout: 'Post-workout',
        };
        const rows = meals.entries.map(meal => {
          const entry = document.createElement('li');
          const details = document.createElement('details');
          details.className = 'socius-card';
          details.dataset.meal = meal.id;
          details.open = openMeals.has(meal.id);

          const summary = document.createElement('summary');
          const labels = document.createElement('div');
          labels.className = 'nutrition-meal-summary';
          const title = document.createElement('span');
          const timing = String(meal.timing || '').toLowerCase().replace('-', '_');
          title.textContent = Object.hasOwn(timingLabels, timing) ? timingLabels[timing] : meal.items[0]?.food || 'Saved meal';
          const values = document.createElement('span');
          values.className = 'muted';
          const label = (value, unit) => Number.isFinite(value) ? format.format(value) + ' ' + unit : '— ' + unit;
          values.textContent = label(meal.calories, 'kcal') + ' · ' + label(meal.protein, 'g protein');
          labels.append(title, values);
          summary.append(labels);

          const body = document.createElement('div');
          body.className = 'socius-card-body';
          const items = document.createElement('ul');
          items.className = 'nutrition-meal-items';
          for (const item of meal.items) {
            const row = document.createElement('li');
            row.textContent = item.food + (item.portion ? ' · ' + item.portion : '');
            items.append(row);
          }
          if (meal.items.length) body.append(items);
          if (!meal.items.length || !meal.itemsComplete) {
            const note = document.createElement('p');
            note.className = 'muted';
            note.textContent = meal.items.length ? 'Some item details are unavailable.' : 'No item details saved.';
            body.append(note);
          }
          details.append(summary, body);
          entry.append(details);
          return entry;
        });
        list.replaceChildren(...rows);
        setText('nutrition-meal-list-note', meals.complete && nutrition.mealCount === meals.entries.length
          ? '' : 'Some saved meals may be missing from this list.');
      }

      function renderNutrition(nutrition) {
        const macros = [
          ['calories', 'Calories', 'kcal'], ['protein', 'Protein', 'g'],
          ['carbs', 'Carbs', 'g'], ['fat', 'Fat', 'g'],
        ];
        const validMacros = (values, isTarget) => values && macros.every(([key]) =>
          Number.isFinite(values[key]) && (isTarget ? values[key] > 0 : values[key] >= 0));
        const mealStatuses = ['available', 'no_records', 'partial', 'unavailable'];
        const targetStatuses = ['available', 'not_configured', 'unavailable'];
        const validSummary = summary => summary && mealStatuses.includes(summary.mealStatus)
          && targetStatuses.includes(summary.targetStatus)
          && (summary.mealStatus === 'unavailable' || validMacros(summary.totals, false))
          && (summary.targetStatus !== 'available' || validMacros(summary.targets, true));
        if (!validSummary(nutrition)) {
          throw new Error('Nutrition results are unavailable');
        }
        const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
        const date = document.getElementById('nutrition-date');
        date.dateTime = nutrition.date;
        date.textContent = new Intl.DateTimeFormat(undefined, {
          weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC',
        }).format(new Date(nutrition.date + 'T12:00:00Z'));
        const checked = document.getElementById('nutrition-read-at');
        const readTime = new Date(nutrition.readAt);
        checked.dateTime = nutrition.readAt;
        checked.textContent = 'Last checked ' + new Intl.DateTimeFormat(undefined, {
          hour: 'numeric', minute: '2-digit', timeZone: nutrition.timezone,
        }).format(readTime);

        const setText = (id, value) => {
          const element = document.getElementById(id);
          element.textContent = value;
          element.hidden = !value;
        };
        const count = nutrition.mealCount;
        setText('nutrition-meal-count', Number.isSafeInteger(count) && count >= 0
          ? count + (count === 1 ? ' saved meal' : ' saved meals') : '');
        const mealNotes = {
          partial: 'Showing a subtotal. Some saved meals or macro values are unavailable.',
          unavailable: 'Logged macro totals are unavailable.',
          no_records: 'No meals logged today.',
        };
        const targetNotes = {
          not_configured: 'No macro targets are set.',
          unavailable: 'Macro targets are unavailable.',
        };
        setText('nutrition-meal-note', mealNotes[nutrition.mealStatus] || '');
        setText('nutrition-target-note', targetNotes[nutrition.targetStatus] || '');
        document.getElementById('nutrition-macro-key').hidden = nutrition.targetStatus !== 'available';

        const renderRows = (summary, id, weekly = false) => {
          const entries = macros.map(([key, label, unit]) => {
            const logged = summary.mealStatus === 'unavailable' ? null : summary.totals[key];
            const target = summary.targetStatus === 'available' ? summary.targets[key] : null;
            const unitValue = value => format.format(value) + ' ' + unit;
            const row = document.createElement('li');
            row.className = 'nutrition-macro';
            const header = document.createElement('div');
            header.className = 'nutrition-macro-heading';
            const title = document.createElement('h3');
            title.textContent = label;
            const values = document.createElement('p');
            const loggedLabel = summary.mealStatus === 'partial' ? ' subtotal' : '';
            const canCompare = logged !== null && target !== null && summary.mealStatus !== 'partial';
            if (weekly) {
              const percent = canCompare ? logged / target * 100 : null;
              const comparison = Number.isFinite(percent) ? ' · ' + format.format(percent) + '%' : '';
              values.textContent = (logged === null ? '— logged' : unitValue(logged) + (loggedLabel || ' logged'))
                + ' / ' + (target === null ? '— target' : unitValue(target) + ' target') + comparison;
            } else {
              const amount = document.createElement('strong');
              amount.textContent = logged === null ? '—' : unitValue(logged) + loggedLabel;
              values.append(amount);
              if (target !== null) values.append(' / ' + unitValue(target));
              if (canCompare) {
                const difference = target - logged;
                const balance = document.createElement('span');
                balance.className = 'muted';
                balance.textContent = Math.abs(difference) < .05 ? 'Target met'
                  : unitValue(Math.abs(difference)) + (difference > 0 ? ' left' : ' over');
                values.append(document.createElement('br'), balance);
              }
            }
            header.append(title, values);
            row.append(header);
            if (canCompare) {
              const progress = document.createElement('progress');
              progress.max = target;
              progress.value = Math.min(logged, target);
              progress.setAttribute('aria-label', label + (weekly ? ' week-to-date progress' : ' progress'));
              progress.setAttribute('aria-valuetext', weekly ? values.textContent
                : unitValue(logged) + ' logged / ' + unitValue(target) + ' target');
              row.append(progress);
            }
            return row;
          });
          document.getElementById(id).replaceChildren(...entries);
        };
        renderRows(nutrition, 'nutrition-progress');
        renderNutritionMeals(nutrition, format, setText);
        const details = document.getElementById('nutrition-week');
        const week = nutrition.weekToDate;
        details.hidden = week === undefined;
        document.getElementById('nutrition-week-unavailable').hidden = week !== undefined;
        if (week !== undefined) {
          const formatDay = new Intl.DateTimeFormat(undefined, {
            weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
          });
          const start = new Date(week?.startDate + 'T00:00:00Z');
          const end = new Date(week?.endDate + 'T00:00:00Z');
          const validRange = Number.isFinite(start.valueOf()) && Number.isFinite(end.valueOf())
            && start.toISOString().slice(0, 10) === week?.startDate && end.toISOString().slice(0, 10) === week?.endDate
            && week.endDate === nutrition.date && start.getUTCDay() === 1
            && Number.isInteger(week.days) && week.days >= 1 && week.days <= 7
            && end - start === (week.days - 1) * 86400000;
          const validCoverage = week?.mealStatus === 'available'
            ? Number.isInteger(week.loggedDays) && week.loggedDays > 0 && week.loggedDays <= week.days
            : week?.mealStatus === 'no_records' ? week.loggedDays === 0 : week?.loggedDays === null;
          if (validSummary(week) && validRange && validCoverage) {
            setText('nutrition-week-range', formatDay.format(start) + (week.days === 1 ? '' : ' – ' + formatDay.format(end)));
            const elapsed = week.days + (week.days === 1 ? ' day' : ' days');
            setText('nutrition-week-coverage', week.loggedDays === null ? 'Logged-day coverage is unavailable.'
              : week.loggedDays + ' of ' + elapsed + ' with saved meals.');
            setText('nutrition-week-basis', 'Current daily targets × ' + elapsed + '.');
            setText('nutrition-week-meal-note', week.mealStatus === 'no_records' ? '' : mealNotes[week.mealStatus] || '');
            setText('nutrition-week-target-note', targetNotes[week.targetStatus] || '');
            renderRows(week, 'nutrition-week-progress', true);
          } else {
            setText('nutrition-week-range', '');
            setText('nutrition-week-coverage', '');
            setText('nutrition-week-basis', '');
            setText('nutrition-week-target-note', '');
            setText('nutrition-week-meal-note', 'Week-to-date nutrition is unavailable.');
            document.getElementById('nutrition-week-progress').replaceChildren();
          }
        }
        const measurement = nutrition.measurement;
        const measuredDay = new Date(measurement?.measuredOn + 'T12:00:00Z');
        const hasMeasurement = measurement?.status === 'available' && Number.isFinite(measuredDay.valueOf())
          && measuredDay.toISOString().slice(0, 10) === measurement.measuredOn
          && Number.isFinite(measurement.weightKg) && measurement.weightKg >= 20 && measurement.weightKg <= 500
          && (measurement.bodyFatPercent === null || (Number.isFinite(measurement.bodyFatPercent) && measurement.bodyFatPercent > 0 && measurement.bodyFatPercent < 100));
        const poundsPerKg = 2.2046226218;
        const formatMeasurement = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
        setText('nutrition-measurement-values', hasMeasurement
          ? formatMeasurement.format(measurement.weightKg * poundsPerKg) + ' lb weight · '
            + (measurement.bodyFatPercent === null ? 'Body fat unknown' : formatMeasurement.format(measurement.bodyFatPercent) + '% body fat')
          : measurement?.status === 'no_records' ? 'No saved weigh-in.' : 'Saved body composition is unavailable.');
        setText('nutrition-measurement-source', hasMeasurement ? 'Self-reported · ' + new Intl.DateTimeFormat(undefined, {
          dateStyle: 'medium', timeZone: 'UTC',
        }).format(measuredDay) : '');

        const cycle = nutrition.whoopCycle;
        const cycleStart = new Date(cycle?.startAt);
        const cycleEnd = new Date(cycle?.endAt ?? NaN);
        const cycleUpdate = new Date(cycle?.providerUpdatedAt);
        const hasTiming = ['closed', 'open_at_update', 'missing_energy'].includes(cycle?.status)
          && Number.isFinite(cycleStart.valueOf()) && Number.isFinite(cycleUpdate.valueOf())
          && (cycle?.endAt === null || Number.isFinite(cycleEnd.valueOf()) && cycleEnd > cycleStart);
        const hasEstimate = hasTiming && (cycle.status === 'closed' && cycle.endAt !== null
          || cycle.status === 'open_at_update' && cycle.endAt === null)
          && Number.isFinite(cycle.estimatedKcal) && cycle.estimatedKcal >= 0;
        const wholeKcal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
        setText('nutrition-cycle-estimate', hasEstimate
          ? wholeKcal.format(cycle.estimatedKcal) + ' kcal' + (cycle.status === 'open_at_update' ? ' so far' : '')
          : cycle?.status === 'no_records' ? 'No timed WHOOP cycle saved in the past 30 days.'
            : 'WHOOP cycle energy is unavailable.');
        const formatCycleTime = new Intl.DateTimeFormat(undefined, {
          month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone: nutrition.timezone,
        });
        setText('nutrition-cycle-interval', hasTiming ? 'Cycle started ' + formatCycleTime.format(cycleStart)
          + (cycle.endAt === null ? ' · Open at last update' : ' · Ended ' + formatCycleTime.format(cycleEnd)) : '');
        setText('nutrition-cycle-update', hasTiming ? 'Last WHOOP update ' + formatCycleTime.format(cycleUpdate)
          + (cycle.stale === true ? ' · Over 24 hours ago' : '') : '');
        const kcalLabel = value => wholeKcal.format(value) + ' kcal';
        const todayIntake = validMacros(nutrition.totals, false) && ['available', 'partial'].includes(nutrition.mealStatus)
          ? 'Today, you logged ' + kcalLabel(nutrition.totals.calories)
            + (nutrition.mealStatus === 'partial' ? ' (subtotal).' : '.')
          : nutrition.mealStatus === 'no_records' ? 'No meals logged today.' : 'Today’s logged intake is unavailable.';
        setText('nutrition-review-today', todayIntake);
        setText('nutrition-review-pending', hasTiming && cycle.endAt === null
          ? 'The latest saved WHOOP cycle was open at its last update. '
            + (hasEstimate ? 'Its burn estimate is provisional.' : 'No burn estimate is saved.')
          : hasTiming && cycle.status === 'missing_energy'
            ? 'The latest saved WHOOP cycle ended without a saved burn score.' : '');

        const review = nutrition.cycleReview;
        const pair = review?.latest;
        const pairStart = new Date(pair?.startAt);
        const pairEnd = new Date(pair?.endAt);
        const hasPair = Number.isFinite(pairStart.valueOf()) && pairEnd > pairStart &&
          Number.isFinite(pair?.estimatedKcal) && pair.estimatedKcal >= 0;
        document.getElementById('nutrition-cycle-pair').hidden = !hasPair;
        setText('nutrition-review-missing', hasPair ? '' : 'No recent completed, scored WHOOP cycle can be paired.');
        if (hasPair) {
          const intake = pair.loggedIntake;
          const showIntake = Number.isFinite(intake?.kcal) && intake.kcal >= 0;
          setText('nutrition-pair-window', formatCycleTime.format(pairStart) + ' – ' + formatCycleTime.format(pairEnd));
          setText('nutrition-pair-intake', showIntake ? kcalLabel(intake.kcal) + (intake.status === 'partial' ? ' subtotal' : '')
            : intake?.status === 'no_records' ? 'No meals logged' : 'Unavailable');
          setText('nutrition-pair-burn', kcalLabel(pair.estimatedKcal));
          const updated = new Date(pair.providerUpdatedAt);
          setText('nutrition-pair-update', Number.isFinite(updated.valueOf()) ? 'WHOOP updated ' + formatCycleTime.format(updated) : '');
          setText('nutrition-pair-coverage', (showIntake ? intake.mealCount + (intake.mealCount === 1 ? ' saved meal. ' : ' saved meals. ') : '')
            + (intake?.status === 'partial' ? 'Some entries need review or have unknown eating times or could not be verified. ' : '')
            + 'Both use this cycle’s window. Unlogged intake is unknown.');
        }

        const weekPairs = review?.week;
        const weekList = document.getElementById('nutrition-week-cycle-pairs');
        const hasMatchedWeek = Array.isArray(weekPairs) && weekPairs.length >= 6;
        weekList.hidden = !hasMatchedWeek;
        weekList.replaceChildren();
        setText('nutrition-week-match-coverage', hasMatchedWeek
          ? weekPairs.length + ' consecutive scored cycles with usable saved meals in each. Full intake is unknown.'
          : 'Weekly comparison needs at least six consecutive scored cycles covering nearly six days, with usable saved meals in each.');
        setText('nutrition-week-match-window', hasMatchedWeek
          ? formatCycleTime.format(new Date(weekPairs[0].startAt)) + ' – ' + formatCycleTime.format(new Date(weekPairs.at(-1).endAt)) : '');
        if (hasMatchedWeek) {
          for (const item of weekPairs) {
            const row = document.createElement('li');
            row.textContent = 'Ended ' + formatCycleTime.format(new Date(item.endAt)) + ' · Logged '
              + kcalLabel(item.loggedIntake.kcal) + ' · WHOOP estimated ' + kcalLabel(item.estimatedKcal);
            weekList.appendChild(row);
          }
        }
        const weightTrend = nutrition.weightTrend;
        const weightDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
        const firstWeightDate = new Date(weightTrend?.startDate + 'T12:00:00Z');
        const lastWeightDate = new Date(weightTrend?.endDate + 'T12:00:00Z');
        const signedWeight = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
        setText('nutrition-weight-trend', Number.isFinite(weightTrend?.changeKg) && lastWeightDate > firstWeightDate
          ? 'Manual weight change: ' + signedWeight.format(weightTrend.changeKg * poundsPerKg) + ' lb ('
            + weightDate.format(firstWeightDate) + ' to ' + weightDate.format(lastWeightDate) + '). Compare weigh-ins taken under similar conditions.'
          : 'Weight trend needs recent manual weigh-ins at least two weeks apart.');
        document.getElementById('nutrition-card').hidden = false;
      }
`
