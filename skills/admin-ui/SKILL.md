---
name: admin-ui
description: "Build the foundation of an admin / back-office web UI: design tokens (colour, type, spacing, radius), app shell (sidebar, top bar, content area), core components (buttons, inputs, badges and status pills, alerts and info popovers, cards, dialogs, toasts, empty / loading / error states, data table, pagination) and page layouts (list, detail, form, settings, dashboard), with the UX rules that keep it calm, dense and consistent. Use when creating an admin panel from scratch or adding pages or components to one."
---

# Admin UI

An admin panel is a tool someone uses for hours. It should be **boring in the good sense**: every page has the same
layout, so the operator looks only at the data. Dense but calm, one accent colour, colour used for meaning only, nothing
explained on the main surface that a label could say.

This skill gives you a complete foundation. Build it once, then every page is composition.

## Non-negotiables

These two rules carry the whole system. A UI change that breaks them is not done, however good it looks.

**1. Tokenised styles: every visual value comes from a token.**
- Colour, radius, font, shadow, spacing and z-layer values live in one token layer (`references/tokens.css` + the
  Tailwind theme that maps to it). Components reference tokens (`bg-card`, `text-muted-foreground`, `rounded-md`,
  `hsl(var(--primary))`), never literal values.
- Forbidden in components and pages: hex / rgb / hsl literals, raw palette classes (`bg-blue-500`, `text-gray-400`),
  arbitrary values for things a token covers (`p-[13px]`, `rounded-[7px]`, `text-[#333]`), inline `style={{ color }}`.
  An arbitrary value is allowed only for a one-off layout size (e.g. a 224px section nav), never for colour.
- Theming (light / dark / brand) is done **only** by changing token values. If a dark-mode fix needs a component change,
  a token is missing: add it, do not special-case the component.
- A new meaning gets a new token with a name that says the meaning (`--selected`, `--warning-strong`), not the colour
  (`--light-blue`).
- Semantic typography and repeated compositions may get a named class in the component layer (`.t-label`,
  `.t-help`); a long Tailwind string copied to a third place becomes a component or such a class.

**2. Reusable components: pages compose, they do not style.**
- Every recurring piece is a component in one shared place (e.g. `components/ui/` for primitives, `components/admin/`
  for composites such as PageHeader, DataTable, FilterBar, SaveBar, StatusPill, EmptyState). Pages import them.
- **Look for the existing component first** (search the component folder) before writing markup. Extend it with a
  variant or a prop instead of copying it; a near-duplicate component is a defect.
- Variants are explicit and typed (`cva` or an equivalent map): `variant`, `size`, `tone`, `shape`. No ad-hoc
  `className` overrides to change a component's colour or size from outside; `className` is for layout (margin,
  width, grid placement) only.
- Components own their states: focus ring, disabled, pending, error, empty, loading. A page never re-implements them.
- Behaviour that repeats is a hook or helper, not copy-paste: URL table state, formatters (date, number, money),
  the status dictionary, permission checks, the save-with-toast mutation, the unsaved-changes guard.
- The rule of three: the second copy is a warning, the third copy must be extracted before the task is done.
- Keep components small and dumb: data in via props, events out via callbacks; data fetching lives in the page or a
  hook, so components stay reusable across pages.

Files:
- `references/tokens.css`: the colour, radius and font tokens (light and dark), ready to paste.
- `references/components.md`: reference implementations of the shell and the core components (React + Tailwind),
  and the plain-CSS mapping when the project does not use Tailwind.

## 0. Before you start

- Read the project first. If it already has a design system, tokens or component folder, **extend it**; do not add a
  second one. Use this skill to fill the gaps and to judge consistency.
- Default stack when you are free to choose: React with TypeScript, Tailwind CSS (`darkMode: "class"`), tokens as CSS
  variables, `class-variance-authority` + `clsx` + `tailwind-merge` (a `cn()` helper) for variants, Radix primitives for
  Dialog / DropdownMenu / Popover, `lucide-react` icons, a toast library (e.g. sonner), TanStack Query for server data.
  Check current versions and that packages are maintained before adding them; never guess a package name.
- Without Tailwind (plain CSS, another framework): keep the same tokens, sizes and anatomy; `references/components.md`
  ends with the class-to-CSS mapping.
- UI text is in the product's language. Keep it in one place (constants or the i18n catalogue), never scattered literals
  mixed with logic.

## 1. Tokens (colour, type, spacing)

