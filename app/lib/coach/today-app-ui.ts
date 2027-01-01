import { activityRendererScript, activityStyles, mcpHostBridgeScript, activityCardMarkup } from './activity-app-ui'
import { nutritionCardMarkup, nutritionRendererScript, nutritionStyles } from './nutrition-app-ui'
import { chartScript } from './nutrition-chart-ui'
import { sociusCardStyles, sociusThemeStyles } from './socius-card-styles'
import { trainingProgressMarkup, trainingProgressScript, trainingProgressStyles } from './training-progress-app-ui'

/** A self-contained MCP Apps resource. Athlete data arrives only through the host's tool bridge. */
export const sociusTodayHtml = String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Today | SociusFit</title>
  <style>
${sociusThemeStyles}
${sociusCardStyles}
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body { overflow: hidden; }
    body {
      margin: 0;
      background: var(--background);
      color: var(--foreground);
      font: 1rem/1.55 system-ui, sans-serif;
    }
    #dashboard-scroll {
      --page-top-gutter: 1.25rem;
      --page-inline-gutter: 1rem;
      --page-bottom-gutter: 1.5rem;
      --bottom-clearance: max(var(--host-safe-bottom, 0px), env(safe-area-inset-bottom, 0px), var(--composer-clearance, 0px));
      height: 100vh;
      height: 100dvh;
      overflow-y: auto;
      overscroll-behavior-y: contain;
      scroll-padding-block: max(var(--page-top-gutter), var(--host-safe-top, 0px)) var(--bottom-clearance);
    }
    #dashboard-scroll:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    /* The fullscreen ChatGPT composer and bottom navigation can cover the iframe on phones. */
    :root[data-host-platform="mobile"] #dashboard-scroll { --composer-clearance: 9rem; }
    @media (max-width: 42rem) {
      #dashboard-scroll { --composer-clearance: 9rem; }
    }
    main {
      max-width: 62rem;
      margin: auto;
      padding:
        max(var(--page-top-gutter), var(--host-safe-top, 0px), env(safe-area-inset-top, 0px))
        max(var(--page-inline-gutter), var(--host-safe-right, 0px), env(safe-area-inset-right, 0px))
        calc(var(--page-bottom-gutter) + var(--bottom-clearance))
        max(var(--page-inline-gutter), var(--host-safe-left, 0px), env(safe-area-inset-left, 0px));
      overflow-wrap: anywhere;
    }
    header { margin: .5rem 0 1.25rem; }
    .brand {
      margin: 0 0 .45rem;
      color: var(--accent);
      font-weight: 700;
    }
    h1, h2, h3, p { margin: 0; }
    h1 {
      font-size: clamp(2.4rem, 8vw, 4rem);
      line-height: 1.05;
      letter-spacing: -.06em;
    }
    h2 { font-size: 1.15rem; letter-spacing: -.02em; }
    h3 { font-size: 1.05rem; line-height: 1.35; }
    #today-date { display: block; margin-top: .45rem; }
    .muted, time, dd { color: var(--muted); }
    .section-note, .status-label { margin-top: .45rem; }
    ul { list-style: none; padding: 0; margin: 0; }
    .entry {
      margin-top: .8rem;
      padding-top: .8rem;
      border-top: 1px solid var(--line);
    }
    .entry > p, .entry > time { display: block; margin-top: .22rem; }
    .entry-heading { display: flex; flex-wrap: wrap; gap: .35rem .65rem; align-items: baseline; }
    .entry-state { color: var(--accent); font-weight: 600; }
    .metrics { display: grid; gap: .2rem; margin-top: .35rem; }
    .metrics li { color: var(--foreground); }
    .recovery-state {
      display: inline-block;
      margin-top: .6rem;
      padding: .16rem .55rem;
      border-radius: .45rem;
      color: var(--muted);
    }
    .recovery-state[data-state="stale"], .recovery-state[data-state="unverified"] {
      color: var(--warning);
      background: var(--warning-soft);
    }
    .whoop-gauges {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: .4rem;
      margin-top: 1rem;
    }
    .whoop-gauge {
      display: flex;
      flex-direction: column;
      align-items: center;
      margin: 0;
      text-align: center;
      --gauge-color: var(--accent);
    }
    .whoop-gauge.sleep { --gauge-color: light-dark(#2a6397, #89c0f4); }
    .whoop-gauge.strain { --gauge-color: light-dark(#66509d, #c7a9f8); }
    .whoop-gauge[data-zone="moderate"] { --gauge-color: var(--warning); }
    .whoop-gauge[data-zone="low"] { --gauge-color: var(--danger); }
    .whoop-dial {
      display: grid;
      order: -1;
      width: min(100%, 5.25rem);
      aspect-ratio: 1;
      place-items: center;
      border-radius: 50%;
      background: conic-gradient(from 202deg, var(--gauge-color) var(--gauge-angle, 0deg), var(--line) 0 316deg, transparent 0);
      color: var(--foreground);
      font-variant-numeric: tabular-nums;
    }
    .whoop-dial strong {
      display: grid;
      width: calc(100% - .65rem);
      aspect-ratio: 1;
      place-items: center;
      border-radius: 50%;
      background: var(--surface);
      font-size: clamp(1rem, 4.5vw, 1.35rem);
      line-height: 1;
    }
    .whoop-gauge dt { margin-top: .15rem; }
    .whoop-gauge-note { display: block; color: var(--warning); font-weight: 400; font-size: .85rem; }
    .whoop-gauge-alternative {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .recovery-metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 7.75rem), 1fr));
      gap: .45rem;
      margin-top: .85rem;
    }
    .recovery-metrics > div {
      min-width: 0;
      margin: 0;
      padding: .6rem .65rem;
      border: 1px solid var(--line);
      border-radius: .6rem;
    }
    .recovery-metrics dd, .workout-recovery dd {
      color: var(--foreground);
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    .recovery-metrics dt { color: var(--muted); }
    .workout-recovery { margin-top: .9rem; padding-top: .8rem; border-top: 1px solid var(--line); }
    .workout-recovery > p { margin-top: .35rem; }
    .workout-recovery dd time { display: block; font-weight: 400; }
    .recovery-timing { margin-top: .7rem; }
    .recovery-timing > summary {
      min-height: 44px;
      padding-block: .55rem;
      cursor: pointer;
    }
    .recovery-timing > summary:focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
    dl { margin: .55rem 0 0; }
    dl > div { margin-top: .5rem; }
    dt { font-weight: 600; }
    dd { margin: 0; }
    button {
      min-width: 44px;
      min-height: 44px;
      padding: .65rem .95rem;
      border: 1px solid transparent;
      border-radius: .7rem;
      background: var(--accent);
      color: var(--action-text);
      cursor: pointer;
      font: inherit;
      font-weight: 650;
      touch-action: manipulation;
    }
    button:hover:not(:disabled) { text-decoration: underline; }
    button:focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
    button:disabled { opacity: .7; cursor: wait; }
    #retry { margin-top: .65rem; }
    #schedule-card { border-top-width: .35rem; }
    #schedule-label { font-weight: 700; color: var(--accent); }
    #schedule-label[data-warning] { color: var(--warning); }
    #schedule-title { margin-top: .3rem; font-size: clamp(1.5rem, 5.5vw, 2rem); line-height: 1.18; }
    #schedule-program { margin-top: .3rem; }
    #schedule-next { margin-top: 1rem; font-weight: 600; }
    #current-week { border-top: 1px solid var(--line); }
    #current-week-days > li { margin-top: .45rem; border-top: 1px solid var(--line); }
    #current-week-days [aria-current="date"] { background: var(--accent-soft); border-radius: .5rem; }
    .week-day { display: grid; grid-template-columns: 4.4rem minmax(0, 1fr) auto; gap: .45rem;
      min-height: 44px; align-items: center; padding: .4rem; }
    summary.week-day { cursor: pointer; list-style: none; touch-action: manipulation; }
    summary.week-day::-webkit-details-marker { display: none; }
    summary.week-day::after { content: '+'; color: var(--accent); font-size: 1.25rem; }
    details[open] > summary.week-day::after { content: '−'; }
    summary.week-day:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    .week-day time, .week-day strong { display: block; }
    .week-day .warning { color: var(--warning); }
    .week-dose { padding: 0 .5rem .8rem; }
    #today-refresh { display: block; margin-top: .6rem; }
    #today-content > details.socius-card { border-top: 1px solid var(--line); }
    #check-in-panel { border-top: 1px solid var(--line); }
    #check-in-panel > summary { color: var(--accent); font-weight: 700; }
    #check-in-answers li { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; justify-content: space-between; }
    #check-in-answers progress { width: 38%; max-width: 10rem; accent-color: var(--accent); }
    #food-snapshot { margin: .75rem 0; border-block: 1px solid var(--line); padding-block: .75rem; }
    #food-snapshot h3 { font-size: 1rem; margin: 0; }
    #food-snapshot p { margin: .35rem 0 0; }
    #food-totals { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(6rem, 100%), 1fr)); gap: .6rem; margin: .6rem 0 0; }
    #food-totals dt { color: var(--muted); }
    #food-totals dd { margin: .15rem 0 0; font-size: 1.1rem; font-weight: 650; font-variant-numeric: tabular-nums; }
    #check-in-status { margin-top: .75rem; }
    #check-in-status[data-error] { color: var(--danger); }
    .bullets { list-style: disc; padding-inline-start: 1.2rem; }
    #saved-review {
      margin-bottom: 1rem;
      padding: .75rem;
      border-inline-start: .25rem solid var(--warning);
      border-radius: .45rem;
      background: var(--warning-soft);
    }
    #training-session .workout-phase { border-top: 1px solid var(--line); padding-top: .75rem; }
    #training-session .workout-phase li + li { margin-top: .65rem; }
    #workout-date { margin-top: .45rem; }
    .workout-phase { margin-top: 1rem; }
    .workout-phase h4 { margin: 0; font-size: 1rem; }
    .secondary-action { color: var(--accent); border-color: var(--line); background: var(--surface); }
    #whoop-refresh-status:empty { margin: 0; }
    #nutrition-refresh, #nutrition-retry, #nutrition-load:not(:empty) { margin-top: .65rem; }
    #load-error { color: var(--danger); border-top-color: var(--danger); background: var(--danger-soft); }
    footer { color: var(--muted); }
    @media (min-width: 42rem) {
      #dashboard-scroll {
        --page-top-gutter: 2rem;
        --page-inline-gutter: 1.75rem;
        --page-bottom-gutter: 2rem;
      }
    }
