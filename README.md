# FranConnect – GoodData.UI app (native components)

**Published page:** https://suszterova-sandra.github.io/franconnect/ (GitHub Pages, built by `.github/workflows/pages.yml`
with `VITE_STATIC=1`). Visitors start as the **Demo Franchisee** (view only + export + AI, token in `src/demoUser.ts`);
**Admin** signs in with a GoodData account of the emotional-lion organization. The organization must allow the origin
`https://suszterova-sandra.github.io`.

```bash
cd franconnect_poc/embed_app
export PATH=$HOME/.nvm/versions/node/v22.14.0/bin:$PATH
npm run dev            # http://localhost:5181  (allowed CORS / embedding origin of the FranConnect org – keep the port)
```

The dev server serves `/app/config` with the API token from `franconnect_poc/.env` (local only). Production:
FranConnect's backend issues a JWT for the logged-in user.

**Layout:** collapsible left panel with the dashboards → header with the dashboard's tabs → sticky bar with the tab's
pages (segmented control) and the filters → the page's content. The tabs and pages come from GoodData: the dashboards
are grouped like the MicroStrategy chapters → pages (Lead Activity: Overview, Pipeline, Performance, Self-Service;
P&L: Overview, Units, Benchmarking, Self-Service), every former tab is a block of sections titled "Page · Section",
and the app shows one page at a time. Filters that every widget of a page ignores are hidden on that page.
The customer's Glossary is not a tab anymore: each definition is the description of its metric / visualization
(GoodData context layer) and shows in the native "?" description bubble of the tile: definition first, then
Calculation / Unit / Shows rows (Synonyms and Notes stay for AI only).