Copy `references/tokens.css` into the global stylesheet and wire it into Tailwind (`colors.primary =
"hsl(var(--primary) / <alpha-value>)"`, and so on for every token). Rules:

- Colours are **bare HSL channels** in variables (`--primary: 220 44% 18%`) and are used as `hsl(var(--primary))`,
  so opacity works (`bg-primary/10`). Never put hex in these variables: `hsl(#123456)` fails silently.
- **Only tokens in components.** No raw palette classes (`bg-blue-500`, `text-red-600`) and no hex in components. A new
  meaning gets a new token.
- Separate tokens that look alike but mean different things:
  - `accent` = **hover** surface, `selected` = **current** item. Pointing at something is not being there.
  - `destructive` (text, tints) vs `destructive-fill` (button background): one red cannot be readable both as text on a
    dark surface and as a fill under white text.
  - `success-strong` / `warning-strong` for small status text on light backgrounds (amber on white is ~2:1).
  - `overlay` for modal scrims, dark in both themes; never derived from `foreground`.
  - `chart-1…6` for categorical data, separate from status colours.
  - `brand` for links and highlights, so `primary` can change without recolouring links.
- The default palette is a deep navy primary with neutral greys (light) and a blue-black surface family (dark). Swap
  the primary/brand hues for the product's brand; keep the structure and the contrast (≥ 4.5:1 for text).
- **Type:** one family (Inter or the system UI stack), base **14px** (`text-sm`); 12px (`text-xs`) for meta, filter
  labels and status pills; 11px uppercase with letter spacing for group labels; page title `text-lg font-bold`; card
  title `text-sm font-semibold`; weights 400 / 500 / 600 / 700. `tabular-nums` on every number, price, count and date
  column. Inputs use 16px on mobile (prevents iOS zoom on focus).
- **Spacing:** the 4px scale, dense: `gap-2 / 3 / 4` inside components, `gap-4` between page blocks, card body `p-4`,
  stat card `p-5`, page padding `px-6 pt-6`.
- **Radius:** `--radius: 0.5rem`; cards `rounded-lg`, buttons and inputs `rounded-md`, pills `rounded-full`.
- **Elevation:** `shadow-sm` cards, `shadow-md` menus, `shadow-2xl` dialogs and drawers. In dark mode borders do the
  separating; do not stack shadows.
- **Motion:** `transition-colors` only, skeleton pulse, respect `prefers-reduced-motion`, no transition on theme switch.
- **Layers:** content, sticky bars (`z-10/20`), overlays (`z-50`). Nested dialogs go through one stacking helper.

## 2. App shell

```
┌────────────┬──────────────────────────────────────────────┐
│ logo  h-14 │ ☰  Page title          ⌘K  🔔  ◐  (AB) user ▾ │ top bar h-14, border-b, bg-card
│────────────│──────────────────────────────────────────────│
│ Dashboard  │ [global banners: maintenance, connection lost] │
│ GROUP      │                                              │
│  ▸ Item    │  main: the only scrolling area, px-6 pt-6     │
│  ▸ Item ■  │                                              │
│ GROUP      │                                              │
│  ▸ Item    │                                              │
│────────────│                                              │
│ product v1 │                                              │
└────────────┴──────────────────────────────────────────────┘
 sidebar w-60, border-r, bg-card; hidden below md (drawer instead)
```

- Frame: `flex h-screen overflow-hidden`. Only `main` scrolls; reset its scroll on route change.
- **Sidebar** (240px): logo row `h-14 border-b px-5`; nav `flex flex-col gap-4 p-3`; groups with an optional label
  (`text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70`); item = icon (`h-4 w-4`) + label,
  `flex items-center gap-3 rounded-md px-3 py-1.5 text-sm font-medium`; inactive `text-muted-foreground
  hover:bg-accent hover:text-foreground`; active `bg-selected text-selected-foreground` + `aria-current="page"`.
  The active item is the **longest href that prefixes the current path**. Footer: product mark + short version, muted.
- **Navigation config is one typed array** `{ label | null, items: { href, label, icon, permission?, feature? }[] }[]`.
  One filter (drop items without permission or with the feature off, then empty groups) feeds the sidebar, the
  mobile drawer, the command palette, the top-bar title and the route guard. Adding a page = adding one entry.
