---
description: HomeIQ is a calm household ledger. Warm paper, white panels, one deep-green accent, terracotta only for money still to pay. Plain rows, not cards; numbers line up.
colors:
  paper: "#f5f3ee"        # page background, theme-color
  surface: "#ffffff"      # panels, rows, dialog
  surface-2: "#efece6"    # hover, segmented-control track
  line: "#e1ddd4"         # dividers between rows
  line-strong: "#8a857b"  # input and button borders (3.6:1 on white)
  text: "#1c1b19"         # 16.9:1 on white
  muted: "#4f4c46"        # secondary text, 8.4:1 on white, 7.6:1 on paper
  accent: "#0d5546"       # primary buttons, links, active nav; white on it 8.9:1
  accent-soft: "#e2eee9"  # active nav, calculation preview, "all paid"
  due: "#9a3412"          # unpaid amounts and status, 7.3:1 on white
  due-soft: "#fcebe2"     # the "unpaid" summary panel
  ok: "#24603a"           # "paid" status, 7.2:1 on white
  focus: "#c2410c"        # focus ring
typography:
  family: "Manrope Variable (self-hosted via @fontsource-variable/manrope, SIL OFL, has Cyrillic)"
  base: "17px (1.0625rem) × --font-scale; A / A+ / A++ = 1 / 1.15 / 1.3"
  weights: "500 body, 650–750 labels and names, 800 money"
  numbers: "font-variant-numeric: tabular-nums everywhere"
  scale: "h1 1.75rem · h2 1.25rem · row names 1.0625rem · secondary 0.9–0.94rem · big total 2.25rem"
---

# HomeIQ design

## Who it is for

The owner and her mom: a non-technical person who reads fine but needs things obvious. It also has to hold up as a portfolio piece, and in about a dozen months of real use it will be opened mostly on a phone, about once a week.

## The idea

A **household ledger**, not a SaaS dashboard. Each screen is a short list of plain rows: the name on the left, money on the right, one action at the end of the row. There is one loud colour, terracotta for money still to pay; everything else is quiet. Paid is the normal state, so it is shown in calm green text with a check, never with a big badge.

## Layout

- Max width 68rem, page padding 1.25rem (1rem on phones).
- **Top bar**: brand mark + "HomeIQ", the three sections as text tabs, language and text size on the right. On phones, text size folds into an "Aa" button with a small popover; language stays visible. Plain paper background, **no `backdrop-filter`**: it would make the phone tab bar position itself inside the header.
- **Phones (below 52rem)**: the three sections move to a fixed bottom tab bar with icons, within reach of a thumb. Content gets `--tabbar-h` bottom padding; `scroll-padding-bottom` keeps focus above it.
- **Overview**: the month is the page title, with ‹ › buttons (no month/year dropdowns). Below it, one summary band: "Unpaid" big on the left (terracotta panel, or green when all is paid), month and year totals on the right. Then the flats as a ledger, the "To pay" list grouped by flat (each group with its subtotal; bills from earlier months say "Unpaid since 8 November"), one "Paid" button per row, then charts.
- **Flat page**: back link, name + address, "Set up flat" as a quiet button. This month's bills as rows with fixed money and action columns (`13rem` and `18rem`), so amounts line up. Each row's actions, in order: **Paid** (if unpaid), then **+ Add reading** (primary, when nothing was entered this month; otherwise a small "+" icon button), then **Edit** (quiet). History leaves out the current month (it is shown above) and is grouped by month, each group with its total.
- **Settings** keeps its sub-tabs (Flats, Bill types, Backup), which scroll sideways on phones.

## Components

- **Rows** (`.ledger`, `.bills`, `.due-list`, `.row-list`): one white panel with 12px radius and 1px dividers. Rows, not separate cards.
- **Buttons**: 44px minimum height, 8px radius. Primary = accent fill; secondary = white with `line-strong` border; **pay** = `accent-soft` fill with accent text (the "Paid" action, so a list of them doesn't read as a form); quiet = accent text, no border (Edit, Undo paid). Icon-only buttons always have `aria-label`.
- **Status**: `.status` = icon + words + colour (check = paid, clock = unpaid). Never colour alone.
- **Selects**: `appearance: none` with our own chevron 0.8rem from the right edge, width fitted to the text (`width: auto; min-width: 9rem`), full width only inside forms.
- **Entry dialog**: centred panel on desktop, bottom sheet on phones, sticky title bar with "Close".
- **Icons**: one-colour 24px line icons in `components/Icon.tsx`. No emoji in UI.
- **Charts**: Recharts with a series palette drawn from the app's colours (`charts/palette.ts`: deep green, ochre, slate, plum, moss, clay; never red-orange, which means "unpaid"). This year is accent green, last year dashed grey. Axis and grid use the text tokens; every chart has a text legend and a "Show as table" switch.

## Motion

Motion (`motion/react`, loaded lazily through `LazyMotion` + `src/web/motionFeatures.ts`) with one spring for everything (`bounce 0.18`, `0.4 s`), set in `main.tsx`. `MotionConfig reducedMotion="user"`: with reduced motion everything jumps to its end state.

- **Chosen option glides**: the white pill in УКР/ENG and A/A+/A++ and the green pill behind the active tab are one `layoutId` element that slides to the new choice. On phones the tab bar does not glide: the highlight simply appears on the tapped tab.
- **Months turn like pages**: the month name slides in from the side you moved towards; the previous month stays on screen, dimmed, until the next one loads.
- **Back to this month**: a soft green pill with a return arrow, next to the month on desktop and centred under it on phones; it fades in only when you are away from the current month.
- **Paid rows leave**: after "Paid", the row slides out to the right and the rows below close the gap.
- **Jump to the list**: "11 bills to pay ⌄" scrolls smoothly to the list, moves focus to its heading and briefly rings the list in green.
- Buttons press in slightly (`scale 0.97`); the "Aa" popover grows out of its button.

Never animate on page load or on scroll. Motion only answers something the person did.

## Do

- Put money on the right and keep it in tabular figures.
- One primary action per row at most; everything else quiet.
- Say status in words.
- Check 390px and 320px phones, and A++.

## Don't

- Gradients, glass, shadows on panels, coloured section backgrounds (the only tinted panels are "unpaid" and "all paid").
- Card grids with three identical tiles.
- Uppercase eyebrow labels, badges for normal states, emoji.
- Another accent colour. Blue is gone on purpose.
- `backdrop-filter` on the top bar (see Layout).