**Widget menu (native, `src/WidgetMenu.tsx`):** on hover every tile shows "?" (description) and "…" with *Explore from
here* (opens the visualization in Analytical Designer), *Export* ▸ XLSX / CSV formatted / CSV raw (with the current
filters), *Schedule export* and *Alert* – the last two create GoodData automations for the current user (e-mail via
the organization's notification channel).
Every tile is a separate native `<InsightView>` (`src/DashboardView.tsx`); sections, sizes, filters, parameters and
interactions come from the GoodData dashboard definition. The layout is tightened in the app: KPI headlines become a
balanced KPI row (or a KPI column next to a chart), half-empty rows are stretched to the full width, all widgets of a
row share its height, narrow charts get the legend below, section descriptions sit behind an ⓘ.
The MicroStrategy requirements are inserted as extra sections into the tabs listed in `src/requirements.tsx`
(`PLACEMENT`: dashboard, tab, page, position). A requirement that replaces a GoodData widget lists it in `replaces` – the old
widget is removed from the tab (empty sections disappear), so nothing is shown twice.

**Interactions – native GoodData look & feel** (`src/Interactions.tsx`, built from the GoodData UI kit with the
dashboard's own drill classes): clicking a chart point, table cell or KPI opens the GoodData drill picker with
- *Drill down* – the same visualization one level lower in the model hierarchy (Region→Country→State→City, Status
  Category→Status, Source→Detail, P&L Group→Category→Sub-category, Country→Region→Unit), in the GoodData drill dialog,
  with further drill down and Back inside the dialog
- *Drill into* – the dashboard's interactions: detail visualization in the drill dialog, or jump to another tab
- *Filter by* – cross-filtering; the value appears as a native attribute filter in the filter bar
- *Drill to URL* – e-mail / map links

**Filters:** date presets, attribute filters (`<AttributeFilterButton>`), filter groups, and parameter selectors
(Measure, Rank by, passed via `execConfig.parameterValues`). Filters persist across tabs and dashboards for the session.
At most 5 visualizations execute at once, and tiles load when scrolled into view (the Redshift user has a 10-connection limit).

| Dashboard → tab | MSTR | Component |
|---|---|---|
| Lead Activity → Overview | 9.2 · 9.4 | dynamic `<Headline>` cards, click → information window |
| Lead Activity → Self Service | 9.6 | lead list with mandatory Lead + selectable columns (replaces *Lead List*) |
| Lead Activity → Explore | 9.7 | attribute & metric selectors (replaces the *Group by* switcher) |
| P&L → Revenue / Cost Analysis | 9.2 · 9.4 | dynamic category cards (replace the *Revenue / Cost Categories (cards)* repeaters) |
| P&L → Unit Rankings | 9.1 | radius / drawn-area location search (Leaflet) |
| P&L → Unit Segments | 9.5 | panel stack (14 / 5 / 4 visualizations) |
| P&L → Explore | 9.7 | attribute & metric selectors (replaces the *Group by* switcher) |

**AI (`src/Ai.tsx`, GoodData AI of the workspace):**
- *Key driver analysis* in the drill menu of every chart sliced by date (month, quarter, year, …): "Explain change
  <previous point> → <clicked point>" runs GoodData's change analysis over the dashboard's business attributes
  (`KDA_ATTRIBUTES`) with the current filters and shows the drivers by impact; "Ask AI why" continues in the chat.
- Tile "…" menu: *Summarize* (AI summary of the visualization with its filters) and *Ask about this* (chat with the
  AI Assistant; it gets the dashboard definition, the visualization and the filters on screen as context).
- Dashboard "…" menu (next to Reset filters): *Summarize this tab* (all visualizations of the page), *Export* (one
  XLSX / PDF per visualization – GoodData's dashboard-level export rejects dashboards with tabs), *Schedule export*
  (an automation with one XLSX per visualization of the page), *Alert* (pick a visualization of the page).
Requires "share data with AI" (`ENABLE_AI_ON_DATA`) on the workspace – set on franconnect_gooddata.

**Map area filter:** P&L → Units → Rankings, "Location search": a searched place + radius or a drawn area becomes a
unit filter for the whole dashboard (chip "N units within X mi" in the filter bar, ✕ removes it).

**Dashboards created in the app (`src/DashboardEditor.tsx`):** the two migrated dashboards use the app's own rendering
and have no Edit button. "+ New dashboard" in the sidebar opens an empty GoodData dashboard in edit mode whose empty
area shows "Describe your dashboard here…" (the AI Assistant builds it – Quick / Balanced / Thorough effort; the
generated visualizations and the dashboard are saved and opened) "or" drag & drop ("Visualization" in Drag to add
creates a new visualization in the embedded Analytical Designer – `enableInsightEditing`).
Every other dashboard of the workspace is listed in the sidebar and shown as the native GoodData dashboard (React
`<Dashboard>` from sdk-ui-dashboard) with its own Edit, Share and menu.

**AI Assistant (`src/Chatbot.tsx`):** GoodData's own `GenAIAssistant` (@gooddata/sdk-ui-gen-ai) docked on the right, with
conversation history and new chat (as in conference_env); "Ask AI" button bottom-right. The dashboard being viewed is
the ambient context; Ask about this / Summarize / Summarize this tab / Ask AI why open it with the visualization
attached and the filters on screen.

**Explore from here:** GoodData's insight-editor pop-up (Analytical Designer, `src/AdEmbed.tsx`) over the dashboard,
with the tile's filters; Save creates a new visualization.

**Drill down on dates:** Year → Quarter → Month → Day (monthly / weekly datasets stop at their grain).

**Dependent filters:** `FILTER_PARENTS` in build_aac.py (Lead Source Detail ← Lead Source, Country ← Region; P&L Region ←
Country, Owner ← Segment/Country/Region, Unit ← Segment/Country/Region/Unit Type/Owner; Benchmarking Unit ← Segment). The
app passes the parent selections to the filter buttons (`parentFilters`).

**View as (restricted demo):** `migration/scripts/setup_franchisee.py` created the child workspace
`franconnect_gooddata_franchisee` (inherits everything from franconnect_gooddata), the user group `franchisee_viewers`
(VIEW + EXPORT + USE_AI_ASSISTANT on the child only) and the example user `franchisee.demo` ("Demo Franchisee") with an
API token in `.env` (`FRANCHISEE_API_TOKEN`). "View as" in the sidebar switches the app to that user and workspace;
the app shows only what the user's GoodData permissions allow (`src/perms.tsx`): no New dashboard, Explore from here,
Schedule export or Alert. The dashboards are shared with all workspace users (`permissions: VIEW: all` in build_aac.py).

**Home (`src/Home.tsx`, as in conference_env):** headline (revenue this year vs last year) with the top key driver, KPI
row, key driver analysis of Total Revenue between the last two complete months, a GoodData AI briefing of the key P&L
and lead visualizations, a watch list, and "Ask AI about this". Runs as the current user (also the demo franchisee).
"Home page" switch in the sidebar turns it on / off (remembered in the browser); off = the app opens on Lead Activity.