- **Top bar** (56px, `px-6`): left: mobile menu button (`md:hidden`, ≥ 36px target) and the page title (from the nav
  config, `text-sm font-semibold truncate`); right, never shrinking: command palette trigger (⌘/Ctrl+K), notifications,
  theme toggle, user menu (initials avatar `h-7 w-7 rounded-full bg-selected`, e-mail from `sm` up; menu: e-mail,
  separator, Profile, Log out).
- **Mobile:** the same nav groups in a side drawer (Sheet) that closes on navigation. No horizontal scroll at 360px.
- No breadcrumbs in the shell: detail pages put a "Back" button in the page header.
- Settings get a second-level nav (vertical, grouped, with icons and a filter box) inside the settings layout; on
  mobile it becomes a "Settings: <current>" button that opens a drawer.

## 3. Components (full code in `references/components.md`)

| Component | Spec |
|---|---|
| **Button** | variants `default` (primary fill), `outline`, `ghost`, `destructive` (destructive-fill), `success`, `warning`; sizes `default h-9 px-4`, `sm h-8 px-3 text-xs`, `lg h-11 px-6`, `icon h-9 w-9`; `type="button"` by default; `focus-visible:ring-2 ring-ring ring-offset-2`; disabled `opacity-50 pointer-events-none`; icon `h-4 w-4` with `gap-1.5`; pending label ends in "…" ("Saving…") and the button is disabled while pending. One primary button per area. |
| **Input / Textarea / Select** | `h-10` (`h-9` in filter rows) `rounded-md border border-input bg-background px-3`, same focus ring; label above (`mb-1 block text-sm font-medium`), help below (`mt-1 text-xs text-muted-foreground`), error below (`text-xs text-destructive`, `role="alert"`, input `aria-invalid` + `aria-describedby`). Semantic types: `number` with min/max, `email`, `url`, a secret input. Use a styled select/menu component, not a bare native `<select>`, so it matches the theme. |
| **Switch / Checkbox** | switch `role="switch"` `h-5 w-9`, on `bg-primary`, off `bg-input`, optional label + description; checkbox native with `accent-primary`. |
| **Badge** | `variant` × `shape`: neutral, subtle, solid, outline, primary (10% tint), inverse; shapes `pill` (11px uppercase), `status` (12px sentence case, `px-2 py-0.5 rounded-full`), `count`. |
| **Status pill** | one dictionary maps (domain, raw value) → { label, tone }. Tones: `good` `bg-success/10 text-success`, `attention` `bg-warning/15 text-warning`, `progress` `bg-info/10 text-info`, `problem` `bg-destructive/10 text-destructive`, `neutral` `bg-muted text-muted-foreground`. Raw enum values never reach the screen; unknown values fall back to neutral with a humanised label. **Red is expensive**: new / waiting = attention, cancelled = neutral, only a real failure needing action is red. |
| **Alert (banner)** | for a persistent condition the user must act on. `flex gap-3 rounded-lg border px-4 py-3`, tone tint `border-{tone}/40 bg-{tone}/10`, tone icon `h-4 w-4 mt-0.5`, title `text-sm font-semibold`, description `text-xs text-muted-foreground`, actions on the right (`ml-auto`, `size="sm"`; primary action filled, secondary outline). Tones info / success / warning / destructive. Shown only while the condition holds; one alert per condition. |
| **Info popover** | small help next to a label: an `Info` icon button (accessible name with context, e.g. "About tax rate") opening a portaled, collision-aware popover (max ~320px, `text-xs`). Help lives here, not as prose on the page. |
| **Card / PanelCard** | `rounded-lg border bg-card shadow-sm`. PanelCard has a header strip (`bg-card-header min-h-[3.25rem] px-4 border-b`, icon + `text-sm font-semibold` title, actions `ml-auto`) above a `p-4` body. Inside a card separate blocks with dividers (`border-t pt-4 first:border-t-0`), never boxes in boxes. |
| **Page header** | left: icon (`h-5 w-5`, muted, `aria-hidden`) or a back link, title `text-lg font-bold` (one line on mobile, full text in `title`), subtitle `text-sm text-muted-foreground`; right: actions (`ml-auto flex gap-2`), primary last. Wraps on small screens (`flex-wrap`, `min-w-0`). Every page starts with it. |
| **Dialog / Sheet** | portal, scrim `bg-overlay/40`, panel `rounded-lg border bg-card shadow-2xl max-h-[calc(100dvh-2rem)]`; header `border-b px-5 py-3` (title 15px semibold + close button), scrolling body `px-5 py-4`, footer `border-t bg-muted/20 px-5 py-3 flex justify-end gap-2`. Focus trap, Esc, scrim click, focus back to the opener, scroll lock. Sizes sm…2xl. Sheet = same anatomy from the right edge. A dirty form inside asks before closing. |
| **Confirm (destructive)** | a Dialog, never native `confirm()`. Body states the **consequence** with real numbers ("12 items and their history will be deleted. This cannot be undone."), not "Are you sure?". Footer: `outline` "Cancel", then `destructive` verb ("Delete" → "Deleting…"). |
| **Toast** | one toaster (top-right, close button, rich colours); only success / error / warning / info; a few words. |
| **Empty state** | typed, it says **why** it is empty: `data` ("No customers yet" + create action), `filter` ("No results for 'q'" + "Clear filters", which clears all filters), `not-asked` (prompt to search). Dashed border, `bg-muted/30`, `py-14`, 48px icon circle, one line of next-step text. |
| **Loading / Error** | skeleton rows (`h-10 animate-pulse rounded bg-muted`, `role="status" aria-busy`), the layout does not jump; error = message + "Retry" (no retry on 403; show "You don't have access" instead). |
| **Data table** | columns `{ key, header, sortable?, align?, render }`; wrapper `rounded-lg border bg-card overflow-x-auto`; header row `h-10 text-left text-xs font-medium text-muted-foreground border-b` (no uppercase); cells `px-4 py-2 text-sm`, right-aligned numbers `tabular-nums`; rows `border-b last:border-0 hover:bg-muted/50`; sortable header cycles asc → desc → off with a chevron (faded double chevron when unsorted); optional checkbox column. Exactly one of loading / error / empty / rows renders. Empty cell = muted "—". Entity name is a `text-brand hover:underline` link; row actions on the right (icon buttons with `aria-label`, or one small "Detail →" button). |
| **Bulk bar** | appears only with a selection: `sticky top-2 z-10 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2`, "N selected", actions, "Select all M matching" once the page is fully selected (then send the filter, not IDs). |
| **Pagination** | left: page size (10/25/50/100) + "N records"; right: "Page x / y" with 32px prev/next icon buttons (`aria-label`). |
| **Tabs** | underline style: `border-b flex gap-x-6`, active `border-b-2 border-foreground font-medium`, full tablist/tabpanel ARIA. |
| **Stat card** | `p-5`, label `text-sm text-muted-foreground` + icon, value `text-2xl font-semibold tabular-nums tracking-tight`, optional delta as a status-tone text. |

