# Aquatic Park Swim Planner

A 3D map of San Francisco's Aquatic Park that brings the current, wind and water temperature into one place, so swimmers can see what their swim will be like before they get in.

**[Open the planner](https://aquatic-park-3d.vercel.app)** · **[Use it in Claude](https://aquatic-park-3d.vercel.app/claude)**

![Aquatic Park from above, with moving lines showing the current](aquatic-park.jpg)

Built by Leela Sarukkai.

## The problem

Working out whether it's a good time to swim at Aquatic Park means checking many different sources: one for currents, others for tides, wind and water temperature. Each has its own format, units and location, and none of them says what the numbers mean for a swim.

## What swimmers need

- **One place to look** before heading to the beach.
- **A plain answer.** "Moderate, easy out, harder back" is more useful than a table of current speeds.
- **The next few hours, not just now**, to choose when to go.
- **Honesty about the data**: what is measured, what is a forecast and where each reading comes from.

## The solution

**A 3D map.** Moving lines on the water show the current, and the planner says when it will turn. A time slider moves through about the next 12 hours, and four regular swims show how the current affects each one: Far flag, Cove loop, East and West.

**An MCP app in Claude.** Ask "How's Aquatic Park right now?" or "Is the cove calm at 7?" and Claude answers with an inline widget: current conditions, the four swims and a time slider. It is read-only and needs no sign-in.

Here is how it turned the raw data into readings on the afternoon of December 30, 2026:

| Swim | Average current | What the swimmer sees |
| --- | --- | --- |
| Far flag | 0.1 knots | Calm. Little current either way. |
| Cove loop | 0.1 knots | Calm lap. |
| East, past Hyde Street | 0.4 knots | Moderate. Easy out, harder back. |
| West, toward Fort Mason | 0.4 knots | Moderate. Harder out, easy back. |

### Where the data comes from

| What | Source |
| --- | --- |
| Current | NOAA's San Francisco Bay forecast model (SFBOFS) |
| Wind | NOAA's station at Crissy Field |
| Water temperature | The nearest USGS or NOAA sensor with a recent reading, starting with USGS at Pier 17 |
| City and shoreline | Google Maps 3D, with NOAA aerial photos as the backup |

## How we test it

The main question is whether a swimmer can trust what they see. These checks run every time the planner loads data:

- **Is the reading recent?** Old water temperature readings are skipped, and the next nearest sensor is used instead.
- **Is it clear where it came from?** There is no temperature sensor in the cove, so the answer in Claude names the sensor it used and how far away it is.
- **Is anything missing?** If the wind or water temperature can't be loaded, Claude says it is unavailable instead of guessing.
- **Does it reflect the whole swim?** Each route is worked out in 25 meter pieces. "Easy out, harder back" uses the forecast for the time a swimmer would reach each piece, so it catches a current that turns partway through.

The map and Claude use the same forecast and the same scoring rules, so both should give the same answer.

The current is a forecast, not a measurement. This is a planning aid, not a safety tool.

## Built with

Next.js, TypeScript, MapLibre and deck.gl, on Vercel. Map imagery in the picture above is from Google Maps.
