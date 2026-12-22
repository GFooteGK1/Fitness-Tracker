export const trainingRecordsOrigin = 'https://www.sociusfit.com'

export const trainingProgressStyles = String.raw`
    #training-progress h3, #training-progress h4 { margin: 0; }
    #training-progress .progress-subsection { border-top: 1px solid var(--line); margin-top: .9rem; padding-top: .9rem; }
    #progress-review, #progress-signals { padding-bottom: .9rem; margin-bottom: .9rem; border-bottom: 1px solid var(--line); }
    #progress-review dl > div, #progress-signals dl > div { display: grid; grid-template-columns: minmax(5rem, 30%) 1fr; gap: .65rem; }
    #progress-review dd, #progress-signals dd { color: var(--foreground); font-variant-numeric: tabular-nums; }
    #progress-review-toggle, #progress-review-details > li { margin-top: .65rem; }
    #progress-review-details > li { padding-inline-start: .7rem; border-inline-start: .2rem solid var(--line); }
    .progress-workout-counts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .8rem; }
    .progress-workout-counts dd { color: var(--accent); font-size: 1.75rem; font-weight: 650; }
    .progress-mix > div, .progress-record { display: flex; justify-content: space-between; gap: .75rem; }
    .progress-record { align-items: start; border-bottom: 1px solid var(--line); padding-block: .7rem; overflow-wrap: anywhere; }
    .progress-record-result { text-align: end; font-variant-numeric: tabular-nums; flex: 0 0 auto; }
    .progress-record-result strong { display: block; color: var(--accent); }
    .progress-actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: .9rem; }
`

export const trainingProgressMarkup = String.raw`
    <details id="training-progress" class="socius-card">
      <summary><h2>Training progress</h2></summary>
      <div class="socius-card-body">
        <section id="progress-review" aria-labelledby="progress-review-title">
          <h3 id="progress-review-title">Plan vs. actual</h3>
          <p id="progress-review-status" class="muted section-note" role="status"></p>
          <div id="progress-review-content" hidden>
            <dl>
              <div><dt>Today plans</dt><dd id="progress-decisions"></dd></div>
              <div><dt>Linked work</dt><dd id="progress-linked"></dd></div>
              <div><dt>Schedule</dt><dd id="progress-adherence"></dd></div>
              <div><dt>Logged</dt><dd id="progress-exposure"></dd></div>
              <div><dt>Goal change</dt><dd id="progress-goal"></dd></div>
            </dl>
            <button id="progress-review-toggle" class="secondary-action" type="button"
              aria-expanded="false" aria-controls="progress-review-details">Show details</button>
            <ul id="progress-review-details" hidden></ul>
          </div>
        </section>
        <section id="progress-signals" aria-labelledby="progress-signals-title">
          <h3 id="progress-signals-title">Today’s snapshot</h3>
          <dl>
            <div><dt>Nutrition</dt><dd id="progress-nutrition" role="status"></dd></div>
            <div><dt>Recovery</dt><dd id="progress-recovery" role="status"></dd></div>
          </dl>
        </section>
        <p id="training-progress-status" class="muted" role="status" hidden></p>
        <div id="training-progress-content" hidden>
          <section aria-labelledby="training-summary-title">
            <h3 id="training-summary-title">Training summary</h3>
            <p id="progress-workout-note" class="muted section-note" hidden></p>
            <dl id="progress-workout-counts" class="progress-workout-counts" hidden>
              <div><dt id="progress-month-label"></dt><dd id="progress-month-workouts"></dd></div>
              <div><dt>Workouts all time</dt><dd id="progress-all-workouts"></dd></div>
            </dl>
            <div id="progress-mix" class="progress-subsection" hidden>
              <h4>Training mix <span class="muted">· All time</span></h4>
              <dl class="progress-mix">
                <div><dt>Strength</dt><dd id="progress-strength"></dd></div>
                <div><dt>Metcons</dt><dd id="progress-metcons"></dd></div>
                <div><dt>Cardio</dt><dd id="progress-cardio"></dd></div>
              </dl>
              <p class="muted section-note">A mixed workout can count in more than one category.</p>
            </div>
          </section>
          <section class="progress-subsection" aria-labelledby="training-records-title">
            <h3 id="training-records-title">Recent personal records</h3>
            <p id="progress-record-count" class="muted section-note" hidden></p>
            <p id="progress-record-note" class="muted section-note" hidden></p>
            <ul id="progress-recent-records"></ul>
          </section>
        </div>
        <div class="progress-actions">
          <button id="training-progress-refresh" class="secondary-action" type="button" hidden>Refresh progress</button>
          <button id="training-records-link" class="secondary-action" type="button" hidden>View all records on SociusFit</button>
        </div>
        <p id="training-records-link-status" class="muted section-note" role="status" hidden></p>
      </div>
    </details>
`