## 4. Page layouts

- **Page wrapper:** `flex flex-col gap-4` (main already pads); dashboard `mx-auto max-w-7xl gap-6`.
- **List page:** PageHeader (primary action right, secondary actions `outline sm`, e.g. export) → filter row
  (`flex flex-wrap items-end gap-2 sm:gap-3`; each filter = `text-xs text-muted-foreground` label above an `h-9`
  control; search 220px and debounced ~400ms, selects 150–180px; full width on mobile) → bulk bar → data table →
  pagination. **Table state lives in the URL** (`page`, `pageSize`, `sort=field:asc`, `f_<key>`); a filter change
  resets to page 1; keep the previous rows visible while refetching. Pagination, sorting and filtering are server-side.
- **Detail page:** PageHeader with a "Back" action and the entity's key fact as subtitle → tabs → card grid
  (`grid grid-cols-1 gap-5 lg:grid-cols-3`, main content `lg:col-span-2`, facts / actions in the side column).
- **Create / edit form:** short form = one column of cards. Large entity = section nav on the left (from `lg`, ~224px,
  grouped under uppercase labels; on mobile a sticky select) and sections on the right (`h2` + one-line description,
  then cards). **Sticky save bar** at the bottom (`sticky bottom-0 border-t bg-background px-6 py-3`, safe-area
  padding): "Cancel" outline + "Save" primary, an "Unsaved changes" hint on the left. Sections that need a saved record
  are disabled with a lock icon and a tooltip saying why.
- **Settings:** `flex flex-col gap-8` of sections; each section a `fieldset` (with `min-w-0`) in a PanelCard, fields
  `gap-4`, related pairs in `grid grid-cols-1 sm:grid-cols-2 gap-4`, and its own save bar (`border-t pt-4`, one
  primary "Save <section>" button). Every save shows a toast and refreshes the data it changed.
