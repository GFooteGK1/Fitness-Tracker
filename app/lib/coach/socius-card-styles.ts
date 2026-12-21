export const sociusThemeStyles = String.raw`
    :root {
      color-scheme: light dark;
      --background: light-dark(#E9EEF5, #16191D);
      --surface: light-dark(#FFFFFF, #22252A);
      --foreground: light-dark(#00173F, #E6ECF5);
      --muted: light-dark(#515863, #AAB2BF);
      --accent: light-dark(#476311, #D5F598);
      --line: light-dark(#CFD7E3, #424955);
      --action-text: light-dark(#FFFFFF, #16191D);
      --accent-soft: light-dark(#EEF4E3, #34422B);
      --warning: light-dark(#805000, #f1cd79);
      --warning-soft: light-dark(#fff4d6, #383022);
      --danger: light-dark(#a52b32, #ffadb2);
      --danger-soft: light-dark(#fff0f0, #3c272d);
    }
    :root[data-theme="light"] { color-scheme: light; }
    :root[data-theme="dark"] { color-scheme: dark; }
`

export const sociusCardStyles = String.raw`
    body { font-variant-numeric: tabular-nums; }
    :is(button, summary, a, input):focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
    body [data-error] { color: var(--danger); }
    .socius-card {
      --card-padding: clamp(1rem, 3vw, 1.5rem);
      min-width: 0;
      margin: 0 0 1rem;
      padding: var(--card-padding);
      border: 1px solid var(--line);
      border-top: .25rem solid var(--accent);
      border-radius: 1.1rem;
      background: var(--surface);
    }
    details.socius-card { padding: 0; }
    .socius-card > summary {
      display: flex;
      align-items: center;
      gap: .6rem;
      min-height: 44px;
      padding: var(--card-padding);
      border-radius: inherit;
      cursor: pointer;
      list-style: none;
      touch-action: manipulation;
    }
    .socius-card > summary > :is(h1, h2) {
      margin: 0;
      font-size: 1.15rem;
      letter-spacing: -.02em;
    }
    .socius-card > summary::-webkit-details-marker { display: none; }
    .socius-card > summary::after {
      content: '';
      flex: 0 0 .55rem;
      height: .55rem;
      margin-inline: auto .2rem;
      border: solid var(--accent);
      border-width: 0 2px 2px 0;
      transform: rotate(45deg);
    }
    .socius-card[open] > summary::after { transform: rotate(225deg); }
    .socius-card > summary:focus-visible { outline: 3px solid var(--accent); outline-offset: -4px; }
    .socius-card-body { padding: 0 var(--card-padding) var(--card-padding); }
`