export const trainingProgressScript = String.raw`
      function setupTrainingProgress(host, timezone) {
        const panel = byId('training-progress');
        const content = byId('training-progress-content');
        const refresh = byId('training-progress-refresh');
        const recordsLink = byId('training-records-link');
        const recordsUrl = '${trainingRecordsOrigin}/pr-history';
        const number = new Intl.NumberFormat();
        const recordDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
        let supportsOpenLink = false;
        let reviewRevision = 0;
        const reviewContent = byId('progress-review-content');
        const details = byId('progress-review-details');
        const toggle = byId('progress-review-toggle');
        toggle.addEventListener('click', () => {
          details.hidden = !details.hidden;
          toggle.setAttribute('aria-expanded', String(!details.hidden));
          toggle.textContent = details.hidden ? 'Show details' : 'Hide details';
        });

        function sessionSummary(adherence) {
          const follow = adherence?.followThrough;
          if (adherence?.status === 'no_accepted_plan') return 'No accepted plan · no adherence rate';
          if (adherence?.status === 'partial') return 'Partial schedule · no adherence rate';
          if (adherence?.status !== 'available' || !follow) return 'Schedule unavailable';
          if (follow.sessionsDueForReview === 0 && adherence.totals?.chatSessionsThroughDate) return 'Chat plan · see daily decisions';
          if (follow.sessionsDueForReview === 0) return 'No sessions due for review';
          if (!Number.isInteger(follow.linkedCompletions) || !Number.isInteger(follow.sessionsDueForReview)) return 'Schedule unavailable';
          return follow.linkedCompletions + ' of ' + follow.sessionsDueForReview + ' due sessions linked';
        }

        function exposureSummary(exposure) {
          if (exposure?.status === 'no_records') return 'No workouts logged';
          if (exposure?.status === 'no_qualifying_records') return 'No qualifying resistance work logged';
          if (!['available', 'partial'].includes(exposure?.status)) return 'Resistance totals unavailable';
          const counts = exposure.counted;
          if (!counts?.physicalSets) return exposure.coverage?.notCounted?.length
            ? 'Logged, not counted yet' : 'Resistance totals unavailable';
          const reps = counts.setsWithUnknownRepetitions === counts.physicalSets || !Number.isInteger(counts.recordedRepetitions)
            ? 'reps unknown' : number.format(counts.recordedRepetitions) + ' recorded reps';
          return number.format(counts.physicalSets) + (counts.physicalSets === 1 ? ' resistance set · ' : ' resistance sets · ')
            + reps + (exposure.status === 'partial' ? ' · partial' : '');
        }

        function dailySummary(daily, shortDate) {
          const ratio = value => value?.denominator
            ? value.count + '/' + value.denominator + ' (' + Math.round(value.rate * 100) + '%)' : 'No eligible days';
          const decisions = daily?.decisions;
          const summary = !decisions ? 'Decision history unavailable' : !daily.presentedDays ? 'No recorded prescriptions'
            : 'As written ' + ratio(decisions.acceptedAsWritten) + ' · Changed ' + ratio(decisions.acceptedWithChanges)
              + ' · No decision ' + ratio(decisions.noDecision);
          byId('progress-decisions').textContent = summary;
          byId('progress-linked').textContent = !decisions ? 'Unavailable' : daily.linkedCompletion?.denominator
            ? ratio(daily.linkedCompletion) + ' of accepted training or recovery days' : 'No accepted training or recovery days';
          const lines = [];
          const plan = row => row ? row.activity + ' · ' + row.dose + ' · rest ' + row.rest : 'none';
          const value = amount => Array.isArray(amount) ? amount.map(value).join(', ')
            : amount?.unit ? amount.value + ' ' + amount.unit : amount ?? 'unknown';
          const label = key => ({ durationSeconds: 'duration (s)', restSeconds: 'rest (s)' })[key] ?? key;
          for (const day of daily?.days ?? []) {
            const prefix = shortDate(day.date) + ' · ';
            for (const version of day.versions) {
              for (const edit of version.changes ?? []) {
                lines.push(prefix + 'Draft edit · ' + plan(edit.before) + ' → ' + plan(edit.after));
              }
            }
            if (day.execution?.status === 'needs_review') lines.push(prefix + 'Linked workout needs review.');
            for (const row of day.execution?.work ?? []) {
              const changes = (row.changes ?? []).map(change =>
                label(change.field) + ' ' + value(change.before) + ' → ' + value(change.after));
              if (row.unknown?.length) changes.push('Unknown ' + row.unknown.map(label).join(', '));
              lines.push(prefix + (row.planned?.activity ?? row.actual?.activity) + ' · ' + row.status
                + (changes.length ? ' · ' + changes.join(' · ') : ''));
            }
          }
          return lines;
        }

        function renderReview(review) {
          const { adherence, resistanceExposure: exposure, goalOutcomes } = review;
          const shortDate = date => recordDate.format(new Date(date + 'T12:00:00Z'));
          const coverage = exposure?.coverage;
          const partialWeeks = coverage?.partialWeeks ?? [];
          setNote('progress-review-status', 'Month to date through ' + shortDate(review.window.observedThroughDate)
            + (partialWeeks.length ? ' · Includes partial weeks' : ''));
          byId('progress-adherence').textContent = sessionSummary(adherence);
          byId('progress-exposure').textContent = exposureSummary(exposure);
          byId('progress-goal').textContent = goalOutcomes?.reason === 'no_linked_baseline'
            ? 'No linked baseline' : 'No verified comparison';

          const lines = dailySummary(review.dailyProgramming, shortDate);
          for (const item of coverage?.notCounted ?? []) {
            lines.push(shortDate(item.date) + ' · Logged, not counted yet. ' + item.reason);
          }
          for (const week of partialWeeks) {
            lines.push('Partial week · ' + shortDate(week.observedStartsOn) + ' – ' + shortDate(week.observedEndsOn));
          }
          if (coverage?.retrievalComplete === false) lines.push('Some workout records could not be read.');
          if (exposure?.counted?.setsWithUnknownRepetitions) {
            lines.push('Sets with missing rep counts · ' + exposure.counted.setsWithUnknownRepetitions);
          }
          if (exposure?.counted?.setsWithUnknownEffort) {
            lines.push('Sets without individual effort ratings · ' + exposure.counted.setsWithUnknownEffort);
          }
          const totals = adherence?.totals;
          for (const [key, label] of Object.entries({
            openToday: 'Open today', upcoming: 'Upcoming', skipped: 'Skipped', noLinkedRecord: 'No linked workout',
            chatSessionsThroughDate: 'Planned in chat · tracked separately',
            unfinalizedEvidence: 'Awaiting completion', unverifiedCompletion: 'Unverified completion',
            completedOutsideMonth: 'Completed outside this month', observedDaysWithoutVerifiedSchedule: 'Days without a verified schedule',
          })) {
            if (totals?.[key] > 0) lines.push(label + ' · ' + totals[key]);
          }
          const sets = adherence?.reviewedSets;
          if (sets?.status === 'partial') lines.push('Set comparison is partial. Unreported work is unknown.');
          if (sets?.status === 'unavailable') lines.push('Set comparison unavailable.');
          for (const row of sets?.movements ?? []) {
            const range = row.plannedRepsPerSet;
            const reps = range.min === range.max ? range.min : range.min + '–' + range.max;
            lines.push(shortDate(row.scheduledDate) + ' · ' + row.movementId.replaceAll('_', ' ')
              + ' · Planned ' + row.plannedSets + ' × ' + reps + ' reps. '
              + row.performedSets + ' sets reported, ' + row.setsWithinRepRange + ' in range.'
              + (row.unreportedSets ? ' Unreported sets · ' + row.unreportedSets + '.' : '')
              + (row.explicitlySkipped ? ' Skipped sets · ' + row.explicitlySkipped + '.' : '')
              + (row.unknownReps ? ' Sets missing reps · ' + row.unknownReps + '.' : ''));
          }
          lines.push('A linked workout shows session follow-through. Goal change needs dated results for the same goal, protocol, unit and method.');
          details.replaceChildren(...lines.map(text => element('li', text)));
          reviewContent.hidden = false;
        }

        async function loadReview() {
          const revision = ++reviewRevision;
          const month = localDayKey(new Date()).slice(0, 7);
          reviewContent.hidden = true;
          toggle.setAttribute('aria-expanded', 'false');
          toggle.textContent = 'Show details';
          details.hidden = true;
          setNote('progress-review-status', 'Checking this month’s training…');
          try {
            const result = await host.request('tools/call', { name: 'get_monthly_training_review', arguments: { month, timezone } });
            if (host.closed || revision !== reviewRevision) return;
            const review = result?.structuredContent?.review;
            if (result?.isError || review?.schemaVersion !== 1 || review.window?.month !== month
              || review.window.timezone !== timezone || !review.window.observedThroughDate?.startsWith(month + '-')
              || month !== localDayKey(new Date()).slice(0, 7)) throw new Error('Review unavailable');
            renderReview(review);
          } catch {
            if (!host.closed && revision === reviewRevision) {
              setNote('progress-review-status', 'Monthly review unavailable. Refresh progress to try again.');
            }
          }
        }

        function renderProgress(progress) {
          if (progress?.timezone !== timezone || !progress.records) throw new Error('Progress result missing');
          const { workouts, records } = progress;
          byId('progress-workout-counts').hidden = !workouts;
          byId('progress-mix').hidden = !workouts?.totalWorkouts;
          setNote('progress-workout-note', !workouts ? 'Your training summary could not load.'
            : workouts.totalWorkouts === 0 ? 'Your first logged workout starts the picture.' : '');
          if (workouts) {
            byId('progress-month-label').textContent = 'Workouts in ' + workouts.currentMonth;
            for (const [id, value] of Object.entries({
              'progress-month-workouts': workouts.monthToDate,
              'progress-all-workouts': workouts.totalWorkouts,
              'progress-strength': workouts.strengthSessions,
              'progress-metcons': workouts.metcons,
              'progress-cardio': workouts.cardio,
            })) byId(id).textContent = number.format(value);
          }

          setNote('progress-record-count', records.monthCount === null ? 'This month’s improvement count is unavailable.'
            : records.monthCount > 0
              ? number.format(records.monthCount) + (records.monthCount === 1 ? ' improvement this month' : ' improvements this month') : '');
          setNote('progress-record-note', !Array.isArray(records.entries) ? 'Your recent personal records could not load.'
            : records.entries.length === 0 ? 'Your first results establish a baseline. Improvements will appear here.' : '');
          byId('progress-recent-records').replaceChildren(...(records.entries ?? []).map(record => {
            const item = element('li', null, 'progress-record');
            const label = element('div');
            label.append(element('strong', record.exercise), element('p', record.type, 'muted'));
            const value = element('div', null, 'progress-record-result');
            const time = element('time', recordDate.format(new Date(record.date + 'T12:00:00Z')));
            time.dateTime = record.date;
            value.append(element('strong', record.value), time);
            item.append(label, value);
            return item;
          }));
          content.hidden = false;
        }

        async function loadSignals(revision) {
          const date = localDayKey(new Date());
          const note = byId('progress-nutrition');
          note.textContent = 'Checking saved meals…';
          try {
            const result = await host.request('tools/call', { name: 'read_socius_nutrition', arguments: { timezone } });
            if (host.closed || revision !== reviewRevision) return;
            const data = result?._meta?.nutrition;
            if (result?.isError || data?.date !== date || data?.timezone !== timezone || date !== localDayKey(new Date())) {
              throw new Error('Nutrition unavailable');
            }
            const calories = data.totals?.calories;
            const protein = data.totals?.protein;
            note.textContent = data.mealStatus === 'no_records' ? 'No meals logged'
              : data.mealStatus === 'available' && Number.isFinite(calories)
                ? number.format(calories) + ' kcal logged' + (Number.isFinite(protein) ? ' · ' + number.format(protein) + ' g protein' : ' · Protein unknown')
                : 'Logged totals unavailable';
          } catch {
            if (!host.closed && revision === reviewRevision) note.textContent = 'Nutrition unavailable';
          }
        }

        async function loadProgress() {
          if (!panel.open || host.closed || refresh.disabled) return;
          refresh.disabled = true;
          void loadReview();
          void loadSignals(reviewRevision);
          content.setAttribute('aria-busy', 'true');
          setNote('training-progress-status', 'Loading your training progress…');
          try {
            const result = await host.request('tools/call', { name: 'read_socius_training_progress', arguments: { timezone } });
            if (host.closed) return;
            if (result?.isError) throw new Error('Progress read failed');
            renderProgress(result?._meta?.progress);
            setNote('training-progress-status', '');
            refresh.textContent = 'Refresh progress';
          } catch (error) {
            if (host.closed) return;
            content.hidden = true;
            setNote('training-progress-status', error?.code === -32602
              ? 'Refresh tools in SociusFit’s ChatGPT settings, then reopen the app.'
              : 'Your training progress could not load.');
            refresh.textContent = 'Try again';
          } finally {
            refresh.disabled = false;
            refresh.hidden = false;
            content.removeAttribute('aria-busy');
          }
        }

        panel.addEventListener('toggle', loadProgress);
        refresh.addEventListener('click', loadProgress);
        recordsLink.addEventListener('click', async () => {
          if (host.closed || recordsLink.hidden || recordsLink.disabled) return;
          recordsLink.disabled = true;
          setNote('training-records-link-status', '');
          try {
            if (typeof window.openai?.openExternal === 'function') {
              await window.openai.openExternal({ href: recordsUrl });
            } else if (supportsOpenLink) {
              const result = await host.request('ui/open-link', { url: recordsUrl });
              if (result?.isError) throw new Error('Records link could not open');
            }
          } catch {
            if (!host.closed) setNote('training-records-link-status', 'Could not open your records.');
          } finally {
            recordsLink.disabled = false;
          }
        });

        return {
          refresh: loadProgress,
          setCapabilities(capabilities) {
            supportsOpenLink = Boolean(capabilities.openLinks);
            recordsLink.hidden = !supportsOpenLink && typeof window.openai?.openExternal !== 'function';
          },
        };
      }
`