- **Dashboard:** header → actionable alerts (only when true and permitted) → KPI strip
  (`grid gap-4 sm:grid-cols-2 lg:grid-cols-4`) → a chart card (token colours: brand stroke, dashed border-colour
  grid, 12px muted ticks, no axis lines) → recent items table (`lg:col-span-2`) beside a side card. A widget the user
  may not see is **not rendered at all**: no empty card, no error box.

## 5. UX rules

1. **Same layout everywhere.** Reuse the primitives; anything written a third time becomes a component.
2. **The main surface is not documentation.** Levels: L1 always visible (label, value, state, primary action, real
   validation); L2 an info popover; L3 guides in a dialog or drawer; L4 an alert, only when the user must act.
   No paragraphs of explanation on the page.
3. **One fact, one representation.** Status, help, setup and warning are different things; never a badge, an alert
   and a sentence all saying the same.
4. **Colour has meaning:** neutral = information, primary = selection / focus, green = success, **amber = a risk that
   needs action** (never decoration or "note"), red = error or destructive.
5. **Feedback channel:** transient success or an error while staying on the form → toast; field validation → inline
   at the field; persistent problem → alert; destructive confirmation → dialog; help → popover. One operation = one
   notification. Every mutation handles its error. No "Saved!" text next to buttons.
6. **Destructive and lasting actions** (delete, disable, reset, revoke) always go through the confirm dialog.
7. **No silent disabled primary button.** If something is missing, clicking explains or starts that step; `disabled`
   only for structurally invalid input or while pending.
8. **Status answers "of what?"** and shows persisted truth, never an unsaved draft.
9. **Permissions:** hide what the user cannot do (actions, nav, widgets); the nav item's permission is the single source
   for menu visibility and the route guard; the server enforces it anyway; 403 gets its own "no access" state.
10. **Unsaved changes:** one guard for the whole shell (nav links, log out, back / forward, closing a dirty dialog):
    "Unsaved changes will be lost" with "Stay" (outline) and "Leave without saving" (destructive).
11. **Never break the layout:** `min-w-0` on flex / grid children and fieldsets; long text `break-words`; wide content
    scrolls inside its own box; check 360px, 768px and desktop with the longest real values and an error open. The page
    never scrolls sideways.
12. **Accessibility:** visible focus ring everywhere; `aria-label` on icon-only buttons (with context: "Delete <name>");
    a label for every input; dialogs trap focus and close on Esc; `aria-current` in nav; `role="status"` /
    `role="alert"` on async states; text contrast ≥ 4.5:1; full keyboard use.
13. **Copy:** short, sentence case, operator's words; buttons are verbs ("Download CSV", "Save company details");
    pending labels end in "…"; empty states say what to do next; units shown ("12 items"); dates and numbers through one
    formatter (locale, time zone, currency in minor units); no raw enum or ID where a label exists.
14. **Five-second test:** without reading prose, a user can tell what is active, where to change it and where to save.

## 6. Building it

1. Tokens + Tailwind config + font + theme provider (class strategy, no transition on switch).
2. `cn()` and the primitives: Button, Input, Select, Switch, Badge, StatusPill, Alert, InfoPopover, Card / PanelCard,
   Dialog / Sheet / Confirm, Toaster, EmptyState, Loading / Error, Tabs.
3. Shell: nav config → Sidebar, Topbar, mobile drawer, user menu, theme toggle, command palette, route guard,
   unsaved-changes guard.
4. Page parts: PageHeader, filter row, DataTable + URL table state, Pagination, BulkBar, SaveBar, StatCard.
5. One page of each kind (list, detail, form, settings, dashboard) as the reference for the rest.

## 7. Definition of done for UI work

- [ ] Only tokens: `grep` the change for hex / rgb / raw palette classes / colour arbitrary values / inline colour
      styles finds nothing; light and dark both checked.
- [ ] Built from the shared components; no new near-duplicate; anything used three times is extracted; no
      `className` overrides of a component's colour or size.
- [ ] Every async surface has loading, empty (typed) and error states.
- [ ] Destructive actions use the confirm dialog with the real consequence.
- [ ] Icon-only buttons have contextual `aria-label`s; all inputs have labels; keyboard and focus work.
- [ ] No horizontal scroll at 360px; long values and open errors do not break the layout.
- [ ] Status pills come from the dictionary; no raw values on screen.
- [ ] Each mutation: pending state, one success notification, handled error.
- [ ] Evidence in a real browser (DOM / console / network text), both themes, desktop and mobile width.