${activityStyles}
${trainingProgressStyles}
    @media (max-width: 23rem) {
      .view-switch { gap: .25rem; flex-wrap: wrap; }
      .view-switch button { padding-inline: .125rem; }
    }
    @media (max-height: 38rem) {
      #dashboard-scroll { --page-top-gutter: .5rem; }
      header { margin: 0 0 .75rem; }
      .brand { margin-bottom: .15rem; }
    }
${nutritionStyles}
  </style>
</head>
<body data-view="today">
  <div id="dashboard-scroll" role="region" aria-label="SociusFit dashboard" tabindex="0">
  <main>
    <header>
      <p class="brand">SociusFit</p>
      <h1 id="view-title">Today</h1>
      <time id="today-date" hidden></time>
      <nav id="view-switch" class="view-switch" aria-label="SociusFit views" hidden>
        <button id="show-today" type="button" aria-pressed="true" aria-controls="today-content">Today</button>
        <button id="show-activity" type="button" aria-pressed="false" aria-controls="activity-content" hidden>History</button>
        <button id="show-nutrition" type="button" aria-pressed="false" aria-controls="nutrition-content" hidden>Nutrition</button>
      </nav>
    </header>
    <p id="loading" class="muted" role="status">Loading your saved training…</p>
    <section id="load-error" class="socius-card" hidden>
      <p id="error-message" role="alert"></p>
      <button id="retry" type="button">Try again</button>
    </section>
    <div id="today-content" hidden>
      <div id="saved-review" role="alert" hidden>
        <h3 id="saved-review-title"></h3>
        <p id="saved-review-reason" class="section-note" hidden></p>
      </div>
      <section id="schedule-card" class="socius-card" aria-labelledby="schedule-title">
        <div role="status" aria-atomic="true">
          <p id="schedule-label"></p>
          <h2 id="schedule-title"></h2>
          <p id="schedule-program" class="muted"></p>
        </div>
        <p id="schedule-next"></p>
        <details id="accepted-plan-details" class="recovery-timing" hidden>
          <summary>Session details</summary>
          <ul id="sessions"></ul>
        </details>
        <details id="daily-notes" class="recovery-timing" hidden>
          <summary>How I feel</summary>
          <ul id="daily-note-list" class="bullets"></ul>
        </details>
        <details id="check-in-panel" class="recovery-timing" hidden>
          <summary>Morning check-in</summary>
          <p id="check-in-scale" class="muted"></p>
          <ul id="check-in-answers" class="bullets"></ul>
        </details>
        <p id="check-in-status" role="status" class="muted"></p>
        <section id="food-snapshot" aria-labelledby="food-title" hidden>
          <h3 id="food-title">Food logged</h3>
          <p id="food-status" class="muted" role="status"></p>
          <dl id="food-totals" hidden>
            <div><dt>Meals</dt><dd id="food-count"></dd></div>
            <div><dt>Energy</dt><dd id="food-energy"></dd></div>
            <div><dt>Protein</dt><dd id="food-protein"></dd></div>
          </dl>
        </section>
        <button id="today-refresh" type="button" class="secondary-action">Refresh Today</button>
        <p id="today-refresh-status" role="status"></p>
      </section>
      <section id="current-week" class="socius-card" aria-labelledby="current-week-title" hidden>
        <h2 id="current-week-title">Current week</h2>
        <p id="current-week-status" class="muted" role="status"></p>
        <ul id="current-week-days"></ul>

      </section>
      <details id="training-session" class="socius-card" hidden>
        <summary><h2>Saved draft</h2></summary>
        <div class="socius-card-body">
          <article id="saved-session-draft" aria-labelledby="saved-session-title" hidden>
            <p id="saved-session-kind" class="entry-state"></p>
            <h3 id="saved-session-title"></h3>
            <p id="saved-session-decision" class="section-note" hidden></p>
            <p id="saved-session-change" class="section-note muted" hidden></p>
            <p id="saved-session-objective"></p>
            <p id="saved-session-adjustment" class="section-note"></p>
            <div id="saved-session-phases"></div>
            <dl class="workout-phase">
              <div><dt>Scale when</dt><dd id="saved-session-scale"></dd></div>
              <div><dt>Stop when</dt><dd id="saved-session-stop"></dd></div>
            </dl>
            <details class="recovery-timing workout-phase">
              <summary>Why this session</summary>
              <dl>
                <div><dt>Goal</dt><dd id="saved-session-goal"></dd></div>
                <div><dt>Four-week review</dt><dd id="saved-session-review"></dd></div>
                <div><dt>Rationale</dt><dd id="saved-session-rationale"></dd></div>
                <div><dt>Workout dates used</dt><dd id="saved-session-sources"></dd></div>
              </dl>
              <p id="saved-session-history" class="section-note muted" hidden>Some saved workout evidence is unavailable.</p>
            </details>

          </article>
        </div>
      </details>
      <details id="whoop-panel" class="socius-card" open>
        <summary><h2 id="recovery-title">WHOOP</h2></summary>
        <div class="socius-card-body">
          <p id="recovery-status" class="recovery-state"></p>
          <p id="recovery-note" class="muted status-label" hidden></p>
          <dl id="whoop-gauges" class="whoop-gauges">
            <div class="whoop-gauge sleep">
              <dt>Sleep<span id="sleep-note" class="whoop-gauge-note" hidden>Earlier WHOOP data</span></dt>
              <dd class="whoop-dial"><strong id="sleep-score-value"></strong><span class="whoop-gauge-alternative" hidden>Unavailable</span></dd>
            </div>
            <div id="recovery-overview" class="whoop-gauge">
              <dt>Recovery<span id="recovery-score-note" class="whoop-gauge-note" hidden>Earlier WHOOP data</span></dt>
              <dd class="whoop-dial"><strong id="recovery-percent"></strong><span class="whoop-gauge-alternative" hidden>Unavailable</span></dd>
            </div>
            <div class="whoop-gauge strain">
              <dt>Strain<span id="strain-note" class="whoop-gauge-note" hidden>Earlier WHOOP data</span></dt>
              <dd class="whoop-dial"><strong id="strain-score-value"></strong><span class="whoop-gauge-alternative" hidden>Unavailable</span></dd>
            </div>
          </dl>
          <details id="whoop-details" class="recovery-timing" hidden>
            <summary>WHOOP details</summary>
            <dl id="recovery-metrics" class="recovery-metrics" hidden></dl>
            <dl id="recovery-dates"></dl>
            <section id="workout-recovery" class="workout-recovery" aria-labelledby="workout-recovery-title" hidden>
              <h3 id="workout-recovery-title">Last workout comparison</h3>
              <p id="workout-recovery-note" class="muted" hidden></p>
              <dl id="workout-recovery-metrics" hidden></dl>
            </section>
          </details>
          <button id="whoop-refresh" class="secondary-action" type="button">Check for saved updates</button>
          <p id="whoop-refresh-status" class="section-note muted" role="status"></p>
          <p class="section-note muted">To import from WHOOP, select <strong>Sync Now</strong> under WHOOP in your SociusFit profile.</p>
          <button id="whoop-settings" class="secondary-action" type="button" hidden>Open WHOOP settings</button>
          <p id="whoop-settings-status" class="section-note muted" role="status" hidden></p>
        </div>
      </details>
      <details id="last-workout" class="socius-card">
        <summary><h2 id="recent-title">Last workout logged</h2></summary>
        <div class="socius-card-body">
          <time id="workout-date" hidden></time>
          <p id="workout-rpe" class="muted section-note" hidden></p>
          <p id="recent-note" class="muted section-note" hidden></p>
          <section id="workout-warmup" class="workout-phase" aria-labelledby="workout-warmup-title" hidden>
            <h3 id="workout-warmup-title">Warm-up</h3>
            <ul id="recent-warmup"></ul>
          </section>
          <section id="workout-main" class="workout-phase" aria-labelledby="workout-main-title" hidden>
            <h3 id="workout-main-title">Main work</h3>
            <ul id="recent"></ul>
          </section>
        </div>
      </details>
      <footer>Read from SociusFit <time id="read-at"></time></footer>
    </div>
    <section id="activity-content" aria-labelledby="view-title" hidden>
${trainingProgressMarkup}
      <div class="activity-toolbar">
        <label class="activity-date-field" for="activity-date">Workout and meal date
          <input id="activity-date" type="date" min="0001-01-01" required>
        </label>
        <button id="activity-refresh" class="secondary-action" type="button">Refresh day</button>
      </div>
      <p id="activity-load" class="muted" role="status"></p>
      <button id="activity-retry" type="button" hidden>Try again</button>
${activityCardMarkup}
    </section>
    <section id="nutrition-content" aria-labelledby="view-title" hidden>
      <p id="nutrition-load" class="muted" role="status"></p>
      <button id="nutrition-retry" type="button" hidden>Try again</button>
${nutritionCardMarkup}
      <button id="nutrition-refresh" class="secondary-action" type="button" hidden>Refresh totals</button>
    </section>
  </main>
  </div>
  <script>
    (() => {
      const byId = id => document.getElementById(id);
${activityRendererScript}
${nutritionRendererScript}
${chartScript}
${trainingProgressScript}
${mcpHostBridgeScript}
      const dashboardScroll = byId('dashboard-scroll');
      const host = createMcpHostBridge({
        onClosed: stopRefreshTimers,
        onHostContext(context) {
          const root = document.documentElement;
          if (['mobile', 'desktop', 'web'].includes(context?.platform)) {
            root.dataset.hostPlatform = context.platform;
          }
          for (const edge of ['top', 'right', 'bottom', 'left']) {
            const inset = context?.safeAreaInsets?.[edge];
            if (Number.isFinite(inset) && inset >= 0) {
              root.style.setProperty('--host-safe-' + edge, inset + 'px');
            }
          }
        },
      });
      const activityDate = byId('activity-date');
      const ratingNames = ['stress', 'fatigue', 'sleep', 'soreness', 'motivation'];
      const relativeRatings = {
        lower: 'Lower than usual', usual: 'Usual', higher: 'Higher than usual',
        worse: 'Worse than usual', better: 'Better than usual',
      };
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const trainingProgress = setupTrainingProgress(host, timezone);
      let initialized = false;
      let activityRequest = 0;
      let activeView = 'today';
      let nutritionRefresh = null;
      let nutritionInFlight = null;
      let lastNutritionReadAt = null;
      const nutritionIntervalMs = 30_000;
      let nutritionSignInRequired = false;
      let dayTimer = null;
      let deviceDay = localDayKey(new Date());
      let dayRevision = 0;
      let todayReadRevision = 0;
      let lastTrainingReadAt = null;
      let whoopRefreshInFlight = false;
      let whoopSignInRequired = false;
      let whoopRefreshTimer = null;
      let lastWhoopReadAt = null;
      let displayedWhoopReadings = null;
      let displayedWorkoutRecoveryKey = null;
      let supportsOpenLink = false;
      const whoopRefreshMinAgeMs = 30_000;
      const whoopRefreshIntervalMs = 120_000;

      function element(tag, text, className) {
        const node = document.createElement(tag);
        if (typeof text === 'string') node.textContent = text;
        if (className) node.className = className;
        return node;
      }

      function setNote(id, message) {
        const target = byId(id);
        target.textContent = message || '';
        target.hidden = !message;
      }

      function setTime(node, value, dateOnly) {
        if (typeof value !== 'string') return false;
        const date = new Date(dateOnly ? value + 'T12:00:00Z' : value);
        if (!Number.isFinite(date.getTime())) return false;
        const options = dateOnly
          ? { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }
          : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
        node.dateTime = value;
        node.textContent = new Intl.DateTimeFormat(undefined, options).format(date);
        return true;
      }

      // A cached v23 card can outlive its server. v22 supplied dated sessions
      // and validated drafts, but could not certify rest, absence or workout links.
      function withLegacySchedule(today) {
        if (Object.hasOwn(today, 'schedule') || !today.sessions.length) return today;
        const sessions = today.sessions.map(session => session.status === 'completed'
          ? { ...session, status: 'unverified' } : session);
        const status = ['unverified', 'planned', 'skipped'].find(state => sessions.some(row => row.status === state));
        return { ...today, sessions, schedule: { status } };
      }

      function renderAcceptedPlan(today) {
        const state = today.schedule?.status;
        const upcoming = state === 'none' && today.upcomingWeek?.effectiveFrom > today.date
          ? today.upcomingWeek : null;
        const start = document.createElement('time');
        const showStart = upcoming && setTime(start, upcoming.effectiveFrom, true);
        const sessions = ['planned', 'completed', 'skipped', 'unverified'].includes(state) ? today.sessions : [];
        const planned = sessions.filter(session => session.status === 'planned');
        const titles = {
          planned: planned.length > 1 ? planned.length + ' sessions planned' : planned[0]?.title,
          completed: 'Completed · workout linked',
          skipped: 'Session skipped',
          unverified: 'Completion not verified',
          rest: 'Scheduled rest',
          none: showStart ? 'Starts ' + start.textContent : 'No current plan',
        };
        const title = Object.hasOwn(titles, state) && titles[state];
        const hasPlan = title && (state !== 'none' || showStart);
        const label = byId('schedule-label');
        label.textContent = hasPlan ? 'Accepted plan' : 'Training';
        label.toggleAttribute('data-warning', !title || state === 'unverified');
        byId('schedule-title').textContent = title || 'Schedule unavailable';
        setNote('schedule-program', showStart ? upcoming.title : hasPlan ? today.schedule.programTitle : null);
        const scheduleNotes = {
          planned: 'Planned work · completion not yet logged.',
          unverified: 'The saved workout could not be matched to this session.',
          none: showStart ? 'No session scheduled today.' : null,
        };
        setNote('schedule-next', !title ? 'Refresh Today to check your schedule.'
          : !byId('saved-review').hidden || today.sessionDraftStatus === 'held' ? 'Review your training limits before training.'
          : scheduleNotes[state]);
        const statusLabels = { planned: 'Planned', completed: 'Completed · linked', unverified: 'Link unverified', skipped: 'Skipped' };
        byId('sessions').replaceChildren(...sessions.map(session => {
          const item = element('li', null, 'entry');
          const heading = element('div', null, 'entry-heading');
          heading.append(element('h3', session.title || 'Training session'));
          if (statusLabels[session.status]) {
            heading.append(element('span', statusLabels[session.status], 'entry-state'));
          }
          item.append(heading);
          if (session.focus) item.append(element('p', session.focus, 'muted'));
          if (session.details?.length) {
            const details = element('ul', null, 'metrics bullets');
            details.append(...session.details.map(value => element('li', value)));
            item.append(details);
          }
          return item;
        }));
        byId('accepted-plan-details').hidden = sessions.length === 0;
      }

      let renderedWeek = null;
      function renderCurrentWeek(today) {
        const week = today.currentWeek;
        const card = byId('current-week');
        const list = byId('current-week-days');
        const status = byId('current-week-status');
        card.hidden = !week || (week.status === 'none' && today.schedule?.status === 'none');
        const labels = { planned: 'Planned', completed: 'Completed · linked', skipped: 'Skipped', unverified: 'Link unverified', prior: 'Before activation' };
        const days = week?.days;
        const dateOf = date => new Date(date + 'T12:00:00Z');
        const verified = week?.status === 'accepted' && Array.isArray(days) && days.length === 7
          && days[0]?.date === week.startsOn && days[6]?.date === week.endsOn
          && dateOf(week.startsOn).getUTCDay() === 1
          && days.every((day, i) => dateOf(day?.date) - dateOf(week.startsOn) === i * 86_400_000)
          && days.some(day => day?.date === today.date)
          && days.every(day => day?.status === 'rest' || (Object.hasOwn(labels, day?.status)
            && typeof day.title === 'string' && Array.isArray(day.details)));

        if (!verified) {
          renderedWeek = null;
          status.textContent = week?.status === 'none' ? 'No accepted week for today.' : 'Current week unavailable.';
          list.replaceChildren();
          return;
        }
        // Keep focus and open disclosures when a foreground read returns the same week.
        const snapshot = JSON.stringify([today.date, week]);
        if (snapshot === renderedWeek) return;
        renderedWeek = snapshot;
        const format = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
        const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
        status.textContent = 'Accepted · ' + format.format(dateOf(week.startsOn)) + ' – ' + format.format(dateOf(week.endsOn));
        list.replaceChildren(...days.map(day => {
          const item = element('li');
          const rest = day.status === 'rest' || day.status === 'prior';
          const heading = element(rest ? 'div' : 'summary', null, 'week-day');
          const when = element('span');
          const time = element('time', weekday.format(dateOf(day.date)));
          time.dateTime = day.date;
          when.append(time);
          if (day.date === today.date) {
            item.setAttribute('aria-current', 'date');
            when.append(element('strong', 'Today', 'entry-state'));
          }
          heading.append(when);
          if (rest) {
            const note = element('span', day.status === 'prior' ? labels.prior : 'Rest', 'muted');
            if (day.status === 'rest' && day.focus) {
              if (day.title && day.title.toLowerCase() !== 'rest') note.append(element('strong', day.title));
              note.append(element('span', day.focus));
            }
            heading.append(note);
            item.append(heading);
          } else {
            const session = element('span');
            session.append(element('strong', day.title),
              element('span', labels[day.status], day.status === 'unverified' ? 'warning' : 'muted'));
            heading.append(session);
            const details = element('details');
            const body = element('div', null, 'week-dose');
            if (day.focus) body.append(element('p', day.focus));
            const lines = element('ul', null, 'metrics bullets');
            lines.append(...day.details.map(line => element('li', line)));
            body.append(lines);
            if (!day.details.length) body.append(element('p', 'No movement details available.', 'muted'));
            details.append(heading, body);
            item.append(details);
          }
          return item;
        }));
      }

      function renderSafetyReview(review) {
        const showReview = review?.reviewBeforeTraining === true && !!review.title;
        byId('saved-review').hidden = !showReview;
        setNote('saved-review-title', showReview ? review.title : null);
        setNote('saved-review-reason', showReview ? review.reason : null);
      }

      function isRating(value) {
        return Number.isInteger(value) && value >= 1 && value <= 5;
      }

      function parseAssessment(assessment) {
        if (assessment?.status === 'missing') return assessment;
        const answers = assessment?.checkIn;
        if (assessment?.status === 'saved' && answers) {
          if (assessment.scale === '1-to-5' && ratingNames.every(name => isRating(answers[name]))) return assessment;
          if (assessment.scale === 'relative-to-usual' && ratingNames.every(name =>
            (name === 'sleep' ? ['worse', 'usual', 'better'] : ['lower', 'usual', 'higher']).includes(answers[name]))) {
            return assessment;
          }
        }
        return { status: 'unavailable' };
      }

      function renderCheckIn(today) {
        const assessment = parseAssessment(today.assessment ?? { ...today.checkIn, scale: 'relative-to-usual' });
        const saved = assessment.status === 'saved';
        const relative = assessment.scale === 'relative-to-usual';
        const status = byId('check-in-status');
        status.textContent = saved ? 'Check-in saved for today.'
          : assessment.status === 'missing' ? 'No check-in saved today.' : 'Check-in unavailable.';
        status.toggleAttribute('data-error', assessment.status === 'unavailable');
        byId('check-in-panel').hidden = !saved;
        byId('check-in-scale').textContent = relative ? 'Compared with usual' : '1 (worst) to 5 (best)';
        byId('check-in-answers').replaceChildren(...(saved ? ratingNames.map(name => {
          const label = name[0].toUpperCase() + name.slice(1);
          const answer = assessment.checkIn[name];
          const row = element('li', label + ' · ' + (relative ? relativeRatings[answer] : answer + '/5'));
          if (!relative) {
            const bar = document.createElement('progress');
            bar.max = 5;
            bar.value = answer;
            bar.setAttribute('aria-hidden', 'true');
            row.append(bar);
          }
          return row;
        }) : []));
      }

      function renderTrainingSession(today) {
        const draft = today.sessionDraft;
        const kinds = { training: 'Training draft', recovery: 'Recovery draft', rest: 'Rest day draft' };
        const phases = [['warmUp', 'Warm-up'], ['mainWork', 'Main work'],
          ['supportingWork', 'Supporting work'], ['cooldown', 'Cool-down']];
        const matchesDay = draft?.date === deviceDay && today.date === deviceDay;
        const hasDraft = today.sessionDraftStatus === 'saved' && matchesDay && Object.hasOwn(kinds, draft.dayType)
          && typeof draft.title === 'string' && phases.every(([key]) => Array.isArray(draft[key]));
        const visible = byId('saved-review').hidden && hasDraft
          && (!Object.hasOwn(today, 'schedule') || today.schedule?.status === 'planned' || today.schedule?.status === 'none'
            || (today.schedule?.status === 'rest' && draft.dayType !== 'training'));
        byId('training-session').hidden = !visible;
        byId('saved-session-draft').hidden = !visible;
        byId('saved-session-kind').textContent = visible ? kinds[draft.dayType] : '';
        setNote('saved-session-decision', !visible ? null
          : today.sessionDecision === 'accepted' ? (draft.dayType === 'rest' ? 'Rest day accepted.' : 'Accepted session')
          : today.sessionDecision === 'pending' ? 'Awaiting acceptance'
          : today.sessionDecision === 'unavailable' ? 'Acceptance status unavailable.' : null);
        setNote('saved-session-change', visible && today.sessionSaveKind === 'first' ? 'Saved without edits'
          : visible && today.sessionSaveKind === 'revised' ? 'Revised after feedback' : null);
        const fields = { title: 'title', objective: 'objective', adjustment: 'checkInAdjustment', scale: 'scaleWhen',
          stop: 'stopWhen', goal: 'goal', review: 'weekReview', rationale: 'rationale' };
        for (const [id, key] of Object.entries(fields)) byId('saved-session-' + id).textContent = visible ? draft[key] : '';
        byId('saved-session-sources').textContent = visible ? draft.sourceDates?.join(', ') ?? '' : '';
        byId('saved-session-history').hidden = !visible || draft.historyComplete !== false;
        byId('saved-session-phases').replaceChildren(...(visible ? phases.flatMap(([key, label]) => {
          if (!draft[key].length) return [];
          const phase = element('section', null, 'workout-phase');
          const movements = element('ul', null, 'metrics');
          for (const work of draft[key]) {
            const item = element('li');
            item.append(element('strong', work.activity), element('p', work.dose),
              element('p', 'Effort ' + work.effort + ' · Rest ' + work.rest, 'muted'));
            movements.append(item);
          }
          phase.append(element('h4', label), movements);
          return [phase];
        }) : []));
      }

      function renderLastWorkout(workout) {
        const labels = {
          partial: 'Some saved workout details are unavailable.',
          empty: 'No completed workout is saved in the available history.',
          unavailable: 'The last completed workout is currently unavailable.',
        };
        setNote('recent-note', workout?.timing === 'same_day_order_unknown'
          ? 'Several workouts were saved that day. Their workout order could not be verified.'
          : labels[workout?.status ?? 'unavailable']);
        const date = byId('workout-date');
        date.hidden = !setTime(date, workout?.date, true);
        setNote('workout-rpe', Number.isFinite(workout?.sessionRpe) ? 'Session RPE ' + workout.sessionRpe + ' / 10' : null);
        const renderMovement = work => {
          const item = element('li', null, 'entry');
          item.append(element('h4', work.name));
          if (work.measurements.length) {
            const metrics = element('ul', null, 'metrics');
            metrics.append(...work.measurements.map(value => element('li', value)));
            item.append(metrics);
          }
          return item;
        };
        const movements = workout?.movements ?? [];
        const warmup = movements.filter(work => work.phase === 'warmup');
        const main = movements.filter(work => work.phase !== 'warmup');
        byId('recent-warmup').replaceChildren(...warmup.map(renderMovement));
        byId('recent').replaceChildren(...main.map(renderMovement));
        byId('workout-warmup').hidden = !warmup.length;
        byId('workout-main').hidden = !main.length;
      }

      function addMetric(list, label, detail) {
        const row = element('div');
        const value = element('dd');
        value.append(detail);
        row.append(element('dt', label), value);
        list.append(row);
        return value;
      }

      function isScore(value, max) {
        return Number.isFinite(value) && value >= 0 && value <= max;
      }

      function renderRecovery(recovery) {
        const readings = JSON.stringify([
          recovery.status, recovery.currentForLocalDate, recovery.recoveryScore, recovery.recoveryScoreStatus, recovery.storedDate, recovery.recoveryUpdatedAt,
          recovery.hrvMs, recovery.restingHeartRate, recovery.sleepPerformance, recovery.sleepScoreStatus,
          recovery.sleepStoredDate, recovery.sleepUpdatedAt, recovery.sleepEndedAt, recovery.sleepInBedMinutes,
          recovery.strainScore, recovery.strainStatus, recovery.strainStoredDate, recovery.strainUpdatedAt,
        ]);
        const changed = readings !== displayedWhoopReadings;
        displayedWhoopReadings = readings;
        const labels = {
          stale: 'Stale',
          unverified: 'Freshness unverified',
          unavailable: 'Unavailable',
          disconnected: 'WHOOP disconnected',
          saved: 'Saved WHOOP data',
          fresh: 'Current',
        };
        const state = byId('recovery-status');
        state.textContent = labels[recovery.status] || 'Unavailable';
        state.dataset.state = recovery.status;
        setNote('recovery-note', recovery.status === 'stale' ? 'Recovery data may be out of date.'
          : recovery.status === 'unverified' ? 'The timestamp or sync could not be verified.' : null);
        function setGauge(id, value, max, format) {
          const node = byId(id);
          const available = isScore(value, max);
          node.textContent = available ? format(value) : '—';
          node.setAttribute('aria-hidden', String(!available));
          node.nextElementSibling.hidden = available;
          node.parentElement.style.setProperty('--gauge-angle', (available ? value / max * 316 : 0) + 'deg');
        }
        const percent = value => value + '%';
        setGauge('sleep-score-value', recovery.sleepPerformance, 100, percent);
        setGauge('recovery-percent', recovery.recoveryScore, 100, percent);
        setGauge('strain-score-value', recovery.strainScore, 21, value => value.toFixed(1));
        byId('sleep-note').hidden = recovery.sleepScoreStatus !== 'stale' || !isScore(recovery.sleepPerformance, 100);
        byId('recovery-score-note').hidden = recovery.recoveryScoreStatus !== 'stale' || !isScore(recovery.recoveryScore, 100);
        byId('strain-note').hidden = recovery.strainStatus !== 'stale' || !isScore(recovery.strainScore, 21);

        const score = recovery.recoveryScore;
        const freshness = recovery.recoveryScoreStatus === 'stale' ? 'stale'
          : recovery.recoveryScoreStatus === 'unavailable' ? 'unavailable' : recovery.status;
        const progressDate = recovery.currentForLocalDate || recovery.storedDate;
        byId('progress-recovery').textContent = isScore(score, 100) && ['fresh', 'saved', 'unverified', 'stale'].includes(freshness)
          ? percent(score) + ' · ' + labels[freshness] + (progressDate ? ' · ' + progressDate : '')
          : 'Recovery unavailable';
        const zone = !isScore(score, 100) ? '' : score >= 67 ? 'high' : score >= 34 ? 'moderate' : 'low';
        byId('recovery-overview').dataset.zone = zone;
        const metrics = byId('recovery-metrics');
        metrics.replaceChildren();
        if (zone) {
          addMetric(metrics, 'Recovery zone', { high: 'High', moderate: 'Moderate', low: 'Low' }[zone]).id = 'recovery-zone';
        }
        for (const [label, value, unit] of [
          ['HRV', recovery.hrvMs, ' ms'],
          ['Resting heart rate', recovery.restingHeartRate, ' bpm'],
          ['Time in bed', recovery.sleepInBedMinutes, ' min'],
        ]) {
          if (Number.isFinite(value)) addMetric(metrics, label, String(value) + unit);
        }
        metrics.hidden = !metrics.childElementCount;

        const dates = byId('recovery-dates');
        dates.replaceChildren();
        for (const [label, value, dateOnly] of [
          ['Stored recovery date', recovery.storedDate, true],
          ['Recovery score updated', recovery.recoveryUpdatedAt, false],
          ['Stored sleep date', recovery.sleepStoredDate, true],
          ['Sleep record updated', recovery.sleepUpdatedAt, false],
          ['Sleep ended', recovery.sleepEndedAt, false],
          ['Stored day strain date', recovery.strainStoredDate, true],
          ['Strain record updated', recovery.strainUpdatedAt, false],
          ['Last successful batch timestamp', recovery.lastSyncAt, false],
        ]) {
          const time = element('time');
          if (!setTime(time, value, dateOnly)) continue;
          addMetric(dates, label, time);
        }
        dates.hidden = !dates.childElementCount;
        byId('whoop-details').hidden = metrics.hidden && dates.hidden && byId('workout-recovery').hidden;
        lastWhoopReadAt = Date.now();
        whoopSignInRequired = false;
        syncWhoopRefreshTimer();
        return changed;
      }

      function renderWorkoutRecovery(effort) {
        const comparison = byId('workout-recovery-metrics');
        comparison.replaceChildren();
        const hasRpe = Number.isFinite(effort?.rpe);
        const paired = effort?.status === 'paired' && hasRpe && isScore(effort.recoveryScore, 100);
        byId('workout-recovery').hidden = !hasRpe;
        comparison.hidden = !hasRpe;
        setNote('workout-recovery-note', hasRpe && !paired ? 'No WHOOP recovery score verified for this workout.' : null);
        if (paired) {
          const value = addMetric(comparison, 'WHOOP recovery updated before workout', effort.recoveryScore + '%');
          const updated = element('time');
          if (setTime(updated, effort.recoveryUpdatedAt, false)) value.append(updated);
        }
        if (hasRpe) {
          const value = addMetric(comparison, 'Session RPE', effort.rpe + ' / 10');
          const workoutAt = element('time');
          if (setTime(workoutAt, effort.workoutAt, false)) value.append(workoutAt);
        }
      }

      function renderToday(today) {
        if (!today || !Array.isArray(today.sessions) || !Array.isArray(today.recentWork) || !today.recovery) {
          throw new Error('Today result missing');
        }
        const date = byId('today-date');
        const hasDate = setTime(date, today.date, true);
        if (!hasDate) date.removeAttribute('datetime');
        if (hasDate && activityDate.max && activityDate.max !== today.date) {
          activityDate.max = today.date;
          if (activityDate.value > today.date) {
            activityDate.value = today.date;
            if (activeView === 'activity') void loadActivity();
          }
        }
        renderSafetyReview(today.workoutRecommendation);
        renderLastWorkout(today.lastWorkout);
        displayedWorkoutRecoveryKey = today.workoutRecoveryKey ?? null;
        renderWorkoutRecovery(today.recovery.sessionEffort);
        renderRecovery(today.recovery);
        const readAt = byId('read-at');
        readAt.hidden = !setTime(readAt, today.readAt, false);
        return hasDate;
      }

      function render(today, features) {
        const hasDate = renderToday(today);
        const training = withLegacySchedule(today);
        renderAcceptedPlan(training);
        renderCurrentWeek(today);
        const daily = today.dailyNotes;
        const notes = daily === null ? ['Notes unavailable. Refresh to try again.'] : (daily?.notes || []);
        const panel = byId('daily-notes');
        panel.hidden = notes.length === 0;
        panel.querySelector('summary').textContent = daily?.more ? 'How I feel · latest 10 notes' : 'How I feel';
        byId('daily-note-list').replaceChildren(...notes.map(note => element('li', note)));
        renderCheckIn(today);
        renderTrainingSession(training);
        const activityAvailable = features.activityEnabled === true && timezone && hasDate;
        const nutritionAvailable = features.nutritionEnabled === true && timezone;
        byId('show-activity').hidden = !activityAvailable;
        byId('show-nutrition').hidden = !nutritionAvailable;
        byId('food-snapshot').hidden = !nutritionAvailable;
        if (nutritionAvailable && activeView !== 'nutrition') void loadNutrition(false, true);
        byId('view-switch').hidden = !activityAvailable && !nutritionAvailable;
        if (activityAvailable && !activityDate.max) {
          activityDate.max = today.date;
          const latestWorkoutDate = today.lastWorkout?.date;
          activityDate.value = latestWorkoutDate ?? '';
          if (!activityDate.validity.valid) activityDate.value = today.date;
        }
      }

      function showError(message, canRetry = true) {
        byId('error-message').textContent = message;
        byId('retry').hidden = !canRetry;
      }

      function syncTodayVisibility() {
        const isToday = activeView === 'today';
        const loading = byId('retry').disabled && (!byId('today-refresh').disabled || byId('today-date').dateTime !== deviceDay);
        const failed = !!byId('error-message').textContent;
        byId('loading').hidden = !isToday || !loading;
        byId('load-error').hidden = !isToday || !failed;
        byId('today-content').hidden = !isToday || loading || failed;
        const date = byId('today-date');
        date.hidden = !isToday || loading || failed || !date.dateTime;
      }

      function refreshTraining() {
        if (activeView !== 'today' || document.visibilityState === 'hidden' || lastTrainingReadAt === null
          || Date.now() - lastTrainingReadAt < 30_000 || byId('error-message').textContent) return;
        void loadToday(true);
      }

      async function loadToday(refresh = false) {
        const retry = byId('retry');
        if (retry.disabled || host.closed) return;
        const revision = dayRevision;
        todayReadRevision += 1;
        const refreshStatus = byId('today-refresh-status');
        byId('today-refresh').disabled = refresh;
        refreshStatus.textContent = refresh ? 'Checking saved training…' : '';
        if (!refresh) byId('whoop-refresh-status').textContent = '';
        retry.disabled = true;
        byId('error-message').textContent = '';
        syncTodayVisibility();
        try {
          if (window.parent === window) {
            showError('Open SociusFit from ChatGPT to view your saved training.', false);
            return;
          }
          if (!initialized) {
            const capabilities = await host.initialize('SociusFit Today', 'fullscreen');
            trainingProgress.setCapabilities(capabilities);
            supportsOpenLink = Boolean(capabilities.openLinks);
            byId('whoop-settings').hidden = !supportsOpenLink && typeof window.openai?.openExternal !== 'function';
            initialized = true;
          }
          const result = await host.request('tools/call', {
            name: 'open_socius_today',
            arguments: { tzOffset: new Date().getTimezoneOffset() },
          });
          refreshTodayIfDateChanged();
          if (host.closed || revision !== dayRevision) return;
          if (result?.isError) {
            const reconnect = result._meta?.['mcp/www_authenticate'];
            showError(reconnect ? 'Reconnect SociusFit in ChatGPT, then try again.' : 'Your saved training is temporarily unavailable.');
            return;
          }
          if (result?._meta?.today?.date !== deviceDay) {
            showError('Could not verify today’s date. Refresh Today to check your schedule.');
            return;
          }
          render(result._meta.today, result._meta);
          lastTrainingReadAt = Date.now();
          if (refresh) refreshStatus.textContent = 'Today refreshed.';
          return result._meta.today;
        } catch {
          if (!host.closed && revision === dayRevision) showError('Could not load your saved training. Try again to reconnect to the view.');
        } finally {
          retry.disabled = false;
            byId('today-refresh').disabled = false;
          if (!host.closed && revision !== dayRevision) void loadToday();
          else syncTodayVisibility();
        }
      }

      async function refreshWhoop({ userRequested = false } = {}) {
        const date = byId('today-date').dateTime;
        if (host.closed || activeView !== 'today' || document.visibilityState === 'hidden'
          || !byId('whoop-panel').open
          || whoopRefreshInFlight || byId('retry').disabled
          || !date || byId('error-message').textContent || lastWhoopReadAt === null
          || (!userRequested && (whoopSignInRequired || Date.now() - lastWhoopReadAt < whoopRefreshMinAgeMs))) return;
        const revision = todayReadRevision;
        const refreshButton = byId('whoop-refresh');
        const refreshStatus = byId('whoop-refresh-status');
        const tzOffset = new Date().getTimezoneOffset();
        const canRender = () => !host.closed && revision === todayReadRevision
          && activeView === 'today' && document.visibilityState !== 'hidden' && new Date().getTimezoneOffset() === tzOffset;
        whoopRefreshInFlight = true;
        refreshButton.disabled = true;
        lastWhoopReadAt = Date.now();
        if (userRequested) refreshStatus.textContent = 'Checking for saved WHOOP updates…';
        try {
          const result = await host.request('tools/call', {
            name: 'open_socius_today',
            arguments: { tzOffset, whoopOnly: true },
          });
          if (refreshTodayIfDateChanged() || !canRender()) return;
          if (result?._meta?.['mcp/www_authenticate']) {
            whoopSignInRequired = true;
            syncWhoopRefreshTimer();
            refreshStatus.textContent = 'Reconnect SociusFit in ChatGPT, then check again.';
            return;
          }
          const today = result?._meta?.today;
          if (result?.isError || !today?.recovery || today.date !== date) {
            if (userRequested) refreshStatus.textContent = 'Could not check saved WHOOP data. Try again.';
            return;
          }
          if (displayedWorkoutRecoveryKey && today.workoutRecoveryKey === displayedWorkoutRecoveryKey) {
            renderWorkoutRecovery(today.recovery.sessionEffort);
          }
          const changed = renderRecovery(today.recovery);
          if (userRequested) {
            refreshStatus.textContent = today.recovery.status === 'disconnected' ? 'WHOOP is disconnected. Open your profile to reconnect.'
              : today.recovery.status === 'unavailable' ? 'No saved WHOOP readings are available.'
              : changed ? 'Showing updated WHOOP readings.' : 'Your last check found no new saved WHOOP readings.';
          }
        } catch {
          if (!refreshTodayIfDateChanged() && canRender() && userRequested) {
            refreshStatus.textContent = 'Could not check saved WHOOP data. Try again.';
          }
        } finally {
          whoopRefreshInFlight = false;
          refreshButton.disabled = false;
          if (userRequested && revision === todayReadRevision && !canRender()) refreshStatus.textContent = '';
        }
      }

      function localDayKey(date) {
        return [String(date.getFullYear()).padStart(4, '0'),
          String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
      }

      function refreshTodayIfDateChanged() {
        if (host.closed) return false;
        const now = new Date();
        const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
        window.clearTimeout(dayTimer);
        dayTimer = window.setTimeout(refreshTodayIfDateChanged, nextDay.getTime() - now.getTime());
        const currentDay = localDayKey(now);
        if (deviceDay === currentDay) return false;

        deviceDay = currentDay;
        byId('training-progress').open = false;
        byId('progress-recovery').textContent = 'Recovery unavailable';
        dayRevision += 1;
        byId('today-content').hidden = true;
        byId('today-date').hidden = true;
        byId('daily-notes').open = false;
        byId('food-snapshot').hidden = true;
        byId('nutrition-card').hidden = true;
        byId('food-totals').hidden = true;
        if (activeView === 'nutrition') void loadNutrition(true);
        byId('check-in-panel').open = false;
        byId('training-session').open = false;
        byId('accepted-plan-details').open = false;
        byId('last-workout').open = false;
        void loadToday();
        return true;
      }

      async function loadActivity() {
        if (host.closed) return;
        const call = ++activityRequest;
        const date = activityDate.value;
        const status = byId('activity-load');
        const retry = byId('activity-retry');
        byId('activity-card').hidden = true;
        retry.hidden = true;
        status.removeAttribute('data-error');
        const refresh = byId('activity-refresh');
        refresh.disabled = true;
        if (!activityDate.validity.valid) {
          status.dataset.error = '';
          status.textContent = 'Choose a date on or before today.';
          return;
        }

        status.textContent = 'Loading saved activity…';
        try {
          const result = await host.request('tools/call', {
            name: 'show_socius_activity', arguments: { date, timezone },
          });
          if (host.closed || call !== activityRequest) return;
          if (result?.isError) {
            status.dataset.error = '';
            status.textContent = result._meta?.['mcp/www_authenticate']
              ? 'Reconnect SociusFit in ChatGPT, then try again.' : 'Saved activity is temporarily unavailable.';
            retry.hidden = false;
            return;
          }
          const activity = result?._meta?.activity;
          if (activity?.date !== date || activity.timezone !== timezone) throw new Error('Activity day did not match');
          renderActivity(activity);
          refresh.disabled = false;
          status.textContent = '';
        } catch {
          if (!host.closed && call === activityRequest) {
            status.dataset.error = '';
            status.textContent = 'Could not load saved activity. Try again.';
            retry.hidden = false;
          }
        }
      }

      function stopNutritionRefresh() {
        if (nutritionRefresh !== null) window.clearInterval(nutritionRefresh);
        nutritionRefresh = null;
      }

      function stopWhoopRefresh() {
        if (whoopRefreshTimer !== null) window.clearInterval(whoopRefreshTimer);
        whoopRefreshTimer = null;
      }

      function syncWhoopRefreshTimer() {
        if (host.closed || activeView !== 'today' || document.visibilityState === 'hidden'
          || !byId('whoop-panel').open || whoopSignInRequired || lastWhoopReadAt === null
          || byId('recovery-status').dataset.state === 'disconnected') {
          stopWhoopRefresh();
        } else if (whoopRefreshTimer === null) {
          whoopRefreshTimer = window.setInterval(() => void refreshWhoop(), whoopRefreshIntervalMs);
        }
      }

      function stopRefreshTimers() {
        stopNutritionRefresh();
        stopWhoopRefresh();
        window.clearTimeout(dayTimer);
      }

      function renderFoodSnapshot(current) {
        const count = current?.mealCount;
        const empty = current?.mealStatus === 'no_records' && count === 0;
        const partial = current?.mealStatus === 'partial';
        const available = (partial && count === null) || (Number.isSafeInteger(count) && count > 0
          && (partial || current.mealStatus === 'available'));
        byId('food-totals').hidden = !available;
        setNote('food-status', empty ? 'No meals logged today.'
          : !available ? 'Food totals unavailable.'
          : partial ? 'Partial totals from saved meals.' : null);
        if (!available) return;
        const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
        byId('food-count').textContent = count === null ? 'Unknown' : String(count);
        byId('food-energy').textContent = format.format(current.totals.calories) + ' kcal';
        byId('food-protein').textContent = format.format(current.totals.protein) + ' g';
      }

      async function loadNutrition(userRequested = false, overview = false) {
        if (host.closed || (!overview && activeView !== 'nutrition') || byId('show-nutrition').hidden) return;
        if (refreshTodayIfDateChanged()) return;
        // Explicit refreshes and new Today snapshots supersede any older read.
        if (nutritionInFlight?.day === dayRevision && !overview && !userRequested) return;
        if (!overview && document.visibilityState === 'hidden') return;
        if (userRequested || overview) nutritionSignInRequired = false;
        if (nutritionSignInRequired) return;
        const request = { day: dayRevision };
        const currentRequest = () => !host.closed && request.day === dayRevision && nutritionInFlight === request;
        const card = byId('nutrition-card');
        const status = byId('nutrition-load');
        const retryButton = byId('nutrition-retry');
        const refreshButton = byId('nutrition-refresh');
        const alreadyLoaded = !card.hidden;
        nutritionInFlight = request;
        lastNutritionReadAt = null;
        if (byId('food-totals').hidden) setNote('food-status', 'Checking saved meals…');
        retryButton.hidden = true;
        refreshButton.disabled = true;
        if (!alreadyLoaded) status.textContent = 'Loading saved nutrition…';
        else if (userRequested) status.textContent = 'Refreshing totals…';
        try {
          const result = await host.request('tools/call', { name: 'read_socius_nutrition', arguments: { timezone } });
          if (!currentRequest() || refreshTodayIfDateChanged()) return;
          if (result?._meta?.['mcp/www_authenticate']) {
            renderFoodSnapshot(null);
            nutritionSignInRequired = true;
            card.hidden = true;
            refreshButton.hidden = true;
            status.textContent = 'Reconnect SociusFit in ChatGPT, then try again.';
            retryButton.hidden = false;
            return;
          }
          const current = result?._meta?.nutrition;
          if (result?.isError || current?.date !== deviceDay) throw new Error('Nutrition result missing');
          renderNutrition(current);
          renderFoodSnapshot(current);
          const changed = current.date !== chartDate;
          chartDate = current.date;
          lastNutritionReadAt = Date.now();
          if (activeView === 'nutrition' && (userRequested || changed) && !byId('nutrition-trends-panel').hidden && byId('nutrition-trends').open) void loadNutritionTrends();
          refreshButton.hidden = false;
          status.textContent = userRequested ? 'Nutrition totals refreshed.' : '';
        } catch {
          if (currentRequest()) {
            renderFoodSnapshot(null);
            status.textContent = alreadyLoaded
              ? 'Refresh unavailable. Showing the last loaded totals.' : 'Could not load saved nutrition.';
            refreshButton.hidden = true;
            retryButton.hidden = false;
          }
        } finally {
          if (nutritionInFlight === request) {
            nutritionInFlight = null;
            refreshButton.disabled = false;
          }
        }
      }

      let trendsRequest = 0;
      let trendsDays = 30;
      let chartDate = null;
      async function loadNutritionTrends() {
        const request = ++trendsRequest;
        const status = byId('nutrition-trends-status');
        const results = byId('nutrition-trends-results');
        const choice = trendsDays;
        byId('trend-history').textContent = 'History · ' + choice + ' days';
        byId('nutrition-trends-30').setAttribute('aria-pressed', String(choice === 30));
        byId('nutrition-trends-90').setAttribute('aria-pressed', String(choice === 90));
        results.hidden = true;
        status.textContent = 'Loading saved trends…';
        try {
          const result = await host.request('tools/call', { name: 'get_nutrition_trends', arguments: { days: choice, timezone } });
          if (host.closed || request !== trendsRequest) return;
          if (result?._meta?.['mcp/www_authenticate']) {
            status.textContent = 'Reconnect SociusFit in ChatGPT to see trends.';
            return;
          }
          const facts = result?.structuredContent;
          if (result?.isError || facts?.window?.days !== choice || !facts.calories || !facts.composition || !facts.whoopEnergy) {
            throw new Error('Nutrition trends missing');
          }
          const { window, calories, composition, whoopEnergy, coverage } = facts;
          const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
          const signed = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
          const labels = [
            calories.averageLoggedCalories === null ? 'No average from usable completed-day logs.'
              : format.format(calories.averageLoggedCalories) + ' kcal average on reviewed days.',
            calories.loggedDays + ' of ' + calories.elapsedDays + ' completed days with fully reviewed logs. '
              + calories.noRecordDays + ' without saved meals, ' + calories.partialDays + ' partial, ' + calories.unavailableDays + ' unavailable.',
            coverage.composition.status === 'unavailable' ? 'Manual weigh-ins unavailable.'
              : composition.measuredDays + ' of ' + choice + ' dates with manual weigh-ins.'
                + (composition.weightChangeKg === null ? '' : ' ' + signed.format(composition.weightChangeKg / 0.45359237)
                  + ' lb' + (Number.isFinite(composition.bodyFatChangePoints)
                    ? ' and ' + signed.format(composition.bodyFatChangePoints) + ' body-fat percentage points' : '')
                  + ' from '
                  + composition.first.measuredOn + ' to ' + composition.latest.measuredOn + '.'),
            whoopEnergy.observedCycles === null ? 'WHOOP cycle coverage unavailable.'
              : whoopEnergy.scoredClosedCycles + ' scored, closed cycles out of ' + whoopEnergy.observedCycles + ' saved timed cycles. '
                + coverage.whoop.cyclesWithTimedLoggedIntake + ' with timed meal logs. Device coverage unknown.',
            coverage.meals.retrievalComplete || coverage.meals.returnedRows > 0
              ? coverage.meals.unknownEatingTimeRows + ' of ' + coverage.meals.returnedRows + ' retrieved meals lack a verified eating time.'
              : 'Meal timing coverage is unavailable.',
          ];
          byId('nutrition-trends-range').textContent = window.startDate + ' to ' + window.endDate + ' · ' + window.timezone;
          byId('nutrition-trends-facts').replaceChildren(...labels.map(label => {
            const item = document.createElement('li');
            item.textContent = label;
            return item;
          }));
          const charts = result._meta?.nutritionCharts;
          const hasCharts = charts?.weeks?.length && Array.isArray(charts.measurements);
          byId('trend-graphics').hidden = !hasCharts;
          results.hidden = false;
          if (hasCharts) renderNutritionCharts(charts, facts);
          else byId('trend-details').open = true;
          status.textContent = '';
        } catch {
          if (!host.closed && request === trendsRequest) {
            results.hidden = true;
            status.textContent = 'Trends are unavailable. Choose a range under History to retry.';
          }
        }
      }
      byId('nutrition-trends').addEventListener('toggle', event => {
        if (event.currentTarget.open && activeView === 'nutrition' && !byId('nutrition-trends-panel').hidden) void loadNutritionTrends();
      });
      const nutritionButtons = Array.from(document.querySelectorAll('#nutrition-nav button'));
      for (const button of nutritionButtons) {
        button.addEventListener('click', () => {
          if (button.getAttribute('aria-pressed') === 'true') return;
          for (const option of nutritionButtons) {
            option.setAttribute('aria-pressed', String(option === button));
            byId(option.getAttribute('aria-controls')).hidden = option !== button;
          }
          if (button.dataset.nutritionView === 'trends' && byId('nutrition-trends').open) void loadNutritionTrends();
        });
      }
      for (const days of [30, 90]) {
        byId('nutrition-trends-' + days).addEventListener('click', () => {
          trendsDays = days;
          void loadNutritionTrends();
        });
      }

      function refreshNutrition() {
        void loadNutrition();
      }

      function handleForeground() {
        syncWhoopRefreshTimer();
        if (document.visibilityState === 'hidden') return;
        if (!refreshTodayIfDateChanged()) {
          refreshTraining();
        }
        refreshNutrition();
      }

      const views = ['today', 'activity', 'nutrition'];
      function openView(view) {
        const button = byId('show-' + view);
        if (activeView === view || button.hidden) return;
        activeView = view;
        document.body.dataset.view = view;
        byId('view-title').textContent = button.textContent;
        for (const key of views) {
          byId('show-' + key).setAttribute('aria-pressed', String(key === view));
          if (key !== 'today') byId(key + '-content').hidden = key !== view;
        }
        if (view === 'today' && !refreshTodayIfDateChanged()) {
          refreshTraining();
        }
        syncTodayVisibility();
        dashboardScroll.scrollTop = 0;
        syncWhoopRefreshTimer();
        stopNutritionRefresh();
        if (view === 'activity') {
          void loadActivity();
          if (byId('training-progress').open) trainingProgress.refresh();
        }
        if (view === 'nutrition') {
          // Today already fetched these totals. Reuse them only within the refresh window.
          if (chartDate !== localDayKey(new Date()) || lastNutritionReadAt === null
            || Date.now() - lastNutritionReadAt >= nutritionIntervalMs) refreshNutrition();
          nutritionRefresh = window.setInterval(refreshNutrition, nutritionIntervalMs);
        }
      }

      for (const view of views) {
        byId('show-' + view).addEventListener('click', () => openView(view));
      }
      byId('nutrition-retry').addEventListener('click', () => void loadNutrition(true));
      byId('nutrition-refresh').addEventListener('click', () => void loadNutrition(true));
      document.addEventListener('visibilitychange', handleForeground);
      window.addEventListener('focus', handleForeground);
      byId('whoop-panel').addEventListener('toggle', event => {
        if (event.currentTarget.isConnected) syncWhoopRefreshTimer();
      });
      byId('whoop-refresh').addEventListener('click', () => void refreshWhoop({ userRequested: true }));
      byId('whoop-settings').addEventListener('click', async event => {
        const button = event.currentTarget;
        if (host.closed || button.hidden || button.disabled) return;
        const url = 'https://www.sociusfit.com/profile#whoop';
        button.disabled = true;
        setNote('whoop-settings-status', null);
        try {
          if (typeof window.openai?.openExternal === 'function') {
            await window.openai.openExternal({ href: url });
          } else if (supportsOpenLink) {
            const result = await host.request('ui/open-link', { url });
            if (result?.isError) throw new Error('WHOOP settings could not open');
          }
        } catch {
          if (!host.closed) setNote('whoop-settings-status', 'Could not open your WHOOP settings.');
        } finally {
          button.disabled = false;
        }
      });
      activityDate.addEventListener('change', loadActivity);
      byId('activity-refresh').addEventListener('click', loadActivity);
      byId('activity-retry').addEventListener('click', loadActivity);

      byId('today-refresh').addEventListener('click', () => { if (!refreshTodayIfDateChanged()) void loadToday(true); });
      byId('retry').addEventListener('click', () => void loadToday());
      refreshTodayIfDateChanged();
      void loadToday();
    })();
  </script>
</body>
</html>`
